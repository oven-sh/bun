//! The proved code has to be the code of a normal build. So the crate is analyzed a second time
//! without the proof modules and the attribute macros, and each item, expression and pattern has to
//! have the same resolution and type both times.

use std::collections::HashMap;
use std::mem::discriminant;
use std::process::{Command, Stdio};
use std::{env, iter};

use mordant_prove::ir::{Keyword, Kind, Statement};
use rustc_ast::{AttrKind, Attribute, visit};
use rustc_hir::def::{DefKind, Res};
use rustc_hir::def_id::{DefId, LocalDefId};
use rustc_hir::intravisit::{self, Visitor};
use rustc_hir::{Expr, ExprKind, HirId, Pat, PatExpr, PatExprKind, PatKind, QPath};
use rustc_middle::ty::print::{with_no_trimmed_paths, with_no_visible_paths};
use rustc_middle::ty::{self, GenericArg, Ty, TyCtxt, TypeckResults};
use rustc_span::{BytePos, DUMMY_SP, DesugaringKind, Ident, Span};

use super::lower::{Lowered, origin};
use super::roots;

/// The first argument when the driver runs itself to analyze the crate as in a normal build.
pub const PLAIN_ARG: &str = "--mordant-as-shipped";

/// The prefix of an output line that describes an attribute.
const ATTRIBUTE: &str = "#";

pub(super) const NOT_CHECKED: &str = "this attribute wasn't checked, so nothing is proved about it";

/// Prints a line for each attribute, item, expression and pattern, for `check` to compare.
pub fn print(tcx: TyCtxt<'_>) {
    let facts = FactCollector::of(tcx, None).read();
    facts.iter().for_each(|it| println!("{it}"));
}

/// Reads the AST, which has each attribute once for each expansion.
pub fn print_attributes(tcx: TyCtxt<'_>) {
    let krate = tcx.resolver_for_lowering().1.borrow();
    visit::walk_crate(&mut Attributes(tcx), &krate);
}

struct Attributes<'tcx>(TyCtxt<'tcx>);

impl visit::Visitor<'_> for Attributes<'_> {
    fn visit_attribute(&mut self, attribute: &Attribute) {
        if let AttrKind::Normal(item) = &attribute.kind
            && let [tool, word] = &*item.item.path.segments
            && tool.ident.as_str() == "mordant"
        {
            let files = self.0.sess.source_map();
            // The lints may not see what `cfg_attr` or a macro of another crate adds.
            let is_written = !attribute.span.in_external_macro(files)
                && (files.span_to_snippet(attribute.span)).is_ok_and(|it| it.starts_with('#'));
            let word = if is_written { word.ident.as_str() } else { "" };
            println!("{ATTRIBUTE}{}{word}", place(self.0, attribute.span));
        }
    }
}

/// Reports a difference between the two runs, and returns the attributes that the plain run found.
pub(super) fn check(tcx: TyCtxt<'_>) -> Vec<(Span, String)> {
    let plain = env::current_exe().and_then(|driver| {
        let mut again = Command::new(driver);
        again.arg(PLAIN_ARG).args(env::args_os().skip(1));
        again.args(super::flags_that_find_crates());
        again.arg("--cap-lints=allow");
        // With these unset, code that reads them by `option_env!` differs between the runs and is
        // reported.
        for (name, _) in env::vars_os() {
            if ["MORDANT", "RUSTC"]
                .iter()
                .any(|it| name.to_string_lossy().starts_with(it))
            {
                again.env_remove(name);
            }
        }
        again.stderr(Stdio::inherit()).output()
    });
    let Some(plain) = plain.ok().filter(|it| it.status.success()) else {
        tcx.dcx()
            .err("could not compile the crate without `cfg(proof)`");
        return Vec::new();
    };
    let plain = String::from_utf8_lossy(&plain.stdout);
    let (attributes, plain): (Vec<_>, Vec<_>) =
        plain.lines().partition(|it| it.starts_with(ATTRIBUTE));
    let attributes: Vec<_> = (attributes.iter())
        .filter_map(|it| span_of(tcx, &it[ATTRIBUTE.len()..]))
        .map(|(at, word)| (at, word.to_string()))
        .collect();

    let proved = FactCollector::of(tcx, Some(attributes.iter().map(|it| it.0).collect())).read();
    let agreed = iter::zip(&plain, &proved).take_while(|(plain, proved)| plain == proved);
    let agreed = agreed.count();
    let other = (plain.get(agreed).copied()).or(proved.get(agreed).map(String::as_str));
    if let Some(fact) = other {
        let at = span_of(tcx, fact).map_or(DUMMY_SP, |it| it.0);
        let why = "this compiles differently under `prove`, so the proof wouldn't apply to a normal build";
        tcx.dcx().span_err(at, why);
    }
    attributes
}

