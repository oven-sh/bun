//! Infers type arguments for type parameters from a source type and a target type that mentions
//! them.
//!
//! Follows TypeScript 7.1's `internal/checker/inference.go` function by function. A name in
//! `backticks` at the top of a function's doc comment is its name there. Not ported: what the
//! language service blocks, and the arity a spread argument implies for `[...T, ...U]`.

use super::creation_order::Recurrence;
use super::*;
use crate::bind::{Decl, ScopeKind};
use crate::check::relate::{OnStack, RelationSide};
use crate::check::services::SignatureKind;
use crate::util::SharedSort;
use smallvec::{SmallVec, smallvec};

#[path = "infer_traces.rs"]
mod traces;
pub(super) use traces::COMMITS;
#[path = "infer_repeats.rs"]
mod repeats;
use repeats::FoundCandidate;
pub(super) use repeats::KnownInferences;

/// The members of a union or an intersection during iteration.
pub(super) type Parts = SmallVec<[TypeId; 8]>;

/// The members of a union or intersection that `inferFromMatchingTypes` hasn't matched. Borrowed
/// from the type until one is matched.
type Unmatched<'a> = std::borrow::Cow<'a, [TypeId]>;

/// From this many pairs on, `Inference::visited` is searched through `Inference::visited_index`.
const VISITED_INDEX_FROM: usize = 16;

/// The types that `isTypeRelatedTo` can't tell from another type by their flags.
const MAY_SIMPLIFY: u32 =
    tf::UNION_OR_INTERSECTION | tf::INDEXED_ACCESS | tf::CONDITIONAL | tf::SUBSTITUTION;

/// `ExpandingFlags`, by the estimate of `is_at_least_as_new`.
const SOURCE_EXPANDS: u8 = 1;
const TARGET_EXPANDS: u8 = 2;
const BOTH_EXPAND: u8 = SOURCE_EXPANDS | TARGET_EXPANDS;
/// `ExpandingFlagsSource`, by `is_last_newer_for_certain`.
const SOURCE_EXPANDS_FOR_CERTAIN: u8 = 4;

/// How many pairs of types one `inferTypes` enters at and below the places where both sides count as expanding.
const MOST_PAIRS_PAST_CUT: u16 = 64;

/// `InferenceKey`
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
struct InferenceKey {
    source: TypeId,
    target: TypeId,
    priority: u32,
    contravariant: bool,
    bivariant: bool,
}

// InferencePriority. The lower the better.
pub(super) const PRIORITY_NAKED: u32 = 1;
const PRIORITY_SPECULATIVE_TUPLE: u32 = 1 << 1;
const PRIORITY_SUBSTITUTE_SOURCE: u32 = 1 << 2;
pub(super) const PRIORITY_HOMOMORPHIC: u32 = 1 << 3;
/// The same, from an incomplete source.
pub(super) const PRIORITY_PARTIAL_HOMOMORPHIC: u32 = 1 << 4;
pub(super) const PRIORITY_MAPPED_CONSTRAINT: u32 = 1 << 5;
const PRIORITY_CONTRAVARIANT_CONDITIONAL: u32 = 1 << 6;
pub(super) const PRIORITY_RETURN: u32 = 1 << 7;
const PRIORITY_LITERAL_KEYOF: u32 = 1 << 8;
/// A type parameter's constraint isn't considered.
pub(super) const PRIORITY_NO_CONSTRAINTS: u32 = 1 << 9;
/// As under strictFunctionTypes, regardless of the options.
pub(super) const PRIORITY_ALWAYS_STRICT: u32 = 1 << 10;
const PRIORITY_MAX: i32 = 1 << 11;
const PRIORITY_CIRCULARITY: i32 = -1;
/// Candidates found there are alternatives, not attempts at one answer.
const PRIORITY_IMPLIES_COMBINATION: u32 =
    PRIORITY_RETURN | PRIORITY_MAPPED_CONSTRAINT | PRIORITY_LITERAL_KEYOF;

/// `InferenceInfo`
#[derive(Clone, Default)]
pub(super) struct Candidate {
    pub covariant: SmallVec<[TypeId; 4]>,
    pub contravariant: SmallVec<[TypeId; 4]>,
    /// Candidates of a worse priority are dropped.
    pub priority: u32,
    /// Every inference so far was to the parameter itself, not to something that contains it.
    pub top_level: bool,
    pub fixed: Option<TypeId>,
    /// `...args: T`: the number of arguments for it.
    pub implied_arity: Option<usize>,
    /// `inferredType`: the result of `getInferredType`, cached until something it depends on
    /// changes (`clearCachedInferences`). While that's in progress, it's the type before the
    /// parameter's constraint is applied.
    inferred: std::cell::Cell<Option<TypeId>>,
}

/// `InferenceContext` and `InferenceState` in one.
#[derive(Clone)]
pub(super) struct Inference {
    pub(super) params: SmallVec<[TypeId; 4]>,
    pub(super) candidates: SmallVec<[Candidate; 2]>,
    /// The signature the parameters belong to, used to find their occurrences in its return type.
    pub(super) sig: Option<SigId>,
    contra: bool,
    bivariant: bool,
    priority: u32,
    /// The best priority anything was inferred at since it was last reset.
    inference_priority: i32,
    visited: SmallVec<[(InferenceKey, i32); 4]>,
    /// The index of each key in `visited`, once there are `VISITED_INDEX_FROM` of them.
    visited_index: FxHashMap<InferenceKey, u32>,
    /// Each type with its push number. See `is_at_least_as_new`.
    pub(super) source_stack: SmallVec<[(TypeId, u32); 8]>,
    pub(super) target_stack: SmallVec<[(TypeId, u32); 8]>,
    expanding: u8,
    /// See `MOST_PAIRS_PAST_CUT`.
    pairs_past_cut: u16,
    /// The walk has depended on earlier candidates, or on where it's cut off. See `KnownInferences`.
    is_unrepeatable: bool,
    /// The parameter type an inference started from.
    original_target: TypeId,
    /// `InferenceFlagsAnyDefault`: the call is in a JavaScript file, where a parameter without
    /// inferences is `any`.
    pub(super) any_default: bool,
    /// The mapper for the outer type parameters of the source signature. Its own type parameters
    /// that aren't clones aren't instantiated with it, so their constraints have to be instantiated
    /// through this.
    pub(super) source_outer_mapper: MapperId,
    /// Without a signature, for `infer`: the mapper for the outer type parameters of the
    /// conditional type. The constraints of the parameters may mention them.
    pub(super) conditional_outer_mapper: MapperId,
    /// `propagationType`
    propagated: Option<TypeId>,
    /// `returnMapper`, stored as the context whose `mapper` it is, so nothing is inferred until
    /// something is mapped. `None` is nil.
    pub(super) return_context: Option<Box<Inference>>,
    /// The clone that `createOuterReturnMapper` creates, once.
    pub(super) outer_return_context: Option<Box<Inference>>,
    /// `InferenceFlagsNoDefault`
    pub(super) no_default: bool,
    /// `InferenceFlagsSkippedGenericFunction`
    pub(super) skipped_generic_function: bool,
    /// `InferenceFlagsNoConstraintChecks`
    pub(super) no_constraint_checks: bool,
    /// `chooseOverload` has already tried the signature with the subtype relation.
    pub(super) is_second_pass: bool,
    /// `inferredTypeParameters`
    pub(super) inferred_type_params: Vec<TypeId>,
    /// `intraExpressionInferenceSites`
    pub(super) intra_expression_inference_sites: Vec<(FileId, ExprId, TypeId)>,
    /// The context's index in `Checker::inference_contexts`. Valid while it has sites.
    pub(super) level: usize,
    /// It's only the `InferenceState` of the context at `level`, which has the candidates. See `with_candidates`.
    is_state_only: bool,
    /// It infers the type arguments of a call (`inferTypeArguments`). See `note_member_type_asked`.
    pub(super) is_of_call: bool,
}

impl Inference {
    pub(super) fn for_params(params: &[TypeId], sig: Option<SigId>) -> Inference {
        let mut inference = Inference {
            params: SmallVec::from_slice(params),
            candidates: SmallVec::new(),
            sig,
            contra: false,
            bivariant: false,
            priority: 0,
            inference_priority: PRIORITY_MAX,
            visited: SmallVec::new(),
            visited_index: FxHashMap::default(),
            source_stack: SmallVec::new(),
            target_stack: SmallVec::new(),
            expanding: 0,
            pairs_past_cut: 0,
            is_unrepeatable: false,
            original_target: TypeId::NEVER,
            any_default: false,
            source_outer_mapper: MapperId::IDENTITY,
            conditional_outer_mapper: MapperId::IDENTITY,
            propagated: None,
            return_context: None,
            outer_return_context: None,
            no_default: false,
            skipped_generic_function: false,
            no_constraint_checks: false,
            is_second_pass: false,
            inferred_type_params: Vec::new(),
            intra_expression_inference_sites: Vec::new(),
            level: 0,
            is_state_only: false,
            is_of_call: false,
        };
        // Built in place, because a list of two candidates is 232 bytes.
        (inference.candidates).extend(params.iter().map(|_| Candidate {
            priority: PRIORITY_MAX as u32,
            top_level: true,
            ..Default::default()
        }));
        inference
    }

    /// FOR STACK: it isn't inlined, because a ring of generic functions recurses in `choose_overload`.
    #[inline(never)]
    pub(super) fn of_candidate(params: &[TypeId], sig: SigId) -> Box<Inference> {
        Box::new(Inference::for_params(params, Some(sig)))
    }

    /// Resets it to what `for_params(&[], None)` returns. Every field is listed, so adding a field
    /// without handling it here is a compile error.
    pub(super) fn reset_to_empty(&mut self) {
        let Inference {
            params,
            candidates,
            sig,
            contra,
            bivariant,
            priority,
            inference_priority,
            visited,
            visited_index,
            source_stack,
            target_stack,
            expanding,
            pairs_past_cut,
            is_unrepeatable,
            original_target,
            any_default,
            source_outer_mapper,
            conditional_outer_mapper,
            propagated,
            return_context,
            outer_return_context,
            no_default,
            skipped_generic_function,
            no_constraint_checks,
            is_second_pass,
            inferred_type_params,
            intra_expression_inference_sites,
            level,
            is_state_only,
            is_of_call,
        } = self;
        params.clear();
        candidates.clear();
        visited.clear();
        visited_index.clear();
        source_stack.clear();
        target_stack.clear();
        inferred_type_params.clear();
        intra_expression_inference_sites.clear();
        (*sig, *propagated, *return_context, *outer_return_context) = (None, None, None, None);
        (*contra, *bivariant) = (false, false);
        (*any_default, *no_default, *skipped_generic_function) = (false, false, false);
        (*no_constraint_checks, *is_state_only, *is_of_call) = (false, false, false);
        *is_second_pass = false;
        *level = 0;
        (*priority, *inference_priority) = (0, PRIORITY_MAX);
        (*expanding, *pairs_past_cut) = (0, 0);
        *is_unrepeatable = false;
        *original_target = TypeId::NEVER;
        (*source_outer_mapper, *conditional_outer_mapper) =
            (MapperId::IDENTITY, MapperId::IDENTITY);
    }

    #[inline]
    fn key(&self, source: TypeId, target: TypeId) -> InferenceKey {
        InferenceKey {
            source,
            target,
            priority: self.priority,
            contravariant: self.contra,
            bivariant: self.bivariant,
        }
    }

    /// True if a walk can't tell it from what `for_params` returns.
    pub(super) fn is_blank(&self) -> bool {
        !self.is_second_pass
            && self.candidates.iter().all(|c| {
                c.priority == PRIORITY_MAX as u32 && c.fixed.is_none() && c.implied_arity.is_none()
            })
    }

    /// `clearCachedInferences`
    pub(super) fn clear_cached_inferences(&self) {
        for c in self.candidates.iter() {
            c.inferred.set(None);
        }
    }

    /// `getInferenceInfoForType` for a type that isn't a distributed type parameter.
    #[inline]
    fn index_of(&self, ty: TypeId) -> Option<usize> {
        self.params.iter().position(|&p| p == ty)
    }
}

impl<'p, 's> Checker<'p, 's> {
    /// `getInferenceInfoForType`
    #[inline]
    fn inference_info_for_type(&self, n: &Inference, ty: TypeId) -> Option<usize> {
        n.index_of(ty).or_else(|| match *self.data(ty) {
            TypeData::Marker(Marker::Distributed(of)) => n.index_of(of),
            _ => None,
        })
    }

    /// Infers `params` from `source` to `target`. For `infer` in conditional types.
    pub fn infer_from_types(
        &mut self,
        params: &[TypeId],
        source: TypeId,
        target: TypeId,
        conditional_outer_mapper: MapperId,
    ) -> Vec<TypeId> {
        self.infer_from_types_comparing(
            params,
            source,
            target,
            conditional_outer_mapper,
            &mut |c, s, t| c.is_assignable(s, t),
        )
    }

