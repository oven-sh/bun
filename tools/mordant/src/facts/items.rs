//! Strings, spans, items and types, numbered as the unit meets them.

use std::path::{Component, PathBuf};

use mordant_world::ir::{self, DefFlags, Repr, TyFlags};
use mordant_world::unit::Unit;
use rustc_data_structures::fx::{FxHashMap, FxHashSet};
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{DefId, LocalDefId};
use rustc_middle::middle::codegen_fn_attrs::CodegenFnAttrFlags;
use rustc_middle::ty::{
    self, CallerBoundsIterator, GenericArgs, Ty, TyCtxt, TypeVisitableExt, TypingEnv,
};
use rustc_span::{BytePos, DesugaringKind, ExpnKind, FileName, SourceFile, Span, SyntaxContext};
use rustc_structures::CrateType;

pub(super) struct Recorder<'tcx> {
    pub(super) tcx: TyCtxt<'tcx>,
    pub(super) unit: Unit,
    syms: FxHashMap<String, ir::Sym>,
    files: FxHashMap<BytePos, ir::Sym>,
    expns: FxHashMap<SyntaxContext, ir::Expn>,
    defs: FxHashMap<DefId, ir::Def>,
    paths: FxHashMap<DefId, String>,
    tys: FxHashMap<Ty<'tcx>, ir::Ty>,
    /// Enums of other crates, which may have no unit of their own.
    pub(super) foreign_enums: Vec<DefId>,
    /// Whether the compiler evaluates the constants of the current body even if nothing uses it.
    pub(super) always_compiled: bool,
    pub(super) build_options: FxHashMap<(DefId, GenericArgs<'tcx>), bool>,
    pub(super) vary_arguments: FxHashSet<DefId>,
    /// The items whose parameters are still to be recorded.
    pub(super) with_generics: Vec<DefId>,
}

pub(super) fn mutability(m: ty::Mutability) -> ir::Mutability {
    match m {
        ty::Mutability::Not => ir::Mutability::Not,
        ty::Mutability::Mut => ir::Mutability::Mut,
    }
}

impl<'tcx> Recorder<'tcx> {
    pub(super) fn new(tcx: TyCtxt<'tcx>) -> Self {
        let mut recorder = Recorder {
            tcx,
            unit: Unit::default(),
            syms: FxHashMap::default(),
            files: FxHashMap::default(),
            expns: FxHashMap::default(),
            defs: FxHashMap::default(),
            paths: FxHashMap::default(),
            tys: FxHashMap::default(),
            foreign_enums: Vec::new(),
            always_compiled: false,
            build_options: FxHashMap::default(),
            vary_arguments: FxHashSet::default(),
            with_generics: Vec::new(),
        };
        recorder.sym("");
        recorder.unit.expns.push(Box::default());
        recorder.expns.insert(SyntaxContext::root(), ir::Expn(0));
        recorder
    }

    pub(super) fn sym(&mut self, text: &str) -> ir::Sym {
        if let Some(&sym) = self.syms.get(text) {
            return sym;
        }
        let sym = ir::Sym(self.unit.syms.len() as u32);
        self.unit.syms.push(text.to_string());
        self.syms.insert(text.to_string(), sym);
        sym
    }

    pub(super) fn span(&mut self, span: Span) -> ir::Span {
        if span.is_dummy() {
            return ir::Span::default();
        }
        let expn = self.expn(span);
        let span = span.source_callsite();
        let file = self.tcx.sess.source_map().lookup_source_file(span.lo());
        let name = match self.files.get(&file.start_pos) {
            Some(&name) => name,
            None => {
                let name = self.sym(&name_of(&file));
                self.files.insert(file.start_pos, name);
                name
            }
        };
        let lo = file.original_relative_byte_pos(span.lo()).0;
        let end = span.hi().min(file.end_position());
        ir::Span {
            file: name,
            lo,
            hi: file.original_relative_byte_pos(end).0.max(lo),
            expn,
        }
    }