/// Reports each attribute that did not become a clause of the lowered program.
pub(super) fn check_all_are_lowered(
    tcx: TyCtxt<'_>,
    attributes: &[(Span, String)],
    lowered: &Lowered,
) {
    let (fns, types) = (&lowered.program.fns, &lowered.program.types);
    let roots = lowered.roots.iter().map(|&it| &fns[it]);
    let blocks = fns.iter().flat_map(|it| it.blocks.iter().flatten());
    let in_bodies = blocks.flat_map(|it| &it.statements);
    let clauses = (roots.flat_map(|it| &it.clauses)).chain(in_bodies.filter_map(|it| match it {
        Statement::Clause(clause, _) => Some(clause),
        _ => None,
    }));
    let invariants = types.iter().flat_map(|it| match &it.kind {
        Kind::Adt(adt) => &adt.invariants[..],
        _ => &[],
    });
    let lowered = (clauses.map(|it| (it.closure, it.at, it.keyword)))
        .chain(invariants.map(|&it| (it, fns[it].at, Keyword::Invariant)))
        .map(|(it, at, word)| (lowered.definitions[it], lowered.spans[at as usize], word));
    let assumptions = roots::trusted(tcx).flat_map(|it| roots::markers(tcx, it));
    let assumptions =
        assumptions.filter_map(|(word, clause)| Some((clause?, tcx.def_span(clause?), word)));
    let read: HashMap<_, _> = (lowered.chain(assumptions))
        .map(|(def, at, word)| (def, (at, format!("{word:?}"))))
        .collect();
    // An attribute in a macro is listed once for each expansion.
    for attribute @ (at, word) in attributes {
        let count = attributes.iter().filter(|&it| it == attribute).count();
        let found = read.values();
        let found = found.filter(|it| at.contains(it.0) && word.eq_ignore_ascii_case(&it.1));
        if found.count() < count {
            tcx.dcx().span_err(*at, NOT_CHECKED);
        }
    }
}

fn place(tcx: TyCtxt<'_>, span: Span) -> String {
    let start = tcx.sess.source_map().lookup_byte_offset(span.lo());
    let (file, length) = (&start.sf.name, span.hi() - span.lo());
    let file = file.prefer_local_unconditionally();
    format!("{file}\t{}\t{}\t", start.pos.0, length.0)
}

/// Parses what `place` printed, and also returns the rest of the text.
fn span_of<'a>(tcx: TyCtxt<'_>, fact: &'a str) -> Option<(Span, &'a str)> {
    let mut parts = fact.splitn(4, '\t');
    let (name, files) = (parts.next()?, tcx.sess.source_map().files());
    let file = (files.iter()).find(|it| it.name.prefer_local_unconditionally().to_string() == name);
    let start = file?.start_pos + BytePos(parts.next()?.parse().ok()?);
    let end = start + BytePos(parts.next()?.parse().ok()?);
    Some((Span::with_root_ctxt(start, end), parts.next()?))
}

