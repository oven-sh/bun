//! Read-only data that takes more room in the executable than what it says needs.

use clippy_utils::macros::macro_backtrace;
use clippy_utils::{get_parent_expr, is_lint_allowed};
use rustc_abi::Size;
use rustc_ast::LitKind;
use rustc_data_structures::fx::{FxHashMap, FxHashSet, FxIndexMap, FxIndexSet};
use rustc_hir::def::{DefKind, Res};
use rustc_hir::def_id::{DefId, LOCAL_CRATE, LocalDefId};
use rustc_hir::{Expr, ExprKind, HirId, Node, Pat, PatExprKind, PatKind};
use rustc_lint::{LateContext, LateLintPass, Level};
use rustc_middle::mir::TerminatorKind;
use rustc_middle::mir::interpret::{AllocId, Allocation, GlobalAlloc, Scalar, alloc_range};
use rustc_middle::ty::{self, Ty, TyCtxt, TypingEnv};
use rustc_span::{Span, sym};
use rustc_structures::CrateType;

use crate::MordantConfig;
use crate::baseline::{BUILD_SCRIPT_CRATE, emit_hir_then};

rustc_lint::declare_lint! {
    /// Flags text files that `include_bytes!` or `include_str!` put in the
    /// executable as they are, where compressing them would save at least
    /// `large-data-min-savings` bytes. The files of one module count
    /// together, since they compress best together. The estimate is that of
    /// a fast compressor, so a strong one saves more.
    ///
    /// Files that are not UTF-8 or have a zero byte are taken for tables that
    /// code indexes, and what a macro of `compressing-macros` is given for the
    /// text that it falls back on. What only the compiler reads does not count.
    /// Allow the lint where the text is read at every start.
    pub COMPRESSIBLE_EMBED,
    Warn,
    "large text file embedded without compression"
}

rustc_lint::declare_lint! {
    /// Flags a `static` or `const` array whose entries are at least twice as
    /// wide as their values need, where that comes to at least
    /// `large-data-min-savings` bytes. A byte of the entry is not needed if
    /// it is padding or the same in every entry, and a pointer is needed for
    /// the 4 bytes of an offset: `&str` takes 16 bytes for what 5 can say.
    ///
    /// Constants that only other constants read are left alone, and so are
    /// arrays that can change, that the linker knows by name or section, or
    /// that repeat one number, and code that `include!` brought in. A pointer
    /// to code or to a foreign static is needed in full.
    pub WIDE_TABLE,
    Warn,
    "large table whose entries are much wider than their values"
}

#[derive(Default)]
struct Embeds<'a> {
    files: FxIndexSet<&'a [u8]>,
    /// The call that brings the largest file in, of those with the strictest level.
    at: Option<(HirId, Span, (Level, usize))>,
}

pub struct LargeData {
    config: &'static MordantConfig,
    /// With the constant or the static whose value it is read for.
    included: Vec<(Option<LocalDefId>, HirId, Span, Vec<u8>)>,
    read_at_run_time: FxHashSet<LocalDefId>,
    /// For each constant and `const fn`, the bodies that name it.
    read_by: FxHashMap<LocalDefId, Vec<LocalDefId>>,
}

rustc_lint::impl_lint_pass!(LargeData => [COMPRESSIBLE_EMBED, WIDE_TABLE]);

impl LargeData {
    pub fn new(config: &'static MordantConfig) -> Self {
        LargeData {
            config,
            included: Default::default(),
            read_at_run_time: Default::default(),
            read_by: Default::default(),
        }
    }

    fn is_fallback(&self, tcx: TyCtxt<'_>, expr: &Expr<'_>) -> bool {
        let listed = &self.config.compressing_macros;
        let around = tcx
            .hir_parent_iter(expr.hir_id)
            .map_while(|(_, node)| match node {
                Node::Item(_) | Node::ImplItem(_) | Node::TraitItem(_) => None,
                Node::Expr(it) => Some(it.span),
                Node::Block(it) => Some(it.span),
                _ => Some(expr.span),
            });
        let mut macros = around.flat_map(macro_backtrace);
        macros.any(|it| {
            let called = tcx.item_name(it.def_id);
            called.as_str().starts_with("debug_assert")
                || listed.iter().any(|name| called.as_str() == name)
        })
    }