    fn expn(&mut self, span: Span) -> ir::Expn {
        let ctxt = span.ctxt();
        if let Some(&expn) = self.expns.get(&ctxt) {
            return expn;
        }
        let (mut names, mut at) = (Vec::new(), span);
        while at.from_expansion() {
            let data = at.ctxt().outer_expn_data();
            names.extend(match data.kind {
                ExpnKind::Macro(_, name) => Some(self.sym(name.as_str())),
                ExpnKind::Desugaring(DesugaringKind::QuestionMark) => Some(self.sym("?")),
                ExpnKind::Desugaring(DesugaringKind::ForLoop) => Some(self.sym("for")),
                ExpnKind::Desugaring(DesugaringKind::WhileLoop) => Some(self.sym("while")),
                ExpnKind::Desugaring(DesugaringKind::Await) => Some(self.sym("await")),
                _ => None,
            });
            at = data.call_site;
        }
        let names = names.into_boxed_slice();
        let known = self.unit.expns.iter().position(|it| *it == names);
        let expn = ir::Expn(known.unwrap_or(self.unit.expns.len()) as u32);
        if known.is_none() {
            self.unit.expns.push(names);
        }
        self.expns.insert(ctxt, expn);
        expn
    }

    pub(super) fn def(&mut self, id: DefId) -> ir::Def {
        if let Some(&def) = self.defs.get(&id) {
            return def;
        }
        let tcx = self.tcx;
        let kind = tcx.def_kind(id);
        let path = self.path(id);
        let name = tcx.opt_item_name(id);
        let info = ir::DefInfo {
            hash: u128::from_le_bytes(tcx.def_path_hash(id).0.to_le_bytes()),
            kind: match kind {
                DefKind::Fn => ir::DefKind::Fn,
                DefKind::AssocFn => ir::DefKind::Method,
                DefKind::Closure => ir::DefKind::Closure,
                DefKind::Const | DefKind::AssocConst => ir::DefKind::Const,
                DefKind::Static { .. } => ir::DefKind::Static,
                DefKind::AnonConst => ir::DefKind::InlineConst,
                DefKind::Ctor(..) => ir::DefKind::Ctor,
                DefKind::Struct => ir::DefKind::Struct,
                DefKind::Enum => ir::DefKind::Enum,
                DefKind::Union => ir::DefKind::Union,
                DefKind::Trait => ir::DefKind::Trait,
                DefKind::Impl { .. } => ir::DefKind::Impl,
                _ => ir::DefKind::Other,
            },
            krate: self.sym(tcx.crate_name(id.krate).as_str()),
            name: self.sym(name.as_ref().map_or("", |name| name.as_str())),
            path: self.sym(&path),
            // The unit that defines the item says where it is.
            span: match id.is_local() {
                true => self.span(tcx.def_ident_span(id).unwrap_or_else(|| tcx.def_span(id))),
                false => ir::Span::default(),
            },
            flags: self.def_flags(id, kind),
        };
        let (def, info_kind) = (ir::Def(self.unit.defs.len() as u32), info.kind);
        self.unit.defs.push(info);
        self.defs.insert(id, def);
        if kind == DefKind::Enum && !id.is_local() {
            self.foreign_enums.push(id);
        }
        if info_kind != ir::DefKind::Other || (kind == DefKind::AssocTy && id.is_local()) {
            self.with_generics.push(id);
        }
        def
    }

