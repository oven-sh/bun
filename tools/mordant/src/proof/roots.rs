//! Finds the functions that a crate has to verify, and rejects what cannot be verified.
//!
//! Other members of the workspace can call a public function with a `requires` or write a public
//! field of a type with an invariant. They are checked in the same way.

use std::collections::HashSet;
use std::{iter, ptr};

use mordant_prove::ir::Keyword;
use rustc_abi::ExternAbi;
use rustc_attr_ir::{InlineAttr, find_attr};
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{DefId, LocalDefId};
use rustc_infer::infer::TyCtxtInferExt;
use rustc_middle::mir::visit::{NonMutatingUseContext, PlaceContext, Visitor};
use rustc_middle::mir::{
    Body, Const, ConstOperand, Local, LocalDecl, Location, Operand, Place, ProjectionElem, Rvalue,
    TerminatorKind,
};
use rustc_middle::ty::{self, GenericArg, Instance, Ty, TyCtxt, TypeVisitableExt, TypingEnv};
use rustc_span::{Span, sym};
use rustc_trait_selection::infer::InferCtxtExt;

use super::lower::origin;
use super::{limited, record, visit_type};

pub(super) fn roots(tcx: TyCtxt<'_>) -> Vec<Instance<'_>> {
    for item in tcx.hir_crate_items(()).definitions() {
        limited(tcx, item.to_def_id(), || check_item(tcx, item));
    }
    if let Some((main, _)) = tcx.entry_fn(())
        && requires(tcx, main)
    {
        refuse(tcx, tcx.def_span(main), "`main` can't have a `requires`");
    }
    let bodies = || tcx.hir_body_owners().map(LocalDefId::to_def_id);
    let owners = || bodies().filter(|&it| tcx.def_kind(it) != DefKind::GlobalAsm);
    let clauses: HashSet<DefId> = (owners().filter(|&it| runs(tcx, it)))
        .flat_map(|it| markers(tcx, it).filter_map(|it| it.1))
        .collect();
    let in_normal_build = |def| {
        let mut around = iter::successors(Some(def), |&it| tcx.opt_parent(it));
        origin::in_normal_build(tcx, def) && !around.any(|it| clauses.contains(&it))
    };
    let is_root = |&def: &DefId| limited(tcx, def, || is_root(tcx, def, in_normal_build(def)));
    let roots = owners().filter(is_root);
    roots.map(|it| Instance::mono(tcx, it)).collect()
}

/// The trusted functions. Nothing in their bodies is verified, not even their calls.
pub(super) fn trusted(tcx: TyCtxt<'_>) -> impl Iterator<Item = DefId> {
    let owners = tcx.hir_body_owners().map(LocalDefId::to_def_id);
    owners.filter(move |&it| runs(tcx, it) && markers(tcx, it).any(|it| it.0 == Keyword::Trusted))
}

fn runs(tcx: TyCtxt<'_>, def: DefId) -> bool {
    matches!(
        tcx.def_kind(def),
        DefKind::Fn | DefKind::AssocFn | DefKind::Closure
    )
}

fn is_root(tcx: TyCtxt<'_>, def: DefId, in_normal_build: bool) -> bool {
    let promoted = tcx.promoted_mir(def).iter();
    let constants = promoted.chain((!runs(tcx, def)).then(|| tcx.mir_for_ctfe(def)));
    if let Some(at) = constants
        .filter_map(|it| first_obligation(tcx, def, it, Calls::Count))
        .next()
    {
        let why = "`prove` can't check a `requires` or an invariant inside a constant yet";
        refuse(tcx, at, why);
    }
    if !runs(tcx, def) {
        return false;
    }
    if !tcx.is_closure_like(def) && is_changed_after_attributes(tcx, def) {
        let why = "a macro changed this after a `mordant` attribute was expanded. Put it above";
        refuse(tcx, tcx.def_span(def), why);
    }
    let has = |keyword| markers(tcx, def).any(|it| it.0 == keyword);
    // A bare `trusted` waives what its calls require. If it touches a type with an invariant, its
    // signature still has to be checked, because it could lend out a field.
    let is_waiver = in_normal_build
        && has(Keyword::Trusted)
        && !has(Keyword::Requires)
        && !has(Keyword::Ensures);
    let calls = if is_waiver { Calls::Skip } else { Calls::Count };
    let first_obligation = first_obligation(tcx, def, tcx.optimized_mir(def), calls);
    let has_clauses = !is_waiver && markers(tcx, def).next().is_some();
    let why = if tcx.is_closure_like(def) {
        // The prover evaluates a proof-only closure where it is called.
        if !in_normal_build || first_obligation.is_none() && !has_clauses {
            return false;
        }
        "`prove` can't check a `requires` or an invariant inside a closure yet"
    } else if origin::is_invariant(tcx, def) || first_obligation.is_none() && !has_clauses {
        return false;
    } else if tcx.generics_of(def).requires_monomorphization(tcx) {
        "`prove` doesn't support generic functions yet"
    } else if in_normal_build && has(Keyword::Requires) && is_called_from_outside(tcx, def) {
        "`requires` isn't allowed on what is exported to C, part of a trait, or `pub` in a crate without `publish = false`, because those callers aren't checked"
    } else if !in_normal_build && has(Keyword::Trusted) && has(Keyword::Ensures) {
        "a lemma can't be `trusted`"
    } else if !in_normal_build && has(Keyword::Trusted) && may_share_state_between_threads(tcx, def)
    {
        "another thread may change the state of this type, because it is generic, `Send` or `Sync`"
    } else {
        return true;
    };
    refuse(
        tcx,
        first_obligation.unwrap_or_else(|| tcx.def_span(def)),
        why,
    );
    false
}

fn is_changed_after_attributes(tcx: TyCtxt<'_>, def: DefId) -> bool {
    let defined = tcx.expn_that_defined(def);
    let last = iter::successors(Some(defined), |it| Some(it.expn_data().parent));
    let last: Vec<_> = (last.take_while(|&it| origin::is_attribute(tcx, it))).collect();
    let blocks = tcx.optimized_mir(def).basic_blocks.iter();
    blocks.map(|it| it.terminator()).any(|it| {
        origin::keyword(tcx, it).is_some()
            && !last.contains(&it.source_info.span.ctxt().outer_expn())
    })
}

fn may_share_state_between_threads(tcx: TyCtxt<'_>, def: DefId) -> bool {
    let env = TypingEnv::post_analysis(tcx, def);
    let (context, params) = tcx.infer_ctxt().build_with_typing_env(env);
    let body = tcx.optimized_mir(def);
    let mut taken = body
        .args_iter()
        .map(|it| body.local_decls[it].ty.peel_refs());
    taken.any(|of| {
        let mut traits = [sym::Send, sym::Sync]
            .into_iter()
            .filter_map(|it| tcx.get_diagnostic_item(it));
        !of.is_freeze(tcx, env)
            && (of.has_param()
                || traits.any(|it| context.type_implements_trait(it, [of], params).may_apply()))
    })
}

pub(super) fn refuse(tcx: TyCtxt<'_>, at: Span, why: &'static str) {
    tcx.dcx().span_err(at, why);
}

/// The clauses in a body, each with its closure.
pub(super) fn markers(
    tcx: TyCtxt<'_>,
    def: DefId,
) -> impl Iterator<Item = (Keyword, Option<DefId>)> {
    let blocks = tcx.optimized_mir(def).basic_blocks.iter();
    blocks.filter_map(move |block| {
        let TerminatorKind::Call { func, .. } = &block.terminator().kind else {
            return None;
        };
        let (_, args) = func.const_fn_def()?;
        let closure = args.types().find_map(|it| match *it.kind() {
            ty::Closure(closure, _) => Some(closure),
            _ => None,
        });
        Some((origin::keyword(tcx, block.terminator())?, closure))
    })
}

pub(super) fn requires(tcx: TyCtxt<'_>, def: DefId) -> bool {
    matches!(tcx.def_kind(def), DefKind::Fn | DefKind::AssocFn)
        && (def.is_local() || record::has_attributes(tcx, def.krate))
        && tcx.is_mir_available(def)
        && markers(tcx, def).any(|it| it.0 == Keyword::Requires)
}

/// Effective visibility misses a type that leaves through an associated type of a private one.
fn is_public(tcx: TyCtxt<'_>, def: DefId) -> bool {
    tcx.visibility(def).is_public()
        || (tcx.effective_visibilities(())).is_reachable(def.expect_local())
}

/// The functions with a `requires` that other crates can call.
fn exported_requires(tcx: TyCtxt<'_>) -> impl Iterator<Item = DefId> {
    let owners = tcx.hir_body_owners().map(LocalDefId::to_def_id);
    owners.filter(move |&it| {
        requires(tcx, it) && origin::in_normal_build(tcx, it) && is_public(tcx, it)
    })
}

/// The items that code in other crates has to name to create an obligation.
pub(super) fn exported_obligations(tcx: TyCtxt<'_>) -> impl Iterator<Item = DefId> {
    let items = tcx.hir_crate_items(()).definitions();
    let types = (items.map(LocalDefId::to_def_id))
        .filter(move |&it| public_parts(tcx, it).next().is_some());
    exported_requires(tcx).chain(types)
}

/// The fields and constructors of a type with an invariant that other crates can use.
pub(super) fn public_parts(tcx: TyCtxt<'_>, def: DefId) -> impl Iterator<Item = DefId> {
    let has_invariant = matches!(tcx.def_kind(def), DefKind::Struct | DefKind::Enum)
        && origin::invariants(tcx, def).next().is_some();
    let parts = has_invariant
        .then(|| tcx.adt_def(def))
        .into_iter()
        .flat_map(|adt| {
            let constructors = (adt.variants().iter()).filter_map(move |it| {
                // `S {}` needs neither a constructor nor a field.
                let is_named = adt.is_enum() || it.fields.is_empty();
                is_named.then_some(it.def_id).or(it.ctor_def_id())
            });
            constructors.chain(adt.all_fields().map(|it| it.did))
        });
    parts.filter(move |&it| tcx.visibility(it).is_public() || it.is_local() && is_public(tcx, it))
}

fn is_called_from_outside(tcx: TyCtxt<'_>, def: DefId) -> bool {
    is_public(tcx, def) && !record::is_unpublished()
        || tcx.codegen_fn_attrs(def).contains_extern_indicator()
        || tcx.fn_sig(def).skip_binder().abi() != ExternAbi::Rust
        || tcx.trait_impl_of_assoc(def).is_some()
        || tcx.trait_of_assoc(def).is_some()
}

fn is_marker(tcx: TyCtxt<'_>, of: DefId) -> bool {
    let mut items = tcx.associated_items(of).in_definition_order();
    items.all(|it| !it.is_fn() || it.defaultness(tcx).has_value())
}

fn check_item(tcx: TyCtxt<'_>, item: LocalDefId) {
    let def = item.to_def_id();
    match tcx.def_kind(def) {
        DefKind::Struct | DefKind::Enum if origin::invariants(tcx, def).next().is_some() => {
            if let Some(part) = public_parts(tcx, def).next()
                && (!record::is_unpublished()
                    || tcx.generics_of(def).requires_monomorphization(tcx)
                    || super::lower::reaches_cell(tcx, tcx.type_of(def).skip_binder()))
            {
                let why = "other crates can write this and break the invariant. Make it private. If the type isn't generic and has no cell, `publish = false` also works";
                refuse(tcx, tcx.def_span(part), why);
            }
            if super::lower::may_contain_cell_or_mut_ref(tcx, tcx.type_of(def).skip_binder()) {
                let why = "`prove` doesn't support invariants on types that may contain a cell or a `&mut` yet";
                refuse(tcx, tcx.def_span(def), why);
            }
        }
        DefKind::Impl { .. } if !origin::in_normal_build(tcx, def) => {
            let of = tcx.type_of(def).skip_binder().ty_adt_def();
            if of.is_none_or(|it| origin::in_normal_build(tcx, it.did())) {
                let why = "this isn't allowed in a `#[cfg(proof)]` module, because it could change what ordinary code means";
                refuse(tcx, tcx.def_span(def), why);
            }
        }
        DefKind::Impl { of_trait: true } if tcx.impl_trait_header(def).safety.is_unsafe() => {
            if !tcx.trait_is_auto(tcx.impl_trait_id(def))
                && !origin::is_from_std(tcx, tcx.def_span(def))
                && let of = tcx.type_of(def).skip_binder()
                && super::lower::contains_invariant(tcx, of)
                // A trait without required methods is a claim about the fields too.
                && (is_marker(tcx, tcx.impl_trait_id(def))
                    || (of.ty_adt_def())
                        .is_none_or(|it| origin::invariants(tcx, it.did()).next().is_some()))
            {
                let why =
                    "this `unsafe impl` may let safe code create a value that breaks an invariant";
                refuse(tcx, tcx.def_span(def), why);
            }
        }
        DefKind::Fn | DefKind::AssocFn
            if find_attr!(tcx, item, Inline(InlineAttr::Force { .. }, _)) =>
        {
            let why = "forced inlining would hide this function from `prove`";
            refuse(tcx, tcx.def_span(def), why);
        }
        // A private one can define an exported `macro_rules!`, which inherits its access.
        DefKind::Macro(_)
            if !tcx.hir_expect_item(item).expect_macro().1.macro_rules
                || find_attr!(tcx, item, RustcMacroTransparency(_)) =>
        {
            let why = "this kind of macro can let other crates reach private items";
            refuse(tcx, tcx.def_span(def), why);
        }
        _ => {}
    }
}

/// The function or constant that the operand names, with trait items resolved.
fn named<'tcx>(
    tcx: TyCtxt<'tcx>,
    within: DefId,
    it: &ConstOperand<'tcx>,
) -> Option<Instance<'tcx>> {
    let (def, args) = match (it.const_, *it.const_.ty().kind()) {
        (Const::Unevaluated(it, _), _) => (it.def, it.args),
        (_, ty::FnDef(def, args)) => (def, args.no_bound_vars()?),
        _ => return None,
    };
    Instance::try_resolve(tcx, TypingEnv::post_analysis(tcx, within), def, args).ok()?
}