struct FactCollector<'tcx> {
    tcx: TyCtxt<'tcx>,
    /// The spans of the attributes. `None` in the plain run.
    attributes: Option<Vec<Span>>,
    types: Option<&'tcx TypeckResults<'tcx>>,
    /// The macro call that produced the item. The spans of its arguments differ between the runs.
    macro_call: Option<Span>,
    /// A number for each item and binding.
    items: HashMap<DefId, usize>,
    bindings: HashMap<HirId, usize>,
    facts: Vec<String>,
}

impl<'tcx> FactCollector<'tcx> {
    fn of(tcx: TyCtxt<'tcx>, attributes: Option<Vec<Span>>) -> Self {
        FactCollector {
            tcx,
            attributes,
            types: None,
            macro_call: None,
            items: HashMap::new(),
            bindings: HashMap::new(),
            facts: Vec::new(),
        }
    }

    fn read(mut self) -> Vec<String> {
        let tcx = self.tcx;
        // A clause's closure and an invariant's `impl` repeat parts of a signature.
        let is_plain = self.attributes.is_none();
        let in_normal_build = |&it: &LocalDefId| {
            let mut around = iter::successors(Some(it), |&it| tcx.opt_local_parent(it));
            (is_plain || origin::in_normal_build(tcx, it.to_def_id()))
                && !around.any(|it| origin::is_from_attribute(tcx, tcx.def_span(it)))
        };
        let items = tcx.hir_crate_items(()).definitions();
        self.items = (items.filter(in_normal_build).map(LocalDefId::to_def_id))
            .zip(0..)
            .collect();
        for item in tcx.hir_crate_items(()).definitions() {
            let at = tcx.def_span(item);
            self.macro_call = at.from_expansion().then(|| at.source_callsite());
            if matches!(tcx.def_kind(item), DefKind::Impl { .. } | DefKind::Macro(_))
                && self.is_in_clause(at)
                && !origin::is_from_attribute(tcx, at)
            {
                // An `impl` or a macro inside an attribute also applies to ordinary code.
                self.facts.push(place(tcx, at.source_callsite()));
            } else if in_normal_build(&item) {
                self.item(item.to_def_id());
            }
        }
        for owner in tcx.hir_body_owners().filter(in_normal_build) {
            let at = tcx.def_span(tcx.typeck_root_def_id(owner.to_def_id()));
            self.macro_call = at.from_expansion().then(|| at.source_callsite());
            let captures = tcx.closure_captures(owner).iter();
            let captures = captures.map(|it| (it.to_string(tcx), it.info.capture_kind));
            let captures = format!("{:?}", captures.collect::<Vec<_>>());
            self.note(tcx.def_span(owner), captures);
            self.types = Some(tcx.typeck(owner));
            self.visit_body(tcx.hir_body_owned_by(owner));
        }
        self.facts
    }

    fn is_in_clause(&self, at: Span) -> bool {
        let places = [at.shrink_to_lo(), at.source_callsite()];
        (self.attributes.iter().flatten())
            .any(|clause| places.iter().any(|&it| clause.contains(it)))
    }