    pub(super) fn generics(&mut self, id: DefId) {
        let tcx = self.tcx;
        let root = tcx.typeck_root_def_id(id);
        if tcx.def_kind(root) == DefKind::AnonConst {
            return;
        }
        let identity = ty::GenericArgs::identity_for_item(tcx, root);
        let params = self.args(identity).into_iter().filter_map(|it| match it {
            ir::Arg::Ty(ty) => match self.unit.tys[ty.0 as usize].kind {
                ir::TyKind::Param(name) => Some(name),
                _ => None,
            },
            ir::Arg::ConstParam(name) => Some(name),
            _ => None,
        });
        let params: Box<[ir::Sym]> = params.collect();
        let parent = tcx.assoc_parent(root).map(|it| it.0).filter(|_| root == id);
        if params.is_empty() && parent.is_none() {
            return;
        }
        let mut bounds = Vec::new();
        if root == id && !params.is_empty() {
            let is_trait = tcx.def_kind(id) == DefKind::Trait;
            let items = is_trait.then(|| tcx.associated_items(id).in_definition_order());
            let of_items = (items.into_iter().flatten().filter(|it| it.is_type()))
                .flat_map(|it| tcx.item_self_bounds(it.def_id).skip_binder().iter());
            let own = tcx.param_env(id).caller_bounds().all_clauses(tcx);
            for clause in own.iter().chain(of_items) {
                let Some(bound) = clause.as_trait_clause() else {
                    continue;
                };
                let of = tcx.instantiate_bound_regions_with_erased(bound).trait_ref;
                if !tcx.is_sizedness_trait(of.def_id) {
                    let args = tcx.erase_and_anonymize_regions(of.args);
                    bounds.push((self.def(of.def_id), self.args(args)));
                }
            }
        }
        let generics = ir::Generics {
            def: self.def(id),
            parent: parent.map(|it| self.def(it)),
            params,
            bounds: bounds.into_boxed_slice(),
        };
        self.unit.generics.push(generics);
    }

    fn def_flags(&self, id: DefId, kind: DefKind) -> DefFlags {
        let tcx = self.tcx;
        let mut flags = DefFlags::default().with(DefFlags::FOREIGN, tcx.is_foreign_item(id));
        let root = tcx.typeck_root_def_id(id);
        let imp = match kind {
            DefKind::Impl { .. } => Some(id),
            _ => tcx.impl_of_assoc(root),
        };
        flags = flags.with(
            DefFlags::DERIVED,
            imp.is_some_and(|imp| tcx.is_automatically_derived(imp)),
        );
        if let Some(local) = id.as_local() {
            let hir_id = tcx.local_def_id_to_hir_id(local);
            let span = tcx.def_span(id).source_callsite();
            let is_included = crate::unused_pub::included(tcx, hir_id, span);
            flags = flags
                .with(DefFlags::INCLUDED, is_included)
                .with(DefFlags::PUBLIC, self.is_public(local, kind));
        }
        match kind {
            DefKind::Fn | DefKind::AssocFn => {
                let sig = tcx.fn_sig(id).skip_binder();
                let attrs = tcx.codegen_fn_attrs(id);
                let is_entry = tcx.entry_fn(()).is_some_and(|(entry, _)| entry == id);
                flags
                    .with(DefFlags::UNSAFE, sig.safety().is_unsafe())
                    .with(DefFlags::EXTERN_ABI, !sig.abi().is_rustic_abi())
                    .with(
                        DefFlags::NO_DYN,
                        tcx.trait_of_assoc(id).is_some() && tcx.generics_require_sized_self(id),
                    )
                    .with(
                        DefFlags::EXPORTED,
                        attrs.contains_extern_indicator() || is_entry,
                    )
                    .with(
                        DefFlags::COLD,
                        attrs.flags.contains(CodegenFnAttrFlags::COLD),
                    )
                    .with(DefFlags::INLINE_ALWAYS, attrs.inline.always())
                    .with(
                        DefFlags::TRACK_CALLER,
                        attrs.flags.contains(CodegenFnAttrFlags::TRACK_CALLER),
                    )
                    .with(DefFlags::TARGET_FEATURE, !attrs.target_features.is_empty())
            }
            DefKind::Static { mutability, .. } => flags
                .with(DefFlags::MUTABLE_STATIC, mutability.is_mut())
                .with(DefFlags::THREAD_LOCAL, tcx.is_thread_local_static(id))
                .with(
                    DefFlags::EXPORTED,
                    tcx.codegen_fn_attrs(id).contains_extern_indicator(),
                ),
            DefKind::Trait => flags.with(DefFlags::NO_DYN, !tcx.is_dyn_compatible(id)),
            DefKind::Impl { of_trait: true } => flags.with(
                DefFlags::UNSAFE,
                tcx.impl_trait_header(id).safety.is_unsafe(),
            ),
            _ => flags,
        }
    }