/// Whether the item passes a type parameter on to reflection, which exposes private fields.
fn reflects(tcx: TyCtxt<'_>, def: DefId, seen: &mut HashSet<DefId>) -> bool {
    struct Operands<'tcx>(Vec<ConstOperand<'tcx>>);
    impl<'tcx> Visitor<'tcx> for Operands<'tcx> {
        fn visit_const_operand(&mut self, it: &ConstOperand<'tcx>, _: Location) {
            self.0.push(*it);
        }
    }
    if origin::is_std(tcx, def) {
        return (tcx.lookup_stability(def)).is_some_and(|it| it.feature == sym::type_info);
    }
    if !seen.insert(def) || runs(tcx, def) && !tcx.is_mir_available(def) {
        return false;
    }
    let body = tcx.instance_mir(ty::InstanceKind::Item(def));
    let mut operands = Operands(Vec::new());
    operands.visit_body(body);
    let named = operands.0.iter().filter_map(|it| named(tcx, def, it));
    let passed = named.filter(|it| it.args.types().any(|it| matches!(it.kind(), ty::Param(_))));
    let closures = (body.local_decls.iter()).filter_map(|it| match *it.ty.kind() {
        ty::Closure(it, _) => Some(it),
        _ => None,
    });
    (passed.map(|it| it.def_id()).chain(closures)).any(|it| reflects(tcx, it, seen))
}

