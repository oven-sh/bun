//! Lowers the MIR of the instances that the roots reach to the prover's IR. What the IR cannot
//! express is marked unsupported, and the prover rejects each execution path that reaches it.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;

use mordant_prove::ir::{self, FnId, FnKind, SpanId, TyId};
use rustc_abi::Size;
use rustc_const_eval::interpret::MemPlaceMeta;
use rustc_hir::def::DefKind;
use rustc_hir::def_id::DefId;
use rustc_middle::mir::interpret::AllocId;
use rustc_middle::ty::print::{
    with_no_trimmed_paths, with_no_visible_paths, with_resolve_crate_name,
};
use rustc_middle::ty::{self, FnSig, Instance, InstanceKind, ShimKind, Ty, TyCtxt, TypingEnv};
use rustc_span::Span;

use super::record;
use super::rejection::{Rejection, refuse};

mod body;
mod clauses;
mod constants;
mod models;
mod opaque;
pub(super) mod origin;
mod simplify;
mod types;

pub(crate) use types::{
    contains_invariant, is_too_large, may_contain_cell_or_mut_ref, reaches_cell,
};

/// Functions that are more calls away from a root are lowered without a body.
const MAX_CALL_DEPTH: usize = 24;
/// Polymorphic recursion can create an unbounded number of instances.
const MAX_FUNCTIONS: usize = 200_000;

pub(crate) struct Lowered {
    pub(crate) program: ir::Program,
    /// The given roots, then each other function with clauses that is local or a generic instance,
    /// because no other crate verifies those.
    pub(crate) roots: Vec<FnId>,
    pub(crate) spans: Vec<Span>,
    /// The definition of each function.
    pub(crate) definitions: Vec<DefId>,
}

pub(crate) fn program<'tcx>(tcx: TyCtxt<'tcx>, roots: &[Instance<'tcx>]) -> Lowered {
    let mut lowering = Lowering {
        tcx,
        models: models::load(tcx),
        types: Vec::new(),
        type_ids: HashMap::new(),
        roots: Vec::new(),
        found: Vec::new(),
        fn_ids: HashMap::new(),
        clauses: HashSet::new(),
        spans: Vec::new(),
        span_ids: HashMap::new(),
        shared: HashMap::new(),
        depth: 0,
    };
    lowering.roots = roots.iter().map(|&it| lowering.function_id(it)).collect();
    let mut fns = Vec::new();
    while let Some(&(instance, depth)) = lowering.found.get(fns.len()) {
        lowering.depth = depth + 1;
        if fns.len() == MAX_FUNCTIONS {
            refuse(
                tcx,
                tcx.def_span(instance.def_id()),
                Rejection::TooManyFunctions,
            )
            .raise_fatal();
        }
        let lower = || lowering.function(instance, fns.len());
        fns.push(super::limited(tcx, instance.def_id(), lower));
    }
    let pointer_bits = tcx.data_layout.pointer_size().bits() as u32;
    let types = lowering.types.into_iter().flatten().collect();
    Lowered {
        program: ir::Program {
            types,
            fns,
            pointer_bits,
        },
        roots: lowering.roots,
        spans: lowering.spans,
        definitions: lowering.found.iter().map(|it| it.0.def_id()).collect(),
    }
}