    fn is_public(&self, id: LocalDefId, kind: DefKind) -> bool {
        let tcx = self.tcx;
        let is_library = |it: &CrateType| matches!(it, CrateType::Rlib | CrateType::Dylib);
        tcx.crate_types().iter().any(is_library)
            && tcx.effective_visibilities(()).is_reachable(id)
            && match kind {
                DefKind::Struct | DefKind::Union => {
                    tcx.adt_def(id).all_fields().any(|it| it.vis.is_public())
                }
                DefKind::Enum | DefKind::Fn | DefKind::AssocFn | DefKind::Static { .. } => true,
                _ => false,
            }
    }

    pub(super) fn path(&mut self, id: DefId) -> String {
        if let Some(path) = self.paths.get(&id) {
            return path.clone();
        }
        let tcx = self.tcx;
        let path = match (tcx.def_kind(id), tcx.opt_parent(id)) {
            (_, None) => tcx.crate_name(id.krate).to_string(),
            (DefKind::Impl { .. }, _) => {
                let self_ty = tcx.type_of(id).instantiate_identity().skip_normalization();
                let self_ty = self.type_path(self_ty);
                match tcx.impl_opt_trait_ref(id) {
                    Some(of) => format!("<{self_ty} as {}>", self.path(of.skip_binder().def_id)),
                    None => self_ty,
                }
            }
            (DefKind::ForeignMod | DefKind::Ctor(..), Some(parent)) => self.path(parent),
            (kind, Some(parent)) => match (self.path(parent), tcx.opt_item_name(id)) {
                (parent, Some(name)) => format!("{parent}::{name}"),
                (parent, None) if kind == DefKind::Closure => format!("{parent}::{{closure}}"),
                (parent, None) => format!("{parent}::{{const}}"),
            },
        };
        self.paths.insert(id, path.clone());
        path
    }

    fn type_path(&mut self, ty: Ty<'tcx>) -> String {
        match *ty.kind() {
            ty::Adt(adt, _) => self.path(adt.did()),
            ty::Foreign(id) => self.path(id),
            ty::Ref(_, to, _) => format!("&{}", self.type_path(to)),
            ty::Slice(_) => "slice".to_string(),
            ty::Array(..) => "array".to_string(),
            ty::RawPtr(..) => "ptr".to_string(),
            ty::Tuple(_) => "tuple".to_string(),
            ty::Dynamic(bounds, _) => match bounds.principal_def_id() {
                Some(id) => format!("dyn {}", self.path(id)),
                None => "dyn".to_string(),
            },
            ty::Bool | ty::Char | ty::Int(_) | ty::Uint(_) | ty::Float(_) | ty::Str => {
                ty.to_string()
            }
            _ => "_".to_string(),
        }
    }

    /// A type as an item declares it, with its regions and aliases.
    pub(super) fn declared_ty(&mut self, owner: DefId, ty: Ty<'tcx>) -> ir::Ty {
        let env = TypingEnv::post_analysis(self.tcx, owner);
        let normal = (self.tcx).try_normalize_erasing_regions(env, ty::Unnormalized::new_wip(ty));
        self.ty(normal.unwrap_or_else(|_| self.tcx.erase_and_anonymize_regions(ty)))
    }