/// The first place where the body refers to a function with a `requires`, or builds or may change a
/// value that has an invariant.
fn first_obligation<'tcx>(
    tcx: TyCtxt<'tcx>,
    owner: DefId,
    body: &Body<'tcx>,
    calls: Calls,
) -> Option<Span> {
    let mut obligations = ObligationFinder {
        tcx,
        body,
        env: TypingEnv::post_analysis(tcx, owner),
        calls,
        first: None,
    };
    obligations.visit_body(body);
    obligations.first
}

/// Whether calling a function with `requires` is an obligation.
#[derive(Clone, Copy)]
enum Calls {
    Count,
    Skip,
}

struct ObligationFinder<'a, 'tcx> {
    tcx: TyCtxt<'tcx>,
    body: &'a Body<'tcx>,
    env: TypingEnv<'tcx>,
    calls: Calls,
    first: Option<Span>,
}

impl<'tcx> ObligationFinder<'_, 'tcx> {
    fn has_invariant(&self, ty: Ty<'tcx>) -> bool {
        ty.ty_adt_def().map(|it| it.did()).is_some_and(|it| {
            it.krate == self.body.source.def_id().krate
                && origin::invariants(self.tcx, it).next().is_some()
                || public_parts(self.tcx, it).next().is_some()
        })
    }

    fn mentions_invariant(&self, ty: Ty<'tcx>) -> bool {
        let mut parts = ty.walk().filter_map(|it| it.as_type());
        parts.any(|it| self.has_invariant(it) || self.is_zero_sized_with_invariant(it))
    }

    /// MIR builds a zero-sized value without naming its fields.
    fn is_zero_sized_with_invariant(&self, ty: Ty<'tcx>) -> bool {
        visit_type();
        let (tcx, env) = (self.tcx, self.body.typing_env(self.tcx));
        let (mut seen, mut left) = (HashSet::new(), vec![ty]);
        while let Some(next) = left.pop() {
            if !seen.insert(next)
                || next.has_escaping_bound_vars()
                || !(tcx.layout_of(env.as_query_input(next))).is_ok_and(|it| it.is_zst())
            {
                continue;
            }
            match *next.kind() {
                ty::Adt(..) if self.has_invariant(next) => return true,
                ty::Adt(adt, args) => {
                    for field in adt.all_fields() {
                        match tcx.try_normalize_erasing_regions(env, field.ty(tcx, args)) {
                            Ok(field) => left.push(field),
                            Err(_) => return true,
                        }
                    }
                }
                ty::Tuple(parts) => left.extend(parts),
                ty::Array(item, _) => left.push(item),
                _ => {}
            }
        }
        false
    }

    fn has_caller_obligation(&self, def: DefId) -> bool {
        let result = || self.tcx.fn_sig(def).skip_binder().skip_binder().output();
        requires(self.tcx, def)
            || matches!(self.tcx.def_kind(def), DefKind::Ctor(..)) && self.has_invariant(result())
    }

    fn refuse_as_value(&self, parts: impl Iterator<Item = GenericArg<'tcx>>, at: Span) {
        let mut parts = parts.filter_map(|it| it.as_type());
        if parts.any(|it| matches!(*it.kind(), ty::FnDef(it, _) if self.has_caller_obligation(it)))
        {
            let why = "this has a `requires` or builds a type with an invariant, so it can only be called directly";
            refuse(self.tcx, at, why);
        }
    }

    fn record(&mut self, at: Location) {
        self.first.get_or_insert(self.body.source_info(at).span);
    }
}

