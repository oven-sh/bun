//! Finds what lets generic code build or change a value with an invariant without naming a field.

use std::collections::HashSet;
use std::mem;
use std::num::NonZero;

use mordant_prove::ir::Keyword;
use rustc_attr_ir::LangItem;
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{DefId, LOCAL_CRATE};
use rustc_middle::mir::interpret::{AllocId, GlobalAlloc};
use rustc_middle::mono::{CollectionMode, MonoItem};
use rustc_middle::ty::{
    self, CallerBoundsIterator, ClauseKind, GenericArg, ImplPolarity, Instance, InstanceKind,
    IsRigid, TraitRef, Ty, TyCtxt, TypeVisitableExt, TypingEnv, Unnormalized,
};
use rustc_span::Span;

use super::lower::{contains_invariant, is_too_large, origin};
use super::rejection::{Rejection, refuse};
use super::{limited, roots, visit_type};

/// Which types the impls of a trait may let `unsafe` code build or change.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Claim {
    AllNamed,
    Associated,
}

/// An `unsafe impl` is a claim about the types that it names. A generic one also makes the impls of
/// its bounds such claims.
pub(super) fn check_unsafe_impls(tcx: TyCtxt<'_>) {
    let is_claim = |&it: &DefId| {
        tcx.trait_def(it).safety.is_unsafe() && !(tcx.trait_is_auto(it) && origin::is_std(tcx, it))
    };
    let traits = tcx.all_traits_including_private().filter(is_claim);
    let mut left: Vec<_> = traits.map(|it| (it, Claim::AllNamed)).collect();
    let (mut seen, exported) = (HashSet::new(), exported(tcx));
    while let Some(next @ (of, claim)) = left.pop() {
        if !seen.insert(next) {
            continue;
        }
        for it in tcx.all_impls(of) {
            if tcx.impl_polarity(it) == ImplPolarity::Positive
                && origin::in_normal_build(tcx, it)
                && !origin::is_std(tcx, it)
                && !origin::is_from_std(tcx, tcx.def_span(it))
            {
                limited(tcx, it, || check_impl(tcx, it, claim, &exported, &mut left));
            }
        }
    }
}

fn check_impl(
    tcx: TyCtxt<'_>,
    def: DefId,
    claim: Claim,
    exported: &HashSet<DefId>,
    relied_on: &mut Vec<(DefId, Claim)>,
) {
    let env = TypingEnv::post_analysis(tcx, def);
    let items = || tcx.associated_items(def).in_definition_order();
    let header = tcx.impl_trait_ref(def).skip_binder();
    let mut named: Vec<_> = header.args.iter().collect();
    for bound in env.param_env.caller_bounds().all_clauses(tcx).iter() {
        let (of, equal_to) = match bound.kind().skip_binder() {
            ClauseKind::Trait(it) => (it.trait_ref, None),
            ClauseKind::Projection(it) => (it.projection_term.trait_ref(tcx), Some(it.term.into())),
            _ => continue,
        };
        let in_bound: Vec<_> = of.args.iter().chain(equal_to).collect();
        let claim = claim_of_bound(tcx, of.def_id, &in_bound, exported);
        relied_on.extend(claim.map(|it| (of.def_id, it)));
        named.extend(in_bound);
    }
    named.retain(|_| claim == Claim::AllNamed);
    let associated = items().filter(|it| it.is_type());
    named.extend(associated.map(|it| GenericArg::from(tcx.type_of(it.def_id).skip_binder())));
    named.extend(associated_types(tcx, env, header, relied_on));
    let normalized = |it| tcx.try_normalize_erasing_regions(env, Unnormalized::new_wip(it));
    let named: Vec<_> = named
        .iter()
        .map(|&it| normalized(it).unwrap_or(it))
        .collect();
    // A `dyn` stands for each type that has its trait.
    for it in parts(named.iter().copied()) {
        if let ty::Dynamic(bounds, ..) = it.kind()
            && let Some(of) = bounds.principal()
        {
            let args: Vec<_> = of.skip_binder().args.iter().collect();
            let claim = claim_of_bound(tcx, of.def_id(), &args, exported);
            relied_on.extend(claim.map(|it| (of.def_id(), it)));
        }
    }
    let methods = items().filter(|it| it.is_fn());
    let mut markers = methods.flat_map(|it| roots::markers(tcx, it.def_id));
    if parts(named.into_iter()).any(|it| contains_invariant(tcx, env, it))
        && !markers.any(|it| it.0 == Keyword::Trusted)
    {
        let why = match tcx.impl_trait_header(def).safety.is_unsafe() {
            true => Rejection::UnsafeImpl,
            false => Rejection::ImplBehindUnsafeImpl,
        };
        refuse(tcx, tcx.def_span(def), why);
    }
}