    pub(super) fn ty(&mut self, ty: Ty<'tcx>) -> ir::Ty {
        if let Some(&known) = self.tys.get(&ty) {
            return known;
        }
        let tcx = self.tcx;
        let bits = |width: Option<u64>| width.unwrap_or(0) as u8;
        let kind = match *ty.kind() {
            ty::Pat(base, _) => return self.ty(base),
            ty::Bool => ir::TyKind::Bool,
            ty::Char => ir::TyKind::Char,
            ty::Int(int) => ir::TyKind::Int(ir::Sign::Signed, bits(int.bit_width())),
            ty::Uint(int) => ir::TyKind::Int(ir::Sign::Unsigned, bits(int.bit_width())),
            ty::Float(float) => ir::TyKind::Float(float.bit_width() as u8),
            ty::Str => ir::TyKind::Str,
            ty::Never => ir::TyKind::Never,
            ty::Ref(_, to, m) => ir::TyKind::Ref(mutability(m), self.ty(to)),
            ty::RawPtr(to, m) => ir::TyKind::Ptr(mutability(m), self.ty(to)),
            ty::Adt(adt, args) => ir::TyKind::Adt(self.def(adt.did()), self.args(args)),
            ty::Tuple(items) => ir::TyKind::Tuple(items.iter().map(|it| self.ty(it)).collect()),
            ty::Array(item, len) => ir::TyKind::Array(self.ty(item), len.try_to_target_usize(tcx)),
            ty::Slice(item) => ir::TyKind::Slice(self.ty(item)),
            ty::FnDef(id, args) => {
                let args = tcx.instantiate_bound_regions_with_erased(args);
                ir::TyKind::FnDef(self.def(id), self.args(args))
            }
            ty::FnPtr(sig, _) => {
                let sig = tcx.instantiate_bound_regions_with_erased(sig);
                let inputs = sig.inputs().iter().map(|&it| self.ty(it)).collect();
                ir::TyKind::FnPtr(inputs, self.ty(sig.output()))
            }
            ty::Closure(id, args) | ty::Coroutine(id, args) | ty::CoroutineClosure(id, args) => {
                let captures = match *ty.kind() {
                    ty::Closure(..) => args.as_closure().upvar_tys(),
                    ty::Coroutine(..) => args.as_coroutine().upvar_tys(),
                    _ => args.as_coroutine_closure().upvar_tys(),
                };
                let captures = captures.iter().map(|it| self.ty(it)).collect();
                let around = tcx.generics_of(tcx.typeck_root_def_id(id));
                let args = self.args(args.truncate_to(tcx, around));
                ir::TyKind::Closure(self.def(id), captures, args)
            }
            ty::Dynamic(bounds, _) => {
                ir::TyKind::Dyn(bounds.principal_def_id().map(|id| self.def(id)))
            }
            // Two `impl Trait` parameters of a function can be written the same.
            ty::Param(param) if param.name.as_str().starts_with("impl ") => {
                ir::TyKind::Param(self.sym(&format!("{}#{}", param.name, param.index)))
            }
            ty::Param(param) => ir::TyKind::Param(self.sym(param.name.as_str())),
            ty::Alias(_, alias) => match alias.kind.try_to_projection() {
                Some(id) => ir::TyKind::Alias(self.def(id), self.args(alias.args)),
                None => ir::TyKind::Other,
            },
            ty::Foreign(id) => ir::TyKind::Foreign(self.def(id)),
            _ => ir::TyKind::Other,
        };
        let flags = if ty.has_non_region_param() || ty.has_aliases() {
            TyFlags::GENERIC
        } else {
            let env = TypingEnv::fully_monomorphized();
            TyFlags::default()
                .with(TyFlags::NEEDS_DROP, ty.needs_drop(tcx, env))
                .with(TyFlags::COPY, tcx.type_is_copy_modulo_regions(env, ty))
                .with(TyFlags::FREEZE, ty.is_freeze(tcx, env))
        };
        let known = ir::Ty(self.unit.tys.len() as u32);
        self.unit.tys.push(ir::TyInfo { kind, flags });
        self.tys.insert(ty, known);
        known
    }