    fn item(&mut self, def: DefId) {
        let (tcx, kind) = (self.tcx, self.tcx.def_kind(def));
        let at = tcx.def_span(def);
        let types: Vec<GenericArg<'tcx>> = match kind {
            // Their effect is compared at each use.
            DefKind::Use | DefKind::ExternCrate | DefKind::Macro(_) => return,
            DefKind::Fn | DefKind::AssocFn => {
                let head = tcx.fn_sig(def).skip_binder().skip_binder();
                head.inputs_and_output.iter().map(Into::into).collect()
            }
            DefKind::Impl { of_trait: true } => {
                let of = tcx.impl_trait_ref(def).skip_binder();
                self.note(at, self.identity(of.def_id));
                of.args.iter().collect()
            }
            DefKind::Struct | DefKind::Enum | DefKind::Union => {
                let fields = tcx.adt_def(def).all_fields();
                fields
                    .map(|it| tcx.type_of(it.did).skip_binder().into())
                    .collect()
            }
            DefKind::AssocTy if tcx.trait_of_assoc(def).is_some() => Vec::new(),
            DefKind::Impl { .. } | DefKind::TyAlias | DefKind::AssocTy => {
                vec![tcx.type_of(def).skip_binder().into()]
            }
            _ => Vec::new(),
        };
        let repr = matches!(kind, DefKind::Struct | DefKind::Enum | DefKind::Union)
            .then(|| tcx.adt_def(def).repr())
            .map(|it| (it.int, it.align, it.pack, it.flags));
        let is_seen = (tcx.effective_visibilities(())).is_reachable(def.expect_local());
        let is_linked =
            kind.has_codegen_attrs() && tcx.codegen_fn_attrs(def).contains_extern_indicator();
        let what = format!(
            "{kind:?} {repr:?} {is_seen} {is_linked} {} {}",
            self.identity(def),
            self.names(types)
        );
        self.note(at, what);
    }

    fn note(&mut self, at: Span, what: String) {
        let call = at.source_callsite();
        // The macros desugar a loop with attributes differently from rustc.
        let is_of_loop = matches!(
            at.desugaring_kind(),
            Some(DesugaringKind::ForLoop | DesugaringKind::WhileLoop)
        );
        if !is_of_loop && !origin::is_from_attribute(self.tcx, at) && !self.is_in_clause(at) {
            let (call, at) = self.macro_call.map_or((call, at), |it| (it, it));
            let (call, at) = (place(self.tcx, call), place(self.tcx, at));
            self.facts
                .push(format!("{call}{at}{}", what.escape_debug()));
        }
    }

    /// Two items can have the same path, and `DefId`s differ between the runs.
    fn identity(&self, def: DefId) -> String {
        if let Some(number) = self.items.get(&def) {
            number.to_string()
        } else if def.is_local() {
            place(self.tcx, self.tcx.def_span(def))
        } else {
            format!("{:?}", self.tcx.def_path_hash(def))
        }
    }

    fn names(&self, all: impl IntoIterator<Item = GenericArg<'tcx>>) -> String {
        let mut names = String::new();
        for it in all {
            let it = self.tcx.erase_and_anonymize_regions(it);
            let name = with_no_visible_paths!(with_no_trimmed_paths!(format!("{it}, ")));
            // The number in `{closure#1}` also counts the closures of attributes.
            let mut parts = name.split('#');
            names.extend(parts.next());
            names.extend(parts.map(|it| it.trim_start_matches(char::is_numeric)));
            for part in it.walk().filter_map(GenericArg::as_type) {
                names.extend(def_of(part).map(|it| self.identity(it)));
            }
        }
        names
    }

    fn resolved(&self, res: Res) -> String {
        match res {
            Res::Def(_, def) => self.identity(def),
            Res::Local(binding) => match self.bindings.get(&binding) {
                Some(number) => number.to_string(),
                None => place(self.tcx, self.tcx.hir_span(binding)),
            },
            _ => res.descr().to_string(),
        }
    }

    fn node(&mut self, id: HirId, at: Span, path: Option<&QPath<'_>>, kind: String) {
        let Some(types) = self.types else { return };
        let named = path.map(|it| types.qpath_res(it, id));
        let chosen = types.type_dependent_def_id(id);
        let adjusted = types.adjustments().get(id).into_iter().flatten();
        let peeled = types.pat_adjustments().get(id).into_iter().flatten();
        let all = (types.node_type_opt(id).into_iter())
            .chain(adjusted.map(|it| it.target))
            .chain(peeled.map(|it| it.source))
            .map(Into::into)
            .chain(types.node_args(id).iter());
        let what = format!(
            "{kind} {:?} {:?} {:?} {}",
            named.map(|it| self.resolved(it)),
            chosen.map(|it| self.identity(it)),
            types.pat_binding_modes().get(id),
            self.names(all)
        );
        self.note(at, what);
    }
}