    /// Whether `len` bytes that the value of `id` is made from can get to the executable through it.
    fn passes_on(&self, cx: &LateContext<'_>, id: LocalDefId, len: usize) -> bool {
        let tcx = cx.tcx;
        let (mut seen, mut next) = (FxHashSet::default(), vec![id]);
        while let Some(id) = next.pop() {
            let ty = tcx.type_of(id).instantiate_identity().skip_normalization();
            let mut entry = ty;
            while let ty::Array(inner, _) = *entry.kind() {
                entry = inner;
            }
            let has_pointers = !(entry.is_unit() || entry.is_primitive());
            let layout = || tcx.layout_of(TypingEnv::post_analysis(tcx, id).as_query_input(ty));
            if !seen.insert(id)
                || !has_pointers && layout().is_ok_and(|it| it.size.bytes_usize() < len)
            {
                continue;
            }
            // A trait's constant is also read by way of a parameter.
            let is_named = match tcx.def_kind(id) {
                DefKind::AssocConst => tcx.inherent_impl_of_assoc(id.to_def_id()).is_some(),
                kind => kind == DefKind::Const,
            };
            if !is_named
                || self.read_at_run_time.contains(&id)
                || cx.effective_visibilities.is_reachable(id)
            {
                return true;
            }
            next.extend(self.read_by.get(&id).into_iter().flatten());
        }
        false
    }

    fn read(&mut self, tcx: TyCtxt<'_>, id: DefId, at: HirId) {
        let is_followed = match tcx.def_kind(id) {
            DefKind::Fn | DefKind::AssocFn => tcx.is_const_fn(id),
            kind => matches!(kind, DefKind::Const | DefKind::AssocConst),
        };
        if let (Some(id), true) = (id.as_local(), is_followed) {
            if !tcx.hir_is_inside_const_context(at) {
                self.read_at_run_time.insert(id);
            }
            let reader = tcx.hir_enclosing_body_owner(at);
            self.read_by.entry(id).or_default().push(reader);
        }
    }

    /// Also by way of the `const fn`s that the program calls.
    fn is_read_at_run_time(&self, cx: &LateContext<'_>, id: LocalDefId) -> bool {
        let (mut seen, mut next) = (FxHashSet::default(), vec![id]);
        while let Some(it) = next.pop() {
            if self.read_at_run_time.contains(&it)
                || it != id && cx.effective_visibilities.is_reachable(it)
            {
                return true;
            }
            let readers = self.read_by.get(&it).into_iter().flatten();
            next.extend(readers.filter(|&&it| cx.tcx.def_kind(it).is_fn_like() && seen.insert(it)));
        }
        false
    }

    fn report_embeds(&self, cx: &LateContext<'_>) {
        let mut modules: FxIndexMap<_, Embeds> = FxIndexMap::default();
        for &(value_of, hir_id, span, ref bytes) in &self.included {
            if value_of.is_none_or(|it| self.passes_on(cx, it, bytes.len())) {
                let level = cx.tcx.lint_level_spec_at_node(COMPRESSIBLE_EMBED, hir_id);
                let key = (cx.tcx.parent_module(hir_id), level.lint_id());
                let embeds = modules.entry(key).or_default();
                embeds.files.insert(bytes);
                let rank = (level.level(), bytes.len());
                if embeds.at.is_none_or(|(.., highest)| highest < rank) {
                    embeds.at = Some((hir_id, span, rank));
                }
            }
        }
        for embeds in modules.values() {
            let text = Vec::from_iter(embeds.files.iter().copied()).concat();
            let compressed = compressed_len(&text);
            if let Some((hir_id, span, _)) = embeds.at
                && text.len() >= compressed + self.config.large_data_min_savings
            {
                let what = match embeds.files.len() {
                    1 => "this file takes".to_string(),
                    count => format!("the {count} files that this module embeds take"),
                };
                let message = format!(
                    "{what} {} bytes of the executable, and about {compressed} compressed",
                    text.len()
                );
                emit_hir_then(cx, COMPRESSIBLE_EMBED, hir_id, span, message, |diag| {
                    diag.help("compress at build time, and inflate on first use");
                });
            }
        }
    }