    pub(super) fn infer_from_types_comparing(
        &mut self,
        params: &[TypeId],
        source: TypeId,
        target: TypeId,
        conditional_outer_mapper: MapperId,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> Vec<TypeId> {
        let mut inference = Inference::for_params(params, None);
        inference.conditional_outer_mapper = conditional_outer_mapper;
        self.infer(
            &mut inference,
            source,
            target,
            PRIORITY_NO_CONSTRAINTS | PRIORITY_ALWAYS_STRICT,
        );
        (0..params.len())
            .map(|i| self.get_inferred_type_comparing(&inference, i, false, compare))
            .collect()
    }

    /// `inferTypes`
    pub(super) fn infer(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
        priority: u32,
    ) {
        self.infer_ex(n, source, target, priority, false);
    }

    /// `inferTypes`. `contra` means `target` is in a contravariant position.
    fn infer_ex(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
        priority: u32,
        contra: bool,
    ) {
        n.priority = priority;
        n.inference_priority = PRIORITY_MAX;
        n.contra = contra;
        n.bivariant = false;
        n.visited.clear();
        if !n.visited_index.is_empty() {
            n.visited_index.clear();
        }
        n.source_stack.clear();
        n.target_stack.clear();
        (n.expanding, n.pairs_past_cut) = (0, 0);
        n.original_target = target;
        // Fast path: `n.priority` only grows during inference and a candidate with a worse priority than the existing inference is
        // discarded, so nothing can be recorded. Limited to `InferencePriorityReturnType`: at other priorities inference can still
        // clear `topLevel`.
        if priority & PRIORITY_RETURN != 0
            && n.candidates
                .iter()
                .all(|c| c.fixed.is_some() || c.priority < priority)
        {
            return;
        }
        self.infer_or_repeat(n, source, target);
    }

    /// `inferFromTypes`
    fn infer_types(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        if !self.could_contain_type_variables_inlined(target) || self.is_no_infer(target) {
            return;
        }
        let mut target_data = self.data(target);
        let stores_target_alias = self.stored_alias(target).is_some();
        // The wildcard is inferred for every type parameter in `target`.
        if source == TypeId::WILDCARD {
            cold_path();
            let saved = n.propagated.replace(source);
            self.infer_types(n, target, target);
            n.propagated = saved;
            return;
        }
        let (given_source, given_target) = (source, target);
        let (mut source, mut target) = (source, target);
        // The contextual return type may contain unresolved parts where the enclosing calls have no
        // inferences yet.
        if source == TypeId::UNRESOLVED && n.priority & PRIORITY_RETURN != 0 {
            return;
        }
        if self.is_stack_low() {
            return;
        }
        let mut source_data = self.data(source);
        let may_have_same_alias = stores_target_alias
            || self.stored_alias(source).is_some()
            || (self.type_node_of_data(source_data))
                .is_some_and(|node| self.type_node_of_data(target_data) == Some(node));
        // Two instantiations of one alias: infer between the type arguments only. Without type arguments there is nothing to infer.
        if may_have_same_alias && let Some((_, sources, ..)) = self.same_alias(source, target) {
            if !sources.is_empty() {
                self.invoke_once(n, source, target, Self::infer_from_alias_type_arguments);
            }
            return;
        }
        if source == target {
            match source_data {
                TypeData::Union(_) => {
                    for &t in self.parts(source) {
                        self.infer_types(n, t, t);
                    }
                    return;
                }
                TypeData::Intersection(parts) => {
                    for &t in parts.iter() {
                        self.infer_types(n, t, t);
                    }
                    return;
                }
                _ => {}
            }
        }
        match target_data {
            TypeData::Union(_) => {
                // `never` is a source like any other, not an empty union.
                let never = [source];
                let mut sources = Unmatched::Borrowed(match source.is_never() {
                    true => &never[..],
                    false => self.parts(source),
                });
                let fewer = self.without_idle_literals(source, self.parts(target));
                let mut targets =
                    Unmatched::Borrowed(fewer.as_deref().unwrap_or_else(|| self.parts(target)));
                // Identical members on both sides are matched, then those instantiated from the
                // same generic type or alias.
                self.infer_from_identical_or_base(n, &mut sources, &mut targets);
                self.infer_from_closely_matching(n, &mut sources, &mut targets);
                if targets.is_empty() {
                    return;
                }
                target = self.union(&targets);
                if sources.is_empty() {
                    // From `string` to `string | T`: `string` is a better inference for `T` than
                    // the constraint of `T`.
                    self.infer_with_priority(n, source, target, PRIORITY_NAKED);
                    return;
                }
                source = self.union(&sources);
            }
            TypeData::Intersection(target_parts)
                if !target_parts.iter().all(|&t| {
                    self.is_plain_object_type(t)
                        || self.is_mapped_type(t) && !self.is_generic_mapped_type(t)
                })
                // From `string[] & { extra: any }` to `string[] & T`: `{ extra: any }` for `T`. But
                // to `string[] & Iterable<T>` the `string[]` stays, and yields `string` for `T`.
                && !self.is_union(source) =>
            {
                let source_only = [source];
                let mut sources = Unmatched::Borrowed(match source_data {
                    TypeData::Intersection(parts) => &parts[..],
                    _ => &source_only[..],
                });
                let mut targets = Unmatched::Borrowed(&target_parts[..]);
                self.infer_from_identical(n, &mut sources, &mut targets);
                if sources.is_empty() || targets.is_empty() {
                    return;
                }
                source = self.intersection(&sources);
                target = self.intersection(&targets);
            }
            _ => {}
        }
        if target != given_target {
            // That may be all that's left of the union or intersection.
            if self.is_no_infer(target) {
                return;
            }
            target_data = self.data(target);
        }
        if source != given_source {
            source_data = self.data(source);
        }
        // A distributed type parameter stays as it is for `isTypeParameterAtTopLevel`.
        if matches!(
            target_data,
            TypeData::Substitution { .. } | TypeData::IndexedAccess { .. }
        ) {
            target = self.actual_type_variable(target);
            target_data = self.data(target);
        }
        if matches!(
            target_data,
            TypeData::TypeParam(..)
                | TypeData::ThisParam(_)
                | TypeData::Marker(_)
                | TypeData::IndexedAccess { .. }
        ) {
            if let Some(index) = self.inference_info_for_type(n, target) {
                // `ObjectFlagsNonInferrableType`: a type with omitted parts isn't a candidate.
                // Neither is `nonInferrableAnyType`. It lacks the flag, so a type that contains it
                // is still a candidate.
                if self.is_non_inferrable(source) || source == TypeId::NON_INFERRABLE_ANY {
                    return;
                }
                let candidate = n.propagated.unwrap_or(source);
                self.add_candidate(n, index, candidate, target);
                return;
            }
            // A simpler form may expose more type parameters.
            let simplified = self.simplified(target, false);
            if simplified != target {
                self.infer_types(n, source, simplified);
            } else if let TypeData::IndexedAccess { obj, index, .. } = *target_data {
                let index = self.simplified(index, false);
                if self.is_instantiable(index) {
                    let object = self.simplified(obj, false);
                    if let Some(distributed) =
                        self.distribute_index_over_object_type(object, index, false)
                        && distributed != target
                    {
                        self.infer_types(n, source, distributed);
                    }
                }
            }
        }
        // `source.AsTypeReference().node != nil && target.AsTypeReference().node != nil`
        let are_both_deferred =
            |c: &Self| c.types().deferred(source).is_some() && c.types().deferred(target).is_some();
        match (source_data, target_data) {
            // Two deferred references go through `invokeOnce`; otherwise inference might not
            // terminate.
            (TypeData::Ref { target: st, .. }, TypeData::Ref { target: tt, .. })
                if (st == tt || self.is_array(source) && self.is_array(target))
                    && !are_both_deferred(self) =>
            {
                self.invoke_once(n, source, target, Self::infer_from_reference_type_arguments);
            }
            (
                TypeData::Tuple {
                    flags: sf,
                    readonly: sr,
                    ..
                },
                TypeData::Tuple {
                    flags: tf,
                    readonly: tr,
                    ..
                },
            ) if sf == tf && sr == tr && !are_both_deferred(self) => {
                self.invoke_once(n, source, target, Self::infer_from_reference_type_arguments);
            }
            (TypeData::Keyof(s), TypeData::Keyof(t)) => {
                self.infer_from_contravariant_types(n, *s, *t)
            }
            (_, TypeData::Keyof(t))
                if source == TypeId::STRING
                    || self.is_boolean(source)
                    || !source.is_never() && self.is_every_type_unit(source) =>
            {
                let empty = self.empty_object_type_from_string_literal(source);
                let saved = n.priority;
                n.priority |= PRIORITY_LITERAL_KEYOF;
                self.infer_from_contravariant_types(n, empty, *t);
                n.priority = saved;
            }
            (
                TypeData::IndexedAccess {
                    obj: so, index: si, ..
                },
                TypeData::IndexedAccess {
                    obj: to, index: ti, ..
                },
            ) => {
                self.infer_types(n, *so, *to);
                self.infer_types(n, *si, *ti);
            }
            (
                TypeData::StringMapping { kind: sk, ty: s },
                TypeData::StringMapping { kind: tk, ty: t },
            ) => {
                if sk == tk {
                    self.infer_types(n, *s, *t);
                }
            }
            (&TypeData::Substitution { base, constraint }, _) => {
                cold_path();
                self.infer_types(n, base, target);
                let both = self.substitution_intersection(base, constraint);
                self.infer_with_priority(n, both, target, PRIORITY_SUBSTITUTE_SOURCE);
            }
            (_, TypeData::Cond { .. }) => {
                self.invoke_once(n, source, target, Self::infer_to_conditional_type)
            }
            (_, TypeData::Union(_)) => {
                self.infer_to_multiple_types(n, source, self.parts(target), Multiple::Union)
            }
            (_, TypeData::Intersection(parts)) => {
                self.infer_to_multiple_types(n, source, parts, Multiple::Intersection)
            }
            (TypeData::Union(_), _) => {
                cold_path();
                for &s in self.parts(source) {
                    self.infer_types(n, s, target);
                }
            }
            (_, TypeData::Template { texts, types }) => {
                cold_path();
                self.infer_to_template_literal_type(n, source, texts, types)
            }
            _ => {
                if self.is_plain_object_that_cannot_be_reduced(source) {
                    self.invoke_once(n, source, target, Self::infer_from_object_types);
                    return;
                }
                let mut source = self.reduced(source);
                if self.is_generic_mapped_type(source) && self.is_generic_mapped_type(target) {
                    self.invoke_once(n, source, target, Self::infer_from_generic_mapped_types);
                }
                if !(n.priority & PRIORITY_NO_CONSTRAINTS != 0
                    && (matches!(self.data(source), TypeData::Intersection(_))
                        || self.is_instantiable(source)))
                {
                    let apparent = self.apparent_type(source);
                    // The constraint of a type parameter can be any type.
                    if apparent != source
                        && !(self.is_object_type(apparent)
                            || matches!(self.data(apparent), TypeData::Intersection(_)))
                    {
                        self.infer_types(n, apparent, target);
                        return;
                    }
                    source = apparent;
                }
                if self.is_object_type(source)
                    || matches!(self.data(source), TypeData::Intersection(_))
                {
                    self.invoke_once(n, source, target, Self::infer_from_object_types);
                }
            }
        }
    }

    #[inline]
    fn type_node_of_data(&self, data: &TypeData<'_>) -> Option<(FileId, TypeNodeId)> {
        match *data {
            TypeData::Anon {
                origin: Origin::TypeLiteral(file, node) | Origin::Mapped(file, node),
                ..
            }
            | TypeData::Cond { file, node, .. } => Some((file, node)),
            TypeData::Fns { ref decls, .. } => {
                let [(file, func)] = decls[..] else {
                    return None;
                };
                match self.trees_of_any_file(file).bound.fns[func.idx()].owner {
                    crate::bind::FnOwner::Type(node) => Some((file, node)),
                    _ => None,
                }
            }
            _ => None,
        }
    }

    /// The part of `inferFromTypes` that runs once it has found which type parameter `target` is.
    fn add_candidate(
        &mut self,
        n: &mut Inference,
        index: usize,
        candidate: TypeId,
        target: TypeId,
    ) {
        self.known_inferences.found.push(FoundCandidate {
            index: index as u32,
            candidate,
            target,
            priority: n.priority,
            contra: n.contra && !n.bivariant,
        });
        self.with_candidates(n, |c, n| c.add_candidate_to(n, index, candidate, target));
    }

    fn add_candidate_to(
        &mut self,
        n: &mut Inference,
        index: usize,
        candidate: TypeId,
        target: TypeId,
    ) {
        let original_target = n.original_target;
        let (priority, contra) = (n.priority, n.contra && !n.bivariant);
        let candidates: &mut [Candidate] = &mut n.candidates;
        let c = &mut candidates[index];
        if c.fixed.is_none() {
            let mut has_changed = false;
            if priority < c.priority {
                c.covariant.clear();
                c.contravariant.clear();
                c.top_level = true;
                c.priority = priority;
            }
            if priority == c.priority {
                // Contravariant only if no bivariant position was crossed on the way.
                if contra {
                    if !c.contravariant.contains(&candidate) {
                        c.contravariant.push(candidate);
                        has_changed = true;
                    }
                } else if !c.covariant.contains(&candidate) {
                    c.covariant.push(candidate);
                    has_changed = true;
                }
            }
            if priority & PRIORITY_RETURN == 0
                && matches!(
                    self.data(target),
                    TypeData::TypeParam(..) | TypeData::ThisParam(_) | TypeData::Marker(_)
                )
                && c.top_level
                && !self.is_type_parameter_at_top_level(original_target, target, 0)
            {
                c.top_level = false;
                has_changed = true;
            }
            if has_changed {
                n.clear_cached_inferences();
            }
        }
        n.inference_priority = n.inference_priority.min(n.priority as i32);
    }

    /// `inferFromAliasTypeArguments`
    fn infer_from_alias_type_arguments(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
    ) {
        if let Some((alias, sources, targets, _)) = self.same_alias(source, target) {
            self.infer_from_type_arguments_of(n, alias, &sources, &targets);
        }
    }

    /// `inferFromReferenceTypeArguments`. Tuples of the same shape are references to the same generic type.
    fn infer_from_reference_type_arguments(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
    ) {
        let (sources, targets) = (self.type_arguments(source), self.type_arguments(target));
        match *self.data(source) {
            TypeData::Ref { target: symbol, .. } => {
                self.infer_from_type_arguments_of(n, symbol, sources, targets)
            }
            _ => self.infer_from_type_arguments(n, sources, targets, &[]),
        }
    }

    /// `inferFromTypeArguments` between two instantiations of `generic_symbol`. Cached variances are
    /// read in place. All threads share them, so bumping a reference count for every pair of
    /// references would slow down every thread.
    fn infer_from_type_arguments_of(
        &mut self,
        n: &mut Inference,
        generic_symbol: Sym,
        sources: &[TypeId],
        targets: &[TypeId],
    ) {
        if let Some(known) = self.p.variances.get_ref(&self.task, &generic_symbol) {
            self.note_inferred_by_variances(generic_symbol, sources.len().min(targets.len()));
            return self.infer_from_type_arguments(n, sources, targets, known);
        }
        let variances = self.variances_of(generic_symbol);
        self.note_inferred_by_variances(generic_symbol, sources.len().min(targets.len()));
        self.infer_from_type_arguments(n, sources, targets, variances);
    }

    /// `inferFromTypeArguments`
    fn infer_from_type_arguments(
        &mut self,
        n: &mut Inference,
        sources: &[TypeId],
        targets: &[TypeId],
        variances: &[u8],
    ) {
        for i in 0..sources.len().min(targets.len()) {
            if variances.get(i).is_some_and(|v| v & 7 == 2) {
                self.infer_from_contravariant_types(n, sources[i], targets[i]);
            } else {
                self.infer_types(n, sources[i], targets[i]);
            }
        }
    }

    /// `inferWithPriority`
    fn infer_with_priority(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
        priority: u32,
    ) {
        let saved = n.priority;
        n.priority |= priority;
        self.infer_types(n, source, target);
        n.priority = saved;
    }

    /// `inferFromContravariantTypes`
    fn infer_from_contravariant_types(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
    ) {
        n.contra = !n.contra;
        self.infer_types(n, source, target);
        n.contra = !n.contra;
    }

    /// `invokeOnce`. Doesn't run twice for the same pair of types, or indefinitely between
    /// instantiations of the same two.
    fn invoke_once(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
        action: fn(&mut Self, &mut Inference, TypeId, TypeId),
    ) {
        let key = n.key(source, target);
        let seen = if n.visited.len() < VISITED_INDEX_FROM {
            n.visited.iter().position(|v| v.0 == key)
        } else {
            n.visited_index.get(&key).map(|&slot| slot as usize)
        };
        if let Some(seen) = seen {
            let visited: &[(InferenceKey, i32)] = &n.visited;
            n.inference_priority = n.inference_priority.min(visited[seen].1);
            return;
        }
        // Nothing that it would find is kept, and one inference can have hundreds of thousands of pairs.
        if self.rejects_every_query() {
            cold_path();
            return self.mark_rejected_from(0);
        }
        let slot = n.visited.len();
        n.visited.push((key, PRIORITY_CIRCULARITY));
        if n.visited.len() == VISITED_INDEX_FROM {
            cold_path();
            let visited = n.visited.iter().enumerate();
            (n.visited_index).extend(visited.map(|(i, v)| (v.0, i as u32)));
        } else if n.visited.len() > VISITED_INDEX_FROM {
            n.visited_index.insert(key, slot as u32);
        }
        let saved_priority = std::mem::replace(&mut n.inference_priority, PRIORITY_MAX);
        let saved_expanding = n.expanding;
        let push = 2 * n.source_stack.len() as u32;
        n.source_stack.push((source, push + 1));
        n.target_stack.push((target, push));
        for known in &mut **self.known_inferences.on_stacks.get_or_insert_default() {
            known.push(OnStack::UNKNOWN);
        }
        // The target first, as with the push numbers.
        if n.is_of_call && n.sig.is_some() {
            self.note_member_type_asked(target);
            self.note_member_type_asked(source);
        }
        let mut is_cut_in_doubt = false;
        if push != 0 {
            let is_source_newer = self.note_expanding_sides(n, source, target);
            let was_certain = n.expanding & SOURCE_EXPANDS_FOR_CERTAIN != 0;
            let is_certain = was_certain || is_source_newer;
            let is_cut = n.expanding & BOTH_EXPAND == BOTH_EXPAND;
            is_cut_in_doubt = is_cut
                && n.pairs_past_cut < MOST_PAIRS_PAST_CUT
                && self.may_be_nested_by_earlier_use(n, is_certain);
            if is_certain && (!is_cut || is_cut_in_doubt) {
                cold_path();
                n.expanding |= SOURCE_EXPANDS_FOR_CERTAIN;
                let depth = n.target_stack.len();
                let from = if was_certain { depth } else { 2 };
                if (from..=depth).any(|depth| self.is_target_created_by_walk(n, depth)) {
                    n.expanding |= BOTH_EXPAND;
                    is_cut_in_doubt = false;
                }
            }
        }
        if n.expanding & BOTH_EXPAND != BOTH_EXPAND {
            action(self, n, source, target);
        } else if is_cut_in_doubt {
            cold_path();
            n.pairs_past_cut += 1;
            n.is_unrepeatable = true;
            action(self, n, source, target);
            // Another path may get to a pair that's left unfinished here, and not be cut off.
            if saved_expanding & BOTH_EXPAND != BOTH_EXPAND
                && n.inference_priority == PRIORITY_CIRCULARITY
            {
                for (key, _) in n.visited.drain(slot + 1..) {
                    n.visited_index.remove(&key);
                }
            }
        } else {
            cold_path();
            n.inference_priority = PRIORITY_CIRCULARITY;
            n.is_unrepeatable = true;
        }
        n.target_stack.pop();
        n.source_stack.pop();
        for known in &mut **self.known_inferences.on_stacks.get_or_insert_default() {
            known.pop();
        }
        n.expanding = saved_expanding;
        let visited: &mut [(InferenceKey, i32)] = &mut n.visited;
        visited[slot].1 = n.inference_priority;
        n.inference_priority = n.inference_priority.min(saved_priority);
    }

    /// The two calls of `isDeeplyNestedType` in `invokeOnce`. Returns true if `source` `is_last_newer_for_certain`.
    #[inline(never)]
    fn note_expanding_sides(&mut self, n: &mut Inference, source: TypeId, target: TypeId) -> bool {
        let by_request = n.sig.filter(|_| n.is_of_call);
        let stacks: [&[_]; 2] = [&n.source_stack, &n.target_stack];
        let mut on_stacks = self.known_inferences.on_stacks.take().unwrap_or_default();
        let mut is_source_newer = None;
        let known = self.identities_on_stack(stacks[0], &mut on_stacks[0]);
        if OnStack::may_last_recur(known) {
            is_source_newer = self.is_last_newer_for_certain(stacks[0], known);
            let side = RelationSide::Source;
            if is_source_newer != Some(false)
                && self.is_deeply_nested_among(source, stacks, side, known, 2, by_request)
            {
                n.expanding |= SOURCE_EXPANDS;
            }
        }
        let known = self.identities_on_stack(stacks[1], &mut on_stacks[1]);
        let side = RelationSide::Target;
        if OnStack::may_last_recur(known)
            && self.is_deeply_nested_among(target, stacks, side, known, 2, by_request)
        {
            n.expanding |= TARGET_EXPANDS;
        }
        self.known_inferences.on_stacks = Some(on_stacks);
        is_source_newer == Some(true)
    }

    /// True for a walk through the members of a type like `Set<Set<A>>`, which tsgo finishes if anything in the program has
    /// used `Set<A>` that way before. Not through a conditional type or a generic mapped type: a candidate found there isn't
    /// a part of the source, and code can depend on not getting it.
    #[cold]
    #[inline(never)]
    fn may_be_nested_by_earlier_use(&mut self, n: &Inference, is_source_certain: bool) -> bool {
        let source = self.recurrence(&n.source_stack);
        if source == Recurrence::Grows {
            return false;
        }
        let is_in_doubt = match self.recurrence(&n.target_stack) {
            Recurrence::Descends => true,
            Recurrence::Repeats => source == Recurrence::Descends && !is_source_certain,
            Recurrence::Grows => false,
        };
        let mut types = n.target_stack.iter().chain(&n.source_stack);
        is_in_doubt
            && !types.any(|it| self.is_generic_object_type(it.0))
            && !self.trusts_estimate(n)
    }

    /// True if the target at `depth` is newer than the previous one with its recursion identity, whatever their heights.
    /// The order of creation here doesn't tell, because the parameter types of a call's signature are instantiated all at once.
    #[cold]
    #[inline(never)]
    fn is_target_created_by_walk(&mut self, n: &Inference, depth: usize) -> bool {
        let stack = &n.target_stack[..depth];
        let t = stack[depth - 1].0;
        if !self.data(t).is_reference_or_type_literal() {
            return false;
        }
        let Some(last) = self.previous_occurrence(t, &stack[..depth - 1]) else {
            return false;
        };
        let at = stack.iter().take_while(|it| it.0 != last).count();
        // A member's type has no fixed age, since other calls and contextual types ask for the members in their own order.
        // Only where the target has come back around to itself, this walk is taken for the first.
        if !self.is_or_is_built_from(n.original_target, last)
            && !(stack[..at].iter()).any(|outer| self.is_type_built_from(last, outer.0))
        {
            return false;
        }
        let visited = n.visited.iter().map(|it| it.0.target);
        let mut earlier = (visited.take_while(|&it| it != last)).chain([last, n.original_target]);
        !earlier.any(|it| self.is_or_is_built_from(it, t))
            && self.is_left_to_inference(&stack[at + 1..], n.original_target, &n.params, n.sig)
    }

    /// `inferFromMatchingTypes` with `isTypeIdenticalTo`. Infers between the pairs that match, and
    /// leaves the unmatched members in `sources` and `targets`.
    fn infer_from_identical(
        &mut self,
        n: &mut Inference,
        sources: &mut Unmatched<'_>,
        targets: &mut Unmatched<'_>,
    ) {
        let mut matched = Matched::default();
        for (j, &t) in targets.iter().enumerate() {
            for (i, &s) in sources.iter().enumerate() {
                if s == t || self.is_identical(s, t) {
                    self.infer_types(n, s, t);
                    matched.add(i, j, (sources.len(), targets.len()));
                }
            }
        }
        matched.remove_from(sources, targets);
    }

    /// FOR SPEED: the members `targets` of a large union, without the string literal types that no member of `source`
    /// matches. Nothing is inferred to those, and `` `${Size} ${Size} ${Size} ${Size}` `` has thousands. Two of them
    /// stay, so that what's left after the matching is still a union with a literal type in it.
    #[inline]
    fn without_idle_literals(&self, source: TypeId, targets: &[TypeId]) -> Option<Vec<TypeId>> {
        if targets.len() < 64 || self.has_type_variables(source) {
            return None;
        }
        let sources = self.parts(source);
        if sources.len() > 8
            || sources
                .iter()
                .any(|&s| self.is_kind(s, MAY_SIMPLIFY | tf::SUBSTITUTION))
        {
            return None;
        }
        let values: SmallVec<[Option<Atom>; 8]> = sources
            .iter()
            .map(|&s| self.string_literal_value(s))
            .collect();
        let mut idle = 0;
        let is_kept = |&t: &TypeId| {
            if self.flags(t) != tf::STRING_LITERAL || values.contains(&self.string_literal_value(t))
            {
                return true;
            }
            idle += 1;
            idle <= 2
        };
        Some(targets.iter().copied().filter(is_kept).collect())
    }

    /// `inferFromMatchingTypes` with `isTypeOrBaseIdenticalTo`.
    ///
    /// FOR SPEED: if one of two types may simplify, `isTypeRelatedTo` can't tell them apart by their flags. It calls
    /// `checkTypeRelatedTo`, where `isRelatedToEx` normalizes both and then compares the flags. Between a union of
    /// object types and a union of conditional or indexed access types that's every pair, and nearly all end there.
    /// Here each member is normalized once, at the pair where `isRelatedToEx` would normalize it first, and a pair
    /// whose normalized flags differ is skipped. Such a comparison stores nothing. `related` still gets the pairs for
    /// which it does more than that: a primitive on either side, a limit reached earlier in the file
    /// (`relations_cut_short`), no query in progress (`begin_comparison` resets the instantiation count), a low stack.
    fn infer_from_identical_or_base(
        &mut self,
        n: &mut Inference,
        sources: &mut Unmatched<'_>,
        targets: &mut Unmatched<'_>,
    ) {
        let is_in_query = !self.stack.is_empty();
        let mut matched = Matched::default();
        let mut normalized_sources: SmallVec<[Option<TypeId>; 8]> = smallvec![None; sources.len()];
        let normalized_sources: &mut [Option<TypeId>] = &mut normalized_sources;
        for (j, &t) in targets.iter().enumerate() {
            let mut normalized_target = None;
            let (target_flags, is_target_primitive) = (self.flags(t), self.has_primitive_flag(t));
            for (i, &s) in sources.iter().enumerate() {
                let differs_by_flags = is_in_query
                    && self.cuts() == 0
                    && s != t
                    && t != TypeId::MISSING
                    && (self.flags(s) | target_flags) & MAY_SIMPLIFY != 0
                    && !self.has_primitive_flag(s)
                    && !is_target_primitive
                    && !self.is_stack_low()
                    && {
                        let source = match normalized_sources[i] {
                            Some(known) => known,
                            None => *normalized_sources[i].insert(self.normalized(s, false)),
                        };
                        let target = match normalized_target {
                            Some(known) => known,
                            None => *normalized_target.insert(self.normalized(t, true)),
                        };
                        self.cuts() == 0
                            && source != target
                            && self.flags(source) != self.flags(target)
                    };
                if !differs_by_flags && self.is_type_or_base_identical_to(s, t) {
                    self.infer_types(n, s, t);
                    matched.add(i, j, (sources.len(), targets.len()));
                }
            }
        }
        matched.remove_from(sources, targets);
    }

    /// `inferFromMatchingTypes` with `isTypeCloselyMatchedBy`.
    fn infer_from_closely_matching(
        &mut self,
        n: &mut Inference,
        sources: &mut Unmatched<'_>,
        targets: &mut Unmatched<'_>,
    ) {
        // `t.symbol` of an object type, and `t.alias.symbol`. Both only read the type and the
        // binder's output.
        let symbols_of = |c: &Self, ty: TypeId| {
            let symbol = c.is_object_type(ty).then(|| c.symbol_of_type(ty));
            (symbol.flatten(), c.alias_symbol_of_type(ty))
        };
        let mut source_symbols: SmallVec<[_; 8]> = SmallVec::new();
        let mut matched = Matched::default();
        // The index of a target and of a source that matches it.
        let mut pairs: SmallVec<[(usize, usize); 8]> = SmallVec::new();
        for (j, &t) in targets.iter().enumerate() {
            let (symbol, alias) = symbols_of(self, t);
            if symbol.is_none() && alias.is_none() {
                continue;
            }
            if source_symbols.is_empty() {
                source_symbols.extend(sources.iter().map(|&s| symbols_of(self, s)));
            }
            for (i, &s) in sources.iter().enumerate() {
                let has_symbol = symbol.is_some() && source_symbols[i].0 == symbol;
                // `same_alias` returns `None` unless `alias_symbol_of_type` is the same `Some` for
                // both types, and up to that test it only calls `&self` methods. So the call can be
                // skipped when the test fails.
                let may_have_alias = alias.is_some() && source_symbols[i].1 == alias;

                if has_symbol
                    || may_have_alias
                        && (self.same_alias(s, t))
                            .is_some_and(|(.., has_type_arguments)| has_type_arguments)
                {
                    pairs.push((j, i));
                    matched.add(i, j, (sources.len(), targets.len()));
                }
            }
        }
        // The targets with the deepest generic instantiations come first. From `string[] | string[][]` to
        // `T[] | T[][]`, the `string` inferred from `string[][]` to `T[][]` is better than the `string[]` inferred
        // from `string[][]` to `T[]`.
        if pairs.first().map(|pair| pair.0) != pairs.last().map(|pair| pair.0) {
            let mut depths: SmallVec<[Option<u32>; 8]> = smallvec![None; targets.len()];
            // The sources are in the order in which they were first matched.
            let mut ranks: SmallVec<[usize; 8]> = smallvec![usize::MAX; sources.len()];
            for (rank, &(j, i)) in pairs.iter().enumerate() {
                if depths[j].is_none() {
                    depths[j] = Some(self.type_depth(targets[j], 3));
                }
                ranks[i] = ranks[i].min(rank);
            }
            pairs.shared_sort_by(|a, b| match a.0 == b.0 {
                true => ranks[a.1].cmp(&ranks[b.1]),
                false => (depths[b.0].cmp(&depths[a.0]))
                    .then_with(|| self.compare_types(targets[a.0], targets[b.0])),
            });
        }
        for (j, i) in pairs {
            self.infer_types(n, sources[i], targets[j]);
        }
        matched.remove_from(sources, targets);
    }

    /// `getTypeDepth`
    fn type_depth(&mut self, ty: TypeId, max_depth: u32) -> u32 {
        if max_depth == 0 {
            return 0;
        }
        if let Some((_, arguments)) = self.alias_of_type(ty)
            && !arguments.is_empty()
        {
            return self.type_list_depth(&arguments, max_depth - 1) + 1;
        }
        match self.data(ty) {
            TypeData::Ref { .. } | TypeData::Tuple { .. } => match self.type_arguments(ty) {
                [] => 0,
                arguments => self.type_list_depth(arguments, max_depth - 1) + 1,
            },
            TypeData::Union(_) => self.type_list_depth(self.parts(ty), max_depth),
            TypeData::Intersection(parts) => self.type_list_depth(parts, max_depth),
            _ => 0,
        }
    }

    /// `getTypeListDepth`
    fn type_list_depth(&mut self, types: &[TypeId], max_depth: u32) -> u32 {
        let depths = types.iter().map(|&ty| self.type_depth(ty, max_depth));
        depths.max().unwrap_or(0)
    }

    /// `inferToMultipleTypes`
    fn infer_to_multiple_types(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        targets: &[TypeId],
        kind: Multiple,
    ) {
        let mut type_variable_count = 0;
        if kind == Multiple::Union {
            let mut naked = TypeId::NEVER;
            let source_only = [source];
            let sources: &[TypeId] = match self.is_union(source) {
                true => self.parts(source),
                false => &source_only,
            };
            let mut matched: SmallVec<[bool; 8]> = smallvec![false; sources.len()];
            let matched: &mut [bool] = &mut matched;
            let mut circularity = false;
            // `Extract<A | B | .., { kind: T }>` is a union of conditional types that differ only
            // where there is no type parameter. Inferring from one source to one target a second
            // time changes nothing: the candidates are a set, `invoke_once` returns the priority
            // it has stored, and `matched`, `circularity` and the priority only accumulate.
            let has_many_pairs = sources.len() >= 4 && targets.len() >= 4;
            let mut inferred_to = crate::util::FxHashSet::default();
            // By source: `None` if what is inferred from it depends on more than the branches.
            let mut source_aliases: SmallVec<[Option<Option<Sym>>; 8]> = SmallVec::new();
            // First infer to the targets that aren't naked type parameters, tracking the sources
            // from which an inference was made at a priority as good as a naked type parameter
            // would get.
            for &t in targets {
                if self.inference_info_for_type(n, t).is_some() {
                    naked = t;
                    type_variable_count += 1;
                    continue;
                }
                let is_repeated = has_many_pairs
                    && (self.generic_parts_of_branches(t))
                        .is_some_and(|parts| !inferred_to.insert(parts));
                let target_alias = is_repeated.then(|| self.alias_symbol_of_type(t));
                if is_repeated && source_aliases.is_empty() {
                    source_aliases.extend(sources.iter().map(|&s| {
                        let depends_on_more = s == TypeId::WILDCARD
                            || matches!(
                                self.data(s),
                                TypeData::Cond { .. } | TypeData::Substitution { .. }
                            );
                        (!depends_on_more).then(|| self.alias_symbol_of_type(s))
                    }));
                }
                for (i, &s) in sources.iter().enumerate() {
                    // `same_alias` is the other thing `infer_types` reads from the target.
                    if let Some(target_alias) = target_alias
                        && let Some(source_alias) = source_aliases[i]
                        && (source_alias.is_none() || source_alias != target_alias)
                    {
                        continue;
                    }
                    let saved = std::mem::replace(&mut n.inference_priority, PRIORITY_MAX);
                    self.infer_types(n, s, t);
                    if n.inference_priority == n.priority as i32 {
                        matched[i] = true;
                    }
                    circularity |= n.inference_priority == PRIORITY_CIRCULARITY;
                    n.inference_priority = n.inference_priority.min(saved);
                }
            }
            if type_variable_count == 0 {
                // From `A | B` to `T & (X | Y)`, which has been distributed to `T & X | T & Y`,
                // infer `A | B` for `T`.
                let mut variable = None;
                for &t in targets {
                    let TypeData::Intersection(parts) = self.data(t) else {
                        return;
                    };
                    let Some(&v) = parts
                        .iter()
                        .find(|&&p| self.inference_info_for_type(n, p).is_some())
                    else {
                        return;
                    };
                    if variable.is_some_and(|other| other != v) {
                        return;
                    }
                    variable = Some(v);
                }
                if let Some(variable) = variable {
                    self.infer_with_priority(n, source, variable, PRIORITY_NAKED);
                }
                return;
            }
            // With a single naked type parameter and every inference completed, infer it from the
            // sources that nothing was inferred from.
            if type_variable_count == 1 && !circularity {
                let unmatched: Parts = sources
                    .iter()
                    .zip(matched.iter())
                    .filter(|(_, m)| !**m)
                    .map(|(&s, _)| s)
                    .collect();
                if !unmatched.is_empty() {
                    let rest = self.union(&unmatched);
                    self.infer_types(n, rest, naked);
                    return;
                }
            }
        } else {
            for &t in targets {
                if self.inference_info_for_type(n, t).is_some() {
                    type_variable_count += 1;
                } else {
                    self.infer_types(n, source, t);
                }
            }
        }
        // Infer to naked type parameters last, at a lower priority: from `Promise<string>` to
        // `T | Promise<T>` the desired inference for `T` is `string`. In an intersection, only if
        // there's exactly one.
        if if kind == Multiple::Intersection {
            type_variable_count == 1
        } else {
            type_variable_count > 0
        } {
            for &t in targets {
                if self.inference_info_for_type(n, t).is_some() {
                    self.infer_with_priority(n, source, t, PRIORITY_NAKED);
                }
            }
        }
    }

    /// Returns what `infer_to_conditional_type` infers to, in order, from a source that isn't a
    /// conditional type: `target`'s branches, minus the parts for which `infer_types` returns
    /// immediately. Returns `None` if `target` isn't a conditional type.
    fn generic_parts_of_branches(&mut self, target: TypeId) -> Option<SmallVec<[TypeId; 2]>> {
        if !matches!(self.data(target), TypeData::Cond { .. }) {
            return None;
        }
        let mut generic: SmallVec<[TypeId; 2]> = SmallVec::new();
        for branch in [self.cond_true(target), self.cond_false(target)] {
            if !self.could_contain_type_variables(branch) {
                continue;
            }
            // `infer_types` continues to each part of such an intersection, and none is a naked
            // type parameter.
            let parts = match self.data(branch) {
                TypeData::Intersection(parts) => &parts[..],
                _ => &[],
            };
            if !parts.is_empty()
                && self.alias_symbol_of_type(branch).is_none()
                && !self.is_no_infer(branch)
                && (parts.iter())
                    .all(|&t| self.is_object_type(t) && !self.is_generic_mapped_type(t))
            {
                let parts = parts.iter().copied();
                generic.extend(parts.filter(|&t| self.could_contain_type_variables(t)));
            } else {
                generic.push(branch);
            }
        }
        Some(generic)
    }

    /// `inferToConditionalType`
    fn infer_to_conditional_type(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        if matches!(self.data(source), TypeData::Cond { .. }) {
            let source = self.non_distributed_conditional_type(source);
            for which in 0..4 {
                let (s, t) = (
                    self.cond_piece(source, which),
                    self.cond_piece(target, which),
                );
                self.infer_types(n, s, t);
            }
            return;
        }
        let targets = [self.cond_true(target), self.cond_false(target)];
        let saved = n.priority;
        if n.contra {
            n.priority |= PRIORITY_CONTRAVARIANT_CONDITIONAL;
        }
        self.infer_to_multiple_types(n, source, &targets, Multiple::Branches);
        n.priority = saved;
    }

    /// `inferToTemplateLiteralType`
    fn infer_to_template_literal_type(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        texts: &[Atom],
        types: &[TypeId],
    ) {
        let matches =
            self.infer_types_from_template_literal_type(source, texts, types, &mut |c, s, t| {
                c.is_assignable(s, t)
            });
        // With only placeholders and no match, infer `never` for each so that the result matches
        // nothing. Their constraint, `string`, would match.
        if matches.is_none() && !texts.iter().all(|&t| self.atoms().bytes(t).is_empty()) {
            return;
        }
        for (i, &target) in types.iter().enumerate() {
            let source = matches.as_ref().map_or(TypeId::NEVER, |m| m[i]);
            // A substring inferred for a type parameter constrained to, say, `number` becomes the
            // number it spells.
            if let Some(value) = self.string_literal_value(source)
                && let Some(index) = self.inference_info_for_type(n, target)
                && let Some(constraint) = self.base_constraint_of(n.params[index])
                && !self.is_any(constraint)
                && let Some(matching_type) = self.literal_matching_text(value, source, constraint)
            {
                self.infer_types(n, matching_type, target);
                continue;
            }
            self.infer_types(n, source, target);
        }
    }

    /// `inferToTemplateLiteralType`'s `matchingType`. Returns the member of `constraint` that best
    /// represents `source`, a string literal type with the text `value`. `None` is `never`.
    fn literal_matching_text(
        &mut self,
        value: Atom,
        source: TypeId,
        constraint: TypeId,
    ) -> Option<TypeId> {
        let mut all_type_flags = (self.parts(constraint).iter())
            .fold(0, |all_type_flags, &t| all_type_flags | self.flags(t));
        // Nothing is preferred to `string`.
        if all_type_flags & tf::STRING != 0 {
            return None;
        }
        let text = self.atoms().bytes(value);
        let number = super::relate::number_from_string(text);
        // `isValidNumberString(text, roundTripOnly)`. An enum member keeps `TypeFlagsEnumLiteral`.
        if all_type_flags & tf::NUMBER_LIKE != 0
            && (text.is_empty() || !number.is_finite() || self.number_name(number) != value)
        {
            all_type_flags &= !tf::NUMBER_LIKE;
        }
        // `isValidBigIntString(text, roundTripOnly)`: exactly what a bigint prints as.
        let negative = text.starts_with(b"-");
        let digits = text.strip_prefix(b"-").unwrap_or(text);
        let is_bigint = !digits.is_empty()
            && digits.iter().all(|b| b.is_ascii_digit())
            && if digits == b"0" {
                !negative
            } else {
                !digits.starts_with(b"0")
            };
        if !is_bigint {
            all_type_flags &= !tf::BIGINT_LIKE;
        }
        let choose = |c: &mut Self, left: TypeId, right: TypeId| -> TypeId {
            let (left_flags, right_flags) = (c.flags(left), c.flags(right));
            if right_flags & all_type_flags == 0 || left_flags & tf::STRING != 0 {
                return left;
            }
            if right_flags & tf::STRING != 0 {
                return source;
            }
            if left_flags & tf::TEMPLATE_LITERAL != 0 {
                return left;
            }
            if let TypeData::Template { texts, types } = c.data(right)
                && c.is_type_matched_by_template_literal_type(
                    source,
                    texts,
                    types,
                    &mut |c, s, t| c.is_assignable(s, t),
                )
            {
                return source;
            }
            if left_flags & tf::STRING_MAPPING != 0 {
                return left;
            }
            if let TypeData::StringMapping { kind, .. } = *c.data(right)
                && c.string_mapping(kind, source) == source
            {
                return source;
            }
            if left_flags & tf::STRING_LITERAL != 0 {
                return left;
            }
            if c.string_literal_value(right) == Some(value) {
                return right;
            }
            if left_flags & tf::NUMBER != 0 {
                return left;
            }
            if right_flags & tf::NUMBER != 0 {
                return c.number_literal(number, false);
            }
            if left_flags & tf::ENUM != 0 {
                return left;
            }
            if right_flags & tf::ENUM != 0 {
                return c.number_literal(number, false);
            }
            if left_flags & tf::NUMBER_LITERAL != 0 {
                return left;
            }
            if let TypeData::NumberLit { bits, .. }
            | TypeData::EnumLit {
                value: EnumValue::Number(bits),
                ..
            } = *c.data(right)
                && f64::from_bits(bits) == number
            {
                return right;
            }
            if left_flags & tf::BIGINT != 0 {
                return left;
            }
            // `parseBigIntLiteralType`
            if right_flags & tf::BIGINT != 0 {
                let digits_atom = c.atoms().intern(digits);
                return c.intern(TypeData::BigIntLit {
                    text: digits_atom,
                    negative,
                    fresh: false,
                });
            }
            if left_flags & tf::BIGINT_LITERAL != 0 {
                return left;
            }
            if let TypeData::BigIntLit {
                text: literal_text,
                negative: minus,
                ..
            } = *c.data(right)
                && minus == negative
                && c.atoms().bytes(literal_text) == digits
            {
                return right;
            }
            if left_flags & tf::BOOLEAN != 0 {
                return left;
            }
            if right_flags & tf::BOOLEAN != 0 {
                return match text {
                    b"true" => TypeId::TRUE,
                    b"false" => TypeId::FALSE,
                    _ => TypeId::BOOLEAN,
                };
            }
            if left_flags & tf::BOOLEAN_LITERAL != 0 {
                return left;
            }
            if let TypeData::BoolLit { value: is_true, .. } = *c.data(right) {
                let name: &[u8] = if is_true { b"true" } else { b"false" };
                if text == name {
                    return right;
                }
            }
            if left_flags & tf::UNDEFINED != 0 {
                return left;
            }
            if right_flags & tf::UNDEFINED != 0 && text == b"undefined" {
                return right;
            }
            if left_flags & tf::NULL != 0 {
                return left;
            }
            if right_flags & tf::NULL != 0 && text == b"null" {
                return right;
            }
            left
        };
        let mut matching_type = TypeId::NEVER;
        for &t in self.parts(constraint) {
            matching_type = choose(self, matching_type, t);
        }
        (!matching_type.is_never()).then_some(matching_type)
    }

    /// `inferFromGenericMappedTypes`. For `{ [P in S]: X }` and `{ [P in T]: Y }`, infers from `S`
    /// to `T` and from `X` to `Y`.
    fn infer_from_generic_mapped_types(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
    ) {
        let (s, t) = (self.mapped_keys(source), self.mapped_keys(target));
        self.infer_types(n, s, t);
        let (s, t) = (self.mapped_template(source), self.mapped_template(target));
        self.infer_types(n, s, t);
        if let (Some(s), Some(t)) = (self.mapped_name_type(source), self.mapped_name_type(target)) {
            self.infer_types(n, s, t);
        }
    }

    /// `createEmptyObjectTypeFromStringLiteral`. Returns an object type with the named properties,
    /// each of type `any`.
    fn empty_object_type_from_string_literal(&mut self, ty: TypeId) -> TypeId {
        let mut shape = Shape::new_in(self.arena);
        // `members[name] = literalProp`: a string enum member can have the value of a member of
        // another enum or of a string literal. The last one replaces the others.
        let mut index_of_name = crate::util::FxHashMap::default();
        for &t in self.parts(ty) {
            let Some(value) = self.string_literal_value(t) else {
                continue;
            };
            // `literalProp.Declarations = t.symbol.Declarations`: `getLiteralTypeFromProperty` reads
            // the name of an enum member in its declaration. Without one the name is a string.
            let (flags, source) = match *self.data(t) {
                TypeData::EnumLit { member, .. } => {
                    let declared = Prop {
                        name: self.files().symbol(member).name,
                        flags: PropFlags::empty(),
                        source: PropSource::Symbol(member),
                        mapper: MapperId::IDENTITY,
                        name_type: TypeId::UNRESOLVED,
                    };
                    let source = Self::copy_of(TypeId::ANY, &[&declared], true, self.arena);
                    (PropFlags::empty(), source)
                }
                _ => (PropFlags::STRING_NAME, PropSource::Type(TypeId::ANY)),
            };
            let literal_prop = Prop {
                name: value,
                flags,
                source,
                mapper: MapperId::IDENTITY,
                name_type: TypeId::UNRESOLVED,
            };
            if let Some(&earlier) = index_of_name.get(&value) {
                shape.props[earlier] = literal_prop;
            } else {
                index_of_name.insert(value, shape.props.len());
                shape.props.push(literal_prop);
            }
        }
        self.get_named_members(&mut shape.props);
        if ty == TypeId::STRING {
            shape
                .index
                .push(IndexInfo::new(TypeId::STRING, TypeId::EMPTY_OBJECT, false));
        }
        shape.literal = Literalness::OfLiteralKeyof;
        // A conditional type that distributes over literals creates one of these after another.
        shape.created_from = Some((ty, TypeId::NEVER));
        self.synth(shape)
    }

    // ───────────────────────────── objects ─────────────────────────────

    /// `inferFromObjectTypes`
    fn infer_from_object_types(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        if let (TypeData::Ref { target: st, .. }, TypeData::Ref { target: tt, .. }) =
            (self.data(source), self.data(target))
            && (st == tt || self.is_array(source) && self.is_array(target))
        {
            return self.infer_from_reference_type_arguments(n, source, target);
        }
        // Tuples of the same shape are also references to the same generic type.
        if let (
            TypeData::Tuple {
                flags: sf,
                readonly: sr,
                ..
            },
            TypeData::Tuple {
                flags: tf,
                readonly: tr,
                ..
            },
        ) = (self.data(source), self.data(target))
            && sf == tf
            && sr == tr
        {
            cold_path();
            return self.infer_from_reference_type_arguments(n, source, target);
        }
        if self.is_generic_mapped_type(source) && self.is_generic_mapped_type(target) {
            self.infer_from_generic_mapped_types(n, source, target);
        }
        if matches!(
            self.data(target),
            TypeData::Anon {
                origin: Origin::Mapped(..),
                ..
            }
        ) && self.mapped_name_type(target).is_none()
        {
            let constraint = self.mapped_keys(target);
            if self.infer_to_mapped_type(n, source, target, constraint) {
                return;
            }
        }
        // FOR SPEED: a target that isn't an object type has no properties to infer to
        // (`getPropertiesOfObjectType`), and its signatures and index signatures are its
        // constraint's. If the constraint has no type variables, `inferFromTypes` returns
        // immediately for each of them, whatever `typesDefinitelyUnrelated` returns. That function
        // would list every property of the 509 tuples that devtools-protocol's
        // `Commands[Method]["paramsType"]` is constrained to.
        if !self.is_object_type(target) {
            let apparent = self.reduced_apparent_type(target);
            if !self.has_type_variables(apparent) {
                return;
            }
        }
        // Only if the two types may be related.
        if self.types_definitely_unrelated(source, target) {
            return;
        }
        if self.is_array_or_tuple(source) {
            if let TypeData::Tuple { flags, .. } = self.data(target) {
                let elems = self.type_arguments(target);
                self.infer_to_tuple(n, source, elems, flags);
                return;
            }
            if self.is_array(target) {
                self.infer_from_index_types(n, source, target);
                return;
            }
        }
        self.infer_from_properties(n, source, target);
        self.infer_from_signatures(n, source, target, SignatureKind::Call);
        self.infer_from_signatures(n, source, target, SignatureKind::Construct);
        self.infer_from_index_types(n, source, target);
    }

    /// The part of `inferFromObjectTypes` for an array or a tuple against a tuple.
    fn infer_to_tuple(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        element_types: &[TypeId],
        element_flags: &[ElemFlags],
    ) {
        let variable = ElemFlags::REST | ElemFlags::VARIADIC;
        let one_element;
        let (source_elems, source_flags, source_is_tuple): (&[TypeId], &[ElemFlags], bool) =
            match self.data(source) {
                TypeData::Tuple { flags, .. } => (self.type_arguments(source), flags, true),
                _ => {
                    one_element = [self.array_element(source).unwrap_or(TypeId::ANY)];
                    (&one_element, &[ElemFlags::REST], false)
                }
            };
        let (source_arity, target_arity) = (source_elems.len(), element_types.len());
        // Same structure, so infer element by element.
        if source_is_tuple
            && source_arity == target_arity
            && source_flags.iter().zip(element_flags).all(|(s, t)| {
                (*s & variable).is_empty() == (*t & variable).is_empty()
                    && *s & variable == *t & variable
            })
        {
            for i in 0..target_arity {
                self.infer_types(n, source_elems[i], element_types[i]);
            }
            return;
        }
        let fixed_length = |flags: &[ElemFlags]| Self::fixed_length(flags);
        let end_fixed_count = |flags: &[ElemFlags]| {
            flags
                .iter()
                .rev()
                .position(|f| f.intersects(variable))
                .unwrap_or(flags.len())
        };
        let (mut start_length, mut end_length) = (0, 0);
        if source_is_tuple {
            start_length = fixed_length(source_flags).min(fixed_length(element_flags));
            if element_flags.iter().any(|f| f.intersects(variable)) {
                end_length = end_fixed_count(source_flags).min(end_fixed_count(element_flags));
            }
        }
        for i in 0..start_length {
            self.infer_types(n, source_elems[i], element_types[i]);
        }
        if !source_is_tuple
            || source_arity.checked_sub(start_length + end_length) == Some(1)
                && source_flags[start_length].contains(ElemFlags::REST)
        {
            // One rest element is left in the source. Infer from it to every remaining element of
            // the target.
            let rest = source_elems[start_length];
            for i in start_length..target_arity.saturating_sub(end_length) {
                let t = if element_flags[i].contains(ElemFlags::VARIADIC) {
                    self.array_of(rest)
                } else {
                    rest
                };
                self.infer_types(n, t, element_types[i]);
            }
        } else {
            let middle_length = target_arity.saturating_sub(start_length + end_length);
            let fixed_tuple_constraint =
                |c: &mut Self, n: &Inference, t: TypeId| -> Option<usize> {
                    let index = c.inference_info_for_type(n, t)?;
                    let constraint = c.base_constraint_of(n.params[index])?;
                    match c.data(constraint) {
                        TypeData::Tuple { flags, .. }
                            if !flags.iter().any(|f| f.intersects(variable)) =>
                        {
                            Some(flags.len())
                        }
                        _ => None,
                    }
                };
            if middle_length == 2 {
                let (a, b) = (element_flags[start_length], element_flags[start_length + 1]);
                if a.contains(ElemFlags::VARIADIC) && b.contains(ElemFlags::VARIADIC) {
                    // `[...T, ...U]`: `T` takes as many source elements as there are arguments for
                    // it.
                    n.is_unrepeatable = true;
                    if let Some(implied_arity) = self
                        .inference_info_for_type(n, element_types[start_length])
                        .and_then(|i| self.with_candidates(n, |_, n| n.candidates[i].implied_arity))
                    {
                        let skipped = (end_length + source_arity).saturating_sub(implied_arity);
                        let first =
                            self.slice_tuple(source_elems, source_flags, start_length, skipped);
                        self.infer_types(n, first, element_types[start_length]);
                        let second = self.slice_tuple(
                            source_elems,
                            source_flags,
                            start_length + implied_arity,
                            end_length,
                        );
                        self.infer_types(n, second, element_types[start_length + 1]);
                    }
                } else if a.contains(ElemFlags::VARIADIC) && b.contains(ElemFlags::REST) {
                    // `[...T, ...rest]`: if the constraint of `T` is a fixed-size tuple, `T` takes
                    // that many source elements.
                    if let Some(implied_arity) =
                        fixed_tuple_constraint(self, n, element_types[start_length])
                    {
                        let slice = self.slice_tuple(
                            source_elems,
                            source_flags,
                            start_length,
                            source_arity.saturating_sub(start_length + implied_arity),
                        );
                        self.infer_types(n, slice, element_types[start_length]);
                        if let Some(rest) = self.element_type_of_slice(
                            source_elems,
                            source_flags,
                            start_length + implied_arity,
                            end_length,
                            false,
                        ) {
                            self.infer_types(n, rest, element_types[start_length + 1]);
                        }
                    }
                } else if a.contains(ElemFlags::REST) && b.contains(ElemFlags::VARIADIC) {
                    // `[...rest, ...T]`
                    if let Some(implied_arity) =
                        fixed_tuple_constraint(self, n, element_types[start_length + 1])
                    {
                        let end_index =
                            source_arity - end_fixed_count(element_flags).min(source_arity);
                        if let Some(start_index) = end_index
                            .checked_sub(implied_arity)
                            .filter(|&s| s >= start_length)
                        {
                            let trailing = self.normalized_tuple(
                                &source_elems[start_index..end_index],
                                &source_flags[start_index..end_index],
                                false,
                            );
                            if let Some(rest) = self.element_type_of_slice(
                                source_elems,
                                source_flags,
                                start_length,
                                end_length + implied_arity,
                                false,
                            ) {
                                self.infer_types(n, rest, element_types[start_length]);
                            }
                            self.infer_types(n, trailing, element_types[start_length + 1]);
                        }
                    }
                }
            } else if middle_length == 1
                && element_flags[start_length].contains(ElemFlags::VARIADIC)
            {
                // One variadic element gets the source elements between the fixed parts. The
                // inference is speculative if the target ends in optional elements.
                let priority = if element_flags[target_arity - 1].contains(ElemFlags::OPTIONAL) {
                    PRIORITY_SPECULATIVE_TUPLE
                } else {
                    0
                };
                let slice = self.slice_tuple(source_elems, source_flags, start_length, end_length);
                self.infer_with_priority(n, slice, element_types[start_length], priority);
            } else if middle_length == 1
                && element_flags[start_length].contains(ElemFlags::REST)
                && let Some(rest) = self.element_type_of_slice(
                    source_elems,
                    source_flags,
                    start_length,
                    end_length,
                    false,
                )
            {
                self.infer_types(n, rest, element_types[start_length]);
            }
        }
        for i in 0..end_length {
            self.infer_types(
                n,
                source_elems[source_arity - i - 1],
                element_types[target_arity - i - 1],
            );
        }
    }

    /// `sliceTupleType`
    pub(super) fn slice_tuple(
        &mut self,
        elems: &[TypeId],
        flags: &[ElemFlags],
        index: usize,
        end_skip_count: usize,
    ) -> TypeId {
        let end = elems.len().saturating_sub(end_skip_count);
        let fixed = Self::fixed_length(flags);
        if index > fixed {
            // `getRestArrayTypeOfTupleType`: an array of all the element types from the first
            // non-fixed element on.
            return match self.element_type_of_slice(elems, flags, fixed, 0, false) {
                Some(rest) => self.array_of(rest),
                None => self.tuple(&[], &[], false),
            };
        }
        if index >= end {
            return self.tuple(&[], &[], false);
        }
        self.normalized_tuple(&elems[index..end], &flags[index..end], false)
    }

    /// `getElementTypeOfSliceOfTupleType`, for reading
    pub(super) fn element_type_of_slice(
        &mut self,
        elems: &[TypeId],
        flags: &[ElemFlags],
        index: usize,
        end_skip_count: usize,
        no_reductions: bool,
    ) -> Option<TypeId> {
        let length = elems.len().saturating_sub(end_skip_count);
        if index >= length {
            return None;
        }
        let types: Parts = (index..length)
            .map(|i| {
                if flags[i].contains(ElemFlags::VARIADIC) {
                    self.indexed_access(elems[i], TypeId::NUMBER)
                } else {
                    elems[i]
                }
            })
            .collect();
        Some(if no_reductions {
            self.union_unreduced(&types)
        } else {
            self.union(&types)
        })
    }

    /// `typesDefinitelyUnrelated`
    pub(super) fn types_definitely_unrelated(&mut self, source: TypeId, target: TypeId) -> bool {
        if let (TypeData::Tuple { flags: s, .. }, TypeData::Tuple { flags: t, .. }) =
            (self.data(source), self.data(target))
        {
            cold_path();
            let variable = ElemFlags::REST | ElemFlags::VARIADIC;
            let min_length = |f: &[ElemFlags]| Self::min_length(f);
            let fixed_length = |f: &[ElemFlags]| Self::fixed_length(f);
            let has = |f: &[ElemFlags], which: ElemFlags| f.iter().any(|f| f.intersects(which));
            return !has(t, ElemFlags::VARIADIC) && min_length(t) > min_length(s)
                || !has(t, variable) && (has(s, variable) || fixed_length(t) < fixed_length(s));
        }
        // Each has a property the other lacks.
        self.has_unmatched_property(source, target, true)
            && self.has_unmatched_property(target, source, false)
    }

    /// `getUnmatchedProperty(source, target, false, matchDiscriminantProperties) != nil`
    fn has_unmatched_property(
        &mut self,
        source: TypeId,
        target: TypeId,
        match_discriminant_properties: bool,
    ) -> bool {
        // `getPropertyOfType(source, name)` creates a union's properties one by one, on request.
        let source = match self.is_own_reduced_apparent_type(source) {
            true => source,
            false => self.reduced_apparent_type(source),
        };
        // The members of a mapped type or of a reverse mapped type are also resolved by the first lookup, and not before.
        let sm = match self.is_union(source) || self.is_mapped_or_reverse_mapped_type(source) {
            true => None,
            false => self.members(source),
        };
        let Some(tm) = self.members_of_reduced_apparent_type(target) else {
            return false;
        };
        let unmatched = (tm.resolved.props_without_optional_ends().iter()).find(|&tp| {
            let target_prop = (tp, tm.mapper);
            self.is_unmatched_property(
                source,
                sm.as_ref(),
                target_prop,
                match_discriminant_properties,
            )
        });
        // It returns `getPropertyOfType(target, name)`.
        unmatched.is_some_and(|tp| !self.is_type_only_member(target, tp.name))
    }

    /// The loop body of `getUnmatchedPropertiesWorker`, without `requireOptionalProperties`.
    fn is_unmatched_property(
        &mut self,
        source: TypeId,
        source_members: Option<&Members<'p>>,
        (tp, target_mapper): (&Prop<'p>, MapperId),
        match_discriminant_properties: bool,
    ) -> bool {
        let partial = PropFlags::READ_PARTIAL | PropFlags::WRITE_PARTIAL;
        if tp.flags.intersects(PropFlags::OPTIONAL | partial) || self.is_static_private_name(tp) {
            return false;
        }
        let source_prop = match source_members {
            Some(members) => self.property_in_type(source, members, tp.name),
            None => {
                cold_path();
                self.get_property_of_type(source, tp.name)
            }
        };
        let Some((sp, source_mapper)) = source_prop else {
            return true;
        };
        if !match_discriminant_properties {
            return false;
        }
        let expected = self.type_of_prop(tp, target_mapper);
        if !self.is_unit(expected) {
            return false;
        }
        let actual = self.type_of_prop(sp, source_mapper);
        !(self.is_any(actual)
            || self.with_freshness(actual, false) == self.with_freshness(expected, false))
    }

    /// `resolveStructuredTypeMembers(getReducedApparentType(ty))`, which is where
    /// `getPropertiesOfType`, `getPropertyOfType` and `getIndexInfosOfType` look.
    fn members_of_reduced_apparent_type(&mut self, ty: TypeId) -> Option<Members<'p>> {
        let apparent = match self.is_own_reduced_apparent_type(ty) {
            true => ty,
            false => self.reduced_apparent_type_as_object(ty),
        };
        self.members(apparent)
    }

    #[inline]
    fn is_plain_object_that_cannot_be_reduced(&self, ty: TypeId) -> bool {
        let summary = self.types().summary(ty);
        let flags = summary.object_flags();
        summary.is_plain_object() && !flags.contains(ObjectFlags::MAY_BE_REDUCED)
    }

    #[inline]
    fn is_own_reduced_apparent_type(&self, ty: TypeId) -> bool {
        self.is_plain_object_that_cannot_be_reduced(ty) && self.never_in_progress.is_empty()
    }

    /// `isTypeOrBaseIdenticalTo`
    #[inline]
    fn is_type_or_base_identical_to(&mut self, s: TypeId, t: TypeId) -> bool {
        if t == TypeId::MISSING {
            return s == t;
        }
        let (source_flags, target_flags) = (self.flags(s), self.flags(t));
        // FOR SPEED: how `isTypeRelatedTo` ends for most pairs of members of two unions.
        let are_different = match source_flags == target_flags {
            true => {
                source_flags & tf::STRING_LITERAL != 0
                    && self.string_literal_value(s) != self.string_literal_value(t)
            }
            false => (source_flags | target_flags) & MAY_SIMPLIFY == 0,
        };
        !are_different && self.is_identical(s, t)
            || target_flags & tf::STRING != 0 && source_flags & tf::STRING_LITERAL != 0
            || target_flags & tf::NUMBER != 0 && source_flags & tf::NUMBER_LITERAL != 0
    }

    /// `inferFromProperties`
    fn infer_from_properties(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        // `getPropertiesOfObjectType`
        if !self.is_object_type(target) {
            return;
        }
        // A lookup of a property is all that resolves the members of a mapped source or of a reverse mapped source.
        if self.is_mapped_or_reverse_mapped_type(source)
            && (self.members(target)).is_some_and(|tm| tm.shape().props.is_empty())
        {
            return;
        }
        let (Some(sm), Some(tm)) = (self.members(source), self.members(target)) else {
            return;
        };
        let mut inherited = self.inherited_of(sm.shape());
        let to_look_up = self.properties_to_look_up(&sm, &tm);
        for tp in wide_types::at_positions(&tm.shape().props, to_look_up.as_deref()) {
            // `getPropertyOfType(source, targetProp.Name)` comes before either `getTypeOfSymbol`: a
            // target property that the source lacks may be the one whose type is being resolved.
            let Some((sp, source_mapper)) =
                self.property_among(source, &sm, &mut inherited, tp.name)
            else {
                continue;
            };
            let actual = self.type_of_prop_as_read(sp, source_mapper);
            let expected = self.type_of_prop_as_read(tp, tm.mapper);
            self.infer_types(n, actual, expected);
        }
    }

    /// `inferFromSignatures`
    fn infer_from_signatures(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
        kind: SignatureKind,
    ) {
        // FOR SPEED: few object types have signatures, and `signatures` stores a list for every
        // type it's called with. It doesn't resolve the members of a mapped type or of a reverse mapped type.
        if self.is_object_type(source)
            && !self.is_mapped_or_reverse_mapped_type(source)
            && self
                .members(source)
                .is_some_and(|members| !members.has_signatures_of_kind(kind))
        {
            return;
        }
        let source_signatures = self.signatures(source, kind);
        let source_len = source_signatures.len();
        if source_len == 0 {
            return;
        }
        // `returnOnlyType`: a context sensitive function, retained only for its return type.
        let return_only = matches!(self.data(source), TypeData::Synth(shape) if shape.literal == Literalness::SkippedFunction);
        // From the last signature to the first. If the source has fewer, its first signature is
        // paired with the remaining target signatures.
        let target_signatures = self.signatures(target, kind);
        for (i, &t) in target_signatures.iter().enumerate() {
            let source_index = (source_len + i).saturating_sub(target_signatures.len());
            self.infer_from_signature(n, source_signatures[source_index], t, return_only);
        }
    }

    /// `instantiate_sig(sig, mapper)`, where `sig` is the only call (or construct) signature among
    /// the members of `ty` and `mapper` is their mapper. `signatures` caches it for an object type
    /// that is inspected as is.
    pub(super) fn instantiate_only_sig(
        &mut self,
        ty: TypeId,
        kind: SignatureKind,
        sig: SigId,
        mapper: MapperId,
    ) -> SigId {
        if mapper == MapperId::IDENTITY {
            return sig;
        }
        let has_cached_signatures = match self.data(ty) {
            TypeData::Anon { origin, .. } => !matches!(origin, Origin::Mapped(..)),
            _ => self.is_object_type(ty),
        };
        if has_cached_signatures {
            let cached_signatures = self.signatures(ty, kind);
            if let [only] = cached_signatures[..] {
                return only;
            }
        }
        self.instantiate_sig(sig, mapper)
    }

    /// The core of `instantiateTypeWithSingleGenericCallSignature`. `generic` is passed where
    /// `contextual`, which isn't generic, is expected, by a function that returns a function. If
    /// it contributes new inferences for the type parameters being inferred, they are expressed in
    /// its own type parameters, which then become those of the returned function.
    pub(super) fn adopt_generic_argument(
        &mut self,
        n: &mut Inference,
        generic: SigId,
        contextual: SigId,
    ) -> bool {
        let has_candidates = |c: &Candidate| !c.covariant.is_empty() || !c.contravariant.is_empty();
        if n.candidates.iter().all(has_candidates) {
            return false;
        }
        let mut scratch = Inference::for_params(&n.params, n.sig);
        for (s, t) in self.parameter_type_pairs(generic, contextual) {
            self.infer_ex(&mut scratch, s, t, 0, true);
        }
        if !scratch.candidates.iter().any(has_candidates) {
            return false;
        }
        if let Some(ReturnTypePair { s, t }) = self.return_type_pair(generic, contextual) {
            self.infer(&mut scratch, s, t, 0);
        }
        // `hasOverlappingInferences`
        if n.candidates
            .iter()
            .zip(&scratch.candidates)
            .any(|(a, b)| has_candidates(a) && has_candidates(b))
        {
            return false;
        }
        // `mergeInferences`
        for (target, source) in n.candidates.iter_mut().zip(scratch.candidates) {
            if has_candidates(&source) {
                *target = source;
            }
        }
        true
    }

    /// `inferFromSignature(getBaseSignature(source),
    /// getErasedSignature(target))`. `return_only` is `SignatureFlagsIsNonInferrable`.
    fn infer_from_signature(
        &mut self,
        n: &mut Inference,
        source: SigId,
        target: SigId,
        return_only: bool,
    ) {
        let is_under_strict_function_types = self.is_under_strict_function_types(source);
        let source = self.base_sig(source);
        let declared = self.declared_sig(target);
        let is_method = match self.sig_decl(declared) {
            Some((file, func, _)) => matches!(
                self.trees_of_any_file(file).hir[func].kind,
                FnKind::Method | FnKind::Constructor
            ),
            None => false,
        };
        // The target's own type parameters are irrelevant. They may be the very declarations that
        // are being inferred: the members of the return type of `flat` include `flat`.
        let target = self.erased_sig(target);
        if !return_only {
            // Once a bivariant signature has been crossed, everything nested in it is bivariant.
            let saved_bivariant = n.bivariant;
            n.bivariant |= is_method;
            let strict = is_under_strict_function_types || n.priority & PRIORITY_ALWAYS_STRICT != 0;
            for &(s, t) in self.parameter_type_pairs(source, target).iter() {
                if strict {
                    self.infer_from_contravariant_types(n, s, t)
                } else {
                    self.infer_types(n, s, t)
                }
            }
            n.bivariant = saved_bivariant;
        }
        if let Some(ReturnTypePair { s, t }) = self.return_type_pair(source, target) {
            self.infer_types(n, s, t);
        }
    }

    /// Returns the pairs `applyToParameterTypes` visits.
    pub(super) fn parameter_type_pairs(
        &mut self,
        source: SigId,
        target: SigId,
    ) -> SmallVec<[(TypeId, TypeId); 8]> {
        let tp = self.sig_params_with_first(target, 0);
        // `getTypeAtPosition(source, i)`, and `getRestTypeAtPosition(source, ..)` for all remaining
        // positions.
        let requested = match tp.last() {
            Some(last) if last.is_rest() => usize::MAX,
            _ => tp.len(),
        };
        // `getParameterCount(source)`, then `getThisTypeOfSignature`, then `getTypeAtPosition`.
        self.request_type_of_rest_parameter(source);
        let this_types = self
            .sig_this_type(source)
            .and_then(|s| self.sig_this_type(target).map(|t| (s, t)));
        let sp = self.sig_params_up_to(source, requested);
        let (source_count, target_count) = (self.parameter_count(&sp), self.parameter_count(&tp));
        let (source_rest, target_rest) =
            (self.effective_rest_type(&sp), self.effective_rest_type(&tp));
        let target_non_rest_count = if target_rest.is_some() {
            target_count - 1
        } else {
            target_count
        };
        let param_count = if source_rest.is_some() {
            target_non_rest_count
        } else {
            source_count.min(target_non_rest_count)
        };
        // `getTypeAtPosition(target, i)`
        let tp = self.sig_params_up_to(target, param_count);
        let mut pairs: SmallVec<[(TypeId, TypeId); 8]> = SmallVec::with_capacity(param_count + 2);
        if let Some(this_types) = this_types {
            pairs.push(this_types);
        }
        for i in 0..param_count {
            let (s, t) = (
                self.param_type_at(&sp, i).unwrap_or(TypeId::ANY),
                self.param_type_at(&tp, i).unwrap_or(TypeId::ANY),
            );
            pairs.push((s, t));
        }
        if let Some(target_rest) = target_rest {
            // For a `const` type parameter whose constraint doesn't require a mutable array, the
            // rest type is readonly.
            let readonly = self.is_const_type_variable(target_rest, 0)
                && !self
                    .parts(target_rest)
                    .iter()
                    .any(|&m| self.is_mutable_array_like(m));
            pairs.push((
                self.rest_type_at_position(&sp, param_count, readonly),
                target_rest,
            ));
        }
        pairs
    }

    /// `isMutableArrayLikeType`. Callers pass the members of a union, so `ty` is not `never`.
    pub(super) fn is_mutable_array_like(&mut self, ty: TypeId) -> bool {
        if self.is_mutable_array_or_tuple(ty) {
            return true;
        }
        if self.is_any(ty) || ty.is_undefined() || ty.is_null() {
            return false;
        }
        let any_array = self.array_of(TypeId::ANY);
        self.is_assignable(ty, any_array)
    }

    /// Returns the pair `applyToReturnTypes` visits, if any. The source's type predicate or return
    /// type is resolved only if needed.
    fn return_type_pair(&mut self, source: SigId, target: SigId) -> Option<ReturnTypePair> {
        if let Some(t) = self.sig_predicate(target)
            && let Some(s) = self.sig_predicate(source)
            // `typePredicateKindsMatch`
            && (t.asserts, t.param) == (s.asserts, s.param)
            && let (Some(s), Some(t)) = (s.ty, t.ty)
        {
            return Some(ReturnTypePair { s, t });
        }
        // A `NoInfer<T>` in the declaration is preserved.
        let t = self.sig_return(target);
        if !self.could_contain_type_variables(t) {
            return None;
        }
        let s = self.sig_return(source);
        Some(ReturnTypePair { s, t })
    }

    /// `inferFromIndexTypes`
    fn infer_from_index_types(&mut self, n: &mut Inference, source: TypeId, target: TypeId) {
        let apparent = match self.is_own_reduced_apparent_type(target) {
            true => target,
            false => self.reduced_apparent_type_as_object(target),
        };
        let (sm, tm) = match self.is_mapped_or_reverse_mapped_type(source) {
            false => (self.members(source), self.structured_members(apparent)),
            // `inferFromSignatures` hasn't resolved the members of such a source. `isObjectTypeWithInferableIndex` resolves
            // those of a mapped type, after the target's. Only an index signature of the target resolves those of a reverse
            // mapped type.
            true => {
                let tm = self.structured_members(apparent);
                let has_index_infos = tm.is_some_and(|tm| !tm.index_infos().is_empty());
                if !has_index_infos && !self.is_mapped_type(source) {
                    return;
                }
                (self.members(source), tm)
            }
        };
        let (Some(sm), Some(tm)) = (sm, tm) else {
            return;
        };
        if tm.index_infos().is_empty() {
            return;
        }
        cold_path();
        let is_mapped = |c: &Self, t: TypeId| {
            matches!(
                c.data(t),
                TypeData::Anon {
                    origin: Origin::Mapped(..),
                    ..
                }
            )
        };
        let priority = if is_mapped(self, source) && is_mapped(self, target) {
            PRIORITY_HOMOMORPHIC
        } else {
            0
        };
        // A type known to have exactly its visible properties has an implicit index signature.
        // `inferFromTypes` has replaced the source with `getApparentType(source)`, unless the
        // constraints of type parameters are to be ignored.
        let apparent_source = if n.priority & PRIORITY_NO_CONSTRAINTS != 0 {
            source
        } else {
            self.apparent_type_of_intersection(source)
        };
        if self.is_object_type_with_inferable_index(apparent_source) {
            for info in tm.index_infos() {
                let expected = self.instantiate(info.value, tm.mapper);
                let mut types = Parts::new();
                for prop in &sm.shape().props {
                    if self.is_property_applicable_to_index(source, prop, info.key) {
                        // The type of the property when it is present.
                        let ty = self.type_of_prop(prop, sm.mapper);
                        types.push(if prop.flags.contains(PropFlags::OPTIONAL) {
                            self.remove_missing_or_undefined_type(ty)
                        } else {
                            ty
                        });
                    }
                }
                for other in self.structured(sm).index_infos() {
                    if other.key == info.key || self.is_applicable_index_type(other.key, info.key) {
                        types.push(self.instantiate(other.value, sm.mapper));
                    }
                }
                if !types.is_empty() {
                    let all = self.union(&types);
                    self.infer_with_priority(n, all, expected, priority);
                }
            }
        }
        for info in tm.index_infos() {
            let indexed = self.structured(sm);
            if let Some(source_info) = self.applicable_index_info(&indexed, info.key) {
                let expected = self.instantiate(info.value, tm.mapper);
                self.infer_with_priority(n, source_info.value, expected, priority);
            }
        }
    }

    // ───────────────────────────── mapped types ─────────────────────────────

    /// `inferToMappedType`. Returns true if it handled the inference.
    fn infer_to_mapped_type(
        &mut self,
        n: &mut Inference,
        source: TypeId,
        target: TypeId,
        constraint: TypeId,
    ) -> bool {
        match *self.data(constraint) {
            TypeData::Union(_) | TypeData::Intersection(_) => {
                let parts = match self.data(constraint) {
                    TypeData::Intersection(parts) => &parts[..],
                    _ => self.parts(constraint),
                };
                let mut result = false;
                for &t in parts {
                    result |= self.infer_to_mapped_type(n, source, target, t);
                }
                result
            }
            TypeData::Keyof(of) => {
                // `{ [P in keyof T]: X }`: reverse the mapping to recover the type it was mapped
                // from, and infer from that to `T`, at a lower priority than a direct inference to
                // `T`, and lower still if it is only partial.
                let index = self.inference_info_for_type(n, of);
                n.is_unrepeatable |= index.is_some();
                if let Some(index) = index
                    && self.with_candidates(n, |_, n| n.candidates[index].fixed.is_none())
                    && let Some(inferred) = self.reverse_mapped_type(source, target, of)
                {
                    let inferred = match n.is_second_pass {
                        true => self.reverse_mapped_type_of_second_pass(inferred),
                        false => inferred,
                    };
                    let priority = if self.is_non_inferrable(source) {
                        PRIORITY_PARTIAL_HOMOMORPHIC
                    } else {
                        PRIORITY_HOMOMORPHIC
                    };
                    self.infer_with_priority(n, inferred, of, priority);
                }
                true
            }
            TypeData::TypeParam(..) => {
                // `{ [P in K]: X }`: `K` is the keys of the source.
                let keys = match self.data(source) {
                    // `patternForType`, `IndexFlagsNoIndexSignatures`: the `...rest` of a pattern
                    // isn't a key.
                    TypeData::Synth(shape) if shape.literal.is_of_pattern() => {
                        let mut keys = Vec::with_capacity(shape.props.len());
                        for prop in &shape.props {
                            keys.extend(self.key_type_of_name(prop.name));
                        }
                        keys.extend(
                            shape
                                .index()
                                .iter()
                                .map(|i| i.key)
                                .filter(|&key| key == TypeId::NUMBER || key == TypeId::SYMBOL),
                        );
                        self.union(&keys)
                    }
                    _ => self.keyof(source),
                };
                self.infer_with_priority(n, keys, constraint, PRIORITY_MAPPED_CONSTRAINT);
                // With `K extends keyof T`, as for `{ [P in keyof T]: X }`. That is `Pick<T, K>`.
                if let Some(extended) = self.constraint_of(constraint)
                    && self.infer_to_mapped_type(n, source, target, extended)
                {
                    return true;
                }
                // `X` is the type of the properties of the source.
                let Some(sm) = self.members(source) else {
                    return true;
                };
                let mut types: Vec<TypeId> = sm
                    .shape()
                    .props
                    .iter()
                    .map(|p| self.type_of_prop(p, sm.mapper))
                    .collect();
                let indexed = self.structured(sm);
                let infos = indexed.index_infos().iter();
                let infos = infos.filter(|info| !info.is_enum_number_index_info);
                types.extend(infos.map(|i| self.instantiate(i.value, sm.mapper)));
                let all = self.union(&types);
                let template = self.mapped_template(target);
                self.infer_types(n, all, template);
                true
            }
            _ => false,
        }
    }

    /// `createReverseMappedType`. Returns the type that `{ [P in keyof T]: X }` maps to `source`.
    pub(super) fn reverse_mapped_type(
        &mut self,
        source: TypeId,
        target: TypeId,
        of: TypeId,
    ) -> Option<TypeId> {
        let members = self.members_of_reduced_apparent_type(source)?;
        // It requires a string index signature, or properties that aren't all omitted.
        if !(self
            .structured(members)
            .index_infos()
            .iter()
            .any(|i| i.key == TypeId::STRING)
            || !members.shape().props.is_empty() && self.is_partially_inferable(source))
        {
            return None;
        }
        if let Some(element) = self.array_element(source) {
            let element = self.infer_reverse_mapped_type(element, target, of)?;
            let readonly = self.is_reference_to_global(source, known::ReadonlyArray, 1);
            return Some(if readonly {
                self.readonly_array_of(element)
            } else {
                self.array_of(element)
            });
        }
        if let TypeData::Tuple {
            flags, readonly, ..
        } = self.data(source)
        {
            let element_types: SmallVec<[Option<TypeId>; 8]> = self
                .type_arguments(source)
                .iter()
                .map(|&e| self.infer_reverse_mapped_type(e, target, of))
                .collect();
            let element_types: Parts = element_types.into_iter().collect::<Option<_>>()?;
            let adds_optional = self.mapped_optional_modifier(target) == MappedModifier::Add;
            let element_infos: SmallVec<[ElemFlags; 8]> = flags
                .iter()
                .map(|&f| {
                    if adds_optional && f.contains(ElemFlags::OPTIONAL) {
                        ElemFlags::REQUIRED.with_label(f.labeled_declaration())
                    } else {
                        f
                    }
                })
                .collect();
            return Some(self.normalized_tuple(&element_types, &element_infos, *readonly));
        }
        // Its members are resolved on demand.
        Some(self.intern(TypeData::ReverseMapped {
            source,
            mapped: target,
            of,
            is_of_second_pass: false,
        }))
    }

    /// A property that's read during its own inference is `unknown`, and what was instantiated with that is cached.
    /// tsgo recovers in the second pass over the overloads, where an object literal has a new type. Here it has the same.
    fn reverse_mapped_type_of_second_pass(&mut self, ty: TypeId) -> TypeId {
        match *self.data(ty) {
            TypeData::ReverseMapped {
                source, mapped, of, ..
            } if self.is_fresh_object_literal_type(source) => {
                self.intern(TypeData::ReverseMapped {
                    source,
                    mapped,
                    of,
                    is_of_second_pass: true,
                })
            }
            TypeData::Ref {
                args: TypeArguments::Given(ref elements),
                ..
            }
            | TypeData::Tuple {
                elems: TypeArguments::Given(ref elements),
                ..
            } if (self.is_array(ty) || self.is_tuple(ty)) && !self.is_stack_low() => {
                let new: Parts = elements
                    .iter()
                    .map(|&it| self.reverse_mapped_type_of_second_pass(it))
                    .collect();
                match self.data(ty) {
                    _ if new[..] == elements[..] => ty,
                    TypeData::Tuple {
                        flags, readonly, ..
                    } => self.normalized_tuple(&new, flags, *readonly),
                    _ if self.is_reference_to_global(ty, known::ReadonlyArray, 1) => {
                        self.readonly_array_of(new[0])
                    }
                    _ => self.array_of(new[0]),
                }
            }
            _ => ty,
        }
    }

    /// `t.objectFlags&ObjectFlagsNonInferrableType != 0`: `ty` is, or contains, `autoType`,
    /// `silentNeverType` or a literal checked without its context sensitive functions.
    #[inline]
    pub(super) fn is_non_inferrable(&self, ty: TypeId) -> bool {
        let flags = self.types().object_flags(ty);
        flags.contains(ObjectFlags::NON_INFERRABLE_TYPE)
            || flags.contains(ObjectFlags::NON_INFERRABLE_BY_ALIAS)
                && self.is_non_inferrable_by_alias(ty)
    }

    /// `is_non_inferrable` for a type that has `ObjectFlags::NON_INFERRABLE_BY_ALIAS` only.
    fn is_non_inferrable_by_alias(&self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::Synth(shape) => shape.props.iter().any(|p| {
                matches!(p.source, PropSource::Copy(ty, ..) | PropSource::Type(ty)
                    if self.is_non_inferrable(ty))
            }),
            TypeData::Tuple {
                elems: TypeArguments::Given(list),
                ..
            }
            | TypeData::Ref {
                args: TypeArguments::Given(list),
                ..
            } => list.iter().any(|&m| self.is_non_inferrable(m)),
            TypeData::Union(list) | TypeData::Intersection(list) => {
                list.iter().any(|&m| self.is_non_inferrable(m))
            }
            // `instantiateAnonymousType`: `objectFlags |=
            // getPropagatingFlagsOfTypes(aliasTypeArguments)`. A type substituted for a type
            // parameter in an anonymous type doesn't mark it, unless the anonymous type has an
            // alias and the substituted type is a type argument of the alias.
            TypeData::Anon { .. } | TypeData::Fns { .. } => {
                self.alias_of_type(ty).is_some_and(|(_, type_arguments)| {
                    type_arguments
                        .iter()
                        .any(|&argument| self.is_non_inferrable(argument))
                })
            }
            _ => false,
        }
    }