fn list(names: impl IntoIterator<Item = Ident>) -> String {
    names.into_iter().map(|it| format!("{it} ")).collect()
}

fn def_of(ty: Ty<'_>) -> Option<DefId> {
    match *ty.kind() {
        ty::Adt(adt, _) => Some(adt.did()),
        ty::FnDef(def, _) | ty::Closure(def, _) | ty::Foreign(def) => Some(def),
        ty::Dynamic(traits, ..) => traits.principal_def_id(),
        _ => None,
    }
}

impl<'tcx> Visitor<'tcx> for FactCollector<'tcx> {
    fn visit_expr(&mut self, expr: &'tcx Expr<'tcx>) {
        // Macro expansion changes the whitespace in the text that `assert!` quotes, and that text
        // has no span.
        let is_quote = expr.span.is_dummy();
        let mut at = expr.span;
        let (path, kind) = match &expr.kind {
            ExprKind::Loop(..) | ExprKind::Block(..) | ExprKind::DropTemps(..) => {
                return intravisit::walk_expr(self, expr);
            }
            ExprKind::Lit(literal) if !is_quote => (None, format!("{:?}", literal.node)),
            ExprKind::Path(path) => (Some(path), String::new()),
            // The span of these includes attributes before the statement.
            ExprKind::Binary(op, ..) => {
                at = op.span;
                (None, format!("{:?}", op.node))
            }
            ExprKind::AssignOp(op, ..) => {
                at = op.span;
                (None, format!("{:?}", op.node))
            }
            ExprKind::Assign(.., equals) => {
                at = *equals;
                (None, String::new())
            }
            ExprKind::Unary(op, _) => (None, format!("{op:?}")),
            ExprKind::Field(_, name) => (None, name.to_string()),
            ExprKind::Struct(path, fields, _) => {
                (Some(*path), list(fields.iter().map(|it| it.ident)))
            }
            ExprKind::Break(to, _) | ExprKind::Continue(to) => {
                let label = list(to.label.map(|it| it.ident));
                (None, format!("{:?} {label}", discriminant(&expr.kind)))
            }
            other => (None, format!("{:?}", discriminant(other))),
        };
        self.node(expr.hir_id, at, path, kind);
        intravisit::walk_expr(self, expr);
        // So that the order also records nesting.
        self.note(at, String::new());
    }

    fn visit_pat(&mut self, pattern: &'tcx Pat<'tcx>) {
        let path = match &pattern.kind {
            PatKind::Struct(path, ..) | PatKind::TupleStruct(path, ..) => Some(path),
            _ => None,
        };
        let details = match pattern.kind {
            PatKind::Struct(_, fields, _) => list(fields.iter().map(|it| it.ident)),
            PatKind::TupleStruct(.., rest) | PatKind::Tuple(_, rest) => format!("{rest:?}"),
            PatKind::Range(from, _, end) => format!("{} {end}", from.is_some()),
            PatKind::Slice(first, rest, _) => format!("{} {}", first.len(), rest.is_some()),
            _ => String::new(),
        };
        let kind = format!("{:?} {details}", discriminant(&pattern.kind));
        let before = self.facts.len();
        self.node(pattern.hir_id, pattern.span, path, kind);
        if let PatKind::Binding(_, binding, ..) = pattern.kind
            && self.facts.len() > before
        {
            // The alternatives of a pattern share a binding.
            let next = self.bindings.len();
            let number = *self.bindings.entry(binding).or_insert(next);
            self.note(pattern.span, number.to_string());
        }
        intravisit::walk_pat(self, pattern);
    }

    fn visit_pat_expr(&mut self, expr: &'tcx PatExpr<'tcx>) {
        let (path, kind) = match &expr.kind {
            PatExprKind::Path(path) => (Some(path), String::new()),
            PatExprKind::Lit { lit, negated } => (None, format!("{negated} {:?}", lit.node)),
        };
        self.node(expr.hir_id, expr.span, path, kind);
    }
}