    /// The array that `id` puts in the executable, for good.
    fn table<'tcx>(&self, cx: &LateContext<'tcx>, id: LocalDefId) -> Option<Table<'tcx>> {
        let tcx = cx.tcx;
        let env = TypingEnv::fully_monomorphized();
        let ty = || {
            (tcx.try_normalize_erasing_regions(env, tcx.type_of(id).instantiate_identity())).ok()
        };
        let memory = match tcx.def_kind(id) {
            DefKind::Static { nested: false, .. } if !tcx.is_foreign_item(id) => {
                let attrs = tcx.codegen_fn_attrs(id);
                if attrs.contains_extern_indicator() || attrs.link_section.is_some() {
                    return None;
                }
                tcx.eval_static_initializer(id).ok()?.inner()
            }
            DefKind::Const | DefKind::AssocConst
                if tcx.hir_maybe_body_owned_by(id).is_some()
                    && !tcx.generics_of(id).requires_monomorphization(tcx)
                    && ty().is_some_and(|it| {
                        matches!(it.peel_refs().kind(), ty::Array(..) | ty::Slice(_))
                    })
                    && (self.is_read_at_run_time(cx, id)
                        || cx.effective_visibilities.is_exported(id) && !may_fail(tcx, id)) =>
            {
                let value = tcx.const_eval_poly_to_alloc(id.to_def_id()).ok()?;
                memory_of(tcx, tcx.global_alloc(value.alloc_id))?
            }
            _ => return None,
        };
        let ty = ty()?;
        if tcx.is_mutable_static(id.to_def_id()) || !ty.is_freeze(tcx, env) {
            return None;
        }
        Table::of(tcx, memory, None, ty)
    }

    /// Whether it has.
    fn report_table(&self, cx: &LateContext<'_>, id: LocalDefId, table: &Table<'_>) -> bool {
        let tcx = cx.tcx;
        let hir_id = tcx.local_def_id_to_hir_id(id);
        let span = tcx.def_span(id).source_callsite();
        let (needed, len) = (table.needed_width(tcx), table.len);
        let spare = (table.width - needed) * len;
        let is_wide = needed > 0
            && needed * 2 <= table.width
            && spare >= self.config.large_data_min_savings
            && !crate::unused_pub::included(tcx, hir_id, span)
            && !is_lint_allowed(cx, WIDE_TABLE, hir_id);
        if is_wide {
            let message = format!(
                "the {len} entries of `{}` take {} bytes each and need {needed}: {spare} bytes are spare",
                tcx.item_name(id),
                table.width
            );
            emit_hir_then(cx, WIDE_TABLE, hir_id, span, message, |diag| {
                diag.help(
                    "narrow the fields, and store offsets into one blob in place of references",
                );
            });
        }
        is_wide
    }
}

impl<'tcx> LateLintPass<'tcx> for LargeData {
    fn check_expr(&mut self, cx: &LateContext<'tcx>, expr: &'tcx Expr<'tcx>) {
        let tcx = cx.tcx;
        match expr.kind {
            ExprKind::Path(ref path) => {
                if let Res::Def(_, id) = cx.qpath_res(path, expr.hir_id)
                    && !is_folded(cx, expr)
                {
                    self.read(tcx, id, expr.hir_id);
                }
            }
            ExprKind::MethodCall(..) => {
                if let Some(id) = cx.typeck_results().type_dependent_def_id(expr.hir_id) {
                    self.read(tcx, id, expr.hir_id);
                }
            }
            ExprKind::Lit(literal) => {
                let bytes = match &literal.node {
                    LitKind::Str(text, _) => text.as_str().as_bytes(),
                    LitKind::ByteStr(bytes, _) => bytes.as_byte_str(),
                    _ => return,
                };
                let Some(call) = macro_backtrace(expr.span).next() else {
                    return;
                };
                let name = tcx.item_name(call.def_id);
                if !matches!(name, sym::include_bytes | sym::include_str)
                    || str::from_utf8(bytes).is_err()
                    || bytes.contains(&0)
                    || is_folded(cx, expr)
                    || is_lint_allowed(cx, COMPRESSIBLE_EMBED, expr.hir_id)
                    || self.is_fallback(tcx, expr)
                {
                    return;
                }
                let owner = tcx.hir_enclosing_body_owner(expr.hir_id);
                let value_of = (!tcx.def_kind(owner).is_fn_like()).then_some(owner);
                let at = expr.span.source_callsite();
                (self.included).push((value_of, expr.hir_id, at, bytes.to_vec()));
            }
            _ => {}
        }
    }