    /// `isPartiallyInferableType`
    fn is_partially_inferable(&mut self, ty: TypeId) -> bool {
        if !self.is_non_inferrable(ty) {
            return true;
        }
        if self.is_object_literal_type(ty) {
            return self.members(ty).is_some_and(|members| {
                members.shape().props.iter().any(|p| {
                    let ty = self.type_of_prop(p, members.mapper);
                    self.is_partially_inferable(ty)
                })
            });
        }
        self.is_tuple(ty)
            && self
                .type_arguments(ty)
                .iter()
                .any(|&e| self.is_partially_inferable(e))
    }

    /// `resolveReverseMappedTypeMembers` for `ty`.
    pub(super) fn build_reverse_mapped_shape(
        &mut self,
        ty: TypeId,
        source: TypeId,
        target: TypeId,
        of: TypeId,
    ) -> Shape<'s> {
        let mut shape = Shape::new_in(self.arena);
        let Some(members) = self.members_of_reduced_apparent_type(source) else {
            return shape;
        };
        let adds_optional = self.mapped_optional_modifier(target) == MappedModifier::Add;
        let adds_readonly = self.mapped_origin(target).is_some_and(|(file, node, _)| {
            self.mapped_decl(file, node).readonly() == MappedModifier::Add
        });
        if let Some(info) = self
            .structured(members)
            .index_infos()
            .iter()
            .find(|i| i.key == TypeId::STRING)
        {
            let value = self.instantiate(info.value, members.mapper);
            let value = self
                .infer_reverse_mapped_type(value, target, of)
                .unwrap_or(TypeId::UNKNOWN);
            shape.index.push(IndexInfo::new(
                TypeId::STRING,
                value,
                !adds_readonly && info.readonly,
            ));
        }
        let limited = self.limited_constraint(target, of);
        for prop in &members.shape().props {
            // `keyof` never produces a private or protected property, so it has no counterpart in
            // the mapped type. A copy of one would be a public property of the inferred type.
            if prop
                .flags
                .intersects(PropFlags::PRIVATE | PropFlags::PROTECTED)
            {
                continue;
            }
            // Properties that the rest of the constraint filters out wouldn't have passed through
            // the mapping.
            if let Some(limited) = limited
                && let Some(key) = self.key_type_of_prop(source, prop)
                && !self.is_assignable(key, limited)
            {
                continue;
            }
            // `links.propertyType = c.getTypeOfSymbol(prop)`
            self.type_of_prop(prop, members.mapper);
            // It has `prop`'s `nameType` and `Declarations`, and no `ValueDeclaration`.
            let mut flags = self.name_flag_of_copy(source, prop, true);
            if !adds_optional && prop.flags.contains(PropFlags::OPTIONAL) {
                flags |= PropFlags::OPTIONAL;
            }
            if !adds_readonly && prop.flags.contains(PropFlags::READONLY) {
                flags |= PropFlags::READONLY;
            }
            shape.props.push(Prop {
                name: prop.name,
                flags,
                source: PropSource::ReverseMapped(
                    ty,
                    self.packed_list_of(Self::declared_properties(&[prop], self.arena)),
                ),
                mapper: MapperId::IDENTITY,
                name_type: self.name_type_of_copy(source, prop),
            });
        }
        shape
    }

    /// `getTypeOfReverseMappedSymbol` for the property `name` of the reverse mapped type `ty`.
    pub(super) fn type_of_reverse_mapped_prop(&mut self, ty: TypeId, name: Atom) -> TypeId {
        // `links.resolvedType`
        if let Some(resolved) = (self.p.reverse_mapped_prop_types).get(&self.task, &(ty, name)) {
            return resolved;
        }
        let TypeData::ReverseMapped {
            source,
            mapped,
            of,
            is_of_second_pass,
        } = *self.data(ty)
        else {
            return TypeId::UNRESOLVED;
        };
        let Some(members) = self.members_of_reduced_apparent_type(source) else {
            return TypeId::UNRESOLVED;
        };
        let Some(prop) = members.resolved.prop(name) else {
            return TypeId::UNRESOLVED;
        };
        let property_type = self.type_of_prop(prop, members.mapper);
        // `{ [P in keyof T[K]]: X }` was mapped from the same type as `{ [P in keyof T]: X }`.
        // Normalizing to that form creates fewer types.
        let (mut mapped, mut of) = (mapped, of);
        if let TypeData::IndexedAccess { obj, index, .. } = *self.data(of)
            && matches!(self.data(obj), TypeData::TypeParam(..))
            && matches!(self.data(index), TypeData::TypeParam(..))
        {
            // `replaceIndexedAccess`: `[T][0]` is `T`.
            let zero = self.number_literal(0.0, false);
            let one = self.tuple(&[obj], &[ElemFlags::REQUIRED], false);
            let mapper = self.mapper_from(&[index, obj], &[zero, one]);
            let replaced = self.instantiate(mapped, mapper);
            if self.mapped_origin(replaced).is_some() {
                (mapped, of) = (replaced, obj);
            }
        }
        let scope = self.begin_scope();
        let before = self.interruptions();
        let resolved = match self.infer_reverse_mapped_type(property_type, mapped, of) {
            Some(it) if is_of_second_pass => self.reverse_mapped_type_of_second_pass(it),
            inferred => inferred.unwrap_or(TypeId::UNKNOWN),
        };
        // `links.resolvedType = ..` at every return, so the outermost call for a property assigns last. What that call
        // infers later doesn't change a property that was read while it was in progress.
        let is_cut_short = before != self.interruptions();
        let stored = match self.end_scope_by_counters(scope) {
            Ok(stored) if !self.reverse_mapped_source_stack.is_empty() => Some(stored.held_back()),
            Ok(stored) => Some(stored),
            Err(_) => (!is_cut_short).then(Stored::new),
        };
        if let Some(stored) = stored {
            (self.p.reverse_mapped_prop_types).rewrite(&self.task, (ty, name), resolved, stored);
        }
        resolved
    }

    /// `getLimitedConstraint`. Returns the `K` in `{ [P in keyof T & K]: X }`.
    fn limited_constraint(&mut self, target: TypeId, of: TypeId) -> Option<TypeId> {
        let constraint = self.mapped_keys(target);
        // `keyof T & ("a" | "b")` has already been distributed to `keyof T & "a" | keyof T & "b"`.
        let origin: &[TypeId] = match (self.data(constraint), self.origin(constraint)) {
            (TypeData::Union(_), UnionOrigin::Intersection(types)) => types,
            (TypeData::Intersection(types), _) => types,
            _ => return None,
        };
        let constraint_type = self.intern(TypeData::Keyof(of));
        let others: Parts = (origin.iter().copied())
            .filter(|&t| t != constraint_type)
            .collect();
        let limited = self.intersection(&others);
        (!limited.is_never()).then_some(limited)
    }

    /// `inferReverseMappedType`
    fn infer_reverse_mapped_type(
        &mut self,
        source: TypeId,
        target: TypeId,
        of: TypeId,
    ) -> Option<TypeId> {
        let key = (source, target, of);
        if let Some(cached) = self.p.reverse_mapped_cache.get(&self.task, &key) {
            return Some(cached.unwrap_or(TypeId::UNKNOWN));
        }
        let scope = self.begin_scope();
        let push = 2 * self.reverse_mapped_source_stack.len() as u32;
        self.reverse_mapped_source_stack.push((source, push + 1));
        self.reverse_mapped_target_stack.push((target, push));
        let saved = self.reverse_expanding;
        let (sources, targets) = (
            std::mem::take(&mut self.reverse_mapped_source_stack),
            std::mem::take(&mut self.reverse_mapped_target_stack),
        );
        if self.is_deeply_nested_type(source, [&sources, &targets], RelationSide::Source, 2, None) {
            self.reverse_expanding |= 1;
        }
        if self.is_deeply_nested_type(target, [&sources, &targets], RelationSide::Target, 2, None) {
            self.reverse_expanding |= 2;
        }
        (
            self.reverse_mapped_source_stack,
            self.reverse_mapped_target_stack,
        ) = (sources, targets);
        let before = self.interruptions();
        let result = if self.reverse_expanding != 3 {
            // `inferReverseMappedTypeWorker`: `T[P]` is what is inferred.
            self.reverse_mapped_inferences_from.push(self.stack.len());
            let param = self.mapped_type_param(target);
            let element = self.indexed_access(of, param);
            let template = self.mapped_template(target);
            let mut inner = Inference::for_params(&[element], None);
            self.infer(&mut inner, source, template, 0);
            let inferred = self
                .type_from_inference(&inner.candidates[0])
                .unwrap_or(TypeId::UNKNOWN);
            let widened = self.get_widened_type(inferred);
            self.reverse_mapped_inferences_from.pop();
            Some(widened)
        } else {
            None
        };
        self.reverse_mapped_source_stack.pop();
        self.reverse_mapped_target_stack.pop();
        self.reverse_expanding = saved;
        // `c.reverseMappedCache[key] = t` at every return, whatever is in progress, so the
        // outermost call for a key assigns last. A result cut short by a rejected request or by a
        // limit tsgo doesn't have isn't stored.
        let is_cut_short = before != self.interruptions();
        let stored = match self.end_scope_by_counters(scope) {
            // Nested inside another call, the result depends on the two stacks, and the outer call
            // may have the same key.
            Ok(stored) if !self.reverse_mapped_source_stack.is_empty() => Some(stored.held_back()),
            Ok(stored) => Some(stored),
            Err(_) => (!is_cut_short).then(Stored::new),
        };
        if let Some(stored) = stored {
            (self.p.reverse_mapped_cache).rewrite(&self.task, key, result, stored);
        }
        result
    }

    /// `getRestTypeAtPosition`
    pub(super) fn rest_type_at_position(
        &mut self,
        params: &[SigParam],
        pos: usize,
        readonly: bool,
    ) -> TypeId {
        let parameter_count = self.parameter_count(params);
        let min_argument_count = self.min_argument_count(params);
        let rest_type = self.effective_rest_type(params);
        if let Some(rest_type) = rest_type
            && pos + 1 >= parameter_count
        {
            if pos + 1 == parameter_count {
                return rest_type;
            }
            let element = self.indexed_access(rest_type, TypeId::NUMBER);
            return self.array_of(element);
        }
        let mut types = Parts::new();
        let mut infos: SmallVec<[ElemFlags; 8]> = SmallVec::new();
        for i in pos..parameter_count {
            let (ty, flags) = match rest_type {
                Some(rest_type) if i + 1 == parameter_count => (rest_type, ElemFlags::VARIADIC),
                _ => (
                    self.param_type_at(params, i).unwrap_or(TypeId::ANY),
                    if i < min_argument_count {
                        ElemFlags::REQUIRED
                    } else {
                        ElemFlags::OPTIONAL
                    },
                ),
            };
            types.push(ty);
            infos.push(flags.with_label(self.nameable_declaration_at_position(params, i)));
        }
        self.normalized_tuple(&types, &infos, readonly)
    }

    /// `getNameableDeclarationAtPosition`
    fn nameable_declaration_at_position(
        &self,
        params: &[SigParam],
        pos: usize,
    ) -> LabeledDeclaration {
        let Some(last) = params.last() else {
            return LabeledDeclaration::NONE;
        };
        // `isValidDeclarationForTupleLabel`: `name` is `NONE` for a pattern.
        let label = |parameter: &SigParam| match parameter.declaration {
            Some((file, p)) if parameter.name.is_some() => LabeledDeclaration {
                name: parameter.name,
                file,
                pos: self.hir(file)[p].pos,
            },
            _ => LabeledDeclaration::NONE,
        };
        let param_count = params.len() - usize::from(last.is_rest());
        if pos < param_count {
            return label(&params[pos]);
        }
        if !last.is_rest() {
            return LabeledDeclaration::NONE;
        }
        match self.data(last.ty) {
            TypeData::Tuple { flags, .. } => flags
                .get(pos - param_count)
                .map_or(LabeledDeclaration::NONE, |info| info.labeled_declaration()),
            _ => label(last),
        }
    }

    /// `getBaseSignature`: `sig` with each of its type parameters replaced by its base constraint.
    pub fn base_sig(&mut self, sig: SigId) -> SigId {
        self.derived_sig(sig, super::relate::DerivedSig::Base, |c| {
            c.derive_base_sig(sig)
        })
    }

    fn derive_base_sig(&mut self, sig: SigId) -> SigId {
        let params = self.sig_type_params(sig);
        if params.is_empty() {
            return sig;
        }
        let outer = self.outer_mapper_of_sig(sig);
        let mut bases: SmallVec<[TypeId; 4]> = params
            .iter()
            .map(|&p| match self.constraint_of_type_param(p) {
                Some(c) if self.is_cloned_type_param(p) => c,
                Some(c) => self.instantiate(c, outer),
                None => TypeId::UNKNOWN,
            })
            .collect();
        // Repeated until mutually dependent constraints reduce to outer types; whatever is still
        // circular becomes `any`.
        let to_constraints = self.mapper_from(&params, &bases);
        for _ in 1..params.len() {
            for base in &mut bases {
                *base = self.instantiate(*base, to_constraints);
            }
        }
        let anys: SmallVec<[TypeId; 4]> = smallvec![TypeId::ANY; params.len()];
        let eraser = self.mapper_from(&params, &anys);
        for base in &mut bases {
            *base = self.instantiate(*base, eraser);
        }
        self.with_own_type_params(sig, &params, &bases)
    }

    /// `assignContextualParameterTypes`: a context sensitive function expression, arrow function or
    /// object literal method without type parameters adopts those of its contextual signature
    /// (`sig.typeParameters = context.typeParameters`). Returns the adopted type parameters that
    /// `sig` has no type argument for.
    pub(super) fn adopted_type_params(&mut self, sig: SigId) -> Vec<TypeId> {
        match *self.types().sig(sig) {
            SigData::Decl { file, func, mapper } => self.adopted_type_params_of(file, func, mapper),
            _ => Vec::new(),
        }
    }

    /// `adopted_type_params` for the signature of `func` that has `mapper`.
    pub(super) fn adopted_type_params_of(
        &mut self,
        file: FileId,
        func: FnId,
        mapper: MapperId,
    ) -> Vec<TypeId> {
        if !self.hir(file)[func].type_params.is_empty() {
            return Vec::new();
        }
        // The contextual signature leads back to the function, so there are no type parameters to adopt.
        if self.adopting_type_params.contains(&(file, func)) {
            return Vec::new();
        }
        let Some(owner) = self.takes_context(file, func) else {
            return Vec::new();
        };
        // The contextual signature can be that of another function that adopts its type parameters.
        if !self.is_context_sensitive(file, owner) || self.is_stack_low() {
            return Vec::new();
        }
        // tsc stored the type parameters when it checked the function, so a cycle through this
        // lookup isn't an error.
        self.adopting_type_params.push((file, func));
        self.eager.push(self.stack.len());
        let contextual = self.adopted_signature(file, func);
        self.eager.pop();
        // The contextual signature can be the function's own signature.
        let contextual = contextual.filter(|&contextual| {
            !(self.sig_decl(contextual)).is_some_and(|(f, g, _)| (f, g) == (file, func))
        });
        let params = contextual.map(|contextual| self.sig_type_params(contextual).into_vec());
        self.adopting_type_params.pop();
        let mut params = params.unwrap_or_default();
        params.retain(|&param| {
            self.types()
                .map(mapper, param)
                .is_none_or(|actual| actual == param)
        });
        params
    }

    /// `cloneTypeParameter`. True if `param` belongs to a signature found in an instantiated type.
    /// Its constraint and default are already instantiated with the signature's outer mapper. For
    /// any other type parameter that still has to be done.
    fn is_cloned_type_param(&self, param: TypeId) -> bool {
        matches!(*self.data(param), TypeData::TypeParam(_, _, outer_mapper) if outer_mapper != MapperId::IDENTITY)
    }

    // ───────────────────────────── conclusions ─────────────────────────────

    /// `hasPrimitiveConstraint` for a type parameter with the constraint `constraint`.
    fn is_primitive_constraint(&mut self, constraint: Option<TypeId>) -> bool {
        let Some(mut constraint) = constraint else {
            return false;
        };
        if matches!(self.data(constraint), TypeData::Cond { .. }) {
            constraint = self.default_constraint_of_conditional(constraint);
        }
        self.may_be_primitive_or_key(constraint)
    }

    /// `maybeTypeOfKind(t, Primitive | Index | TemplateLiteral | StringMapping)`
    pub(super) fn may_be_primitive_or_key(&self, ty: TypeId) -> bool {
        self.maybe_type_of_kind(ty, tf::PRIMITIVE | tf::INDEX)
    }

    /// `isTypeParameterAtTopLevel`
    fn is_type_parameter_at_top_level(&mut self, ty: TypeId, param: TypeId, depth: u32) -> bool {
        if ty == param {
            return true;
        }
        match self.data(ty) {
            TypeData::Union(parts) | TypeData::Intersection(parts) => parts
                .iter()
                .any(|&p| self.is_type_parameter_at_top_level(p, param, depth)),
            TypeData::Cond { .. } if depth < 3 => {
                let (yes, no) = (self.cond_piece(ty, 2), self.cond_piece(ty, 3));
                self.is_type_parameter_at_top_level(yes, param, depth + 1)
                    || self.is_type_parameter_at_top_level(no, param, depth + 1)
            }
            _ => false,
        }
    }

    /// `isTypeParameterAtTopLevelInReturnType`
    fn is_type_parameter_at_top_level_in_return_type(&mut self, sig: SigId, param: TypeId) -> bool {
        if let Some(predicate) = self.sig_predicate(sig) {
            return predicate
                .ty
                .is_some_and(|ty| self.is_type_parameter_at_top_level(ty, param, 0));
        }
        let ret = self.sig_return(sig);
        self.is_type_parameter_at_top_level(ret, param, 0)
    }

    /// `getCommonSupertype`
    fn common_supertype(&mut self, types: &[TypeId]) -> TypeId {
        if let &[only] = types {
            return only;
        }
        // Nullable members are set aside and added back at the end.
        let is_nullable = |m: TypeId| m.is_undefined() || m.is_null();
        let primary: Parts = if self.p.files.options.strict_null_checks {
            types
                .iter()
                .map(|&t| self.filter(t, |_, m| !is_nullable(m)))
                .collect()
        } else {
            Parts::from_slice(types)
        };
        // Literals of one primitive stay a union. Otherwise pick the leftmost type that has no
        // supertype to its right.
        let supertype = if self.literal_types_with_same_base_type(&primary) {
            self.union(&primary)
        } else {
            self.single_common_supertype(&primary)
        };
        if primary[..] == types[..] {
            return supertype;
        }
        let mut with_nullable: SmallVec<[TypeId; 4]> = smallvec![supertype];
        for &t in types {
            for &m in self.parts(t) {
                // `getNullableType` adds the ordinary ones.
                if is_nullable(m) && !with_nullable.contains(&m.plain()) {
                    with_nullable.push(m.plain());
                }
            }
        }
        self.union(&with_nullable)
    }

    /// `literalTypesWithSameBaseType`
    fn literal_types_with_same_base_type(&mut self, types: &[TypeId]) -> bool {
        let mut common = None;
        for &t in types {
            if t.is_never() {
                continue;
            }
            let base = self.base_of_literal(t);
            let common = *common.get_or_insert(base);
            if base == t || base != common {
                return false;
            }
        }
        true
    }

    /// `getSingleCommonSupertype`
    fn single_common_supertype(&mut self, types: &[TypeId]) -> TypeId {
        let leftmost = |c: &mut Self, relation: fn(&mut Self, TypeId, TypeId) -> bool| {
            let mut candidate = types[0];
            for &t in &types[1..] {
                if relation(c, candidate, t) {
                    candidate = t;
                }
            }
            candidate
        };
        let candidate = leftmost(self, Self::is_strict_subtype);
        if types
            .iter()
            .all(|&t| t == candidate || self.is_strict_subtype(t, candidate))
        {
            return candidate;
        }
        leftmost(self, Self::is_subtype)
    }

    /// `getCommonSubtype`. Returns the leftmost type that has no subtype to its right.
    fn common_subtype(&mut self, types: &[TypeId]) -> TypeId {
        let mut best = types[0];
        for &t in &types[1..] {
            if self.is_subtype(t, best) {
                best = t;
            }
        }
        best
    }

    /// `getTypeFromInference`
    fn type_from_inference(&mut self, c: &Candidate) -> Option<TypeId> {
        if !c.covariant.is_empty() {
            Some(self.union_reduced(&c.covariant))
        } else if !c.contravariant.is_empty() {
            Some(self.intersection(&c.contravariant))
        } else {
            None
        }
    }

    /// `isObjectOrArrayLiteralType`
    fn is_object_or_array_literal_type(&self, ty: TypeId) -> bool {
        self.types().is_array_literal(ty) || self.is_object_literal_type(ty)
    }

    /// `getCovariantInference`. Also returns `param`'s constraint.
    fn covariant_inference(
        &mut self,
        c: &Candidate,
        param: TypeId,
        sig: SigId,
        is_fixed: bool,
    ) -> (TypeId, Option<TypeId>) {
        // `unionObjectAndArrayLiteralCandidates`: the object and array literals are merged into one
        // candidate, placed after the others.
        let mut candidates = c.covariant.clone();
        if candidates.len() > 1 {
            let (literals, mut others): (SmallVec<[TypeId; 4]>, SmallVec<[TypeId; 4]>) = candidates
                .iter()
                .copied()
                .partition(|&t| self.is_object_or_array_literal_type(t));
            if !literals.is_empty() {
                others.push(self.union_reduced(&literals));
                candidates = others;
            }
        }
        // Literals are widened if every inference was to the type parameter itself, its constraint
        // isn't primitive, and it was fixed early or isn't the return type.
        let constraint = self.constraint_of_type_param(param);
        let primitive_constraint =
            self.is_primitive_constraint(constraint) || self.is_const_type_variable(param, 0);
        let widen = !primitive_constraint
            && c.top_level
            && (is_fixed || !self.is_type_parameter_at_top_level_in_return_type(sig, param));
        for t in &mut candidates {
            *t = if primitive_constraint {
                self.regular(*t)
            } else if widen {
                self.widen_literal(*t)
            } else {
                *t
            };
        }
        let unwidened = if c.priority & PRIORITY_IMPLIES_COMBINATION == 0 {
            self.common_supertype(&candidates)
        } else {
            self.union_reduced(&candidates)
        };
        (self.get_widened_type(unwidened), constraint)
    }

    /// `getInferredType`. `is_fixed` means the inference is being fixed, because something needs it
    /// before all candidates have been collected.
    pub(super) fn get_inferred_type(
        &mut self,
        n: &Inference,
        index: usize,
        is_fixed: bool,
    ) -> TypeId {
        self.get_inferred_type_comparing(n, index, is_fixed, &mut |c, s, t| c.is_assignable(s, t))
    }

    /// `compare` is `InferenceContext.compareTypes`, returning whether the result isn't
    /// `TernaryFalse`. A comparison of two signatures passes its own `isRelatedTo`, so its
    /// in-progress state and depth also apply when an inferred type is checked against its
    /// constraint. Everything else passes `compareTypesAssignable`.
    fn get_inferred_type_comparing(
        &mut self,
        n: &Inference,
        index: usize,
        is_fixed: bool,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> TypeId {
        let c = &n.candidates[index];
        if let Some(fixed) = c.fixed {
            return fixed;
        }
        if let Some(inferred) = c.inferred.get() {
            return inferred;
        }
        let inferred = self.get_inferred_type_uncached(n, index, is_fixed, compare);
        n.candidates[index].inferred.set(Some(inferred));
        inferred
    }

    fn get_inferred_type_uncached(
        &mut self,
        n: &Inference,
        index: usize,
        is_fixed: bool,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> TypeId {
        let c = &n.candidates[index];
        let param = n.params[index];
        if param == TypeId::ERROR {
            return param;
        }
        if c.priority & PRIORITY_RETURN != 0 && c.covariant.contains(&TypeId::ANY) {
            self.type_arguments_from_any += 1;
        }
        // The type containing the signature has been instantiated. A clone already reflects that.
        let outer = if self.is_cloned_type_param(param) {
            MapperId::IDENTITY
        } else {
            match n.sig {
                Some(sig) => self.outer_mapper_of_sig(sig),
                None => n.conditional_outer_mapper,
            }
        };
        let mut inferred = None;
        let mut fallback = None;
        // The constraint of `param`, if it has been resolved.
        let mut extended = None;
        if let Some(sig) = n.sig {
            let covariant = if c.covariant.is_empty() {
                None
            } else {
                let (covariant, constraint) = self.covariant_inference(c, param, sig, is_fixed);
                extended = Some(constraint);
                Some(covariant)
            };
            let contravariant = if c.contravariant.is_empty() {
                None
            } else if c.priority & PRIORITY_IMPLIES_COMBINATION != 0 {
                Some(self.intersection(&c.contravariant))
            } else {
                Some(self.common_subtype(&c.contravariant))
            };
            if covariant.is_some() || contravariant.is_some() {
                // Prefer the covariant inference, unless it's `never` or `any`, or is one of
                // several candidates that disagree, or is assignable to no contravariant candidate,
                // or an inference for a parameter constrained by this one isn't assignable to it.
                let prefer_covariant = match (covariant, contravariant) {
                    (Some(_), None) => true,
                    (None, _) => false,
                    (Some(co), Some(_)) => {
                        !co.is_never()
                            && !self.is_any(co)
                            && c.contravariant.iter().any(|&t| self.is_assignable(co, t))
                            && (0..n.params.len()).all(|other| {
                                other != index
                                    && self.constraint_of_type_param(n.params[other]) != Some(param)
                                    || n.candidates[other]
                                        .covariant
                                        .iter()
                                        .all(|&t| self.is_assignable(t, co))
                            })
                    }
                };
                (inferred, fallback) = if prefer_covariant {
                    (covariant, contravariant)
                } else {
                    (contravariant, covariant)
                };
            } else if n.no_default {
                inferred = Some(TypeId::SILENT_NEVER);
            } else if let Some(default) = self.default_of_type_param(param) {
                // A default may mention the preceding parameters. This parameter and the ones after
                // it have no type yet.
                let mut default = self.instantiate(default, outer);
                if !self.is_closed_type(default) {
                    let unknowns: SmallVec<[TypeId; 4]> =
                        smallvec![TypeId::UNKNOWN; n.params.len() - index];
                    let backreference = self.mapper_from(&n.params[index..], &unknowns);
                    default = self.instantiate(default, backreference);
                    let so_far = self.non_fixing_mapper_comparing(n, default, compare);
                    default = self.instantiate(default, so_far);
                }
                inferred = Some(default);
            }
        } else {
            inferred = self.type_from_inference(c);
        }
        let provisional = inferred.unwrap_or(if n.any_default {
            TypeId::ANY
        } else {
            TypeId::UNKNOWN
        });
        let extended = match extended {
            Some(requested) => requested,
            None => self.constraint_of_type_param(param),
        };
        let Some(constraint) = extended else {
            return provisional;
        };
        let constraint = self.instantiate(constraint, outer);
        // Its constraint may refer back to it.
        c.inferred.set(Some(provisional));
        let so_far = self.non_fixing_mapper_comparing(n, constraint, compare);
        let constraint = self.instantiate(constraint, so_far);
        // An inference from only the contextual return type is still filtered in a recursive resolution of a call,
        // whose result can become the type of the enclosing declaration.
        if let Some(inference) = inferred
            && (!n.no_constraint_checks || c.priority == PRIORITY_RETURN)
        {
            let constraint_with_this = self.type_with_this_argument(constraint, inference);
            if !compare(self, inference, constraint_with_this)
                && !self.satisfies_constraint_in_outer_context(n, inference, constraint, compare)
            {
                // An inference from only the contextual return type is speculative anyway, so use
                // the part of it that satisfies the constraint.
                let filtered = if c.priority == PRIORITY_RETURN {
                    self.filter(inference, |k, m| compare(k, m, constraint_with_this))
                } else {
                    TypeId::NEVER
                };
                inferred = (!filtered.is_never()).then_some(filtered);
            }
        }
        match inferred {
            Some(ty) => ty,
            None => match fallback {
                Some(fallback) => {
                    let constraint_with_this = self.type_with_this_argument(constraint, fallback);
                    if compare(self, fallback, constraint_with_this) {
                        fallback
                    } else {
                        constraint
                    }
                }
                None => constraint,
            },
        }
    }

    /// True if the constraint of `ty`, a type parameter of the source signature, is related to
    /// `constraint` once it's instantiated with that signature's outer mapper.
    /// `instantiateSignature` clones the type parameters, so in tsgo `ty` has that constraint. Here
    /// an instantiated signature has the declared type parameters and a mapper.
    fn satisfies_constraint_in_outer_context(
        &mut self,
        n: &Inference,
        ty: TypeId,
        constraint: TypeId,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> bool {
        if n.source_outer_mapper == MapperId::IDENTITY
            || !matches!(self.data(ty), TypeData::TypeParam(..))
            || self.is_cloned_type_param(ty)
        {
            return false;
        }
        let Some(declared) = self.constraint_of_type_param(ty) else {
            return false;
        };
        let extended = self.instantiate(declared, n.source_outer_mapper);
        extended != declared && (extended == constraint || compare(self, extended, constraint))
    }

    /// `nonFixingMapper`, for the parameters `ty` mentions.
    pub(super) fn non_fixing_mapper(&mut self, n: &Inference, ty: TypeId) -> MapperId {
        self.non_fixing_mapper_comparing(n, ty, &mut |c, s, t| c.is_assignable(s, t))
    }

    fn non_fixing_mapper_comparing(
        &mut self,
        n: &Inference,
        ty: TypeId,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> MapperId {
        if !self.has_type_variables(ty) {
            return self.mapper_of_context_not_mentioned_in(ty);
        }
        let mut pairs = Vec::new();
        let mentioned = self.params_mentioned_in(ty, &n.params);
        for i in 0..n.params.len() {
            if mentioned[i] {
                let inferred = self.get_inferred_type_comparing(n, i, false, compare);
                pairs.push((n.params[i], inferred));
            }
        }
        if pairs.is_empty() {
            return self.mapper_of_context_not_mentioned_in(ty);
        }
        self.types().mapper(pairs)
    }

    /// Returns an inference context's mapper for a `ty` that mentions none of its type parameters.
    /// It isn't nil, so `instantiateType` replaces what has `ObjectFlags::HAS_OTHER_INSTANTIATION`.
    /// Only type parameters are looked up in a mapper, so the pair maps nothing.
    pub(super) fn mapper_of_context_not_mentioned_in(&self, ty: TypeId) -> MapperId {
        let flags = self.types().object_flags(ty);
        if flags.contains(ObjectFlags::HAS_OTHER_INSTANTIATION) {
            self.types().mapper_of(&[(TypeId::NEVER, TypeId::UNKNOWN)])
        } else {
            MapperId::IDENTITY
        }
    }

    /// `context.mapper`, for what `ty` mentions (`InferenceTypeMapper.Map`).
    pub(super) fn fixing_mapper(&mut self, n: &mut Inference, ty: TypeId) -> MapperId {
        if !self.may_mention_type_parameter(ty) {
            return self.mapper_of_context_not_mentioned_in(ty);
        }
        let mentioned = self.params_mentioned_in(ty, &n.params);
        let mut pairs = Vec::new();
        for i in 0..n.params.len() {
            if !mentioned[i] {
                continue;
            }
            if n.candidates[i].fixed.is_none() {
                self.infer_from_intra_expression_sites(n);
                n.clear_cached_inferences();
                n.candidates[i].fixed = Some(self.get_inferred_type(n, i, true));
            }
            pairs.push((n.params[i], self.get_inferred_type(n, i, true)));
        }
        if pairs.is_empty() {
            return self.mapper_of_context_not_mentioned_in(ty);
        }
        self.types().mapper(pairs)
    }

    /// `inferFromIntraExpressionSites`
    ///
    /// An inference can ask for the return type of a function whose `this` this context types. That fixes type
    /// parameters of this context, and infers from the same sites first, because the list is emptied after the loop.
    /// So during the loop the context is back in its slot, where `with_inference_context` finds it.
    fn infer_from_intra_expression_sites(&mut self, n: &mut Inference) {
        if n.intra_expression_inference_sites.is_empty() {
            return;
        }
        cold_path();
        let level = n.level;
        let mut state = self.spare_inference();
        state.params.clone_from(&n.params);
        (state.candidates).resize_with(n.params.len(), Candidate::default);
        (state.sig, state.source_outer_mapper) = (n.sig, n.source_outer_mapper);
        (state.level, state.is_state_only) = (level, true);
        state.is_second_pass = n.is_second_pass;
        let sites = n.intra_expression_inference_sites.clone();
        self.swap_with_inference_context(level, n);
        for (file, e, ty) in sites {
            if let Some(contextual_type) =
                self.contextual_type(file, e, ContextFlags::NO_CONSTRAINTS)
            {
                self.infer(&mut state, ty, contextual_type, 0);
            }
        }
        self.swap_with_inference_context(level, n);
        n.intra_expression_inference_sites.clear();
        state.reset_to_empty();
        self.spare_inferences.push(state);
    }

    /// Swaps `n` with the context at `level` of `inference_contexts`. One of them is the placeholder of
    /// `with_inference_context`. The `returnMapper` stays in the slot.
    fn swap_with_inference_context(&mut self, level: usize, n: &mut Inference) {
        if let Some(info) = self.inference_contexts.get_mut(level)
            && let Some(context) = info.context.as_deref_mut()
        {
            std::mem::swap(context, n);
            std::mem::swap(&mut context.return_context, &mut n.return_context);
        }
    }

    /// Runs `f` with the `InferenceInfo`s in `n.candidates`. An `InferenceState` borrows them from its context.
    #[inline]
    fn with_candidates<R>(
        &mut self,
        n: &mut Inference,
        f: impl FnOnce(&mut Self, &mut Inference) -> R,
    ) -> R {
        if !n.is_state_only {
            return f(self, n);
        }
        cold_path();
        self.swap_candidates_with_inference_context(n);
        let result = f(self, n);
        self.swap_candidates_with_inference_context(n);
        result
    }

    fn swap_candidates_with_inference_context(&mut self, n: &mut Inference) {
        if let Some(info) = self.inference_contexts.get_mut(n.level)
            && let Some(context) = info.context.as_deref_mut()
            && context.candidates.len() == n.candidates.len()
        {
            std::mem::swap(&mut context.candidates, &mut n.candidates);
        }
    }

    /// `core.Some(n.inferences, hasInferenceCandidatesOrDefault)`
    pub(super) fn has_inference_candidates_or_default(&self, n: &Inference) -> bool {
        (0..n.params.len()).any(|i| {
            let c = &n.candidates[i];
            !c.covariant.is_empty()
                || !c.contravariant.is_empty()
                || self.has_type_parameter_default(n.params[i])
        })
    }

    /// Maps every parameter to its current inference.
    pub(super) fn inference_mapper(&mut self, n: &Inference) -> MapperId {
        self.inference_mapper_comparing(n, &mut |c, s, t| c.is_assignable(s, t))
    }

    pub(super) fn inference_mapper_comparing(
        &mut self,
        n: &Inference,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> MapperId {
        let types: SmallVec<[TypeId; 4]> = (0..n.params.len())
            .map(|i| self.get_inferred_type_comparing(n, i, false, compare))
            .collect();
        self.mapper_from(&n.params, &types)
    }

    /// True if `param` occurs in `ty`, as far as can be told without resolving members.
    pub fn mentions(&self, ty: TypeId, param: TypeId) -> bool {
        self.any_type_in(ty, false, |t| t == param)
    }

    /// `couldContainTypeVariables`. True wherever `has_type_variables`, which is exact, is true,
    /// and for every type that the original doesn't look into. Inference to such a type finds no
    /// candidate, but resolves the parts of the source that it visits.
    pub(super) fn could_contain_type_variables(&self, ty: TypeId) -> bool {
        self.could_contain_type_variables_inlined(ty)
    }

    #[inline]
    fn could_contain_type_variables_inlined(&self, ty: TypeId) -> bool {
        let summary = self.types().summary(ty);
        let (flags, object_flags) = (summary.flags(), summary.object_flags());
        let has_type_variables = object_flags.contains(ObjectFlags::COULD_CONTAIN_TYPE_VARIABLES);
        if has_type_variables || flags & tf::INSTANTIABLE != 0 {
            return true;
        }
        if flags & (tf::OBJECT | tf::UNION_OR_INTERSECTION) == 0 {
            return false;
        }

        // `ObjectFlagsCouldContainTypeVariablesComputed`. Types share their parts. Without this
        // cache a part is visited once for each path to it, 2^n times in `type P1 = Pair<P0, P0>`
        // .. `type Pn = Pair<Pn-1, Pn-1>`.
        if let Some(known) = summary.could_contain_type_variables() {
            return known;
        }
        self.compute_could_contain_type_variables(ty)
    }

    #[cold]
    #[inline(never)]
    fn compute_could_contain_type_variables(&self, ty: TypeId) -> bool {
        // The worker reads the type, its mapper, its alias, and symbols' flags and declarations.
        let could_contain = self.could_contain_type_variables_worker(ty);
        (self.types()).set_could_contain_type_variables(ty, could_contain);
        could_contain
    }

    /// `couldContainTypeVariablesWorker`
    fn could_contain_type_variables_worker(&self, ty: TypeId) -> bool {
        let some = |types: &[TypeId]| types.iter().any(|&t| self.could_contain_type_variables(t));
        let generic_kinds = SymFlags::FUNCTION
            | SymFlags::METHOD
            | SymFlags::CLASS
            | SymFlags::TYPE_LITERAL
            | SymFlags::OBJECT_LITERAL;
        let (mapper, could_contain) = match self.data(ty) {
            TypeData::Ref { args, .. } | TypeData::Tuple { elems: args, .. } => match args {
                TypeArguments::Given(actual) => (MapperId::IDENTITY, some(actual)),
                TypeArguments::Deferred(deferred) => (deferred.mapper, true),
            },
            TypeData::Anon { origin, mapper } => {
                let could_contain = match *origin {
                    Origin::TypeLiteral(..)
                    | Origin::Mapped(..)
                    | Origin::ObjectLiteral(..)
                    | Origin::WidenedLiteral(..) => true,
                    Origin::ClassStatic(symbol)
                    | Origin::Function(symbol)
                    | Origin::EnumObject(symbol)
                    | Origin::Module(symbol)
                    | Origin::Namespace { module: symbol, .. } => {
                        let files = self.files();
                        files.flags(symbol).intersects(generic_kinds)
                            && !files.is_module_wrapper_symbol(symbol)
                    }
                    Origin::GlobalThis => false,
                };
                (*mapper, could_contain)
            }
            TypeData::Fns { mapper, .. } => (*mapper, true),
            TypeData::ReverseMapped { .. } => (MapperId::IDENTITY, true),
            TypeData::Union(types) | TypeData::Intersection(types) => (
                MapperId::IDENTITY,
                self.flags(ty) & tf::ENUM_LITERAL == 0 && some(types),
            ),
            TypeData::Synth(shape) => (
                shape.mapper,
                shape.is_object_rest_type()
                    || shape.instantiation_expression().is_some()
                    || shape.symbol_declared_at.is_some_and(|it| it.2.is_some()),
            ),
            _ => return false,
        };
        // `getObjectTypeInstantiation`: an instantiation could contain what the type arguments for
        // its outer type parameters could.
        if mapper != MapperId::IDENTITY {
            let mut type_arguments = self.types().mapping(mapper).iter().map(|pair| pair.1);
            return type_arguments.any(|t| self.could_contain_type_variables(t));
        }
        could_contain && !self.is_non_generic_top_level_type(ty)
    }

    /// `isNonGenericTopLevelType`
    fn is_non_generic_top_level_type(&self, ty: TypeId) -> bool {
        self.alias_symbol_of_type(ty)
            .is_some_and(|alias| self.is_non_generic_top_level_alias(alias))
    }

    /// `isNonGenericTopLevelType` for a type whose `alias.symbol` is `alias`.
    pub(super) fn is_non_generic_top_level_alias(&self, alias: Sym) -> bool {
        let declarations = self.files().decls_of(alias);
        let Some((file, declaration)) = declarations.iter().find_map(|&(file, decl)| match decl {
            Decl::Alias(declaration) => Some((file, declaration)),
            _ => None,
        }) else {
            return false;
        };
        // Declared there, it has type arguments exactly if it has type parameters.
        let (hir, bound) = (self.hir(file), self.bound(file));
        let parent = bound.scope_of_declaration(hir, Decl::Alias(declaration));
        hir[declaration].type_params.is_empty()
            && bound
                .scopes
                .get(parent.idx())
                .is_some_and(|scope| scope.kind == ScopeKind::File)
    }

    /// True if instantiating `ty` may map a type parameter.
    pub(super) fn may_mention_type_parameter(&self, ty: TypeId) -> bool {
        self.types()
            .object_flags(ty)
            .intersects(ObjectFlags::COULD_CONTAIN_TYPE_VARIABLES | ObjectFlags::HAS_REVERSE_MAPPED)
    }

    /// `mentions` for each of `params`, in a single traversal of `ty`.
    pub(super) fn params_mentioned_in(&self, ty: TypeId, params: &[TypeId]) -> SmallVec<[bool; 4]> {
        let mut mentioned: SmallVec<[bool; 4]> = smallvec![false; params.len()];
        // With signatures, because the caller fixes the inference for each parameter that is mentioned.
        self.any_type_in(ty, true, |t| {
            if let Some(i) = params.iter().position(|&p| p == t) {
                mentioned[i] = true;
            }
            false
        });
        mentioned
    }

    /// True if `found` returns true for `ty` or one of its constituents, as far as can be
    /// determined without resolving members. Also true where that can't be determined. A type
    /// refers only to types created before it, and each is visited once, however deeply nested.
    /// With `all`, signatures are traversed too, so the result is always exact. An alias's type
    /// arguments aren't traversed: `getObjectTypeInstantiation` leaves a type unchanged if it
    /// mentions none of its outer type parameters, whatever it's an alias of.
    pub(super) fn any_type_in(
        &self,
        ty: TypeId,
        all: bool,
        mut found: impl FnMut(TypeId) -> bool,
    ) -> bool {
        let mut left: SmallVec<[TypeId; 16]> = smallvec![ty];
        let mut signatures: SmallVec<[SigId; 4]> = SmallVec::new();
        // The first few are searched linearly.
        let mut seen: SmallVec<[TypeId; 16]> = SmallVec::new();
        let mut seen_later = crate::util::FxHashSet::default();
        while let Some(ty) = left.pop() {
            if found(ty) {
                return true;
            }
            if !self.may_mention_type_parameter(ty) || seen.contains(&ty) {
                continue;
            }
            if seen.len() < seen.inline_size() {
                seen.push(ty);
            } else if !seen_later.insert(ty) {
                continue;
            }
            if self.list_parts(ty, all, &mut left, &mut signatures) {
                return true;
            }
        }
        false
    }

    /// Where `any_type_in` goes on from `ty`. True where it can't tell. `signatures` is empty before and behind.
    #[inline(never)]
    pub(super) fn list_parts(
        &self,
        ty: TypeId,
        all: bool,
        left: &mut SmallVec<[TypeId; 16]>,
        signatures: &mut SmallVec<[SigId; 4]>,
    ) -> bool {
        let values = |mapper: MapperId| self.types().mapping(mapper).iter().map(|pair| pair.1);
        match self.data(ty) {
            TypeData::Union(types) | TypeData::Intersection(types) => {
                left.extend_from_slice(types);
            }
            TypeData::Ref { args, .. } | TypeData::Tuple { elems: args, .. } => match args {
                TypeArguments::Given(actual) => left.extend_from_slice(actual),
                TypeArguments::Deferred(deferred) => left.extend(values(deferred.mapper)),
            },
            TypeData::Template { types, .. } => left.extend_from_slice(types),
            TypeData::Anon { mapper, .. }
            | TypeData::Fns { mapper, .. }
            | TypeData::Cond { mapper, .. } => left.extend(values(*mapper)),
            TypeData::Synth(shape) => {
                if all {
                    signatures.extend(shape.call().iter().chain(shape.construct()).copied());
                } else if !shape.call().is_empty() || !shape.construct().is_empty() {
                    return true;
                }
                for p in &shape.props {
                    match p.source {
                        PropSource::Type(t)
                        | PropSource::Copy(t, ..)
                        | PropSource::ReverseMapped(t, _) => left.push(t),
                        _ => {
                            left.extend(values(p.mapper));
                            left.extend(self.types().separate_key(p));
                        }
                    }
                }
                left.extend(shape.index().iter().map(|i| i.value));
                left.extend(values(shape.mapper));
            }
            TypeData::IndexedAccess { obj, index, .. } => left.extend([*obj, *index]),
            TypeData::Substitution { base, constraint } => left.extend([*base, *constraint]),
            // `instantiateReverseMappedType` instantiates all three.
            TypeData::ReverseMapped {
                source, mapped, of, ..
            } => {
                left.extend([*source, *mapped, *of]);
            }
            TypeData::Keyof(t)
            | TypeData::StringMapping { ty: t, .. }
            | TypeData::Marker(Marker::Distributed(t)) => left.push(*t),
            _ => {}
        }
        while let Some(sig) = signatures.pop() {
            match self.types().sig(sig) {
                SigData::Decl { mapper, .. } | SigData::Construct { mapper, .. } => {
                    left.extend(values(*mapper))
                }
                SigData::DefaultConstruct { base, mapper, .. } => {
                    signatures.extend(*base);
                    left.extend(values(*mapper));
                }
                SigData::Synth(SynthSig {
                    params,
                    ret,
                    this,
                    of,
                    ..
                }) => {
                    left.extend(params.iter().map(|p| p.ty).chain([*ret]).chain(*this));
                    signatures.extend_from_slice(of);
                }
                SigData::WithReturn { sig, ret } => {
                    signatures.push(*sig);
                    left.push(*ret);
                }
            }
        }
        false
    }
}

/// The arguments of `applyToReturnTypes`'s callback.
struct ReturnTypePair {
    s: TypeId,
    t: TypeId,
}

/// Tracks which members of two lists `inferFromMatchingTypes` has matched. Empty until one is.
#[derive(Default)]
struct Matched {
    sources: SmallVec<[bool; 8]>,
    targets: SmallVec<[bool; 8]>,
}

impl Matched {
    /// Marks the source and the target at these indices as matched. `lengths` are the two lists'
    /// lengths.
    fn add(&mut self, source: usize, target: usize, lengths: (usize, usize)) {
        if self.sources.is_empty() {
            self.sources.resize(lengths.0, false);
            self.targets.resize(lengths.1, false);
        }
        (self.sources[source], self.targets[target]) = (true, true);
    }

    fn remove_from(&self, sources: &mut Unmatched<'_>, targets: &mut Unmatched<'_>) {
        if self.sources.is_empty() {
            return;
        }
        fn left(list: &[TypeId], matched: &[bool]) -> Unmatched<'static> {
            let left = list.iter().zip(matched).filter(|it| !*it.1);
            Unmatched::Owned(left.map(|it| *it.0).collect())
        }
        *sources = left(sources, &self.sources);
        *targets = left(targets, &self.targets);
    }
}

/// The kind of type `inferToMultipleTypes` infers to.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Multiple {
    Union,
    Intersection,
    /// The branches of a conditional type.
    Branches,
}