impl<'tcx> Visitor<'tcx> for ObligationFinder<'_, 'tcx> {
    fn visit_const_operand(&mut self, constant: &ConstOperand<'tcx>, at: Location) {
        let (tcx, ty) = (self.tcx, constant.const_.ty());
        let here = self.body.stmt_at(at).right();
        let is_callee = here.is_some_and(|it| {
            matches!(&it.kind, TerminatorKind::Call { func: Operand::Constant(it), .. }
                if ptr::eq(&**it, constant))
        });
        self.refuse_as_value(ty.walk().skip(usize::from(is_callee)), constant.span);
        if let Some(item) = named(tcx, self.body.source.def_id(), constant)
            && (item.args.types().filter_map(|it| it.ty_adt_def()))
                .any(|it| origin::invariants(tcx, it.did()).next().is_some())
            && reflects(tcx, item.def_id(), &mut HashSet::new())
        {
            let why = "this exposes the fields of a type with an invariant through reflection";
            refuse(tcx, constant.span, why);
        }
        let ty::FnDef(def, _) = *ty.kind() else {
            if self.mentions_invariant(ty) {
                self.record(at);
            }
            return;
        };
        if self.has_caller_obligation(def) {
            match self.calls {
                Calls::Skip if requires(tcx, def) => {}
                Calls::Count | Calls::Skip => self.record(at),
            }
        } else if origin::keyword_of_marker(tcx, def).is_some()
            && origin::keyword_of_call(tcx, def, self.body.source_info(at).span).is_none()
        {
            refuse(
                tcx,
                constant.span,
                "don't call this directly. Use the attribute",
            );
        }
    }