    fn check_pat(&mut self, cx: &LateContext<'tcx>, pat: &'tcx Pat<'tcx>) {
        if let PatKind::Expr(value) = pat.kind
            && let PatExprKind::Path(path) = &value.kind
            && let Res::Def(DefKind::Const | DefKind::AssocConst, id) =
                cx.qpath_res(path, value.hir_id)
            && let Some(id) = id.as_local()
        {
            let reader = cx.tcx.hir_enclosing_body_owner(pat.hir_id);
            self.read_by.entry(id).or_default().push(reader);
        }
    }

    fn check_crate_post(&mut self, cx: &LateContext<'tcx>) {
        if cx.tcx.crate_name(LOCAL_CRATE).as_str() == BUILD_SCRIPT_CRATE
            || cx.tcx.crate_types().contains(&CrateType::ProcMacro)
        {
            return;
        }
        self.report_embeds(cx);
        let all = cx.tcx.hir_crate_items(()).definitions();
        let tables = Vec::from_iter(all.filter_map(|id| Some((id, self.table(cx, id)?))));
        let (mut copies, mut seen) = (FxHashSet::default(), FxHashSet::default());
        for (id, table) in &tables {
            let readers = self.read_by.get(id).into_iter().flatten();
            copies.extend(readers.filter_map(|&it| Some((it, table.borrowed?))));
        }
        for &(id, ref table) in &tables {
            let is_first = |it| !copies.contains(&(id, it)) && !seen.contains(&it);
            if table.borrowed.is_none_or(is_first) && self.report_table(cx, id, table) {
                seen.extend(table.borrowed);
            }
        }
    }
}

/// Whether only the length of `expr`, or a number at a literal index, is asked for.
fn is_folded(cx: &LateContext<'_>, expr: &Expr<'_>) -> bool {
    get_parent_expr(cx, expr).is_some_and(|parent| match parent.kind {
        ExprKind::MethodCall(name, _, [], _) => name.ident.name == sym::len,
        ExprKind::Index(_, at, _) => {
            matches!(at.kind, ExprKind::Lit(_))
                && cx.typeck_results().expr_ty(parent).is_primitive()
        }
        _ => false,
    })
}

/// The compiler evaluates an associated constant only where it is used, so it can be there to panic.
fn may_fail(tcx: TyCtxt<'_>, id: LocalDefId) -> bool {
    tcx.def_kind(id) == DefKind::AssocConst
        && tcx.trivial_const(id).is_none()
        && panics(tcx, id.to_def_id(), &mut FxHashSet::default())
}

fn panics(tcx: TyCtxt<'_>, id: DefId, seen: &mut FxHashSet<DefId>) -> bool {
    let mut blocks = tcx.mir_for_ctfe(id).basic_blocks.iter();
    blocks.any(|it| match &it.terminator().kind {
        TerminatorKind::Call { target: None, .. } | TerminatorKind::Unreachable => true,
        TerminatorKind::Call { func, .. } => func.const_fn_def().is_none_or(|(it, _)| {
            tcx.intrinsic(it).is_none()
                && seen.insert(it)
                && (tcx.trait_of_assoc(it).is_some()
                    || !tcx.is_const_fn(it)
                    || panics(tcx, it, seen))
        }),
        _ => false,
    })
}

fn memory_of<'tcx>(tcx: TyCtxt<'tcx>, alloc: GlobalAlloc<'tcx>) -> Option<&'tcx Allocation> {
    match alloc {
        GlobalAlloc::Memory(memory) => Some(memory.inner()),
        // What a static borrows is a static without a name. One with a name is judged by itself.
        GlobalAlloc::Static(id)
            if matches!(tcx.def_kind(id), DefKind::Static { nested: true, .. }) =>
        {
            Some(tcx.eval_static_initializer(id).ok()?.inner())
        }
        _ => None,
    }
}

struct Table<'tcx> {
    memory: &'tcx Allocation,
    /// What more than one constant can refer to.
    borrowed: Option<AllocId>,
    width: usize,
    len: usize,
}