    /// Without the regions.
    pub(super) fn args(&mut self, args: GenericArgs<'tcx>) -> Box<[ir::Arg]> {
        let arg = |arg: ty::GenericArg<'tcx>| match arg.kind() {
            ty::GenericArgKind::Lifetime(_) => None,
            ty::GenericArgKind::Type(ty) => Some(ir::Arg::Ty(self.ty(ty))),
            ty::GenericArgKind::Const(value) => Some(match value.kind() {
                ty::ConstKind::Param(param) => ir::Arg::ConstParam(self.sym(param.name.as_str())),
                _ => match value.try_to_leaf() {
                    Some(leaf) => ir::Arg::Const(leaf.to_bits_unchecked()),
                    None => ir::Arg::Unknown,
                },
            }),
        };
        args.iter().filter_map(arg).collect()
    }

    pub(super) fn adt(&mut self, id: DefId) {
        let tcx = self.tcx;
        let adt = tcx.adt_def(id);
        let discrs: Vec<u128> = match adt.is_enum() {
            true => adt.discriminants(tcx).map(|(_, it)| it.val).collect(),
            false => vec![0],
        };
        let at = |this: &mut Self, item: DefId| match item.is_local() {
            true => this.span(tcx.def_ident_span(item).unwrap_or_default()),
            false => ir::Span::default(),
        };
        let mut variants = Vec::new();
        for (variant, discr) in adt.variants().iter().zip(discrs) {
            let field = |field: &ty::FieldDef| ir::Field {
                name: self.sym(field.name.as_str()),
                span: match tcx.def_ident_span(field.did) {
                    Some(span) if id.is_local() => self.span(span),
                    _ => ir::Span::default(),
                },
                ty: {
                    let ty = tcx.type_of(field.did).instantiate_identity();
                    self.declared_ty(id, ty.skip_normalization())
                },
            };
            variants.push(ir::Variant {
                fields: variant.fields.iter().map(field).collect(),
                name: self.sym(variant.name.as_str()),
                span: at(self, variant.def_id),
                discr,
            });
        }
        let repr = adt.repr();
        let ty = tcx.type_of(id).instantiate_identity().skip_normalization();
        // A bound that cannot hold makes a type that has no layout.
        let is_plain = !ty.has_non_region_param() && tcx.explicit_clauses_of(id).clauses.is_empty();
        let size = (id.is_local() && is_plain).then(|| {
            let ty = tcx.erase_and_anonymize_regions(ty);
            let layout = tcx.layout_of(TypingEnv::fully_monomorphized().as_query_input(ty));
            layout.ok().map(|layout| layout.size.bytes())
        });
        let adt = ir::Adt {
            def: self.def(id),
            repr: Repr::default()
                .with(Repr::C, repr.c())
                .with(Repr::PACKED, repr.packed())
                .with(Repr::TRANSPARENT, repr.transparent())
                .with(Repr::INT, repr.int.is_some())
                .with(Repr::SIMD, repr.simd()),
            variants: variants.into_boxed_slice(),
            drop: tcx.adt_destructor(id).map(|drop| self.def(drop.did)),
            size: size.flatten(),
        };
        self.unit.adts.push(adt);
    }
}

/// `#[path = "../a.rs"]` leaves `..` in a file's name. After a link, it has to stay.
pub(super) fn name_of(file: &SourceFile) -> String {
    let FileName::Real(real) = &file.name else {
        return String::new();
    };
    let Some(path) = real.local_path() else {
        return String::new();
    };
    let mut plain = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir if plain.file_name().is_some() => drop(plain.pop()),
            part => plain.push(part),
        }
    }
    let is_same = plain == path || plain.canonicalize().ok() == path.canonicalize().ok();
    let name = if is_same { &plain } else { path };
    name.to_string_lossy().into_owned()
}