    /// MIR has no assignment for a zero-sized value, so the types of locals are checked.
    fn visit_local_decl(&mut self, _: Local, local: &LocalDecl<'tcx>) {
        self.refuse_as_value(local.ty.walk(), local.source_info.span);
    }

    fn visit_rvalue(&mut self, value: &Rvalue<'tcx>, at: Location) {
        if !matches!(value, Rvalue::Use(..) | Rvalue::CopyForDeref(..))
            && self.has_invariant(value.ty(self.body, self.tcx))
        {
            self.record(at);
        }
        self.super_rvalue(value, at);
    }

    fn visit_place(&mut self, place: &Place<'tcx>, how: PlaceContext, at: Location) {
        // MIR copies a `Box` or a `&mut` out of its field before it writes through it.
        let takes = matches!(
            how,
            PlaceContext::NonMutatingUse(NonMutatingUseContext::Copy | NonMutatingUseContext::Move)
        );
        for (base, step) in place.iter_projections() {
            if let ProjectionElem::Field(_, field) = step
                && base.ty(self.body, self.tcx).ty.is_union()
                && !how.is_place_assignment()
                && super::lower::contains_invariant(self.tcx, field)
            {
                self.record(at);
            }
            if let ProjectionElem::Field(_, field) = step
                && self.has_invariant(base.ty(self.body, self.tcx).ty)
                && (how.is_mutating_use()
                    || takes && !self.tcx.type_is_copy_modulo_regions(self.env, field))
            {
                self.record(at);
            }
        }
    }
}