impl<'tcx> Table<'tcx> {
    /// The array that `memory`, a value of `ty`, is or refers to the whole of.
    fn of(
        tcx: TyCtxt<'tcx>,
        memory: &'tcx Allocation,
        borrowed: Option<AllocId>,
        ty: Ty<'tcx>,
    ) -> Option<Self> {
        match *ty.kind() {
            ty::Ref(_, to, _) => {
                let to_memory = memory.provenance().get_ptr(Size::ZERO)?.alloc_id();
                let to_value = memory_of(tcx, tcx.global_alloc(to_memory))?;
                to_value.mutability.is_not().then_some(())?;
                let table = Table::of(tcx, to_value, Some(to_memory), to)?;
                let size = tcx.data_layout.pointer_size();
                let len = memory.read_scalar(&tcx, alloc_range(size, size), false);
                let is_whole = |it: Scalar| it == Scalar::from_target_usize(table.len as u64, &tcx);
                (!to.is_slice() || len.is_ok_and(is_whole)).then_some(table)
            }
            ty::Array(entry, _) | ty::Slice(entry) => {
                let input = TypingEnv::fully_monomorphized().as_query_input(entry);
                let width = tcx.layout_of(input).ok()?.size.bytes_usize();
                let len = memory.len().checked_div(width)?;
                let is_whole = match *ty.kind() {
                    ty::Array(_, own) => own.try_to_target_usize(tcx) == Some(len as u64),
                    _ => len * width == memory.len(),
                };
                (len > 1 && is_whole).then_some(Table {
                    memory,
                    borrowed,
                    width,
                    len,
                })
            }
            _ => None,
        }
    }

    /// The bytes of an entry that tell it from another.
    fn needed_width(&self, tcx: TyCtxt<'_>) -> usize {
        let bytes =
            (self.memory).inspect_with_uninit_and_ptr_outside_interpreter(0..self.memory.len());
        let pointer_width = tcx.data_layout.pointer_size().bytes_usize();
        let mut in_pointer = vec![false; bytes.len()];
        let mut differs = vec![false; self.width];
        for (offset, to) in self.memory.provenance().ptrs().iter() {
            let start = offset.bytes_usize();
            let needed = match tcx.global_alloc(to.alloc_id()) {
                GlobalAlloc::Memory(_) => size_of::<u32>(),
                GlobalAlloc::Static(id) if !tcx.is_foreign_item(id) => size_of::<u32>(),
                _ => pointer_width,
            };
            (in_pointer.iter_mut().skip(start).take(pointer_width)).for_each(|it| *it = true);
            (differs.iter_mut().skip(start % self.width).take(needed)).for_each(|it| *it = true);
        }
        let mut first = vec![None; self.width];
        for (at, (&byte, in_pointer)) in bytes.iter().zip(in_pointer).enumerate() {
            if !in_pointer
                && self.memory.init_mask().get(Size::from_bytes(at))
                && let Some(first) = first.get_mut(at % self.width)
                && let Some(differs) = differs.get_mut(at % self.width)
            {
                *differs |= *first.get_or_insert(byte) != byte;
            }
        }
        differs.into_iter().filter(|&it| it).count()
    }
}

/// The shortest repeat that is worth a reference, and the bytes that the reference takes.
const MIN_MATCH: usize = 4;
const MATCH_BYTES: usize = 3;

/// Greedy matches, and the rest at its entropy.
fn compressed_len(text: &[u8]) -> usize {
    let mut last_seen: FxHashMap<&[u8], usize> = FxHashMap::default();
    let (mut counts, mut matches, mut at) = ([0usize; 256], 0, 0);
    while let Some(&byte) = text.get(at) {
        let earlier = (text.get(at..at + MIN_MATCH)).and_then(|start| last_seen.insert(start, at));
        match earlier {
            Some(earlier) => {
                let pairs = text.iter().skip(earlier).zip(text.iter().skip(at));
                at += pairs.take_while(|(a, b)| a == b).count();
                matches += 1;
            }
            None => {
                counts[usize::from(byte)] += 1;
                at += 1;
            }
        }
    }
    let literals = counts.iter().sum::<usize>() as f64;
    let seen = counts.iter().filter(|&&it| it > 0).map(|&it| it as f64);
    let bits = seen.map(|it| it * (literals / it).log2()).sum::<f64>();
    matches * MATCH_BYTES + (bits / 8.0) as usize
}