struct Lowering<'tcx> {
    tcx: TyCtxt<'tcx>,
    models: HashMap<DefId, Rc<models::Model>>,
    /// `None` while the type is being lowered.
    types: Vec<Option<ir::Type>>,
    type_ids: HashMap<Ty<'tcx>, TyId>,
    roots: Vec<FnId>,
    /// Each instance with its call depth from a root.
    found: Vec<(Instance<'tcx>, usize)>,
    fn_ids: HashMap<Instance<'tcx>, FnId>,
    /// The closures that are clauses or arguments of the ghost crate's functions.
    clauses: HashSet<DefId>,
    spans: Vec<Span>,
    span_ids: HashMap<Span, SpanId>,
    /// The values in constants, by address.
    shared: HashMap<(AllocId, Size, Ty<'tcx>, MemPlaceMeta), Arc<ir::Const>>,
    /// The call depth of the callees of the function that is being lowered.
    depth: usize,
}

fn env<'tcx>() -> TypingEnv<'tcx> {
    TypingEnv::fully_monomorphized()
}

pub(super) fn path(tcx: TyCtxt<'_>, def: DefId) -> String {
    with_resolve_crate_name!(with_no_visible_paths!(with_no_trimmed_paths!(
        tcx.def_path_str(def)
    )))
}

impl<'tcx> Lowering<'tcx> {
    fn span(&mut self, span: Span) -> SpanId {
        *self.span_ids.entry(span).or_insert_with(|| {
            self.spans.push(span);
            (self.spans.len() - 1) as SpanId
        })
    }

    fn function_id(&mut self, instance: Instance<'tcx>) -> FnId {
        let instance = self.tcx.erase_and_anonymize_regions(instance);
        if let Some(&id) = self.fn_ids.get(&instance) {
            return id;
        }
        let id = match self.model_of(instance) {
            Some(model) => self.function_id(model),
            None => {
                self.found.push((instance, self.depth));
                self.found.len() - 1
            }
        };
        self.fn_ids.insert(instance, id);
        id
    }

    fn is_in_clause(&self, def: DefId) -> bool {
        let mut around = std::iter::successors(Some(def), |&it| self.tcx.opt_parent(it));
        around.any(|it| self.clauses.contains(&it))
    }

    fn self_type(&self, instance: Instance<'tcx>) -> Option<Ty<'tcx>> {
        let (tcx, def) = (self.tcx, instance.def_id());
        if let Some(of) = tcx.impl_of_assoc(def) {
            let own = tcx.type_of(of);
            return Some(tcx.instantiate_and_normalize_erasing_regions(instance.args, env(), own));
        }
        tcx.trait_of_assoc(def).map(|_| instance.args.type_at(0))
    }

    fn self_path(&self, instance: Instance<'tcx>) -> Option<String> {
        let own = self.self_type(instance)?;
        Some(match *own.kind() {
            ty::Adt(adt, _) => path(self.tcx, adt.did()),
            _ => own.to_string(),
        })
    }

    /// The kind of function, and whether rustc has a body for it.
    fn kind(&self, instance: Instance<'tcx>) -> (FnKind, bool) {
        let tcx = self.tcx;
        match instance.def {
            InstanceKind::Item(def) if tcx.is_coroutine(def) => (FnKind::Other, false),
            InstanceKind::Item(def) if tcx.is_closure_like(def) => (FnKind::Closure, true),
            InstanceKind::Item(def)
                if !tcx.is_foreign_item(def) && tcx.is_mir_available(def)
                    || matches!(tcx.def_kind(def), DefKind::Ctor(..)) =>
            {
                (FnKind::Item, true)
            }
            InstanceKind::Intrinsic(_) | InstanceKind::LlvmIntrinsic(_) => {
                (FnKind::Intrinsic, false)
            }
            InstanceKind::Shim(ShimKind::DropGlue(..)) => (FnKind::DropGlue, true),
            InstanceKind::Shim(
                ShimKind::Clone(..) | ShimKind::ClosureOnce { .. } | ShimKind::FnPtr(..),
            ) => (FnKind::Other, true),
            _ => (FnKind::Other, false),
        }
    }

    fn signature(&self, instance: Instance<'tcx>) -> Option<FnSig<'tcx>> {
        let (tcx, def) = (self.tcx, instance.def_id());
        if tcx.is_closure_like(def) || matches!(instance.def, InstanceKind::Shim(_)) {
            return None;
        }
        let declared = tcx.fn_sig(def).instantiate(tcx, instance.args);
        Some(tcx.normalize_erasing_late_bound_regions(env(), declared.skip_norm_wip()))
    }

    fn function(&mut self, instance: Instance<'tcx>, id: FnId) -> ir::Function {
        let (tcx, def) = (self.tcx, instance.def_id());
        let (kind, has_body) = self.kind(instance);
        let is_closure = tcx.is_closure_like(def);
        let signature = self.signature(instance);
        let of_impl = tcx.impl_of_assoc(def);
        let of_trait =
            of_impl.and_then(|it| Some(tcx.impl_opt_trait_ref(it)?.skip_binder().def_id));
        let item = tcx.opt_item_name(def).map(|it| it.to_string());
        let item = item.unwrap_or_default();
        let is_model = origin::is_model(tcx, def.krate);
        let mut function = ir::Function {
            name: format!("{item}_{id}"),
            path: path(tcx, def),
            item,
            self_path: self.self_path(instance).filter(|_| !is_closure),
            trait_path: tcx.trait_of_assoc(def).or(of_trait).map(|it| path(tcx, it)),
            args: self.type_ids(instance.args.types().filter(|_| !is_closure)),
            krate: tcx.crate_name(def.krate).to_string(),
            is_std: is_model || origin::is_plain_std(tcx, def, instance.args),
            is_local: def.is_local(),
            is_unsafe: signature.is_some_and(|it| it.safety().is_unsafe()),
            is_derived: origin::is_derived(tcx, def),
            is_recorded_leaf: record::is_leaf(tcx, def),
            in_normal_build: origin::in_normal_build(tcx, def) && !self.is_in_clause(def),
            kind,
            at: self.span(tcx.def_span(def)),
            params: 0,
            locals: Vec::new(),
            blocks: None,
            clauses: Vec::new(),
        };
        let head = signature.map_or(std::slice::from_ref(&tcx.types.unit), |it| {
            it.inputs_and_output
        });
        function.locals = head.iter().map(|&it| (self.type_id(it), None)).collect();
        function.locals.rotate_right(1);
        function.params = head.len() - 1;
        let panics = origin::is_std(tcx, def) && signature.is_some_and(|it| it.output().is_never());
        if has_body
            && !panics
            && (kind == FnKind::DropGlue || !origin::has_no_lowered_body(tcx, def, &function.path))
            && self.depth <= MAX_CALL_DEPTH
            && !instance.args.types().any(types::is_too_large)
        {
            self.body(instance, id, &mut function);
        }
        function
    }
}