/// Those of the trait, of its supertraits and bounds, and so on.
fn associated_types<'tcx>(
    tcx: TyCtxt<'tcx>,
    env: TypingEnv<'tcx>,
    of: TraitRef<'tcx>,
    relied_on: &mut Vec<(DefId, Claim)>,
) -> Vec<GenericArg<'tcx>> {
    let (mut seen, mut left, mut found) = (HashSet::new(), vec![of], Vec::new());
    while let Some(next @ TraitRef { def_id, args, .. }) = left.pop() {
        visit_type();
        if args.types().any(is_too_large) {
            return args.iter().collect();
        }
        if !seen.insert(next) {
            continue;
        }
        let bounds = tcx.clauses_of(def_id).instantiate(tcx, args);
        let mut bounds: Vec<_> = bounds.into_iter().map(|it| it.0).collect();
        let items = tcx.associated_items(def_id).in_definition_order();
        for it in items.filter(|it| it.is_type()).map(|it| it.def_id) {
            if tcx.generics_of(it).is_own_empty() {
                found.push(Ty::new_projection_from_args(tcx, IsRigid::No, it, args).into());
                bounds.extend(tcx.item_bounds(it).iter_instantiated(tcx, args));
            } else {
                let bounds = tcx.item_bounds(it).skip_binder().iter();
                let traits = bounds.filter_map(|it| Some(it.as_trait_clause()?.def_id()));
                relied_on.extend(traits.chain([def_id]).map(|it| (it, Claim::Associated)));
            }
        }
        for bound in bounds
            .iter()
            .filter_map(|it| it.skip_norm_wip().as_trait_clause())
        {
            let bound = tcx.instantiate_bound_regions_with_erased(bound).trait_ref;
            let bound = tcx.try_normalize_erasing_regions(env, Unnormalized::new_wip(bound));
            // What depends on a parameter is checked with the impls of its bounds.
            left.extend(
                bound
                    .into_iter()
                    .filter(|it| !matches!(it.self_ty().kind(), ty::Alias(..))),
            );
        }
    }
    found
}

fn parts<'tcx>(of: impl Iterator<Item = GenericArg<'tcx>>) -> impl Iterator<Item = Ty<'tcx>> {
    of.flat_map(|it| it.walk()).filter_map(|it| it.as_type())
}

/// The items that any crate can name.
fn exported(tcx: TyCtxt<'_>) -> HashSet<DefId> {
    let crates = tcx.crates(()).iter().chain([&LOCAL_CRATE]);
    let mut left: Vec<_> = crates.map(|it| it.as_def_id()).collect();
    let mut found = HashSet::new();
    while let Some(next) = left.pop() {
        if found.insert(next) && tcx.def_kind(next) == DefKind::Mod {
            let children = match next.as_local() {
                Some(it) => tcx.module_children_local(it),
                None => tcx.module_children(next),
            };
            let public = children.iter().filter(|it| it.vis.is_public());
            left.extend(public.filter_map(|it| it.res.opt_def_id()));
        }
    }
    found
}

/// A bound that any crate can meet says nothing about the fields of a type.
fn claim_of_bound<'tcx>(
    tcx: TyCtxt<'tcx>,
    of: DefId,
    args: &[GenericArg<'tcx>],
    exported: &HashSet<DefId>,
) -> Option<Claim> {
    let items = || tcx.associated_items(of).in_definition_order();
    let required = items().filter(|it| it.is_fn() && !it.defaultness(tcx).has_value());
    let signatures = required.map(|it| tcx.fn_sig(it.def_id).skip_binder().skip_binder());
    let in_signatures = signatures
        .flat_map(|it| it.inputs_and_output)
        .map(Into::into);
    let constants = items().filter(|it| {
        tcx.def_kind(it.def_id).is_assoc()
            && !it.is_fn()
            && !it.is_type()
            && !it.defaultness(tcx).has_value()
    });
    let of_constants = constants.map(|it| tcx.type_of(it.def_id).skip_binder().into());
    let types = parts(
        args.iter()
            .copied()
            .chain(in_signatures)
            .chain(of_constants),
    );
    let bounds = (items().filter(|it| it.is_type()))
        .flat_map(|it| tcx.item_bounds(it.def_id).skip_binder().iter())
        .filter_map(|it| Some(it.as_trait_clause()?.def_id()));
    let mut named = (types.filter_map(|it| Some(it.ty_adt_def()?.did())))
        .chain(bounds)
        .chain([of]);
    match named.all(|it| exported.contains(&it)) {
        true => (items().any(|it| it.is_type())).then_some(Claim::Associated),
        false => Some(Claim::AllNamed),
    }
}

/// Reflection runs in constants and starts from a `TypeId`. This evaluates the constants of each
/// function that a build instantiates, and looks at the types that got one.
pub(super) fn check_reflection(tcx: TyCtxt<'_>) {
    if tcx.dcx().has_errors().is_some() {
        return;
    }
    let mut instances = Instances {
        tcx,
        seen: HashSet::new(),
        next_allocation: 1,
    };
    limited(tcx, LOCAL_CRATE.as_def_id(), || {
        instances.visit(Vec::new(), None)
    });
    for def in tcx.hir_body_owners().map(|it| it.to_def_id()) {
        if roots::runs(tcx, def)
            && !(tcx.generics_of(tcx.typeck_root_def_id(def))).requires_monomorphization(tcx)
            && origin::in_normal_build(tcx, def)
        {
            let root = match *tcx.type_of(def).skip_binder().kind() {
                ty::Closure(_, args) | ty::Coroutine(_, args) | ty::CoroutineClosure(_, args) => {
                    Instance::new_raw(def, tcx.erase_and_anonymize_regions(args))
                }
                _ => Instance::mono(tcx, def),
            };
            limited(tcx, def, || {
                let used = instances.used_by(root);
                instances.visit(Vec::new(), Some(tcx.def_span(def)));
                used.for_each(|(it, at)| instances.visit(vec![it], Some(at)));
            });
        }
    }
}

struct Instances<'tcx> {
    tcx: TyCtxt<'tcx>,
    seen: HashSet<Instance<'tcx>>,
    next_allocation: u64,
}

impl<'tcx> Instances<'tcx> {
    /// Also evaluates the constants of the function.
    fn used_by(
        &self,
        it: Instance<'tcx>,
    ) -> impl Iterator<Item = (Instance<'tcx>, Span)> + use<'tcx> {
        let used = (self.tcx).items_of_instance((it, CollectionMode::UsedItems));
        (used.into_iter().flat_map(|it| it.0)).filter_map(|it| match it.node {
            MonoItem::Fn(function) => Some((function, it.span)),
            MonoItem::Static(_) | MonoItem::GlobalAsm(_) => None,
        })
    }

    fn is_skipped(&self, it: Instance<'tcx>) -> bool {
        let (tcx, def) = (self.tcx, it.def_id());
        let of = (tcx.inherent_impl_of_assoc(def))
            .and_then(|it| tcx.type_of(it).skip_binder().ty_adt_def());
        // What isn't generic is checked with its crate.
        it.args.non_erasable_generics().next().is_none()
            || it.has_param()
            || !matches!(it.def, InstanceKind::Item(_) | InstanceKind::Shim(_))
            || !origin::in_normal_build(tcx, def)
            // At run time, `TypeId::of` gives a number.
            || of.is_some_and(|it| tcx.is_lang_item(it.did(), LangItem::TypeId))
    }

    fn visit(&mut self, mut left: Vec<Instance<'tcx>>, at: Option<Span>) {
        let tcx = self.tcx;
        loop {
            while let Some(next) = left.pop() {
                if self.seen.insert(next) && !self.is_skipped(next) {
                    visit_type();
                    left.extend(self.used_by(next).map(|it| it.0));
                }
            }
            let end = tcx.reserve_alloc_id().0.get();
            let new = mem::replace(&mut self.next_allocation, end + 1)..end;
            if new.is_empty() {
                return;
            }
            let new = new.filter_map(NonZero::new).map(AllocId);
            for it in new.filter_map(|it| tcx.try_get_global_alloc(it)) {
                match it {
                    GlobalAlloc::TypeId { ty } => {
                        if let Some(of) = ty.ty_adt_def().map(|it| it.did())
                            && origin::invariants(tcx, of).next().is_some()
                        {
                            match at {
                                Some(at) => refuse(tcx, at, Rejection::Reflection),
                                None => refuse(tcx, tcx.def_span(of), Rejection::Reflected),
                            };
                        }
                    }
                    GlobalAlloc::Function { instance } => left.push(instance),
                    // This allocates the methods.
                    GlobalAlloc::VTable(of, to) => {
                        let erased = |it| tcx.instantiate_bound_regions_with_erased(it);
                        let _ = tcx.vtable_allocation((of, to.principal().map(erased)));
                    }
                    GlobalAlloc::Static(_) | GlobalAlloc::Memory(_) => {}
                }
            }
        }
    }
}
