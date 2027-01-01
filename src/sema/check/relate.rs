//! Type relations: whether a value of one type can be used where another type is expected.
//!
//! Follows `internal/checker/relater.go` of TypeScript 7.1 function by function. The names in
//! `backticks` at the head of a function are the names used there. `REPORT` is `reportErrors`. Code
//! that only serves error elaboration is in `explain_relation.rs`.

use super::commit::{NotShared, VarianceClaim};
use super::explain_relation::{
    Chain, ErrorState, chain_depth, is_same_chain, visibility_to_string,
};
use super::infer::{Inference, PRIORITY_ALWAYS_STRICT, PRIORITY_NO_CONSTRAINTS};
use super::links::MappedPart;
use super::related::FileSpan;
use super::shape::{IgnoreReturnTypes, IgnoreThisTypes, PartialMatch};
use super::shortcuts::task_fact;
use super::*;
use crate::check::services::SignatureKind;
use crate::util::{FxHashSet, FxHasher, Window, Windowed};
use smallvec::SmallVec;
use std::collections::hash_map::Entry;
use std::hash::Hasher;
use std::ops::{BitAnd, BitAndAssign};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum Relation {
    Assignable = 0,
    /// A subtype that is also no less specific. Used for union subtype reduction.
    StrictSubtype = 1,
    /// The two types may share a value. Used for `===` and type assertions.
    Comparable = 2,
    Subtype = 4,
    Identity = 5,
}

impl Relation {
    /// `relation == assignableRelation || relation == comparableRelation`
    #[inline]
    pub(super) fn is_lenient(self) -> bool {
        matches!(self, Relation::Assignable | Relation::Comparable)
    }

    #[inline]
    pub(super) fn is_subtype(self) -> bool {
        matches!(self, Relation::Subtype | Relation::StrictSubtype)
    }
}

/// `MAYBE` means true, assuming that a comparison in progress succeeds. `UNKNOWN` only occurs
/// during a variance computation.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct Ternary(u8);

impl Ternary {
    pub(super) const FALSE: Ternary = Ternary(0);
    pub(super) const UNKNOWN: Ternary = Ternary(1);
    pub(super) const MAYBE: Ternary = Ternary(3);
    pub(super) const TRUE: Ternary = Ternary(0xff);

    #[inline]
    pub(super) fn holds(self) -> bool {
        self.0 != 0
    }

    #[inline]
    pub(super) fn of(value: bool) -> Ternary {
        if value { Ternary::TRUE } else { Ternary::FALSE }
    }
}

impl BitAnd for Ternary {
    type Output = Ternary;
    #[inline]
    fn bitand(self, other: Ternary) -> Ternary {
        Ternary(self.0 & other.0)
    }
}

impl BitAndAssign for Ternary {
    #[inline]
    fn bitand_assign(&mut self, other: Ternary) {
        self.0 &= other.0;
    }
}

// IntersectionState
pub(super) const STATE_NONE: u8 = 0;
/// The source is a constituent of an intersection.
pub(super) const STATE_SOURCE: u8 = 1;
/// The target is a constituent of an intersection.
pub(super) const STATE_TARGET: u8 = 2;
/// The source is an object literal that has already been checked for excess properties.
pub(super) const STATE_REGULAR: u8 = 4;

// RecursionFlags and ExpandingFlags
pub(super) const REC_SOURCE: u8 = 1;
pub(super) const REC_TARGET: u8 = 2;
pub(super) const REC_BOTH: u8 = 3;
/// In `Relater::expanding`, a side expands from one declared alias to the next only. See `is_among_declared_aliases`.
const REC_AMONG_ALIASES: u8 = 2;

// RelationComparisonResult
pub(super) const SUCCEEDED: u8 = 1;
pub(super) const FAILED: u8 = 2;
const REPORTS_UNMEASURABLE: u8 = 8;
const REPORTS_UNRELIABLE: u8 = 16;
pub(super) const COMPLEXITY_OVERFLOW: u8 = 32;

/// A comparison shares its first entries right away (`Task::may_write_immediately`). Once it has stored this many, the
/// rest wait for the commit. If the comparison then exceeds its budget (2859), the task is discarded, and they are
/// discarded with it. The task that rechecks the file has to exceed the budget too, and an entry that it finds doesn't
/// count toward it.
const ENTRIES_SHARED_RIGHT_AWAY: i32 = 1024;

/// How many pairs of types `Checker::follow_comparison` enters for one comparison.
const MOST_COMPARISONS_FOLLOWED: usize = 64;

// VarianceFlags
pub(super) const INVARIANT: u8 = 0;
pub(super) const COVARIANT: u8 = 1;
pub(super) const CONTRAVARIANT: u8 = 2;
pub(super) const BIVARIANT: u8 = 3;
pub(super) const INDEPENDENT: u8 = 4;
pub(super) const VARIANCE_MASK: u8 = 7;
pub(super) const UNMEASURABLE: u8 = 8;
const UNRELIABLE: u8 = 16;
pub(super) const ALLOWS_STRUCTURAL_FALLBACK: u8 = UNMEASURABLE | UNRELIABLE;

// SignatureCheckMode
pub(super) const BIVARIANT_CALLBACK: u8 = 1;
pub(super) const STRICT_CALLBACK: u8 = 2;
const IGNORE_RETURN_TYPES: u8 = 4;
pub(super) const STRICT_ARITY: u8 = 8;
pub(super) const STRICT_TOP_SIGNATURE: u8 = 16;
pub(super) const CALLBACK: u8 = BIVARIANT_CALLBACK | STRICT_CALLBACK;
/// `incompatibleErrorReporter` is `reportIncompatibleConstructSignatureReturn`. Set with `reportErrors` only.
const CONSTRUCT_SIGNATURE: u8 = 32;

/// `getRelationKey`: the source, the target, and flags. The low four bits of the flags are the
/// relation, and the bits above are the intersection state.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) struct Key(TypeId, TypeId, u32);

/// Flag of a `Key` for two generic type references. The two ids of such a key are the halves of a
/// hash. `LOCAL` in the first half means the hash includes a task-local id.
const GENERIC_KEY: u32 = 0x80;
/// In place of the relation in a `Key`: the entry is the answer to a question of `aot::Queries` whether the first type is assignable to the second.
const QUESTION_KEY: u8 = 3;

#[derive(Copy, Clone)]
pub(super) struct Question {
    entries: i32,
    literal: Option<(FileId, u32, u32)>,
}

impl Key {
    /// True if the hash includes a task-local id. Another task hashes the same two references differently, so the entry
    /// is useless to it.
    #[inline]
    fn is_hash_of_own_ids(self) -> bool {
        self.2 & GENERIC_KEY != 0 && self.0.is_local()
    }
}

impl Windowed for Key {
    const FITS_IN_SLOT: bool = true;

    #[inline]
    fn window(&self) -> Window {
        match self.2 & GENERIC_KEY {
            0 => Window::of_type(self.0.0.max(self.1.0)),
            _ => Window::of_hash(self),
        }
    }

    /// The window has the other bits of the higher id.
    #[inline(always)]
    fn in_slot(&self) -> Option<crate::util::KeyInSlot> {
        const { assert!(Window::IDS <= 8) };
        let Key(TypeId(source), TypeId(target), flags) = *self;
        if flags & GENERIC_KEY != 0 {
            cold_path();
            return None;
        }
        Some(crate::util::KeyInSlot {
            word: source.min(target),
            rest: (source.max(target) << 8 | u32::from(source > target) << 7 | flags) as u16,
        })
    }
}

impl MaybeLocal for Key {
    #[inline]
    fn is_local(&self) -> bool {
        self.0.is_local() || self.1.is_local()
    }
}

/// This can't use the tuple's implementation, because the halves of a hash aren't ids.
impl Follow for Key {
    #[inline]
    fn visit<V: Visitor>(&self, visitor: &mut V) {
        let Key(source, target, flags) = *self;
        if flags & GENERIC_KEY == 0 {
            visitor.ty(source);
            visitor.ty(target);
        } else {
            visitor.plain(&(source.0, target.0));
        }
        visitor.plain(&flags);
    }

    #[inline]
    fn is_bound(&self, own: &OwnStore) -> bool {
        if self.2 & GENERIC_KEY == 0 {
            (self.0, self.1).is_bound(own)
        } else {
            self.is_hash_of_own_ids()
        }
    }
}

/// The state of `keyBuilder.writeGenericTypeReferences`.
struct GenericKeyBuilder {
    hasher: FxHasher,
    /// The type parameters written by index so far. The source and the target share the list.
    type_params: [TypeId; 8],
    type_param_count: usize,
    /// True if a constrained type parameter was written by id.
    constrained: bool,
    /// True if an id with `LOCAL` was written.
    has_own_id: bool,
}

impl GenericKeyBuilder {
    /// Returns the index of `param` in `type_params`, appending it if it's new. Returns `None` if the list is full.
    fn type_param_index(&mut self, param: TypeId) -> Option<usize> {
        if let Some(index) = self.type_params[..self.type_param_count]
            .iter()
            .position(|&known| known == param)
        {
            return Some(index);
        }
        *self.type_params.get_mut(self.type_param_count)? = param;
        self.type_param_count += 1;
        Some(self.type_param_count - 1)
    }
}

/// The variables that `structuredTypeRelatedToWorker` shares with its closure `relateVariances`.
/// The last two are read only under `reportErrors`.
#[derive(Default)]
struct WorkerState {
    variance_check_failed: bool,
    original_error_chain: Chain,
    save_error_state: ErrorState,
}

/// State of one top-level relation check and all the comparisons nested in it.
pub(super) struct Relater {
    pub(super) relation: Relation,
    /// The two types `check_type_related_to` was called with. `NEVER` in a relater created elsewhere.
    top_source: TypeId,
    top_target: TypeId,
    /// The comparisons in progress and those that succeeded assuming the ones in progress succeed.
    maybe_keys: Vec<Key>,
    /// `maybeKeysSet`: the keys in `maybe_keys`, from the point where there are many of them until
    /// there are none. Otherwise it's empty, because most comparisons are only a few levels deep,
    /// and searching the list is cheaper than adding a key here and removing it.
    maybe_keys_set: FxHashSet<Key>,
    /// Each type with its push number. See `is_at_least_as_new`.
    pub(super) source_stack: Vec<(TypeId, u32)>,
    pub(super) target_stack: Vec<(TypeId, u32)>,
    /// What the comparisons in progress compare without pushing it on its stack, as members of unions, each with the
    /// number that it would have there.
    not_pushed: Vec<(TypeId, u32)>,
    /// An `OnStack` for each entry in a prefix of each stack, filled in by `is_last_deeply_nested`.
    source_identities: Vec<OnStack>,
    target_identities: Vec<OnStack>,
    pub(super) expanding: u8,
    /// `Checker::scopes_begun` when it was taken.
    first_scope: u64,
    pub(super) overflow: bool,
    /// True if a cached `COMPLEXITY_OVERFLOW` entry answered one of the comparisons.
    hit_cached_overflow: bool,
    /// True if `related` has already applied its own rules to `top_source` and `top_target`: no simple rule
    /// relates them, and they aren't an object type and a primitive. Consumed by the first comparison.
    is_from_related: bool,
    /// The key with which `related` missed the cache for `top_source` and `top_target`, with its
    /// `constrained`. Consumed by the first comparison that needs a key.
    top_key: Option<(Key, bool)>,
    pub(super) relation_count: i32,
    /// The check answers a question of `aot::Queries` and `relation_count` began at what such a question may cost.
    is_for_query: bool,
    /// `relation_count` once the comparison has stored `ENTRIES_SHARED_RIGHT_AWAY` entries.
    waits_for_commit_below: i32,
    /// `Checker::cycles` at the start of the check. Once it has changed, no result is cacheable.
    cycles: u64,
    /// True if failures are recorded in `failed` instead of the relation cache. That's the case in
    /// the non-reporting run that precedes a reporting run where tsgo has no such run
    /// (`check_type_related_to_ex`). It must leave the cache as tsgo's run would find it. If it succeeds, no run
    /// follows, and `failures_to_store` go into the cache, where tsgo's only run has put them.
    pub(super) stores_failures_locally: bool,
    failed: FxHashSet<Key>,
    /// Each with its entry, and whether it replaces the entry that is there.
    failures_to_store: Vec<(Key, u8, Stored, bool)>,
    /// The comparisons in `maybe_keys` for which another comparison has stored an entry in
    /// `Checker::relations_of_this_task` while this one waited for a return type. See
    /// `Checker::take_over_any_return_comparisons`.
    replaces: Vec<Key>,
    /// True if `compareTypes` of `compareSignaturesRelated` is `compareTypesAssignable`. Each pair
    /// of types is then a separate check, and nothing else in this relater is used.
    compares_types_assignable: bool,
    /// `errorNode`. An end of `0` means the end of the token at the start. This field and the
    /// following ones are read only under `reportErrors`.
    pub(super) error_node: FileSpan,
    /// `headMessage` of the first comparison, which consumes it.
    pub(super) head_message: Option<u32>,
    /// `errorChain`
    pub(super) error_chain: Chain,
    /// `relatedInfo`
    pub(super) related_info: Vec<Reported>,
    /// Set for one call of `properties_related_to_ex`: members that the source lacks and that the brought declarations
    /// alone have added to the target are reported last, so that what the program has done wrong by itself is found.
    reports_brought_members_last: bool,
    /// What that call answers: it has passed over such members.
    lacks_brought_members: bool,
}

impl Relater {
    pub(super) fn new(relation: Relation, cycles: u64, first_scope: u64) -> Relater {
        Relater {
            relation,
            top_source: TypeId::NEVER,
            top_target: TypeId::NEVER,
            maybe_keys: Vec::new(),
            maybe_keys_set: FxHashSet::default(),
            source_stack: Vec::new(),
            target_stack: Vec::new(),
            not_pushed: Vec::new(),
            source_identities: Vec::new(),
            target_identities: Vec::new(),
            expanding: 0,
            first_scope,
            overflow: false,
            hit_cached_overflow: false,
            is_from_related: false,
            top_key: None,
            relation_count: 2_000_000,
            is_for_query: false,
            waits_for_commit_below: 2_000_000 - ENTRIES_SHARED_RIGHT_AWAY,
            cycles,
            stores_failures_locally: false,
            failed: FxHashSet::default(),
            failures_to_store: Vec::new(),
            replaces: Vec::new(),
            compares_types_assignable: false,
            error_node: (FileId(0), 0, 0),
            head_message: None,
            error_chain: None,
            related_info: Vec::new(),
            reports_brought_members_last: false,
            lacks_brought_members: false,
        }
    }

    /// `r.relationCount = count`, at the start of a comparison.
    #[inline]
    pub(super) fn set_relation_count(&mut self, count: i32) {
        self.relation_count = count;
        self.waits_for_commit_below = count - ENTRIES_SHARED_RIGHT_AWAY;
    }

    #[inline]
    fn has_maybe_key(&self, key: Key) -> bool {
        if self.maybe_keys_set.is_empty() {
            return self.maybe_keys.contains(&key);
        }

        cold_path();
        self.maybe_keys_set.contains(&key)
    }

    #[inline]
    fn push_maybe_key(&mut self, key: Key) {
        self.maybe_keys.push(key);
        if !self.maybe_keys_set.is_empty()
            || self.maybe_keys.len() > shortcuts::MAYBE_KEYS_LINEAR_LIMIT
        {
            self.add_to_maybe_keys_set(key);
        }
    }

    #[inline(never)]
    fn add_to_maybe_keys_set(&mut self, key: Key) {
        if !self.maybe_keys_set.is_empty() {
            self.maybe_keys_set.insert(key);
        } else {
            self.maybe_keys_set.extend(self.maybe_keys.iter().copied());
        }
    }

    #[inline]
    fn pop_maybe_key(&mut self) -> Option<Key> {
        let key = self.maybe_keys.pop()?;
        if !self.maybe_keys_set.is_empty() {
            cold_path();
            self.maybe_keys_set.remove(&key);
        }
        Some(key)
    }

    #[inline]
    fn forget_maybe_keys_from(&mut self, start: usize) {
        while self.maybe_keys.len() > start {
            if self.pop_maybe_key().is_none() {
                break;
            }
        }
    }
}

/// The fallback of `getPropertyOfType` for properties that a type doesn't have itself: the global
/// types that every function and every object is an instance of.
pub(super) struct Inherited<'p> {
    globals: [Atom; 3],
    count: usize,
    /// The members of the first `requested` entries of `globals`.
    members: [Option<Members<'p>>; 3],
    requested: usize,
}

/// A member of a union that is the type of an object literal, as `create_reduced_union` asks about it.
struct LiteralMember<'p> {
    members: Members<'p>,
    /// The names of the properties that it requires and that `Object` lacks. Whatever has no property of its own under one of
    /// them lacks the property (`getUnmatchedProperty`), and then `properties_related_to_ex` ends every relation but identity
    /// at its first question.
    required: SmallVec<[Atom; 4]>,
    /// False if every literal of the union has all of them.
    may_be_lacked: bool,
}

/// The members of a union that are types of object literals, and which members each of them has to be held against.
#[derive(Default)]
pub(super) struct LiteralsOfUnion<'p> {
    /// By the place of the member in the union. Empty where the literals are few: each is held against every member then,
    /// which affects speed alone.
    literals: Vec<Option<LiteralMember<'p>>>,
    /// The places of the members that every literal is held against, ascending: those that are no literals, and the literals
    /// that require nothing.
    held_against_by_all: Vec<usize>,
    /// By name, the places of the literals that are found under it, ascending. A literal is found under one of the names that
    /// it requires: the one that the fewest of the literals have.
    by_required_name: FxHashMap<Atom, Vec<usize>>,
}

impl LiteralsOfUnion<'_> {
    const FEW: usize = 8;

    /// True if both members are literals and the first lacks a property that the second requires.
    pub(super) fn lacks_required_property(&self, source: usize, target: usize) -> bool {
        let (Some(Some(source)), Some(Some(target))) =
            (self.literals.get(source), self.literals.get(target))
        else {
            return false;
        };
        let has = |name: Atom| source.members.resolved.prop(name).is_some();
        target.may_be_lacked && !target.required.iter().all(|&name| has(name))
    }

    /// The places of the members that the one at `place` has to be held against: it lacks a property that each other member
    /// requires. `None`: all of them.
    pub(super) fn held_against(&self, place: usize) -> Option<PlacesInOrder<'_>> {
        let literal = self.literals.get(place)?.as_ref()?;
        let mut lists: SmallVec<[&[usize]; 8]> = SmallVec::new();
        lists.push(&self.held_against_by_all[..]);
        let names = literal.members.shape().props.iter().map(|prop| prop.name);
        lists.extend(names.filter_map(|name| Some(&self.by_required_name.get(&name)?[..])));
        // Going through all the members costs less than stops at most of them. That affects speed alone.
        let held: usize = lists.iter().map(|list| list.len()).sum();
        if 2 * held > self.literals.len() {
            return None;
        }
        Some(PlacesInOrder { lists })
    }
}

/// Goes through ascending lists that share no place, in ascending order. Whoever stops early pays for what was taken.
pub(super) struct PlacesInOrder<'a> {
    lists: SmallVec<[&'a [usize]; 8]>,
}

impl Iterator for PlacesInOrder<'_> {
    type Item = usize;

    fn next(&mut self) -> Option<usize> {
        let heads = self.lists.iter_mut().filter(|list| !list.is_empty());
        let first = heads.min_by_key(|list| list[0])?;
        let (&place, rest) = first.split_first()?;
        *first = rest;
        Some(place)
    }
}

/// Identity shared by all instantiations of one declaration.
pub(super) type RecursionId = (u8, u32, u32);

/// Sentinel `RecursionId`: deciding whether the type has a given identity takes more than an
/// equality test.
const NOT_PLAIN: RecursionId = (u8::MAX, 0, 0);

/// The facts that `is_last_deeply_nested` caches about a type on a stack.
#[derive(Copy, Clone)]
pub(super) struct OnStack {
    /// `plain_recursion_identity`
    identity: RecursionId,
    /// `identity_bit` of every identity that `has_matching_recursion_identity` can accept for the type, now or later.
    may_match: u64,
}

impl OnStack {
    pub(super) const UNKNOWN: OnStack = OnStack {
        identity: NOT_PLAIN,
        may_match: u64::MAX,
    };

    /// False if `has_matching_recursion_identity` is.
    #[inline]
    pub(super) fn may_have(&self, identity: RecursionId) -> bool {
        self.may_match & identity_bit(identity) != 0
    }

    /// False if the last type of a stack has no recursion identity in common with another, and all of them are known.
    #[inline]
    pub(super) fn may_last_recur(stack: &[OnStack]) -> bool {
        stack.split_last().is_some_and(|(last, below)| {
            below.iter().fold(0, |bits, it| bits | it.may_match) & last.may_match != 0
        })
    }
}

/// Returns one of 64 bits for `identity`.
#[inline]
fn identity_bit(identity: RecursionId) -> u64 {
    let word = u64::from(identity.1) << 32 | u64::from(identity.2) ^ u64::from(identity.0) << 28;
    1 << (word.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 58)
}

/// Tells `reset_maybe_stack` what to do with the keys it pops.
#[derive(Copy, Clone)]
enum MaybeKeys {
    /// Don't store an entry for them.
    Forgotten,
    /// They succeeded. A key that has an entry already keeps it.
    Succeeded,
    /// They succeeded, and the result replaces the entry that a key may already have. A comparison
    /// that elaborates begins at a key whose entry is a failure, which an overflow may have cut
    /// off. See also `recursive_type_related_to`.
    SucceededReplacing,
}

/// The result of `Checker::recursive_relation_key`.
struct RecursiveRelationKey {
    key: Key,
    /// See `Checker::relation_key`.
    constrained: bool,
    /// True if `related` has already looked up the key in the cache and missed.
    missed: bool,
}

/// The result of `Checker::undefined_stripped_target_if_needed`.
struct StrippedTarget<'p> {
    /// The target's constituents, if it's a union.
    targets: &'p [TypeId],
    /// The range of constituents that are stripped.
    skipped: std::ops::Range<usize>,
    /// How many remain.
    count: usize,
    /// True if the source's constituents may be a mapping of the remaining ones.
    corresponds: bool,
}

/// A union with fewer members is searched for each type on its own. See `Checker::contains_type`.
const MANY_TARGETS: usize = 512;

/// One pass over the constituents of a large union, beside those of another. Both are in `CompareTypes` order.
#[derive(Default)]
struct LiteralWalk<'p> {
    ahead: &'p [TypeId],
    only_literals: bool,
    /// All that is ahead, literals or not, until a type of the other union is not among it.
    members: &'p [TypeId],
}

/// How many types `a` and `b` have in common from the start.
fn common_prefix_len(a: &[TypeId], b: &[TypeId]) -> usize {
    const BLOCK: usize = 32;
    let (blocks_of_a, blocks_of_b) = (a.as_chunks::<BLOCK>().0, b.as_chunks::<BLOCK>().0);
    let equal = blocks_of_a.iter().zip(blocks_of_b);
    let from = BLOCK * equal.take_while(|(a, b)| a == b).count();
    let rest = a[from..].iter().zip(&b[from..]);
    from + rest.take_while(|(a, b)| a == b).count()
}

// Type kind predicates for callers that already have the `TypeData`.

/// `Checker::is_object_type`
#[inline]
pub(super) fn is_object_kind(data: &TypeData) -> bool {
    matches!(
        data,
        TypeData::Ref { .. }
            | TypeData::Tuple { .. }
            | TypeData::Anon { .. }
            | TypeData::Fns { .. }
            | TypeData::Synth(_)
            | TypeData::ReverseMapped { .. }
    )
}

#[inline]
fn is_type_param_kind(data: &TypeData) -> bool {
    matches!(
        data,
        TypeData::TypeParam(..) | TypeData::ThisParam(_) | TypeData::Marker(_)
    )
}

#[inline]
fn is_union_or_intersection_kind(data: &TypeData) -> bool {
    matches!(data, TypeData::Union(_) | TypeData::Intersection(_))
}

/// `TypeFlagsInstantiable`
#[inline]
fn is_instantiable_kind(data: &TypeData) -> bool {
    matches!(
        data,
        TypeData::TypeParam(..)
            | TypeData::ThisParam(_)
            | TypeData::Marker(_)
            | TypeData::IndexedAccess { .. }
            | TypeData::Cond { .. }
            | TypeData::Substitution { .. }
            | TypeData::Keyof(_)
            | TypeData::Template { .. }
            | TypeData::StringMapping { .. }
    )
}

/// `TypeFlagsStructuredOrInstantiable`
#[inline]
fn is_structured_or_instantiable_kind(data: &TypeData) -> bool {
    is_object_kind(data) || is_union_or_intersection_kind(data) || is_instantiable_kind(data)
}

/// `Checker::is_primitive`
#[inline]
fn is_primitive_kind(data: &TypeData) -> bool {
    match data {
        TypeData::Intrinsic(intrinsic) => !matches!(
            intrinsic,
            Intrinsic::Unresolved
                | Intrinsic::Any
                | Intrinsic::Error
                | Intrinsic::Auto
                | Intrinsic::IntrinsicMarker
                | Intrinsic::Wildcard
                | Intrinsic::NonInferrableAny
                | Intrinsic::Unknown
                | Intrinsic::Never
                | Intrinsic::SilentNever
                | Intrinsic::UnreachableNever
                | Intrinsic::ImplicitNever
                | Intrinsic::UniqueLiteral
                | Intrinsic::Object
        ),
        TypeData::StringLit { .. }
        | TypeData::NumberLit { .. }
        | TypeData::BigIntLit { .. }
        | TypeData::BoolLit { .. }
        | TypeData::EnumLit { .. }
        | TypeData::Enum { .. }
        | TypeData::UniqueSymbol { .. }
        | TypeData::Template { .. }
        | TypeData::StringMapping { .. } => true,
        _ => false,
    }
}

/// True for two string literal types, two number literal types, two bigint literal types, or two boolean
/// literal types. An enum member doesn't count. If the two are regular and differ, no rule of
/// `isSimpleTypeRelatedTo` relates them, in either direction and under any relation, because each rule requires
/// a flag that neither has. Nothing else relates them either, because neither is structured or instantiable.
#[inline]
fn are_literals_of_one_kind(source: &TypeData, target: &TypeData) -> bool {
    matches!(
        (source, target),
        (TypeData::StringLit { .. }, TypeData::StringLit { .. })
            | (TypeData::NumberLit { .. }, TypeData::NumberLit { .. })
            | (TypeData::BigIntLit { .. }, TypeData::BigIntLit { .. })
            | (TypeData::BoolLit { .. }, TypeData::BoolLit { .. })
    )
}

/// `Checker::is_fresh_literal`
#[inline]
pub(super) fn is_fresh_literal_kind(data: &TypeData) -> bool {
    matches!(
        *data,
        TypeData::StringLit { fresh: true, .. }
            | TypeData::NumberLit { fresh: true, .. }
            | TypeData::BigIntLit { fresh: true, .. }
            | TypeData::BoolLit { fresh: true, .. }
            | TypeData::EnumLit { fresh: true, .. }
            | TypeData::Enum { fresh: true, .. }
    )
}

#[inline]
fn is_generic_tuple_kind(data: &TypeData) -> bool {
    matches!(data, TypeData::Tuple { flags, .. } if flags.iter().any(|f| f.contains(ElemFlags::VARIADIC)))
}

#[inline]
fn is_mapped_kind(data: &TypeData) -> bool {
    matches!(
        data,
        TypeData::Anon {
            origin: Origin::Mapped(..),
            ..
        }
    )
}

/// `Checker::is_mapped_or_reverse_mapped_type`
#[inline]
fn is_mapped_or_reverse_mapped_kind(data: &TypeData) -> bool {
    is_mapped_kind(data) || matches!(data, TypeData::ReverseMapped { .. })
}

/// `Checker::is_object_literal_type`
#[inline]
pub(super) fn is_object_literal_kind(data: &TypeData) -> bool {
    match data {
        TypeData::Anon {
            origin: Origin::ObjectLiteral(..),
            ..
        } => true,
        TypeData::Synth(shape) => shape.literal.is_of_expression() || shape.literal.is_of_pattern(),
        _ => false,
    }
}

/// `Checker::is_fresh_object_literal_type`
#[inline]
pub(super) fn is_fresh_object_literal_kind(data: &TypeData) -> bool {
    match data {
        TypeData::Anon {
            origin: Origin::ObjectLiteral(.., is_fresh),
            ..
        } => *is_fresh,
        TypeData::Synth(shape) => shape.literal.is_of_expression() && !shape.is_regular,
        _ => false,
    }
}

/// `normalized` returns a type of this kind unchanged.
#[inline]
fn is_normalized_kind(data: &TypeData) -> bool {
    match data {
        TypeData::Union(_)
        | TypeData::Intersection(_)
        | TypeData::IndexedAccess { .. }
        | TypeData::Cond { .. }
        | TypeData::Keyof(_)
        | TypeData::Substitution { .. } => false,
        // `t.AsTypeReference().node != nil`
        TypeData::Ref { args, .. } => args.as_deferred().is_none(),
        TypeData::Tuple { elems, .. } => {
            elems.as_deferred().is_none() && !is_generic_tuple_kind(data)
        }
        _ => !is_fresh_literal_kind(data),
    }
}

/// See `Checker::derived_sig`. Never 0.
#[derive(Copy, Clone)]
pub(super) enum DerivedSig {
    Erased = 1,
    Base = 2,
}

/// See `are_variances_order_independent`.
const LARGEST_CYCLE: usize = 16;

/// One operand of a comparison, as an index into the `stacks` of `is_deeply_nested_type`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum RelationSide {
    Source = 0,
    Target = 1,
}

impl<'p, 's> Checker<'p, 's> {
    pub fn is_assignable(&mut self, source: TypeId, target: TypeId) -> bool {
        self.related(source, target, Relation::Assignable)
    }

    pub fn is_strict_subtype(&mut self, source: TypeId, target: TypeId) -> bool {
        self.related(source, target, Relation::StrictSubtype)
    }

    pub fn is_subtype(&mut self, source: TypeId, target: TypeId) -> bool {
        self.related(source, target, Relation::Subtype)
    }

    pub fn is_comparable(&mut self, source: TypeId, target: TypeId) -> bool {
        self.related(source, target, Relation::Comparable)
    }

    pub fn are_comparable(&mut self, a: TypeId, b: TypeId) -> bool {
        !self.are_different_literals(a, b) && (self.is_comparable(a, b) || self.is_comparable(b, a))
    }

    /// True if the two types are literals of one kind, or enum members, with different values. Then
    /// `related` is false for each relation in both directions.
    #[inline]
    pub(super) fn are_different_literals(&self, a: TypeId, b: TypeId) -> bool {
        let (a_data, b_data) = (self.data(a), self.data(b));
        if let (&TypeData::EnumLit { value: a, .. }, &TypeData::EnumLit { value: b, .. }) =
            (a_data, b_data)
        {
            // A member that is `NaN` is the same type as itself.
            return a != b && !Self::is_equal_value(a, b);
        }
        are_literals_of_one_kind(a_data, b_data)
            && self.regular_as(a, a_data).0 != self.regular_as(b, b_data).0
    }

    pub(super) fn is_identical(&mut self, a: TypeId, b: TypeId) -> bool {
        self.related(a, b, Relation::Identity)
    }

    // ───────────────────────────── type kinds, as the relation classifies them
    // ─────────────────────────────

    #[inline]
    pub(super) fn is_type_param(&self, ty: TypeId) -> bool {
        self.is_kind(ty, tf::TYPE_PARAMETER)
    }

    #[inline]
    pub(super) fn is_intersection(&self, ty: TypeId) -> bool {
        self.is_kind(ty, tf::INTERSECTION)
    }

    #[inline]
    pub(super) fn is_union_or_intersection(&self, ty: TypeId) -> bool {
        self.is_kind(ty, tf::UNION_OR_INTERSECTION)
    }

    /// `TypeFlagsInstantiable`
    #[inline]
    pub(super) fn is_instantiable(&self, ty: TypeId) -> bool {
        self.is_kind(ty, tf::INSTANTIABLE)
    }

    /// `TypeFlagsPrimitive`, which `boolean` and an enum have even though they're unions.
    #[inline]
    pub(super) fn has_primitive_flag(&self, ty: TypeId) -> bool {
        self.has_primitive_flag_as(ty, self.data(ty))
    }

    /// `data` is the `TypeData` of `ty`.
    #[inline]
    fn has_primitive_flag_as(&self, ty: TypeId, data: &TypeData) -> bool {
        match data {
            TypeData::Union(_) => self.is_boolean(ty) || self.union_enum_symbol(ty).is_some(),
            _ => is_primitive_kind(data),
        }
    }

    /// `TypeId::plain`, with the `TypeData` of the result. `data` is the `TypeData` of `ty`.
    #[inline]
    fn plain_as(&self, ty: TypeId, data: &'p TypeData<'p>) -> (TypeId, &'p TypeData<'p>) {
        let plain = ty.plain();
        if plain == ty {
            (ty, data)
        } else {
            (plain, self.data(plain))
        }
    }

    /// Returns a literal type as an annotation would denote it, with the `TypeData` of the result.
    /// `data` is the `TypeData` of `ty`.
    #[inline]
    fn regular_as(&self, ty: TypeId, data: &'p TypeData<'p>) -> (TypeId, &'p TypeData<'p>) {
        if is_fresh_literal_kind(data) {
            cold_path();
            let ty = self.with_freshness(ty, false);
            return (ty, self.data(ty));
        }
        (ty, data)
    }

    /// `normalized`, with the `TypeData` of the result. `data` is the `TypeData` of `ty`.
    #[inline]
    fn normalized_as(
        &mut self,
        ty: TypeId,
        data: &'p TypeData<'p>,
        writing: bool,
    ) -> (TypeId, &'p TypeData<'p>) {
        if matches!(
            data,
            TypeData::Anon { .. }
                | TypeData::Fns { .. }
                | TypeData::Synth(_)
                | TypeData::TypeParam(..)
                | TypeData::Intrinsic(_)
        ) {
            return (ty, data);
        }
        self.normalized_as_of_other_kind(ty, data, writing)
    }

    #[inline(never)]
    fn normalized_as_of_other_kind(
        &mut self,
        ty: TypeId,
        data: &'p TypeData<'p>,
        writing: bool,
    ) -> (TypeId, &'p TypeData<'p>) {
        // `ObjectFlagsIdenticalBaseTypeCalculated`, and no equivalent base type.
        if is_normalized_kind(data)
            && (!matches!(data, TypeData::Ref { .. })
                || self.p.equivalent_base_types.get(&self.task, &ty) == Some(None))
        {
            return (ty, data);
        }
        if matches!(data, TypeData::Union(_)) && !self.may_be_reduced(ty) {
            return (ty, data);
        }
        let normalized = match data {
            TypeData::Union(_) | TypeData::Intersection(_) => {
                let simpler = self.normalized_union_or_intersection(ty, data, writing);
                if simpler == ty {
                    return (ty, data);
                }
                self.normalized(simpler, writing)
            }
            _ => self.normalized(ty, writing),
        };
        if normalized == ty {
            return (ty, data);
        }
        (normalized, self.data(normalized))
    }

    /// Returns the enum that a member belongs to. An enum maps to itself.
    fn enum_of(&self, symbol: Sym) -> Sym {
        if self.files().flags(symbol).contains(SymFlags::ENUM_MEMBER) {
            self.files()
                .sym(symbol.file, self.files().symbol(symbol).parent)
        } else {
            symbol
        }
    }

    /// `t.symbol` of a union that has `TypeFlagsEnumLiteral`: the enum whose declared type it is
    /// (`getDeclaredTypeOfEnum`).
    pub(super) fn union_enum_symbol(&self, ty: TypeId) -> Option<Sym> {
        let (alias, _) = self.stored_alias(ty)?;
        self.files()
            .flags(*alias)
            .intersects(SymFlags::ENUM)
            .then_some(*alias)
    }

    /// `data` is the `TypeData` of `ty`.
    #[inline]
    fn is_definitely_non_nullable_as(&self, ty: TypeId, data: &TypeData) -> bool {
        (self.has_primitive_flag_as(ty, data) && !self.is_nullish(ty))
            || is_object_kind(data)
            || ty == TypeId::OBJECT
    }

    pub(super) fn is_generic_tuple_type(&self, ty: TypeId) -> bool {
        matches!(self.data(ty), TypeData::Tuple { flags, .. } if flags.iter().any(|f| f.contains(ElemFlags::VARIADIC)))
    }

    /// `anyFunctionType`: the type of a context sensitive function under `CheckModeSkipContextSensitive`.
    pub(super) fn any_function_type(&self) -> TypeId {
        *self.any_function_type.get_or_init(|| {
            self.synth(Shape {
                literal: Literalness::SkippedFunction,
                ..Shape::new_in(self.arena)
            })
        })
    }

    fn is_any_function_shape(shape: &StoredShape) -> bool {
        shape.literal == Literalness::SkippedFunction && Self::has_no_members(shape)
    }

    fn has_no_members(shape: &StoredShape) -> bool {
        shape.props.is_empty()
            && shape.call().is_empty()
            && shape.construct().is_empty()
            && shape.index().is_empty()
    }

    /// `is_any_function_shape` for the shape that `listed` was built from.
    fn is_any_function_listed(listed: &Listed) -> bool {
        listed.literal == Literalness::SkippedFunction && Self::lists_nothing(listed)
    }

    /// `has_no_members` for the shape that `listed` was built from.
    fn lists_nothing(listed: &Listed) -> bool {
        listed.props.is_empty()
            && listed.call.is_empty()
            && listed.construct.is_empty()
            && listed.index.is_empty()
    }

    /// `t.symbol != nil` for a synthesized object type. Not exact for the type of a signature, see
    /// `Shape::has_no_instantiable_symbol`.
    pub(super) fn shape_has_symbol(shape: &StoredShape) -> bool {
        !(shape.has_no_instantiable_symbol()
            || matches!(
                shape.literal,
                Literalness::EmptyObject
                    | Literalness::OfUnknown
                    | Literalness::AutoArray
                    | Literalness::OfLiteralKeyof
            )
            || Self::is_any_function_shape(shape))
    }

    /// `isEmptyResolvedType` of the resolved members of `ty`.
    fn is_empty_resolved_type(&mut self, ty: TypeId) -> bool {
        self.is_empty_resolved_type_as(ty, self.data(ty))
    }

    #[inline]
    fn is_empty_resolved_type_as(&mut self, ty: TypeId, data: &TypeData) -> bool {
        if self.class_members_by_name.is_on
            && let Some(is_empty) = self.is_empty_unlisted_class(ty)
        {
            return is_empty;
        }
        !matches!(data, TypeData::Synth(shape) if Self::is_any_function_shape(shape))
            && (self.members(ty)).is_some_and(|m| Self::lists_nothing(m.whole_shape()))
    }

    /// `isEmptyObjectType`
    pub(super) fn is_empty_object_type(&mut self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::Union(parts) => {
                let is_large = parts.len() >= unions::MANY_MEMBERS;
                if is_large && let Some(&is_empty) = self.unions_with_empty_member.get(&ty) {
                    return is_empty;
                }
                let is_empty = !self.has_only_unrelated_classes(ty)
                    && parts.iter().any(|&p| self.is_empty_object_type(p));
                if is_large && self.inheriting.is_empty() {
                    self.unions_with_empty_member.insert(ty, is_empty);
                }
                is_empty
            }
            TypeData::Intersection(parts) => parts.iter().all(|&p| self.is_empty_object_type(p)),
            _ if ty == TypeId::OBJECT => true,
            data => {
                is_object_kind(data)
                    && !(is_mapped_kind(data) && self.is_generic(ty))
                    && self.is_empty_resolved_type_as(ty, data)
            }
        }
    }

    /// `IsEmptyAnonymousObjectType`. If a type is created without its members, they count only once
    /// something else has resolved them (`ObjectFlagsMembersResolved`) or is instantiating them.
    /// Until the instantiation is done there are none.
    pub(super) fn is_empty_anonymous_object_type(&mut self, ty: TypeId) -> bool {
        if matches!(ty, TypeId::EMPTY_OBJECT | TypeId::EMPTY_TYPE_LITERAL) {
            cold_path();
            return true;
        }
        // `newAnonymousType` takes the members as an argument. `checkObjectLiteral`, `getSpreadType`,
        // `getRestType` and `getWidenedTypeOfObjectLiteral` call it. `instantiateAnonymousType` doesn't.
        let mapper = match self.data(ty) {
            // `getTypeWithSyntheticDefaultImportType` gives its result the symbol of a type literal
            // without members.
            TypeData::Synth(shape)
                if matches!(
                    shape.literal,
                    Literalness::SyntheticDefault | Literalness::SyntheticDefaultLiteral
                ) =>
            {
                return true;
            }
            TypeData::Synth(shape) => Some(shape.mapper),
            TypeData::Anon {
                origin: Origin::ObjectLiteral(..) | Origin::WidenedLiteral(..),
                mapper,
            } => {
                cold_path();
                Some(*mapper)
            }
            // `ObjectFlagsMapped`, without `ObjectFlagsAnonymous`.
            TypeData::Anon {
                origin: Origin::Mapped(..),
                ..
            } => return false,
            // `len(getMembersOfSymbol(t.symbol)) == 0`: the body of a generic alias.
            &TypeData::Anon {
                origin: Origin::TypeLiteral(file, node),
                ..
            } if matches!(self.hir(file)[node].kind, TypeNodeKind::Object(members) if members.is_empty()) =>
            {
                return true;
            }
            TypeData::Anon { .. } | TypeData::ReverseMapped { .. } => None,
            _ => return false,
        };
        if mapper.is_some_and(|mapper| !self.is_instantiating(mapper)) {
            return self.is_empty_resolved_type(ty);
        }
        match self.resolved_members(ty) {
            Some(members) => Self::lists_nothing(members.whole_shape()),
            None => self.has_no_members_in_place(ty),
        }
    }

    /// `isUnknownLikeUnionType`: `undefined | null | {}`
    fn is_unknown_like_union_type(&mut self, ty: TypeId) -> bool {
        let parts = self.parts(ty);
        if !self.p.files.options.strict_null_checks || parts.len() < 3 {
            return false;
        }
        // The constituents are in the order of `CompareTypes`, which starts with the flags.
        let (mut has_undefined, mut has_null) = (false, false);
        for p in parts.iter().take_while(|p| self.flags(**p) <= tf::NULL) {
            has_undefined |= p.is_undefined();
            has_null |= p.is_null();
        }
        if !(has_undefined && has_null) {
            return false;
        }
        // `ObjectFlagsIsUnknownLikeUnionComputed`: the first answer sticks, no matter what's resolved later.
        let known = self.task_facts.get(ty);
        if known & task_fact::UNKNOWN_LIKE_UNION_COMPUTED != 0 {
            return known & task_fact::IS_UNKNOWN_LIKE_UNION != 0;
        }
        let before = self.non_cacheable_mark();
        let is_unknown_like = parts
            .iter()
            .any(|&p| self.is_empty_anonymous_object_type(p));
        if before == self.non_cacheable_mark() {
            let all = task_fact::UNKNOWN_LIKE_UNION_COMPUTED | task_fact::IS_UNKNOWN_LIKE_UNION;
            let facts = match is_unknown_like {
                true => all,
                false => task_fact::UNKNOWN_LIKE_UNION_COMPUTED,
            };
            self.task_facts.replace(ty, all, facts);
        }
        is_unknown_like
    }

    fn has_call_or_construct_signatures(&mut self, ty: TypeId) -> bool {
        self.members(ty).is_some_and(|m| m.has_signatures())
    }

    /// `getNonMissingTypeOfSymbol`: the type of a property as used in comparisons.
    pub(super) fn type_of_prop_as_read(&mut self, prop: &Prop, mapper: MapperId) -> TypeId {
        let ty = self.type_of_prop(prop, mapper);
        self.remove_missing_type(ty, prop.flags.contains(PropFlags::OPTIONAL))
    }

    /// `property_in_type`, for looking up several names in sequence. `inherited` is `inherited_of`
    /// the shape of `members`. `ty` is the type that has `members`.
    #[inline(always)]
    pub(super) fn property_among(
        &mut self,
        ty: TypeId,
        members: &Members<'p>,
        inherited: &mut Inherited<'p>,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        match members.resolved.prop(name) {
            Some(_) if self.is_type_only_member(ty, name) => None,
            Some(prop) => Some((prop, members.mapper)),
            None if self.is_outside_inherited_names(name) => None,
            None => self.augmented_property(ty, inherited, name),
        }
    }

    /// `getPropertyOfType(source, name)` in `propertiesRelatedTo`. `source_lookup` is the union to look
    /// the name up in, or else the type and members to pass to `property_among`.
    #[inline]
    fn property_of_source(
        &mut self,
        source_lookup: (Option<TypeId>, TypeId, Members<'p>),
        inherited: &mut Inherited<'p>,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        match source_lookup {
            (Some(union), ..) => self.get_property_of_type(union, name),
            (None, ty, members) => self.property_among(ty, &members, inherited, name),
        }
    }

    /// True if `propertiesRelatedTo` looks the target's property `tp` up in the source (`getPropertyOfType`):
    /// `getUnmatchedProperty` does for a property that the source must have, and the loop over the target's properties
    /// does for one that it compares.
    fn looks_up_property_of_source(
        &self,
        tp: &Prop,
        require_optional_properties: bool,
        excluded: &[Atom],
        optionals_only: bool,
        target_is_class: bool,
    ) -> bool {
        let is_optional = tp.flags.contains(PropFlags::OPTIONAL);
        let partial = PropFlags::READ_PARTIAL | PropFlags::WRITE_PARTIAL;
        let must_be_matched = (require_optional_properties
            || !is_optional && !tp.flags.intersects(partial))
            && !self.is_static_private_name(tp);
        let is_compared = !(excluded.contains(&tp.name)
            || optionals_only && !is_optional
            || target_is_class && tp.name == known::prototype);
        must_be_matched || is_compared
    }

    /// `None` if `ty` isn't the type of an object literal.
    fn literal_member(&mut self, ty: TypeId) -> Option<LiteralMember<'p>> {
        if !is_object_literal_kind(self.data(ty)) {
            return None;
        }
        let members = self.members(ty)?;
        // `anyFunctionType` has the properties of `Function` too.
        let mut inherited = self.inherited_of(members.shape());
        if inherited.count != 1 {
            return None;
        }
        let mut required = SmallVec::new();
        for tp in &members.shape().props {
            if !tp.flags.contains(PropFlags::OPTIONAL)
                && !self.is_static_private_name(tp)
                && self.inherited_property(&mut inherited, tp.name).is_none()
            {
                required.push(tp.name);
            }
        }
        Some(LiteralMember {
            members,
            required,
            may_be_lacked: true,
        })
    }

    pub(super) fn literals_of_union(&mut self, members: &[TypeId]) -> LiteralsOfUnion<'p> {
        let mut found = LiteralsOfUnion::default();
        let is_literal = |&&m: &&TypeId| is_object_literal_kind(self.data(m));
        if members.len() <= LiteralsOfUnion::FEW
            || members.iter().filter(is_literal).count() <= LiteralsOfUnion::FEW
        {
            return found;
        }
        found.literals = members.iter().map(|&m| self.literal_member(m)).collect();
        let mut owners: FxHashMap<Atom, u32> = FxHashMap::default();
        for literal in found.literals.iter().flatten() {
            for prop in &literal.members.shape().props {
                *owners.entry(prop.name).or_default() += 1;
            }
        }
        let many = found.literals.iter().flatten().count() as u32;
        for literal in found.literals.iter_mut().flatten() {
            literal.may_be_lacked = literal.required.iter().any(|name| owners[name] < many);
        }
        for (place, literal) in found.literals.iter().enumerate() {
            let required = literal
                .iter()
                .flat_map(|literal| literal.required.iter().copied());
            match required.min_by_key(|name| owners[name]) {
                Some(name) => found.by_required_name.entry(name).or_default().push(place),
                None => found.held_against_by_all.push(place),
            }
        }
        found
    }

    pub(super) fn inherited_of(&self, shape: &Listed) -> Inherited<'p> {
        let mut globals = [known::Object; 3];
        let mut count = 0;
        if Self::is_any_function_listed(shape) {
            // `anyFunctionType` has the properties of `Function`.
            globals[0] = known::Function;
            count = 1;
        } else if !(shape.call.is_empty() && shape.construct.is_empty()) {
            if self.p.files.options.strict_bind_call_apply {
                globals[0] = if shape.call.is_empty() {
                    known::NewableFunction
                } else {
                    known::CallableFunction
                };
                count = 1;
            }
            globals[count] = known::Function;
            count += 1;
        }
        Inherited {
            globals,
            count: count + 1,
            members: [None; 3],
            requested: 0,
        }
    }

    /// `getPropertyOfType`: includes the properties that every function and every object has.
    /// `members` are those of `ty`.
    pub(super) fn property_in_type(
        &mut self,
        ty: TypeId,
        members: &Members<'p>,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        match members.resolved.prop(name) {
            Some(_) if self.is_type_only_member(ty, name) => None,
            Some(prop) => Some((prop, members.mapper)),
            None if self.is_outside_inherited_names(name) => None,
            None => {
                let mut inherited = self.inherited_of(members.shape());
                self.augmented_property(ty, &mut inherited, name)
            }
        }
    }

    /// `getPropertyOfType(ty, name)` where `ty` doesn't have `name` itself. `inherited` is
    /// `inherited_of` the shape of `ty`.
    fn augmented_property(
        &mut self,
        ty: TypeId,
        inherited: &mut Inherited<'p>,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        let found = self.inherited_property(inherited, name)?;
        let TypeData::Intersection(parts) = self.data(ty) else {
            return Some(found);
        };
        // `createUnionOrIntersectionProperty`: each constituent has the properties of its own
        // function type and of `Object`. The result is the property of the intersection of the
        // global types in which the constituents find `name`.
        let mut globals: SmallVec<[TypeId; 4]> = SmallVec::new();
        for &part in parts.iter() {
            let part = self.reduced_apparent_type(part);
            // A union has properties and no signature.
            let part_inherited = if self.is_union(part) {
                self.inherited_of(&Shape::new_in(self.arena).into())
            } else {
                let Some(members) = self.members(part) else {
                    continue;
                };
                self.inherited_of(members.shape())
            };
            for &global in &part_inherited.globals[..part_inherited.count] {
                let global = self.plain_global_ref(global);
                let has_name = |it: Members<'p>| it.resolved.prop(name).is_some();
                if self.members(global).is_some_and(has_name) {
                    if !globals.contains(&global) {
                        globals.push(global);
                    }
                    break;
                }
            }
        }
        if globals.len() < 2 {
            return Some(found);
        }
        let all = self.intersection(&globals);
        let members = self.members(all)?;
        Some((members.resolved.prop(name)?, members.mapper))
    }

    /// `global_ref` without type arguments.
    #[inline]
    pub(super) fn plain_global_ref(&mut self, name: Atom) -> TypeId {
        if let Some(known) = self.p.plain_global_refs.get(&self.task, &name) {
            return known;
        }
        let scope = self.begin_scope();
        let global = self.global_ref(name, &[]);
        match self.end_scope_as(scope, false) {
            Ok(stored) => (self.p.plain_global_refs).insert(&self.task, name, global, stored),
            Err(_) => global,
        }
    }

    /// Fills `Checker::inherited_names` and `Checker::inherited_name_set`. Leaves them unchanged if
    /// one of the four global types doesn't exist, or doesn't exist yet.
    #[cold]
    fn note_inherited_names(&mut self) {
        let before = self.non_cacheable_mark();
        let mut names = [0; 4];
        let mut name_set = FxHashSet::default();
        let mut are_members_stored = true;
        for global in [
            known::Object,
            known::Function,
            known::CallableFunction,
            known::NewableFunction,
        ] {
            let global = self.plain_global_ref(global);
            let Some(members) = self.members(global) else {
                return;
            };
            are_members_stored &= self.resolved_members(global).is_some();
            for prop in &members.shape().props {
                names[prop.name.0 as usize / 64 % 4] |= 1 << (prop.name.0 % 64);
                name_set.insert(prop.name);
            }
        }
        if self.non_cacheable_mark() == before {
            self.inherited_names = names;
            self.inherited_name_set = are_members_stored.then_some(name_set);
        }
    }

    /// True if `inherited_property` never finds `name`, for any type, and doesn't resolve anything on the way.
    pub(super) fn is_never_inherited(&self, name: Atom) -> bool {
        let n = name.0 as usize;
        let name_set = self.inherited_name_set.as_ref();
        self.inherited_names != [0; 4]
            && (self.inherited_names[n / 64 % 4] & 1 << (n % 64) == 0
                || name_set.is_some_and(|names| !names.contains(&name)))
    }

    #[inline]
    fn is_outside_inherited_names(&self, name: Atom) -> bool {
        let n = name.0 as usize;
        self.inherited_names[n / 64 % 4] & 1 << (n % 64) == 0 && self.inherited_names != [0; 4]
    }

    fn inherited_property(
        &mut self,
        from: &mut Inherited<'p>,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        if self.inherited_names == [0; 4] {
            self.note_inherited_names();
        }
        let n = name.0 as usize;
        if self.inherited_names != [0; 4] && self.inherited_names[n / 64 % 4] & 1 << (n % 64) == 0 {
            return None;
        }
        cold_path();
        for i in 0..from.count {
            if i == from.requested {
                let global = self.plain_global_ref(from.globals[i]);
                from.members[i] = self.members(global);
                from.requested += 1;
            }
            if let Some(members) = from.members[i]
                && let Some(prop) = members.resolved.prop(name)
            {
                return Some((prop, members.mapper));
            }
        }
        None
    }

    // ───────────────────────────── the question ─────────────────────────────

    /// `isTypeRelatedTo`
    pub(super) fn related(&mut self, source: TypeId, target: TypeId, relation: Relation) -> bool {
        let is_trial = std::mem::take(&mut self.is_trial_comparison);
        let entries_for_query = self.relation_entries_for_query.take();
        if source == target {
            return true;
        }
        // A relation check made while a type is being simplified doesn't go through `enter`.
        if self.is_stack_low() {
            self.bailed_out();
            return false;
        }
        // FOR SPEED: the first rules of `isSimpleTypeRelatedTo`, before the regular type of a literal is created.
        if relation != Relation::Identity
            && match target {
                TypeId::STRING => self.flags(source) == tf::STRING_LITERAL,
                TypeId::NUMBER => self.flags(source) == tf::NUMBER_LITERAL,
                TypeId::ANY => true,
                TypeId::UNKNOWN => relation != Relation::StrictSubtype,
                _ => false,
            }
        {
            return true;
        }
        let (sd, td) = (self.data(source), self.data(target));
        // Every rule uses the flags, which all variants of `undefined` and of `null` share.
        let ((source, sd), (target, td)) = (self.plain_as(source, sd), self.plain_as(target, td));
        let ((source, sd), (target, td)) =
            (self.regular_as(source, sd), self.regular_as(target, td));
        if source == target {
            return true;
        }
        if are_literals_of_one_kind(sd, td) || Self::are_enum_members_with_other_values(sd, td) {
            return false;
        }
        if relation == Relation::Comparable
            && entries_for_query.is_none()
            && let Some(is_related) =
                self.is_literal_comparable_to_union_of_units((source, sd), (target, td))
        {
            return is_related;
        }
        let are_objects = is_object_kind(sd) && is_object_kind(td);
        if relation != Relation::Identity {
            if relation == Relation::Comparable
                && !target.is_never()
                && self.is_simple_type_related_to(target, td, source, sd, relation, None)
                || self.is_simple_type_related_to(source, sd, target, td, relation, None)
            {
                return true;
            }
        } else if !are_objects {
            let (source_flags, target_flags) = (self.flags(source), self.flags(target));
            if (source_flags | target_flags)
                & (tf::UNION_OR_INTERSECTION
                    | tf::INDEXED_ACCESS
                    | tf::CONDITIONAL
                    | tf::SUBSTITUTION)
                == 0
            {
                // Types that may simplify to another form are excluded, so the flags are the same.
                if source_flags != target_flags {
                    return false;
                }
                if source_flags & tf::SINGLETON != 0 {
                    return true;
                }
            }
        }
        // `isRelatedToEx`: an object type is related to a primitive by a simple rule or not at all.
        if relation != Relation::Identity
            && is_object_kind(sd)
            && self.has_primitive_flag_as(target, td)
        {
            return false;
        }
        // The first test of `is_related_to_ex`, which needs no `Relater`.
        if let TypeData::Template { texts, .. } = td
            && relation != Relation::Identity
            && self.is_definitely_not_related_to_template_literal(sd, texts, relation)
        {
            return false;
        }
        let mut missed = None;
        if are_objects {
            let key = self.relation_key_as(source, sd, target, td, relation, STATE_NONE);
            if entries_for_query.is_none()
                && let Some(entry) = self.known_relation(&key.0)
            {
                // A hit raises what the comparison raised when it ran. So a variance has the same `UNMEASURABLE` and
                // `UNRELIABLE` whichever measurement, on whichever thread, compared the two types first.
                self.reliability |= entry & (REPORTS_UNMEASURABLE | REPORTS_UNRELIABLE);
                // The comparison of these two types was aborted when it ran.
                if entry & COMPLEXITY_OVERFLOW != 0 {
                    cold_path();
                    self.relation_too_complex = true;
                }
                return entry & SUCCEEDED != 0;
            }
            missed = Some(key);
        }
        if is_structured_or_instantiable_kind(sd) || is_structured_or_instantiable_kind(td) {
            let around = self.is_comparing_for_query;
            self.is_comparing_for_query |= entries_for_query.is_some();
            let is_related = self.check_type_related_to(
                source,
                target,
                relation,
                missed,
                is_trial,
                entries_for_query,
                STATE_NONE,
            );
            self.is_comparing_for_query = around;
            return is_related;
        }
        false
    }

    /// `checkTypeRelatedToEx` without an `errorNode`, so an overflow is reported at `c.currentNode`.
    /// `related` has found no simple rule for the two types. `missed` is the key of its cache miss,
    /// if it did a lookup. For `is_trial`, see `Relater::stores_failures_locally`. In that case the caller
    /// has the `errorNode`, and `relation_too_complex` tells it to report 2859 there.
    /// `entries_for_query`: see `Relater::is_for_query`.
    fn check_type_related_to(
        &mut self,
        source: TypeId,
        target: TypeId,
        relation: Relation,
        missed: Option<(Key, bool)>,
        is_trial: bool,
        entries_for_query: Option<i32>,
        state: u8,
    ) -> bool {
        let question = || Key(source, target, u32::from(QUESTION_KEY | state << 4));
        if entries_for_query.is_some()
            && let Some(entry) = self.p.relations.get(&self.task, &question())
        {
            self.relation_too_complex |= entry & COMPLEXITY_OVERFLOW != 0;
            return entry & SUCCEEDED != 0;
        }
        let (cuts, outermost) = (self.cuts(), self.serial_of_outermost());
        if cuts != 0 && !is_trial {
            cold_path();
            let (key, _) = self.relation_key(source, target, relation, state, false);
            if let Some(&(under, is_related)) = self.relations_cut_short.get(&key)
                && under == outermost
            {
                self.cut_short_again();
                return is_related;
            }
        }
        let is_outermost = self.begin_comparison(None);
        let mut r = self
            .free_relaters
            .pop()
            .unwrap_or_else(|| Box::new(Relater::new(relation, self.cycles, self.scopes_begun)));
        r.relation = relation;
        r.top_source = source;
        r.top_target = target;
        let count = self.initial_relation_count(relation);
        r.set_relation_count(entries_for_query.map_or(count, |entries| count.min(entries)));
        r.is_for_query = entries_for_query.is_some();
        r.cycles = self.cycles;
        // Under the identity relation `related` uses other rules.
        r.is_from_related = relation != Relation::Identity;
        r.top_key = missed;
        r.stores_failures_locally = is_trial;
        r.first_scope = self.scopes_begun;
        let scope = entries_for_query.map(|_| self.begin_scope());
        let question_around = self.question_in_progress;
        let relations_of_question_around = match (entries_for_query, question_around) {
            (Some(_), Some(_)) => {
                let own = self.spare_relations_of_query.pop().unwrap_or_default();
                Some(std::mem::replace(&mut self.relations_of_query, own))
            }
            _ => None,
        };
        if let Some(entries) = entries_for_query {
            let literal = self.span_of_object_literal(source);
            self.question_in_progress = Some(Question { entries, literal });
        }
        let result = self.is_related_to_ex::<false>(&mut r, source, target, REC_BOTH, state);
        self.question_in_progress = question_around;
        let stored = scope.and_then(|scope| self.end_scope(scope).ok());
        let is_for_query = std::mem::take(&mut r.is_for_query);
        let overflow = r.overflow;
        // `relationCount <= 0`. Running out of native stack isn't a complexity overflow.
        let has_run_out = r.relation_count <= 0 || is_for_query;
        let is_too_complex = overflow && has_run_out && self.cycles == r.cycles;
        let hit_cached_overflow = r.hit_cached_overflow;
        r.maybe_keys.clear();
        if !r.maybe_keys_set.is_empty() {
            r.maybe_keys_set.clear();
        }
        r.source_stack.clear();
        r.target_stack.clear();
        r.not_pushed.clear();
        r.source_identities.clear();
        r.target_identities.clear();
        r.expanding = 0;
        r.overflow = false;
        r.hit_cached_overflow = false;
        r.replaces.clear();
        if is_trial {
            cold_path();
            r.failed.clear();
            if overflow || is_for_query || !result.holds() {
                r.failures_to_store.clear();
            }
            for (key, entry, stored, replaces) in r.failures_to_store.drain(..) {
                match replaces {
                    true => self.set_relation(key, entry, stored),
                    false => self.insert_relation(key, entry, stored),
                }
            }
        }
        self.free_relaters.push(r);
        self.end_comparison(is_outermost);
        if is_too_complex {
            cold_path();
            if !is_for_query {
                self.set_relation_overflow(source, target, relation);
            }
            self.relation_too_complex = true;
            if !is_trial && !is_for_query {
                let types = [Arg::Type(source), Arg::Type(target)];
                self.error_about_comparison_at_current_node(&types);
            }
        } else if hit_cached_overflow && !overflow && !result.holds() {
            cold_path();
            // `reportRelationError`: the overflow replaces the relation error only if it was
            // recorded for `source` and `target`.
            let (key, _) = self.relation_key(source, target, relation, STATE_NONE, false);
            if self
                .p
                .relations
                .get(&self.task, &key)
                .is_some_and(|entry| entry & COMPLEXITY_OVERFLOW != 0)
            {
                self.relation_too_complex = true;
            }
        }
        let is_related = !overflow && result.holds();
        if is_for_query {
            self.forget_relations_of_query();
            if let Some(around) = relations_of_question_around {
                let own = std::mem::replace(&mut self.relations_of_query, around);
                self.spare_relations_of_query.push(own);
            }
            // Where the native stack runs low, or a cycle is found, depends on more than the two types.
            if let Some(stored) = stored
                && self.cuts() == cuts
                && (!overflow || is_too_complex)
            {
                let entry = match is_related {
                    true => SUCCEEDED,
                    false if !overflow => FAILED,
                    false => FAILED | COMPLEXITY_OVERFLOW,
                };
                self.insert_relation(question(), entry, stored);
            }
        }
        // `checkTypeRelatedToEx` records an overflow "such that we don't attempt the overflowing operation
        // again". Where these limits are hit depends on the caller, so the record is private to this checker.
        if self.cuts() != cuts && !is_trial {
            let (key, _) = self.relation_key(source, target, relation, state, false);
            self.relations_cut_short
                .insert(key, (outermost, is_related));
        }
        is_related
    }

    fn span_of_object_literal(&self, ty: TypeId) -> Option<(FileId, u32, u32)> {
        let (file, literal) = match *self.data(ty) {
            TypeData::Anon {
                origin: Origin::ObjectLiteral(file, literal, ..),
                ..
            } => (file, literal),
            TypeData::Synth(ref shape) => {
                let (file, _, literal) = shape.symbol_declared_at?;
                (file, literal)
            }
            _ => return None,
        };
        let literal = self.hir(file).exprs.get(literal.idx())?;
        Some((file, literal.pos, literal.end))
    }

    fn ask_about_nested_literal(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Option<Ternary> {
        let Question { entries, literal } = self.question_in_progress?;
        let (file, pos, end) = self.span_of_object_literal(source)?;
        if let Some(around) = literal
            && !(file == around.0
                && around.1 <= pos
                && end <= around.2
                && (pos, end) != (around.1, around.2))
        {
            return None;
        }
        r.relation_count -= 1;
        let too_complex_around = std::mem::replace(&mut self.relation_too_complex, false);
        let is_related = self.check_type_related_to(
            source,
            target,
            r.relation,
            None,
            false,
            Some(entries),
            state,
        );
        if std::mem::replace(&mut self.relation_too_complex, too_complex_around) {
            r.overflow = true;
            return Some(Ternary::FALSE);
        }
        Some(Ternary::of(is_related))
    }

    /// `isSimpleTypeRelatedTo`. `sd` and `td` are the `TypeData` of `s` and `t`.
    #[inline]
    fn is_simple_type_related_to(
        &mut self,
        s: TypeId,
        sd: &'p TypeData<'p>,
        t: TypeId,
        td: &'p TypeData<'p>,
        relation: Relation,
        error_reporter: Option<&mut Relater>,
    ) -> bool {
        // No rule has an object type on both sides.
        if is_object_kind(sd) && is_object_kind(td) {
            return false;
        }
        self.is_simple_type_related_to_by_rule(s, t, relation, error_reporter)
    }

    /// The rules of `isSimpleTypeRelatedTo`. `s` and `t` mean the same as there.
    fn is_simple_type_related_to_by_rule(
        &mut self,
        source: TypeId,
        target: TypeId,
        relation: Relation,
        error_reporter: Option<&mut Relater>,
    ) -> bool {
        let (s, t) = (self.flags(source), self.flags(target));
        if t & tf::ANY != 0
            || s & tf::NEVER != 0
            || source == TypeId::UNRESOLVED
            || source == TypeId::WILDCARD
        {
            cold_path();
            return true;
        }
        if t & tf::UNKNOWN != 0 && !(relation == Relation::StrictSubtype && s & tf::ANY != 0) {
            cold_path();
            return true;
        }
        if t & tf::NEVER != 0 {
            return false;
        }
        // Every rule below is about a primitive or `any` as the source, or about `object` or a union as the target.
        if s & (tf::PRIMITIVE | tf::ANY) == 0 && t & (tf::NON_PRIMITIVE | tf::UNION) == 0 {
            return false;
        }
        if s & tf::STRING_LIKE != 0 && t & tf::STRING != 0
            || s & tf::NUMBER_LIKE != 0 && t & tf::NUMBER != 0
            || s & tf::BIGINT_LIKE != 0 && t & tf::BIGINT != 0
            || s & tf::BOOLEAN_LIKE != 0 && t & tf::BOOLEAN != 0
            || s & tf::ES_SYMBOL_LIKE != 0 && t & tf::ES_SYMBOL != 0
        {
            return true;
        }
        // `source.AsLiteralType().value == target.AsLiteralType().value`, of two strings or two numbers.
        let is_same_value = s & t & (tf::STRING_LITERAL | tf::NUMBER_LITERAL) != 0
            && matches!(
                (self.literal_value(source), self.literal_value(target)),
                (Some(a), Some(b)) if Self::is_equal_value(a, b)
            );
        if is_same_value && s & tf::ENUM_LITERAL != 0 && t & tf::ENUM_LITERAL == 0 {
            return true;
        }
        if s & t & tf::ENUM_LIKE != 0
            && (s & t & (tf::ENUM | tf::UNION) != 0 || is_same_value)
            && let (Some(a), Some(b)) = (
                self.symbol_of_enum_like(source),
                self.symbol_of_enum_like(target),
            )
            && (s & t & tf::ENUM != 0 && self.files().symbol(a).name == self.files().symbol(b).name
                || s & t & tf::ENUM_LITERAL != 0 && (s & t & tf::UNION != 0 || is_same_value))
            && self.is_enum_type_related_to(a, b, error_reporter)
        {
            return true;
        }
        // Without strictNullChecks they are assignable to anything but `never`, which a union or an
        // intersection may reduce to.
        let is_lax = !self.p.files.options.strict_null_checks && t & tf::UNION_OR_INTERSECTION == 0;
        if s & tf::UNDEFINED != 0 && (is_lax || t & (tf::UNDEFINED | tf::VOID) != 0)
            || s & tf::NULL != 0 && (is_lax || t & tf::NULL != 0)
        {
            cold_path();
            return true;
        }
        if s & tf::OBJECT != 0
            && t & tf::NON_PRIMITIVE != 0
            && !(relation == Relation::StrictSubtype
                && !self.is_fresh_object_literal_type(source)
                && self.is_empty_anonymous_object_type(source))
        {
            return true;
        }
        if !relation.is_lenient() {
            return false;
        }
        // So that enums can be used as bit flags.
        let is_numeric_member = t & tf::NUMBER_LITERAL != 0 && t & tf::ENUM_LITERAL != 0;
        s & tf::ANY != 0
            || s & tf::NUMBER != 0 && (t & tf::ENUM != 0 || is_numeric_member)
            || s & tf::NUMBER_LITERAL != 0
                && s & tf::ENUM_LITERAL == 0
                && (t & tf::ENUM != 0 || is_numeric_member && is_same_value)
            || t & tf::UNION != 0 && self.is_unknown_like_union_type(target)
    }

    /// `t.AsLiteralType().value`, of a string or a number.
    #[inline(always)]
    fn literal_value(&self, ty: TypeId) -> Option<EnumValue> {
        match *self.data(ty) {
            TypeData::StringLit { value, .. } => Some(EnumValue::String(value)),
            TypeData::NumberLit { bits, .. } => Some(EnumValue::Number(bits)),
            TypeData::EnumLit { value, .. } => Some(value),
            _ => None,
        }
    }

    /// `==` of two such values, or of two enum member values. Numbers are `jsnum.Number`, compared
    /// as floats: `-0` equals `0`, and `NaN` differs from itself.
    fn is_equal_value(a: EnumValue, b: EnumValue) -> bool {
        match (a, b) {
            (EnumValue::Number(a), EnumValue::Number(b)) => f64::from_bits(a) == f64::from_bits(b),
            _ => a == b,
        }
    }

    #[inline]
    fn are_enum_members_with_other_values(source: &TypeData, target: &TypeData) -> bool {
        matches!(
            (source, target),
            (TypeData::EnumLit { value: a, .. }, TypeData::EnumLit { value: b, .. })
                if !Self::is_equal_value(*a, *b)
        )
    }

    fn is_literal_comparable_to_union_of_units(
        &self,
        (source, sd): (TypeId, &'p TypeData<'p>),
        (target, td): (TypeId, &'p TypeData<'p>),
    ) -> Option<bool> {
        let (union, members, literal, data) = match (sd, td) {
            (TypeData::Union(members), data) => (source, members, target, data),
            (data, TypeData::Union(members)) => (target, members, source, data),
            _ => return None,
        };
        let is_enum_member = match data {
            TypeData::StringLit { .. }
            | TypeData::NumberLit { .. }
            | TypeData::BigIntLit { .. }
            | TypeData::BoolLit { .. } => false,
            TypeData::EnumLit { .. } => true,
            _ => return None,
        };
        let kinds = self.types().member_flags(union);
        if kinds & !(tf::LITERAL | tf::ENUM_LITERAL | tf::NULLABLE) != 0
            || kinds & tf::NULLABLE != 0 && !self.p.files.options.strict_null_checks
            || !self.has_no_fresh_literal(union)
            || self.may_be_reduced(union)
        {
            return None;
        }
        if self.contains_type(members, literal) {
            return Some(true);
        }
        if is_enum_member || kinds & tf::ENUM_LITERAL != 0 {
            let value = self.literal_value(literal);
            let has_same_value = |&member: &TypeId| {
                matches!(
                    (value, self.literal_value(member)),
                    (Some(a), Some(b)) if Self::is_equal_value(a, b)
                )
            };
            if members.iter().any(has_same_value) {
                return None;
            }
        }
        Some(false)
    }

    /// `t.symbol`, of a type with `TypeFlagsEnumLike`.
    #[inline(always)]
    fn symbol_of_enum_like(&self, ty: TypeId) -> Option<Sym> {
        match *self.data(ty) {
            TypeData::Enum { symbol, .. } | TypeData::EnumLit { member: symbol, .. } => {
                Some(symbol)
            }
            _ => self.union_enum_symbol(ty),
        }
    }

    /// `isEnumTypeRelatedTo`
    fn is_enum_type_related_to(
        &mut self,
        source: Sym,
        target: Sym,
        error_reporter: Option<&mut Relater>,
    ) -> bool {
        let (source, target) = (self.enum_of(source), self.enum_of(target));
        if source == target {
            return true;
        }
        // A `const enum` is related only to itself.
        if self.files().symbol(source).name != self.files().symbol(target).name
            || !self.files().flags(source).contains(SymFlags::REGULAR_ENUM)
            || !self.files().flags(target).contains(SymFlags::REGULAR_ENUM)
        {
            return false;
        }
        if let Some(&is_related) = self.enum_relation.get(&(source, target))
            && (is_related || error_reporter.is_none())
        {
            return is_related;
        }
        let before = self.non_cacheable_mark();
        let theirs = self.exports_in_order(target);
        let is_related = 'members: {
            for (name, member) in self.exports_in_order(source) {
                // An export of a namespace merged with the enum isn't an enum member.
                if !self.files().flags(member).contains(SymFlags::ENUM_MEMBER) {
                    continue;
                }
                let other = theirs
                    .iter()
                    .find(|(n, _)| *n == name)
                    .map(|&(_, other)| other)
                    .filter(|&other| self.files().flags(other).contains(SymFlags::ENUM_MEMBER));
                let Some(other) = other else {
                    if let Some(r) = error_reporter {
                        let declared = self.enum_type(target);
                        let declared = self.type_to_string_fully_qualified(declared);
                        let args = [Arg::Sym(member), Arg::Bytes(&declared)];
                        self.report_error(r, 2324, &args);
                    }
                    break 'members false;
                };
                let actual = self.enum_member_value_of_symbol(member);
                let expected = self.enum_member_value_of_symbol(other);
                let (code, values) = match (actual, expected) {
                    (Some(actual), Some(expected)) if !Self::is_equal_value(actual, expected) => {
                        (4125, [Some(expected), Some(actual)])
                    }
                    (Some(known @ EnumValue::String(_)), None)
                    | (None, Some(known @ EnumValue::String(_))) => (4126, [Some(known), None]),
                    _ => continue,
                };
                if let Some(r) = error_reporter {
                    let count = 2 + values.iter().flatten().count();
                    let values =
                        values.map(|v| v.map(|v| self.enum_value_text(v)).unwrap_or_default());
                    let [first, second] = values.each_ref().map(|v| Arg::Bytes(v));
                    self.report_error(
                        r,
                        code,
                        &[Arg::Sym(target), Arg::Sym(other), first, second][..count],
                    );
                }
                break 'members false;
            }
            true
        };
        if before == self.non_cacheable_mark() {
            self.enum_relation.insert((source, target), is_related);
        }
        is_related
    }

    // ───────────────────────────── simpler forms ─────────────────────────────

    /// `getNormalizedType`
    pub(super) fn normalized(&mut self, ty: TypeId, writing: bool) -> TypeId {
        let mut t = ty;
        loop {
            let data = self.data(t);
            let n = match data {
                // A union only changes if one of its members is an intersection.
                TypeData::Union(_) if !self.may_be_reduced(t) => return t,
                TypeData::Union(_) | TypeData::Intersection(_) => {
                    self.normalized_union_or_intersection(t, data, writing)
                }
                TypeData::IndexedAccess { .. } | TypeData::Cond { .. } | TypeData::Keyof(_) => {
                    self.simplified(t, writing)
                }
                TypeData::Tuple {
                    flags, readonly, ..
                } if flags.iter().any(|f| f.contains(ElemFlags::VARIADIC)) => {
                    let elems = self.type_arguments(t);
                    let simpler: SmallVec<[TypeId; 8]> =
                        elems.iter().map(|&e| self.simplified(e, writing)).collect();
                    if simpler[..] == elems[..] {
                        t
                    } else {
                        self.normalized_tuple(&simpler, flags, *readonly)
                    }
                }
                &TypeData::Substitution { base, .. } if writing => base,
                &TypeData::Substitution { base, constraint } => {
                    self.substitution_intersection(base, constraint)
                }
                // `createTypeReference(t.Target(), getTypeArguments(t))`, of a deferred type reference.
                TypeData::Tuple { .. } => {
                    let n = self.without_alias_of_reference(t);
                    if n != t {
                        self.note_reference_of_deferred(t, n);
                    }
                    return n;
                }
                TypeData::Ref { .. } => match self.without_alias_of_reference(t) {
                    n if n != t => {
                        self.note_reference_of_deferred(t, n);
                        n
                    }
                    _ => self.single_base_for_non_augmenting_subtype(t).unwrap_or(t),
                },
                data if is_fresh_literal_kind(data) => self.with_freshness(t, false),
                _ => return t,
            };
            if n == t {
                return t;
            }
            t = n;
        }
    }

    /// `getNormalizedUnionOrIntersectionType`
    fn normalized_union_or_intersection(
        &mut self,
        t: TypeId,
        data: &'p TypeData<'p>,
        writing: bool,
    ) -> TypeId {
        let reduced = self.reduced(t);
        if reduced != t {
            return reduced;
        }
        if let TypeData::Intersection(parts) = data {
            // `Partial<T>[K] & {}` is `T[K] & {}`.
            if !self.maybe_type_of_kind(t, tf::INSTANTIABLE) {
                return t;
            }
            // `shouldNormalizeIntersection`
            let (mut has_instantiable, mut has_nullable_or_empty) = (false, false);
            let should_normalize = parts.iter().any(|&p| {
                has_instantiable = has_instantiable || self.is_instantiable(p);
                has_nullable_or_empty = has_nullable_or_empty
                    || p.is_null()
                    || p.is_undefined()
                    || self.is_empty_anonymous_object_type(p);
                has_instantiable && has_nullable_or_empty
            });
            if should_normalize {
                let normalized: Vec<TypeId> =
                    parts.iter().map(|&p| self.normalized(p, writing)).collect();
                if normalized[..] != parts[..] {
                    return self.intersection(&normalized);
                }
            }
        }
        t
    }

    /// `getSimplifiedType`
    pub(super) fn simplified(&mut self, t: TypeId, writing: bool) -> TypeId {
        match self.data(t) {
            TypeData::IndexedAccess { .. } => self.simplified_indexed_access(t, writing),
            TypeData::Cond { .. } => self.simplified_conditional(t, writing),
            TypeData::Keyof(target) => self.simplified_index_type(t, *target),
            _ => t,
        }
    }

    /// `getSimplifiedIndexType` of `t`, which is `keyof target`.
    fn simplified_index_type(&mut self, t: TypeId, target: TypeId) -> TypeId {
        if self.is_generic_mapped_type(target)
            && self.mapped_name_type(target).is_some()
            && let Some((file, node, _)) = self.mapped_origin(target)
            && !matches!(self.mapped_modifiers_source(file, node), Some((_, true)))
        {
            return self.get_index_type_for_mapped_type(target, IndexFlags::empty());
        }
        t
    }

    /// `getSimplifiedIndexedAccessType`
    fn simplified_indexed_access(&mut self, t: TypeId, writing: bool) -> TypeId {
        if let Some(known) = self.simplified[usize::from(writing)].get(t) {
            return known;
        }
        let cycles_before = self.cycles;
        self.simplified[usize::from(writing)].insert(t, t);
        let mut result = self.simplified_indexed_access_worker(t, writing);
        if result != t {
            result = self.filter(result, |_, m| m != t);
        }
        // A result computed while a resolution cycle was hit isn't cacheable.
        if self.cycles != cycles_before {
            self.simplified[usize::from(writing)].remove(t);
        } else if result != t {
            self.simplified[usize::from(writing)].insert(t, result);
        }
        result
    }

    fn simplified_indexed_access_worker(&mut self, t: TypeId, writing: bool) -> TypeId {
        let TypeData::IndexedAccess { obj, index, .. } = *self.data(t) else {
            return t;
        };
        let object = self.simplified(obj, writing);
        let index_ty = self.simplified(index, writing);
        // T[A | B] is T[A] | T[B] for reading, T[A] & T[B] for writing.
        if let TypeData::Union(parts) = self.data(index_ty) {
            let types: Vec<TypeId> = parts
                .iter()
                .map(|&p| {
                    let one = self.indexed_access(object, p);
                    self.simplified(one, writing)
                })
                .collect();
            return if writing {
                self.intersection(&types)
            } else {
                self.union(&types)
            };
        }
        if !self.is_instantiable(index_ty)
            && let Some(distributed) =
                self.distribute_index_over_object_type(object, index_ty, writing)
        {
            return distributed;
        }
        // `getElementTypeOfSliceOfTupleType`. A tuple with a `...T` element, indexed outside its
        // fixed elements, gives the union of all its element types for `number`, and otherwise the
        // union of the element types from the first non-fixed element on.
        if let TypeData::Tuple { flags, .. } = self.data(object)
            && self.is_generic_tuple_type(object)
            && self.is_number_like(index_ty)
        {
            let elems = self.type_arguments(object);
            let from = if index_ty == TypeId::NUMBER {
                0
            } else {
                Self::fixed_length(flags)
            };
            if from < elems.len() {
                let types: Vec<TypeId> = (from..elems.len())
                    .map(|i| {
                        if flags[i].contains(ElemFlags::VARIADIC) {
                            self.indexed_access(elems[i], TypeId::NUMBER)
                        } else {
                            elems[i]
                        }
                    })
                    .collect();
                return if writing {
                    self.intersection(&types)
                } else {
                    self.union(&types)
                };
            }
        }
        // { [P in K]: Box<T[P]> }[X] is Box<T[X]>.
        if self.is_generic_mapped_type(object)
            && let Some(substituted) = self.substitute_indexed_generic_mapped(object, index)
        {
            return self.map_type(substituted, |c, m| c.simplified(m, writing));
        }
        t
    }

    /// `distributeIndexOverObjectType`: (T | U)[K] is T[K] | U[K] for reading, T[K] & U[K] for
    /// writing. (T & U)[K] is T[K] & U[K].
    pub(super) fn distribute_index_over_object_type(
        &mut self,
        object: TypeId,
        index: TypeId,
        writing: bool,
    ) -> Option<TypeId> {
        let (parts, is_intersection) = match self.data(object) {
            TypeData::Union(parts) => (parts, false),
            TypeData::Intersection(parts)
                if !self.should_defer_index_type(object, IndexFlags::empty()) =>
            {
                (parts, true)
            }
            _ => return None,
        };
        let types: Vec<TypeId> = parts
            .iter()
            .map(|&p| {
                let one = self.indexed_access(p, index);
                self.simplified(one, writing)
            })
            .collect();
        Some(if is_intersection || writing {
            self.intersection(&types)
        } else {
            self.union(&types)
        })
    }

    /// `substituteIndexedMappedType`, for a mapped type whose keys aren't resolved yet. Returns
    /// `None` if its `as` clause renames them (`MappedTypeNameTypeKindRemapping`).
    pub(super) fn substitute_indexed_generic_mapped(
        &mut self,
        object: TypeId,
        index: TypeId,
    ) -> Option<TypeId> {
        let (file, node, mapper) = self.mapped_origin(object)?;
        let mapped = self.mapped_decl(file, node);
        // `getMappedTypeNameTypeKind`: a name type that always yields the key itself, or no key,
        // only filters keys.
        if let Some(name) = self.mapped_name_type(object) {
            let key = self.mapped_type_param(object);
            if !self.is_assignable(name, key) {
                return None;
            }
        }
        if mapped.ty.is_none() {
            return Some(TypeId::ERROR);
        }
        let param = self.type_param(file, mapped.param);
        let mut pairs = self.types().mapping(mapper).to_vec();
        pairs.push((param, index));
        let with_key = self.types().mapper(pairs);
        let template = self.type_from_node(file, mapped.ty);
        let template = self.instantiate(template, with_key);
        // Unless it declares `?` itself, the optionality comes from its modifiers type, with or
        // without `-?`.
        let optional = mapped.optional() == MappedModifier::Add || {
            let modifiers = self.mapped_modifiers_type(object);
            modifiers.is_some_and(|m| self.combined_mapped_optionality(m) == MappedModifier::Add)
        };
        Some(if optional {
            self.optional_property(template)
        } else {
            template
        })
    }

    /// `getSimplifiedConditionalType`: `T extends U ? T : never` and `T extends U ? never : T`.
    fn simplified_conditional(&mut self, t: TypeId, writing: bool) -> TypeId {
        if let Some(known) = self.simplified[usize::from(writing)].get(t) {
            return known;
        }
        let cycles_before = self.cycles;
        let result = self.simplified_conditional_worker(t, writing);
        // A result computed while a resolution cycle was hit isn't cacheable.
        if self.cycles == cycles_before {
            self.simplified[usize::from(writing)].insert(t, result);
        }
        result
    }

    fn simplified_conditional_worker(&mut self, t: TypeId, writing: bool) -> TypeId {
        let (check, extends) = (self.cond_check(t), self.cond_extends(t));
        let (yes, no) = (self.cond_true(t), self.cond_false(t));
        let checked = self.actual_type_variable(check);
        if no.is_never() && self.actual_type_variable(yes) == checked {
            if self.has_any_flag(check) || self.is_assignable_restrictive(check, extends) {
                return self.simplified(yes, writing);
            }
            if self.intersection(&[check, extends]).is_never() {
                return TypeId::NEVER;
            }
        } else if yes.is_never() && self.actual_type_variable(no) == checked {
            if !self.has_any_flag(check) && self.is_assignable_restrictive(check, extends) {
                return TypeId::NEVER;
            }
            if self.has_any_flag(check) || self.intersection(&[check, extends]).is_never() {
                return self.simplified(no, writing);
            }
        }
        t
    }

    /// `getSimplifiedTypeOrConstraint`
    pub(super) fn simplified_or_constraint(&mut self, t: TypeId) -> Option<TypeId> {
        let simplified = self.simplified(t, false);
        if simplified != t {
            Some(simplified)
        } else {
            self.constraint_of(t)
        }
    }

    // ───────────────────────────── constraints ─────────────────────────────

    /// `getConstraintOfType`
    pub(super) fn constraint_of(&mut self, t: TypeId) -> Option<TypeId> {
        match *self.data(t) {
            TypeData::TypeParam(..) | TypeData::ThisParam(_) | TypeData::Marker(_) => {
                self.constraint_of_type_param(t)
            }
            // `getConstraintOfIndexedAccess`: an indexed access whose base constraint is circular has no constraint.
            TypeData::IndexedAccess {
                obj,
                index,
                undefined,
            } => {
                if !self.has_non_circular_base_constraint(t) {
                    return None;
                }
                self.constraint_from_indexed_access(t, obj, index, undefined)
            }
            // `getConstraintOfConditionalType`
            TypeData::Cond { .. } => (self.has_non_circular_base_constraint(t))
                .then(|| self.constraint_from_conditional(t)),
            _ => self.base_constraint_of(t),
        }
    }

    /// `getConstraintFromConditionalType`
    pub(super) fn constraint_from_conditional(&mut self, t: TypeId) -> TypeId {
        match self.constraint_of_distributive_conditional(t) {
            Some(constraint) => constraint,
            None => self.default_constraint_of_conditional(t),
        }
    }

    /// `getConstraintFromIndexedAccess`, computed once (`resolvedConstraint`). `t` is `obj[index]`.
    fn constraint_from_indexed_access(
        &mut self,
        t: TypeId,
        obj: TypeId,
        index: TypeId,
        undefined: bool,
    ) -> Option<TypeId> {
        // A type parameter of `getUniqueTypeParameters` may have the id of one from an earlier call. In tsgo it's new,
        // and so is a type that mentions it, so a result from before the last call isn't read.
        let renames = self.links.restrictive_resets();
        if let Some(&(cached, computed_at)) = self.indexed_access_constraint_memo.get(&t)
            && computed_at == renames
        {
            return cached;
        }
        let before = self.non_cacheable_mark();
        let result = self.compute_constraint_from_indexed_access(obj, index, undefined);
        // A result computed while a resolution cycle or an unreported limit was hit may be incomplete, so it isn't
        // cached.
        if self.non_cacheable_mark() == before {
            self.indexed_access_constraint_memo
                .insert(t, (result, renames));
        }
        result
    }

    /// `computeConstraintFromIndexedAccess`. `undefined` is the part of `accessFlags` that the indexed access type
    /// stores.
    fn compute_constraint_from_indexed_access(
        &mut self,
        obj: TypeId,
        index: TypeId,
        undefined: bool,
    ) -> Option<TypeId> {
        if let Some(substituted) = self.substitute_indexed_mapped(obj, index) {
            return Some(substituted);
        }
        if let Some(constraint) = self.simplified_or_constraint(index)
            && constraint != index
            && let Some(access) = self.indexed_access_flagged(obj, constraint, undefined, None)
        {
            return Some(access);
        }
        if let Some(constraint) = self.simplified_or_constraint(obj)
            && constraint != obj
        {
            return self.indexed_access_flagged(constraint, index, undefined, None);
        }
        None
    }

    /// `hasNonCircularBaseConstraint`
    pub(super) fn has_non_circular_base_constraint(&mut self, t: TypeId) -> bool {
        self.base_constraint(t);
        // `circularConstraintType`: marked while the computation is in progress, stored with the value
        // afterwards. The read always hits, because every caller passes a kind of type that has an entry.
        !self.constraints_marked_circular.contains(&t)
            && !(self.known_constraint(t)).is_some_and(|(_, is_circular)| is_circular)
    }

    /// `getBaseConstraintOfType`. Returns `None` if there is none.
    pub(super) fn base_constraint_of(&mut self, t: TypeId) -> Option<TypeId> {
        let data = self.data(t);
        if is_union_or_intersection_kind(data)
            || is_instantiable_kind(data)
            || is_generic_tuple_kind(data)
        {
            self.resolved_base_constraint(t)
        } else {
            None
        }
    }

    /// `getBaseConstraintOrType`
    pub(super) fn base_constraint_or_type(&mut self, t: TypeId) -> TypeId {
        self.base_constraint_of(t).unwrap_or(t)
    }

    /// `getEffectiveConstraintOfIntersection`
    fn effective_constraint_of_intersection(
        &mut self,
        types: &[TypeId],
        target_is_union: bool,
    ) -> Option<TypeId> {
        let mut constraints: Vec<TypeId> = Vec::new();
        let mut has_disjoint_domain_type = false;
        let is_disjoint = |c: &mut Self, t: TypeId| {
            c.has_primitive_flag(t) || t == TypeId::OBJECT || c.is_empty_anonymous_object_type(t)
        };
        for &t in types {
            if self.is_instantiable(t) {
                // Follow constraints only while they're known not to be circular, so not through `T[K]`.
                let mut constraint = self.constraint_of(t);
                let mut steps = 0;
                while let Some(c) = constraint
                    && (self.is_type_param(c)
                        || matches!(self.data(c), TypeData::Keyof(_) | TypeData::Cond { .. }))
                    && steps < 32
                {
                    constraint = self.constraint_of(c);
                    steps += 1;
                }
                if let Some(c) = constraint {
                    constraints.push(c);
                    if target_is_union {
                        constraints.push(t);
                    }
                }
            } else if is_disjoint(self, t) {
                has_disjoint_domain_type = true;
            }
        }
        if constraints.is_empty() || !(target_is_union || has_disjoint_domain_type) {
            return None;
        }
        if has_disjoint_domain_type {
            for &t in types {
                if is_disjoint(self, t) {
                    constraints.push(t);
                }
            }
        }
        let whole = self.intersection_without_constraint_reduction(&constraints);
        Some(self.normalized(whole, false))
    }

    // ───────────────────────────── conditional types ─────────────────────────────

    pub(super) fn cond_origin(&self, t: TypeId) -> (FileId, TypeNodeId, MapperId, [TypeNodeId; 4]) {
        let TypeData::Cond {
            file, node, mapper, ..
        } = *self.data(t)
        else {
            unreachable!()
        };
        let TypeNodeKind::Cond {
            check,
            extends,
            yes,
            no,
        } = self.hir(file)[node].kind
        else {
            unreachable!()
        };
        (file, node, mapper, [check, extends, yes, no])
    }

    /// `checkType`, `extendsType`, `resolvedTrueType` or `resolvedFalseType` of the conditional type `t`.
    pub(super) fn cond_piece(&mut self, t: TypeId, which: usize) -> TypeId {
        if let Some(cached_value) = self.cached_part(t, links::Kind::Conditional, which) {
            return cached_value;
        }
        cold_path();
        self.derive_and_cache_cond_piece(t, which)
    }

    #[inline(never)]
    fn derive_and_cache_cond_piece(&mut self, t: TypeId, which: usize) -> TypeId {
        let (file, _, mapper, nodes) = self.cond_origin(t);
        self.derive_part(
            (t, links::Kind::Conditional, which),
            |c| c.derive_cond_piece(t, which),
            |c| c.is_mapper_idle(mapper) && c.is_type_node_settled(file, nodes[which]),
        )
    }

    fn derive_cond_piece(&mut self, t: TypeId, which: usize) -> TypeId {
        let (file, _, mapper, nodes) = self.cond_origin(t);
        let declared = self.type_from_node(file, nodes[which]);
        self.instantiate(declared, mapper)
    }

    /// `getNonDistributedConditionalType`: the conditional type `t` with the distributed form of its check type
    /// mapped back to the type parameter. `cachedTypes` has the result, so only the first call instantiates.
    pub(super) fn non_distributed_conditional_type(&mut self, t: TypeId) -> TypeId {
        let check = self.cond_check(t);
        let type_parameter = self.non_distributed(check);
        if type_parameter == check {
            return t;
        }
        let part = links::NON_DISTRIBUTED_CONDITIONAL_TYPE;
        if let Some(cached_value) = self.cached_part(t, links::Kind::Conditional, part) {
            return cached_value;
        }
        // `newSimpleTypeMapper(typeParameter, typeParameter)`: a mapper that changes no type argument. A mapper of
        // identity pairs is no mapper here, so this one has the pair of an identity instantiation instead: see
        // `identity_instantiation_mapper`.
        let mapper = self.types().mapper_of(&[(check, type_parameter)]);
        self.derive_part(
            (t, links::Kind::Conditional, part),
            |c| {
                let instantiated = c.instantiate(t, mapper);
                // The identity instantiation of a conditional type stays deferred, unless a limit ends it.
                match c.data(instantiated) {
                    TypeData::Cond { .. } => instantiated,
                    _ => t,
                }
            },
            |c| c.is_mapper_idle(mapper),
        )
    }

    pub(super) fn cond_check(&mut self, t: TypeId) -> TypeId {
        self.cond_piece(t, 0)
    }

    pub(super) fn cond_extends(&mut self, t: TypeId) -> TypeId {
        self.cond_piece(t, 1)
    }

    /// `getTrueTypeFromConditionalType`
    pub(super) fn cond_true(&mut self, t: TypeId) -> TypeId {
        self.cond_piece(t, 2)
    }

    /// `getFalseTypeFromConditionalType`
    pub(super) fn cond_false(&mut self, t: TypeId) -> TypeId {
        self.cond_piece(t, 3)
    }

    /// `root.inferTypeParameters`
    pub(super) fn cond_infer_params(&mut self, t: TypeId) -> SmallVec<[TypeId; 4]> {
        let (file, _, _, nodes) = self.cond_origin(t);
        let mut params = Vec::new();
        self.collect_infer_params(file, nodes[1], &mut params);
        params
            .into_iter()
            .map(|p| self.type_param(file, p))
            .collect()
    }

    /// Returns the check type if it's a naked type parameter. The conditional type then distributes over union members.
    fn cond_distributes_over(&mut self, t: TypeId) -> Option<TypeId> {
        let (file, _, _, nodes) = self.cond_origin(t);
        let declared = self.type_from_node(file, nodes[0]);
        (self.flags(declared) & tf::TYPE_PARAMETER != 0).then(|| self.non_distributed(declared))
    }

    /// `getInferredTrueTypeFromConditionalType`: the true branch instantiated with `combinedMapper`.
    /// `getConditionalType` creates that mapper before it defers the conditional type. Here it's recreated.
    fn cond_inferred_true(&mut self, t: TypeId) -> TypeId {
        let params = self.cond_infer_params(t);
        if params.is_empty() {
            return self.cond_true(t);
        }
        let (file, _, mapper, nodes) = self.cond_origin(t);
        // `instantiateType(getActualTypeVariable(root.checkType), mapper)`
        let check = self.type_from_node(file, nodes[0]);
        let check = self.actual_type_variable(check);
        let check = self.instantiate(check, mapper);
        let check_tuples = self
            .simple_tuple_len(file, nodes[0])
            .is_some_and(|len| self.simple_tuple_len(file, nodes[1]) == Some(len));
        // `isDeferredType(checkType, checkTuples)`
        let check_type_deferred =
            self.is_generic(check) || check_tuples && self.has_generic_element(check);
        let mut context = Inference::for_params(&params, None);
        context.conditional_outer_mapper = mapper;
        if !check_type_deferred {
            let extends = self.cond_extends(t);
            let priority = PRIORITY_NO_CONSTRAINTS | PRIORITY_ALWAYS_STRICT;
            self.infer(&mut context, check, extends, priority);
        }
        let mut pairs: SmallVec<[(TypeId, TypeId); 8]> =
            SmallVec::from_slice(self.types().mapping(mapper));
        for (i, &param) in params.iter().enumerate() {
            // `combineTypeMappers(context.mapper, mapper)`: an inferred type is instantiated
            // with `mapper`.
            let inferred = self.get_inferred_type(&context, i, false);
            pairs.push((param, self.instantiate(inferred, mapper)));
        }
        let combined = self.types().mapper_of(&pairs);
        let declared = self.type_from_node(file, nodes[2]);
        self.instantiate(declared, combined)
    }

    /// `getDefaultConstraintOfConditionalType`
    pub(super) fn default_constraint_of_conditional(&mut self, t: TypeId) -> TypeId {
        self.links.note_uncached_derivation();
        let (yes, no) = (self.cond_inferred_true(t), self.cond_false(t));
        // A branch that is `any` would make the whole assignable to anything.
        if self.is_any(yes) {
            no
        } else if self.is_any(no) {
            yes
        } else {
            self.union(&[yes, no])
        }
    }

    /// `getConstraintOfDistributiveConditionalType`, computed once (`resolvedConstraintOfDistributive`).
    pub(super) fn constraint_of_distributive_conditional(&mut self, t: TypeId) -> Option<TypeId> {
        if let Some(&cached) = self.cond_distributive_memo.get(&t) {
            return cached;
        }
        // A type that `getRestrictiveInstantiation` has already returned has no such constraint. A
        // conditional type nested in one does.
        if self.restrictive_instantiations.contains(&t) {
            self.cond_distributive_memo.insert(t, None);
            return None;
        }
        let cycles_before = self.cycles;
        let result = self.constraint_of_distributive_conditional_worker(t);
        // A result computed while a resolution cycle was hit may be incomplete, so it isn't cached.
        if self.cycles == cycles_before {
            self.cond_distributive_memo.insert(t, result);
        }
        result
    }

    fn constraint_of_distributive_conditional_worker(&mut self, t: TypeId) -> Option<TypeId> {
        let param = self.cond_distributes_over(t)?;
        let (file, node, mapper, _) = self.cond_origin(t);
        let check = self.cond_check(t);
        let constraint = self.simplified_or_constraint(check)?;
        if constraint == check {
            return None;
        }
        let with_constraint = self.prepend_type_mapping(param, constraint, mapper);
        // `prependTypeMapping` returns a mapper even where `t` has none and the constraint is the type parameter: see
        // `identity_instantiation_mapper`.
        let conditional = self.hir(file).node(node);
        let with_constraint =
            self.identity_instantiation_mapper(file, conditional, with_constraint);
        let instantiated = match self.is_union(constraint) {
            true => self.distribute_over_constraint(file, node, with_constraint),
            false => self.conditional_type_uncached(file, node, with_constraint, true, None),
        };
        (!instantiated.is_never()).then_some(instantiated)
    }

    /// `getConditionalTypeInstantiation` with `forConstraint`, where `mapper` maps the check type to a union.
    ///
    /// FOR SPEED: each instantiation of a generic signature has its own clones of the type parameters, and so its own
    /// conditional types. They all arrive here with the same mapper.
    fn distribute_over_constraint(
        &mut self,
        file: FileId,
        node: TypeNodeId,
        mapper: MapperId,
    ) -> TypeId {
        let compute = |c: &mut Self| c.conditional_type_uncached(file, node, mapper, true, None);
        if !self.has_no_partial_types()
            || (self.types().mapper_flags(mapper))
                .contains(ObjectFlags::COULD_CONTAIN_TYPE_VARIABLES)
        {
            return compute(self);
        }
        let key = (file, node, mapper);
        if let Some(known) = self.p.distributed_constraints.get(&self.task, &key) {
            return known;
        }
        let (ty, stored) = self.run_undisturbed(compute);
        if let Some(stored) = stored
            && !self.is_error_type(ty)
        {
            (self.p.distributed_constraints).insert(&self.task, key, ty, stored);
        }
        ty
    }

    /// `isDistributionDependent`
    fn is_distribution_dependent(&mut self, t: TypeId) -> bool {
        let Some(param) = self.cond_distributes_over(t) else {
            return false;
        };
        let (file, _, _, nodes) = self.cond_origin(t);
        self.is_type_parameter_possibly_referenced(param, file, nodes[2])
            || self.is_type_parameter_possibly_referenced(param, file, nodes[3])
    }

    /// `isTypeParameterPossiblyReferenced`
    fn is_type_parameter_possibly_referenced(
        &mut self,
        tp: TypeId,
        file: FileId,
        node: TypeNodeId,
    ) -> bool {
        if node.is_none() {
            return false;
        }
        let scope = self.bound(file).type_scope[node.idx()];
        let referenced = self.possibly_referenced_type_params(file, scope, node);
        self.types().map(referenced, tp).is_some()
    }

    // ───────────────────────────── mapped types ─────────────────────────────

    pub(super) fn mapped_origin(&self, t: TypeId) -> Option<(FileId, TypeNodeId, MapperId)> {
        match *self.data(t) {
            TypeData::Anon {
                origin: Origin::Mapped(file, node),
                mapper,
            } => Some((file, node, mapper)),
            _ => None,
        }
    }

    /// `getTemplateTypeFromMappedType`: with the missing type added when the mapped type makes
    /// properties optional.
    pub(super) fn mapped_template(&mut self, t: TypeId) -> TypeId {
        let Some((file, node, _)) = self.mapped_origin(t) else {
            return TypeId::UNRESOLVED;
        };
        self.links.note_uncached_derivation();
        let mapped = self.mapped_decl(file, node);
        if mapped.ty.is_none() {
            return TypeId::ERROR;
        }
        let declared = self.type_from_node(file, mapped.ty);
        let declared = if mapped.optional() == MappedModifier::Add {
            self.optional_property(declared)
        } else {
            declared
        };
        let mapper = self.mapped_mapper(t);
        self.instantiate(declared, mapper)
    }

    /// `getTypeParameterFromMappedType`. An instantiated mapped type has a fresh type parameter,
    /// which ranges over the instantiated keys (`instantiateAnonymousType`).
    pub(super) fn mapped_type_param(&mut self, t: TypeId) -> TypeId {
        let Some((file, node, mapper)) = self.mapped_origin(t) else {
            return TypeId::UNRESOLVED;
        };
        let param = self.mapped_decl(file, node).param;
        self.cloned_type_param(file, param, mapper)
    }

    /// `MappedType.mapper`: maps the outer type parameters of the mapped type `t`, and maps the
    /// declared type parameter to `t`'s own.
    fn mapped_mapper(&mut self, t: TypeId) -> MapperId {
        let Some((file, node, mapper)) = self.mapped_origin(t) else {
            return MapperId::IDENTITY;
        };
        let declared = self.type_param(file, self.mapped_decl(file, node).param);
        let own = self.mapped_type_param(t);
        if own == declared {
            return mapper;
        }
        let mut pairs = self.types().mapping(mapper).to_vec();
        pairs.retain(|p| p.0 != declared);
        pairs.push((declared, own));
        self.types().mapper(pairs)
    }

    /// `getConstraintTypeFromMappedType`
    pub(super) fn mapped_keys(&mut self, t: TypeId) -> TypeId {
        // `mapped_constraint` returns the error type for a key that's in progress, and keeps returning it from
        // then on. A cycle can still be found after the part is cached, where `instantiate` ignores older
        // results. That's an error, and rare, so once the task finds one, nothing is cached or read anymore.
        if !self.mapped_constraints_in_progress.is_empty()
            || self.links.has_found_circular_mapped_constraint()
        {
            self.links.note_uncached_derivation();
            return self.derive_mapped_keys(t);
        }
        let part = MappedPart::ConstraintType;
        if let Some(cached_value) = self.cached_part(t, links::Kind::Mapped, part as usize) {
            return cached_value;
        }
        cold_path();
        let Some((_, _, mapper)) = self.mapped_origin(t) else {
            return TypeId::UNRESOLVED;
        };
        // The type it instantiates is in `Program::mapped_param_constraints`, which is guarded by
        // the same counters and never overwrites an entry.
        self.derive_part(
            (t, links::Kind::Mapped, part as usize),
            |c| c.derive_mapped_keys(t),
            |c| c.is_mapper_idle(mapper) && !c.links.has_found_circular_mapped_constraint(),
        )
    }

    fn derive_mapped_keys(&mut self, t: TypeId) -> TypeId {
        let Some((file, node, mapper)) = self.mapped_origin(t) else {
            return TypeId::UNRESOLVED;
        };
        self.mapped_constraint(file, node, mapper)
    }

    /// `getNameTypeFromMappedType`
    pub(super) fn mapped_name_type(&mut self, t: TypeId) -> Option<TypeId> {
        let (file, node, _) = self.mapped_origin(t)?;
        if self.mapped_decl(file, node).name_ty.is_none() {
            return None;
        }
        self.links.note_uncached_derivation();
        let declared = self.declared_name_type_of_mapped(file, node);
        let mapper = self.mapped_mapper(t);
        Some(self.instantiate(declared, mapper))
    }

    pub(super) fn mapped_optional_modifier(&self, t: TypeId) -> MappedModifier {
        match self.mapped_origin(t) {
            Some((file, node, _)) => self.mapped_decl(file, node).optional(),
            None => MappedModifier::None,
        }
    }

    /// `getModifiersTypeFromMappedType`. `None` means `unknown`.
    pub(super) fn mapped_modifiers_type(&mut self, t: TypeId) -> Option<TypeId> {
        let (file, node, mapper) = self.mapped_origin(t)?;
        self.links.note_uncached_derivation();
        let (declared, _) = self.mapped_modifiers_source(file, node)?;
        Some(self.instantiate(declared, mapper))
    }

    /// `getApparentTypeOfMappedType`
    pub(super) fn apparent_type_of_mapped(&mut self, t: TypeId) -> TypeId {
        // It begins with the constraint type of the mapped type as declared, so the same applies as in `mapped_keys`.
        if !self.mapped_constraints_in_progress.is_empty()
            || self.links.has_found_circular_mapped_constraint()
        {
            self.links.note_uncached_derivation();
            return self.derive_apparent_type_of_mapped(t).0;
        }
        let part = MappedPart::ApparentType;
        if let Some(cached_value) = self.cached_part(t, links::Kind::Mapped, part as usize) {
            return cached_value;
        }
        cold_path();
        let Some((file, node, mapper)) = self.mapped_origin(t) else {
            return t;
        };
        // The base constraint of the modifiers type is in `Program::constraints`, guarded by the
        // counters. An array or a tuple is rebuilt each time, from instantiations with other
        // mappers, which are all final if no instantiation is in progress.
        let ((apparent, _), stored) = self.derive_settled(
            |c| c.derive_apparent_type_of_mapped(t),
            |c, &(apparent, has_modifiers_type)| {
                !c.links.has_found_circular_mapped_constraint()
                    && (!has_modifiers_type
                        || c.is_mapper_idle(mapper)
                            && c.is_mapped_modifiers_source_settled(file, node)
                            && (apparent == t || c.instantiation_depth == 0))
            },
        );
        if let Some(stored) = stored {
            self.cache_part((t, links::Kind::Mapped, part as usize), apparent, stored);
        }
        apparent
    }

    /// `getApparentMappedTypeKeys` for `{ [P in keyof X as N]: .. }`: `N` (`name`) applied to the known keys of `X`.
    /// Returns `None` if the constraint isn't declared with `keyof` (`isMappedTypeWithKeyofConstraintDeclaration`).
    pub(super) fn apparent_mapped_type_keys(
        &mut self,
        name: TypeId,
        mapped: TypeId,
    ) -> Option<TypeId> {
        let (file, node, mapper) = self.mapped_origin(mapped)?;
        let (declared, true) = self.mapped_modifiers_source(file, node)? else {
            return None;
        };
        let modifiers = self.instantiate(declared, mapper);
        let apparent = self.apparent_type(modifiers);
        let param = self.mapped_type_param(mapped);
        // `forEachMappedTypePropertyKeyTypeAndIndexSignatureKeyType`. A non-public property has the
        // key type `never`.
        let mut key_types: Vec<TypeId> = Vec::new();
        let owner = self.reduced_apparent_type_as_object(apparent);
        if self.is_any(apparent) {
            key_types.push(TypeId::STRING);
        } else if let Some(members) = self.members(owner) {
            for prop in &members.shape().props {
                let is_public = !prop
                    .flags
                    .intersects(PropFlags::PRIVATE | PropFlags::PROTECTED);
                key_types.push(if is_public {
                    self.key_type_of_prop(owner, prop).unwrap_or(TypeId::NEVER)
                } else {
                    TypeId::NEVER
                });
            }
            key_types.extend(self.structured(members).index_infos().iter().map(|i| i.key));
        }
        let mut keys = Vec::with_capacity(key_types.len());
        for key in key_types {
            let one = self.mapper_from(&[param], &[key]);
            keys.push(self.instantiate(name, one));
        }
        Some(self.union(&keys))
    }

    /// `getCombinedMappedTypeOptionality`
    pub(super) fn combined_mapped_optionality(&mut self, t: TypeId) -> MappedModifier {
        if self.mapped_origin(t).is_some() {
            return match self.mapped_optional_modifier(t) {
                written @ (MappedModifier::Remove | MappedModifier::Add) => written,
                MappedModifier::None => match self.mapped_modifiers_type(t) {
                    Some(of) if of != t => self.combined_mapped_optionality(of),
                    _ => MappedModifier::None,
                },
            };
        }
        if let TypeData::Intersection(parts) = self.data(t) {
            let first = self.combined_mapped_optionality(parts[0]);
            return if parts[1..]
                .iter()
                .all(|&p| self.combined_mapped_optionality(p) == first)
            {
                first
            } else {
                MappedModifier::None
            };
        }
        MappedModifier::None
    }

    /// `isMappedTypeGenericIndexedAccess`
    pub(super) fn is_mapped_type_generic_indexed_access(&mut self, t: TypeId) -> bool {
        let TypeData::IndexedAccess { obj, index, .. } = *self.data(t) else {
            return false;
        };
        let Some((file, node, _)) = self.mapped_origin(obj) else {
            return false;
        };
        let mapped = self.mapped_decl(file, node);
        mapped.optional() != MappedModifier::Remove
            && mapped.name_ty.is_none()
            && !self.is_generic_mapped_type(obj)
            && self.is_generic_index_type(index)
    }

    // ───────────────────────────── variance ─────────────────────────────

    /// `instantiateType(t, reportUnreliableMapper)`. Call when a marker type parameter of a
    /// variance computation was inspected in a way that the variance doesn't account for.
    fn report_unreliable(&mut self, t: TypeId) {
        if self
            .types()
            .object_flags(t)
            .contains(ObjectFlags::HAS_MARKER)
        {
            self.reliability |= REPORTS_UNRELIABLE;
        }
    }

    fn report_unmeasurable(&mut self, t: TypeId) {
        if self
            .types()
            .object_flags(t)
            .contains(ObjectFlags::HAS_MARKER)
        {
            self.reliability |= REPORTS_UNMEASURABLE;
        }
    }

    /// `isMarkerType` for a reference to a class or an interface.
    pub(super) fn is_marker_type(&mut self, t: TypeId) -> bool {
        // `getVariances`: arrays are never measured.
        if !self
            .types()
            .object_flags(t)
            .contains(ObjectFlags::HAS_MARKER)
            || self.is_array(t)
        {
            return false;
        }
        let TypeData::Ref { target, .. } = self.data(t) else {
            return false;
        };
        let params = self.all_type_params_of_symbol(*target);
        let args = self.type_arguments(t);
        self.are_marker_arguments(*target, &params, args)
    }

    /// True if the instantiation of `sym` (whose type parameters are `params`) with `args` was created
    /// by `createMarkerType`, that is, each parameter maps to itself except one that's replaced by a
    /// marker. `variances_of` creates these once it has started on `sym`. Until then such an
    /// instantiation uses the variances of `sym` like any other, which is what starts the computation.
    pub(super) fn are_marker_arguments(
        &mut self,
        sym: Sym,
        params: &[TypeId],
        args: &[TypeId],
    ) -> bool {
        if params.len() != args.len() {
            return false;
        }
        let mut measured = None;
        for (&arg, &param) in args.iter().zip(params) {
            if self
                .types()
                .object_flags(arg)
                .contains(ObjectFlags::HAS_MARKER)
                && self.is_type_param(arg)
            {
                if measured.replace((param, arg)).is_some() {
                    return false;
                }
            } else if arg != param {
                return false;
            }
        }
        let Some((param, marker)) = measured else {
            return false;
        };
        let modifiers = self.type_param_modifiers(sym, param) & (Flags::IN | Flags::OUT);
        // `checkTypeParameterDeferred` creates marker types with its own two markers, for a
        // parameter declared `in` or `out` but not both.
        if marker == TypeId::MARKER_SUPER_FOR_CHECK || marker == TypeId::MARKER_SUB_FOR_CHECK {
            if modifiers != Flags::IN && modifiers != Flags::OUT {
                return false;
            }
            // The answer depends on the current node, which isn't part of a relation's cache key. Don't
            // cache a comparison that depends on it, because a task checking an earlier file could hit
            // the entry. tsgo repeats a failed one anyway, since this check compares with `reportErrors`.
            self.mark_tainted_by_pattern_from(self.frames.len());
            return self.has_type_parameter_deferred_check_started(sym, param);
        }
        // `getVariancesWorker` takes the variance of a parameter declared `in` or `out` from the
        // modifiers and doesn't create a marker type.
        if !modifiers.is_empty() {
            return false;
        }
        if self.variances_in_progress.last() == Some(&sym) {
            return true;
        }
        if self.variances_in_progress.contains(&sym) || self.suspended_variances.contains(&sym) {
            self.measurements_crossed += 1;
            self.has_other_assumptions = true;
            return true;
        }
        self.p.variances.get(&self.task, &sym).is_some()
            || self.variances_taken_of_cycles.contains_key(&sym)
    }

    /// True if `checkTypeParameterDeferred` has reached a declaration of the type parameter `param`
    /// of `sym`. That's where `createMarkerType` adds its two marker types to `markerTypes`.
    /// `c.currentNode` is the type parameter it's checking now.
    fn has_type_parameter_deferred_check_started(&self, sym: Sym, param: TypeId) -> bool {
        let Some(CurrentNode::Node(current_file, current)) = self.current_source_element else {
            return true;
        };
        let NodeData::TypeParam(current) = self.hir(current_file).data(current) else {
            return true;
        };
        let TypeData::TypeParam(of, id, ..) = *self.data(param) else {
            return false;
        };
        let name = self.hir(of)[id].name;
        let lists = self.type_parameter_lists(sym);
        // No marker type of `sym` replaces one of its outer type parameters.
        if !lists
            .iter()
            .any(|&(file, params)| file == of && params.range().contains(&id.idx()))
        {
            return false;
        }
        let now = self.place_in_deferred_nodes(current_file, current);
        lists.iter().any(|&(file, params)| {
            self.reports_semantic_errors(file)
                && params.iter().any(|tp| {
                    self.hir(file)[tp].name == name && self.place_in_deferred_nodes(file, tp) <= now
                })
        })
    }

    /// Returns a sort key for when `checkDeferredNodes` reaches the type parameter `tp` of a class,
    /// interface or type alias. It visits the files in program order, and a file's
    /// `links.deferredNodes` in `checkNodeDeferred` order. A deferred node defers its contents only
    /// when it's checked itself, so they come after everything deferred until then.
    fn place_in_deferred_nodes(&self, file: FileId, tp: TypeParamId) -> (u32, u32, u32) {
        let hir = self.hir(file);
        // `checkClassExpression` checks the type parameters of the class immediately.
        let declaration = hir.parent(hir.node(tp));
        let mut enclosing_deferred = 0;
        hir.find_ancestor(hir.parent(declaration), |node| {
            if let NodeData::Expr(e) = hir.data(node)
                && matches!(
                    hir[e].kind,
                    ExprKind::Fn(_)
                        | ExprKind::Class(_)
                        | ExprKind::Jsx(_)
                        | ExprKind::Unary { op: UnOp::Void, .. }
                )
            {
                enclosing_deferred += 1;
            }
            false
        });
        (
            self.files().rank_of_file(file),
            enclosing_deferred,
            hir[tp].start,
        )
    }

    /// Returns the type parameter list of each declaration of the class, interface or type alias `sym`.
    fn type_parameter_lists(&self, sym: Sym) -> Vec<(FileId, Span<TypeParamId>)> {
        let declarations = self.files().decls_of(sym).into_iter();
        declarations
            .filter_map(|(file, decl)| match decl {
                crate::bind::Decl::Class(c) => Some((file, self.hir(file)[c].type_params)),
                crate::bind::Decl::Interface(i) => Some((file, self.hir(file)[i].type_params)),
                crate::bind::Decl::Alias(a) => Some((file, self.hir(file)[a].type_params)),
                _ => None,
            })
            .collect()
    }

    /// `getTypeParameterModifiers`: the modifiers that any declaration of `sym` has on its type
    /// parameter `param`.
    pub(super) fn type_param_modifiers(&self, sym: Sym, param: TypeId) -> Flags {
        let known = self
            .modifiers_of_type_parameters
            .borrow()
            .get(&(sym, param))
            .copied();
        known.unwrap_or_else(|| {
            let modifiers = self.find_type_param_modifiers(sym, param);
            let mut known = self.modifiers_of_type_parameters.borrow_mut();
            known.insert((sym, param), modifiers);
            modifiers
        })
    }

    fn find_type_param_modifiers(&self, sym: Sym, param: TypeId) -> Flags {
        let TypeData::TypeParam(of, id, ..) = *self.data(param) else {
            return Flags::empty();
        };
        let own = &self.hir(of)[id];
        let lists = self.type_parameter_lists(sym);
        // An outer type parameter of `sym` has a single declaration.
        if !lists
            .iter()
            .any(|&(file, params)| file == of && params.range().contains(&id.idx()))
        {
            return own.flags;
        }
        let mut modifiers = own.flags;
        for &(file, params) in &lists {
            for tp in params.iter() {
                let other = &self.hir(file)[tp];
                if other.name == own.name {
                    modifiers |= other.flags;
                }
            }
        }
        modifiers
    }

    /// `createMarkerType`: `sym` instantiated with its type parameters `params`, with `marker`
    /// substituted for the one at `index`.
    pub(super) fn create_marker_type(
        &mut self,
        sym: Sym,
        params: &[TypeId],
        index: usize,
        marker: TypeId,
    ) -> TypeId {
        let mut args = params.to_vec();
        args[index] = marker;
        let flags = self.files().flags(sym);
        if flags.contains(SymFlags::TYPE_ALIAS)
            && !flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE)
        {
            self.type_reference(sym, &args)
        } else {
            self.intern_key(TypeKey::Ref {
                target: sym,
                args: &args,
            })
        }
    }

    /// `getVariances`, `getAliasVariances`: how instantiations of `sym` relate, given how their
    /// type arguments relate. Empty while the computation is in progress.
    pub(super) fn variances_of(&mut self, sym: Sym) -> &'s [u8] {
        if let Some(known) = self.p.variances.get(&self.task, &sym) {
            return known;
        }
        self.variances_worker(sym)
    }

    /// Called when a symbol's variances are requested while they're being measured.
    ///
    /// The results of a cycle of several symbols can depend on where it was entered. A restart can store "succeeded"
    /// for a comparison that a suspended measurement is still working on and then fails. typescript-go overwrites the
    /// entry. A published entry can't be replaced, so until the next commit the task keeps what it stores in its own
    /// buffer.
    fn note_variance_cycle(&mut self, sym: Sym) {
        self.in_progress_variance_reads += 1;
        if self.variances_in_progress.last() != Some(&sym) {
            self.measurements_crossed += 1;
        }
        self.task.stop_writing_immediately();
    }

    #[inline]
    fn close_cycle_through_measurement(&mut self, sym: Sym) {
        let measurements = &self.unfinished_measurements;
        let is_inside = measurements
            .last()
            .is_some_and(|innermost| self.stack.len() > innermost.stack_height);
        let of_sym = measurements.iter().rfind(|it| it.sym == sym);
        if is_inside && let Some(&of_sym) = of_sym {
            self.close_cycle_of_measurement(of_sym);
        }
    }

    /// `getVariancesWorker`. The caller's cache lookup of `sym` missed.
    fn variances_worker(&mut self, sym: Sym) -> &'s [u8] {
        if Some(sym) == self.global_type_of_arity(known::Array, 1)
            || Some(sym) == self.global_type_of_arity(known::ReadonlyArray, 1)
        {
            return self.take_shared_variances(sym, &[COVARIANT]);
        }
        if let Some(taken) = self.variances_taken_of_cycles.get(&sym) {
            return taken;
        }
        // `links.variances = []VarianceFlags{}`: `sym` reads as empty until its measurement finishes.
        if self.variances_marked_empty.contains(&sym) {
            self.note_variance_cycle(sym);
            self.close_cycle_through_measurement(sym);
            return &[];
        }
        // Variances measured inside a cycle of generic types depend on which type was measured first. On re-entry,
        // restart from the cycle's first-declared type with an empty stack and keep those results. For a type in two
        // cycles the result can still depend on which type is compared first, as in tsc.
        if let Some(at) = (self.variances_in_progress.iter()).position(|&it| it == sym) {
            self.note_variance_cycle(sym);
            let mut first = sym;
            for &other in &self.variances_in_progress[at + 1..] {
                if self.compare_symbols(other, first).is_lt() {
                    first = other;
                }
            }
            if first != sym && self.is_half_of_stack_in_use() {
                // Not enough native stack to nest a restart (typescript-go's stack grows). The result depends on
                // which type was measured first.
                let cycle = std::iter::once(crate::util::fx_hash(&first));
                self.task.close_cycle(|| false, cycle);
            } else if first != sym {
                let in_progress = std::mem::take(&mut self.variances_in_progress);
                let resolution_start =
                    std::mem::replace(&mut self.resolution_start, self.stack.len());
                let suspended = self.suspended_variances.len();
                self.suspended_variances.extend_from_slice(&in_progress);
                self.variances_of(first);
                self.suspended_variances.truncate(suspended);
                self.resolution_start = resolution_start;
                self.variances_in_progress = in_progress;
            }
            let known = self.p.variances.get(&self.task, &sym);
            // `links.variances = []VarianceFlags{}`: `sym` reads as empty until its in-progress measurement finishes.
            return known.unwrap_or_else(|| {
                self.variances_marked_empty.push(sym);
                self.close_cycle_through_measurement(sym);
                &[]
            });
        }
        // This has the value from the first valid commit, and what finished measurements have
        // shared. See `commit::Claims`.
        let measures_again = self.measures_again(sym);
        let serial = self.p.serial_variances.lock().get(&sym).copied();
        if let Some(variances) = serial
            && !measures_again
        {
            if self.in_variance_computation && self.task.commits() {
                self.discard_task_if_measured_in_cycle(sym);
            }
            return self.take_shared_variances(sym, variances);
        }
        let (cuts, outermost) = (self.cuts(), self.serial_of_outermost());
        if cuts != 0
            && let Some((under, known)) = self.variances_cut_short.get(&sym)
            && *under == outermost
        {
            let known = *known;
            self.cut_short_again();
            return known;
        }
        if let Some(undecided) = self.take_undecided(sym) {
            return undecided;
        }
        // Only a thread that isn't measuring claims or waits. See `commit::Claims` for why.
        let mut has_claim = false;
        if self.task.commits() && !self.in_variance_computation && !measures_again {
            let is_pointless =
                || !self.task.decides_variances() && self.is_decided_by_another_task(sym);
            match self.p.claim_variances(sym, cuts == 0, &is_pointless) {
                VarianceClaim::Known(variances) => {
                    return self.take_shared_variances(sym, variances);
                }
                VarianceClaim::Mine => has_claim = true,
                VarianceClaim::Unclaimed => {}
            }
            if !has_claim && let Some(undecided) = self.take_undecided(sym) {
                return undecided;
            }
        }
        let before = self.sharing_blockers();
        self.variances_in_progress.push(sym);
        self.unfinished_measurements.push(UnfinishedMeasurement {
            sym,
            stack_height: self.stack.len(),
        });
        let was_computing = std::mem::replace(&mut self.in_variance_computation, true);
        // `resolutionStart`: resolutions in progress when the outermost variance computation began
        // are restarted if needed, and the computation in progress stops them from recursing
        // forever.
        let resolution_start = self.resolution_start;
        if !was_computing {
            self.variances_measured.clear();
            self.assumed_comparisons.clear();
            self.decisive_symbols.clear();
            self.has_other_assumptions = false;
            self.measured_before_crossing = 0;
            self.crossed_before_measuring = self.measurements_crossed;
            self.resolution_start = self.stack.len();
            self.has_variance_claim = has_claim.then_some(sym);
            self.is_contending = false;
            self.task.assume_first_at_cycles(self.may_contend());
            self.measurement_began = std::time::Instant::now();
        } else if self.measurements_crossed != self.crossed_before_measuring {
            self.contend_for_variances(sym);
        }
        let scope = self.begin_scope();
        let any_returns = self.any_returns_in_resolution;
        let flags = self.files().flags(sym);
        let is_alias = flags.contains(SymFlags::TYPE_ALIAS)
            && !flags.intersects(SymFlags::CLASS | SymFlags::INTERFACE);
        // `getAliasVariances`: the type parameters the alias declares. `getVariances`: the outer
        // type parameters of the declaration are included.
        let params = if is_alias {
            self.type_params_of_symbol(sym)
        } else {
            self.all_type_params_of_symbol(sym)
        };
        let mut variances = Vec::with_capacity(params.len());
        for (i, &param) in params.iter().enumerate() {
            let modifiers = self.type_param_modifiers(sym, param);
            let variance = if modifiers.contains(Flags::OUT) {
                if modifiers.contains(Flags::IN) {
                    INVARIANT
                } else {
                    COVARIANT
                }
            } else if modifiers.contains(Flags::IN) {
                CONTRAVARIANT
            } else {
                let saved = std::mem::replace(&mut self.reliability, 0);
                let with_super = self.create_marker_type(sym, &params, i, TypeId::MARKER_SUPER);
                let with_sub = self.create_marker_type(sym, &params, i, TypeId::MARKER_SUB);
                let mut variance = if self.is_assignable(with_sub, with_super) {
                    COVARIANT
                } else {
                    0
                };
                if self.is_assignable(with_super, with_sub) {
                    variance |= CONTRAVARIANT;
                }
                // Related both ways, possibly because the type parameter isn't used at all.
                if variance == BIVARIANT {
                    let with_other = self.create_marker_type(sym, &params, i, TypeId::MARKER_OTHER);
                    if self.is_assignable(with_other, with_super) {
                        variance = INDEPENDENT;
                    }
                }
                if self.reliability & REPORTS_UNMEASURABLE != 0 {
                    variance |= UNMEASURABLE;
                }
                if self.reliability & REPORTS_UNRELIABLE != 0 {
                    variance |= UNRELIABLE;
                }
                self.reliability = saved;
                variance
            };
            // A restart already measured `sym`.
            if self.p.variances.get(&self.task, &sym).is_some() {
                break;
            }
            variances.push(variance);
        }
        self.in_variance_computation = was_computing;
        self.resolution_start = resolution_start;
        self.variances_in_progress.pop();
        self.unfinished_measurements.pop();
        self.variances_marked_empty.retain(|&it| it != sym);
        // It stays allocated until the check ends, published or not. It's only a few bytes.
        let variances: &'s [u8] = self.arena.alloc_slice_copy(&variances);
        let mut is_open = false;
        // If a restart already measured `sym`, the loop above stopped early and `variances` is incomplete.
        let known = self.p.variances.get(&self.task, &sym);
        let has_any_for_return =
            self.any_returns_in_resolution != any_returns && self.lowest_taint == self.frames.len();
        let variances = match (self.end_scope(scope), known) {
            (Ok(_), Some(known)) => known,
            (Err(_), None) if has_any_for_return && self.cuts() == cuts => {
                self.has_uncommitted_measurement_cycle = true;
                self.close_cycle(0);
                self.variances_measured.push((sym, variances));
                (self.p.variances).insert(&self.task, sym, variances, Stored::new())
            }
            (Ok(stored), None) => {
                self.variances_measured.push((sym, variances));
                self.p.variances.insert(&self.task, sym, variances, stored)
            }
            (Err(_), Some(known)) => {
                is_open = true;
                known
            }
            (Err(_), None) => {
                is_open = true;
                if self.cuts() != cuts {
                    self.variances_cut_short.insert(sym, (outermost, variances));
                }
                variances
            }
        };
        debug_assert_eq!(variances.len(), params.len());
        if self.measurements_crossed == self.crossed_before_measuring {
            self.measured_before_crossing = self.variances_measured.len();
        }
        if !was_computing && self.task.commits() {
            self.share_measured_variances(sym, before, is_open);
        }
        variances
    }

    /// Call when the measurement of `sym` begins inside one that has found a cycle. A large cycle is known to be undecided long
    /// before its measurement ends, so no other task has to wait or to measure until then. See `commit::Contenders`.
    #[cold]
    #[inline(never)]
    fn contend_for_variances(&mut self, sym: Sym) {
        if !self.awaits_evaluations
            || self.is_asked_in_any_order()
            || self.task.decides_variances()
            || self.task.was_discarded()
        {
            return;
        }
        if self.is_contending {
            return self.note_undecided_variances(std::iter::once(sym));
        }
        let measured = self.variances_measured.iter().map(|it| it.0);
        let unfinished = self.unfinished_measurements.iter().map(|it| it.sym);
        let symbols: FxHashSet<Sym> = measured.chain(unfinished).collect();
        if symbols.len() > LARGEST_CYCLE {
            self.is_contending = true;
            self.note_undecided_variances(symbols.into_iter());
            self.give_up_variance_claim();
            if !self.may_contend() {
                self.discard_until_decided(self.unfinished_measurements[0].sym);
            }
        }
    }

    fn give_up_variance_claim(&mut self) {
        let claimed = self.has_variance_claim.take();
        let claimed = claimed.map(|sym| (sym, Some(NotShared::Notes)));
        self.p.share_variances(&[], false, claimed);
    }

    /// Call when a measurement takes the variances of `sym` from another task. If that measured them in a cycle, it has
    /// compared marker types with variances that weren't final. A measurement that finds those comparisons can get another
    /// result.
    ///
    /// A recheck would get here again, until another task has measured what this one was measuring.
    #[cold]
    #[inline(never)]
    fn discard_task_if_measured_in_cycle(&mut self, sym: Sym) {
        if self.task.was_discarded() || !self.p.variances_of_cycles.lock().contains_key(&sym) {
            return;
        }
        self.task.discard_unless_first(|| false);
        if self.task.was_discarded() {
            self.undecided_variances = Vec::from_iter(self.variances_in_progress.first().copied());
        }
    }

    /// No variances, as during their measurement, if a file before the visited one decides those of `sym`. The task is
    /// discarded then, so it only has to get to its next statement.
    #[inline(never)]
    fn take_undecided(&mut self, sym: Sym) -> Option<&'s [u8]> {
        if !self.task.commits() || self.task.decides_variances() {
            return None;
        }
        self.is_decided_by_another_task(sym).then(|| {
            self.discard_until_decided(sym);
            self.variances_taken_of_cycles.insert(sym, &[]);
            &[][..]
        })
    }

    /// Discards the task until another one has decided the variances of `sym`.
    #[cold]
    fn discard_until_decided(&mut self, sym: Sym) {
        if !self.task.was_discarded() {
            self.task.discard_until_recheck();
            self.undecided_variances = vec![sym];
        }
    }

    /// Stores `variances`, which this task didn't measure, as the variances of `sym`.
    /// They're stored like one of this task's own results, so from now on `are_marker_arguments`
    /// recognizes the marker types of `sym`, as after a measurement.
    fn take_shared_variances(&mut self, sym: Sym, variances: &'s [u8]) -> &'s [u8] {
        // Those of a cycle are published by the file that decides them, together with the comparisons that they come from.
        // If this task committed them first, a file in between might not see them (`View::hides`).
        if self.p.variances_of_cycles.lock().contains_key(&sym) {
            self.variances_taken_of_cycles.insert(sym, variances);
            return variances;
        }
        let scope = self.begin_scope();
        match self.end_scope_as(scope, false) {
            Ok(stored) => self.p.variances.insert(&self.task, sym, variances, stored),
            Err(_) => variances,
        }
    }

    /// Returns the counters that a measurement must leave unchanged to be shared immediately: the
    /// diagnostics reported, the diagnostics settled, the uses of order-dependent variances, and
    /// `measurements_crossed`.
    fn sharing_blockers(&self) -> (usize, usize, u64, u64) {
        (
            self.reported.len(),
            self.task.diagnostics.len(),
            self.order_dependent_uses,
            self.measurements_crossed,
        )
    }

    /// Call in a task that commits, when an outermost measurement, of `sym`, has ended.
    /// `before` is `sharing_blockers` when the
    /// measurement began. `is_open` means its result wasn't stored.
    ///
    /// `variances_measured` has what was stored since it began: the variances of `sym` and of the symbols
    /// measured inside it. Each is valid for every caller in this task (`end_scope`), which is what lets
    /// the task commit it. It's shared now, with running tasks, only if all of these also hold:
    /// - Nothing was reported. A thread that takes the result doesn't evaluate the code that reported it.
    /// - Nothing was used that could make the next commit find this task invalid, and the task
    ///   isn't discarded. What such a task computed is dropped, and what's shared can't be
    ///   retracted. What happens to the task later doesn't matter, because the measurement is over.
    /// - The task has committed every cycle through a measurement. A thread that takes the variances evaluates the query
    ///   in the cycle with them and closes no cycle, so they wait for the commit that has the query's result.
    ///   `share_variances_awaiting_commit` is the exception: if a limit discards the visit of the first file in program
    ///   order that isn't checked yet, its commit won't come, and it shares the measurements that it has finished.
    /// - No symbol's measurement depended on that of another that
    ///   was in progress (`measurements_crossed`). The results of a cycle of several symbols can depend on where it was
    ///   entered, and then the first task in program order decides them (`Program::is_invalid`). That task can share them,
    ///   and any task can if they're the same from everywhere (`are_variances_order_independent`).
    /// - The task has recorded nothing that wasn't shared, or it's the first in program order. The commit of any other task
    ///   can be discarded for what it recorded, with the errors it reported. A thread that takes the result then doesn't
    ///   evaluate the code that reported them.
    /// - Nothing that the task stores is published before the file ends (`Checker::keep_until_checked`).
    ///
    /// A value that isn't shared is recorded (`OrderDependent`) as if every variance in it had been used.
    /// The next commit compares it with the entry in `serial_variances` at that point, and registers it
    /// if there's no entry. Otherwise a task that enters the same cycle elsewhere and commits first could
    /// register a different value, and it would go unnoticed that this task used its own.
    ///
    /// A thread that takes the flags instead of measuring misses out on two things:
    /// - The entries of `relations` for the marker types and for what was compared inside. Without such a cycle they're
    ///   plain results, so a thread that needs one computes it. Each has its own `REPORTS_UNMEASURABLE` and
    ///   `REPORTS_UNRELIABLE`, every hit adds them to `reliability`, and the code that sets them checks
    ///   the type (`HAS_MARKER`), not whether a measurement is in progress. So a later measurement gets
    ///   the same marks from an entry as from the comparison. The only test of `in_variance_computation`,
    ///   in `type_arguments_related_to`, is about a type with a marker. A measurement's markers are only
    ///   compared during a measurement, and `checkTypeParameterDeferred` has its own markers.
    /// - `instantiation_count` and `relation_sizes` are lower. They only matter at a limit (2589,
    ///   2859), where the task is discarded.
    #[inline(never)]
    fn share_measured_variances(
        &mut self,
        sym: Sym,
        before: (usize, usize, u64, u64),
        is_open: bool,
    ) {
        let now = self.sharing_blockers();
        let has_crossed = now.3 != before.3;
        let decides = self.task.decides_variances();
        let has_notes = !self.task.order_dependent_variances.is_empty();
        let mut depends_on_entry = !decides
            && !self.task.was_discarded()
            && (now.2 != before.2 && self.task.has_entry_dependent_variances()
                || has_crossed && (is_open || !self.are_variances_order_independent()));
        self.task.assume_first_at_cycles(false);
        if (depends_on_entry || self.task.has_assumed_first())
            && !is_open
            && self.may_contend()
            && !self.task.was_discarded()
            && (now.0, now.1) == (before.0, before.1)
        {
            if depends_on_entry {
                self.note_undecided_variances(self.variances_measured.iter().map(|it| it.0));
            }
            self.give_up_variance_claim();
            if self.turns_out_to_be_first() {
                self.task.confirm_first();
                // The next cycle still discards the visit. Then the recheck has to measure, as if nothing had been.
                self.has_uncommitted_measurement_cycle = true;
                self.task.commit_after_file_only();
                depends_on_entry = false;
            }
        }
        if self.task.has_assumed_first() {
            self.task.discard_at_cycle();
        }
        let is_decided_elsewhere = depends_on_entry || has_notes && !decides;
        let reason = match () {
            _ if (now.0, now.1) != (before.0, before.1) => Some(NotShared::Diagnostic),
            _ if now.2 != before.2
                || is_decided_elsewhere
                || self.has_uncommitted_measurement_cycle
                || self.task.commits_only_between_files()
                || self.task.overlaps_a_cycle_commit()
                || self.task.was_discarded() =>
            {
                Some(NotShared::Notes)
            }
            _ => None,
        };
        if is_decided_elsewhere && reason == Some(NotShared::Notes) && !self.task.was_discarded() {
            self.task.note_unshared_variances();
            if depends_on_entry {
                self.note_undecided_variances(self.variances_measured.iter().map(|it| it.0));
                self.discard_until_decided(sym);
            }
        }
        if reason == Some(NotShared::Notes) && self.has_uncommitted_measurement_cycle {
            self.note_variances_awaiting_commit();
        }
        let measured = &self.variances_measured[..];
        if has_crossed {
            let in_cycles = measured[self.measured_before_crossing..].iter();
            let name = |sym: Sym| {
                let name = self.files().symbol(sym).name;
                crate::util::fx_hash(&name.is_some().then(|| self.atoms().bytes(name)))
            };
            (self.p.variances_of_cycles.lock()).extend(in_cycles.map(|it| (it.0, name(it.0))));
        }
        let may_share = reason.is_none();
        // What was measured inside can be complete even if the outermost result isn't.
        let reason = reason.or_else(|| is_open.then_some(NotShared::Open));
        let claimed = self.has_variance_claim.take().map(|sym| (sym, reason));
        let not_registered = self.p.share_variances(measured, may_share, claimed);
        for (sym, variances) in not_registered {
            let Entry::Vacant(entry) = self.order_dependent.entry(sym) else {
                continue;
            };
            let at = self.task.order_dependent_variances.len() as u32;
            entry.insert(at);
            self.task.order_dependent_variances.push(OrderDependent {
                sym,
                variances,
                depends_on_entry,
                compared: u32::MAX,
                failed: 0,
                void_targets: 0,
                inferred: 0,
            });
        }
    }

    /// True if every symbol of `variances_measured` has the same variances whichever of them is measured first. Then it
    /// makes no difference which task measures them, and no visit is thrown away because another file decides.
    ///
    /// Each measurement is made in a task of its own, which finds what is published and nothing else of this one. It's
    /// dropped with everything it stored and reported.
    ///
    /// A measurement that begins at another of them can reach more symbols, whose variances depend on it in turn. If this task
    /// shared its own, the first task in program order wouldn't get there. So those are measured first as well.
    ///
    /// What ended before a measurement in progress was crossed depends on none, so measuring it first changes nothing. What
    /// ended later may have used the results of a cycle. If it's measured first and crosses none, it hasn't, and the same task
    /// measures the next one. Otherwise that's as many symbols as were measured. For a large cycle a thrown-away visit is cheaper.
    fn are_variances_order_independent(&mut self) -> bool {
        if self.variances_measured.len() > LARGEST_CYCLE || self.is_half_of_stack_in_use() {
            return false;
        }
        if self.do_assumed_comparisons_hold() {
            return true;
        }
        let mut spare = self.spare_of_probes.take();
        let mut measured = self.variances_measured.clone();
        let mut entry = self.measured_before_crossing;
        let mut is_independent = true;
        let mut probe = None;
        while is_independent && let Some(&(first, _)) = measured.get(entry) {
            entry += 1;
            let mut checker = match probe.take() {
                Some(probe) => probe,
                None => self.new_variance_probe(spare.take()),
            };
            checker.variances_of(first);
            let has_crossed = checker.measurements_crossed != 0;
            let reached = checker.measured_before_crossing..checker.variances_measured.len();
            if has_crossed {
                for &(sym, _) in &measured {
                    checker.variances_of(sym);
                }
            }
            let known = measured.len();
            for (i, &(sym, variances)) in checker.variances_measured.iter().enumerate() {
                match measured[..known].iter().find(|it| it.0 == sym) {
                    Some(it) => is_independent &= it.1 == variances,
                    None if reached.contains(&i) => measured.push((sym, variances)),
                    None => {}
                }
            }
            is_independent &= measured.len() <= LARGEST_CYCLE
                && !checker.task.was_discarded()
                && checker.task.order_dependent_variances.is_empty();
            match has_crossed {
                true => spare = Some(checker.end_probe()),
                false => probe = Some(checker),
            }
        }
        self.spare_of_probes = match probe {
            Some(checker) => Some(checker.end_probe()),
            None => spare,
        };
        is_independent
    }

    /// Begins a task that finds what is published and nothing else of this one, for `are_variances_order_independent`.
    fn new_variance_probe(&self, spare: Option<Box<Spare<'s>>>) -> Box<Checker<'p, 's>> {
        let mut checker = Box::new(self.p.checker_reusing(spare));
        checker.set_requested(self.expected);
        checker.copy_left_out_from(self);
        checker.stack_base = self.stack_base;
        checker.stack_limit = self.stack_limit;
        checker.stack_limit_of_rings = self.stack_limit_of_rings;
        checker.most_stack_of_rings = self.most_stack_of_rings;
        checker.is_stack_of_rings_known = self.is_stack_of_rings_known;
        checker.lacks_stack_of_rings = self.lacks_stack_of_rings;
        checker.begin_task(u32::MAX, 0);
        checker.begin_probe();
        // Inside another measurement a task neither claims nor shares.
        checker.in_variance_computation = true;
        checker
    }

    /// True if what has just been measured can't depend on which symbol of the cycle is measured first. That only decides
    /// which comparisons find variances in progress and are assumed to hold. So it makes no difference if all comparisons by
    /// variances of the cycle hold, the assumed ones included.
    fn do_assumed_comparisons_hold(&mut self) -> bool {
        let cycle = &self.variances_measured[self.measured_before_crossing..];
        let is_decisive = |sym: Sym| self.decisive_symbols.contains(&sym);
        let is_uncertain = |variances: &[u8]| {
            let mut variances = variances.iter();
            variances.any(|it| it & ALLOWS_STRUCTURAL_FALLBACK != 0)
        };
        if self.has_other_assumptions
            || (cycle.iter()).any(|&(sym, variances)| is_decisive(sym) || is_uncertain(variances))
        {
            return false;
        }
        let before = (self.variances_measured.len(), self.measurements_crossed);
        let reliability = self.reliability;
        self.in_variance_computation = true;
        let assumed = std::mem::take(&mut self.assumed_comparisons);
        let hold = (assumed.iter()).all(|&(source, target)| self.is_assignable(source, target));
        self.in_variance_computation = false;
        self.reliability = reliability;
        hold && (self.variances_measured.len(), self.measurements_crossed) == before
    }

    #[cold]
    fn note_decisive_symbol(&mut self, sym: Sym) {
        if !self.decisive_symbols.contains(&sym) {
            self.decisive_symbols.push(sym);
        }
    }

    /// Call where a comparison of two types with the data `sd` and `td` has failed.
    #[inline]
    fn note_failed_comparison(&mut self, r: &Relater, sd: &TypeData, td: &TypeData) {
        if self.in_variance_computation {
            self.note_failed_in_measurement(r, sd, td);
        }
    }

    /// What's being measured is compared as well, and that fails in at least one direction. So it doesn't count.
    #[cold]
    fn note_failed_in_measurement(&mut self, r: &Relater, sd: &TypeData, td: &TypeData) {
        if let (TypeData::Ref { target: s, .. }, TypeData::Ref { target: t, .. }) = (sd, td)
            && s == t
            && !(r.source_stack.is_empty() && r.target_stack.is_empty())
        {
            self.note_decisive_symbol(*s);
        }
    }

    /// Call where `source` is taken to be related to `target`, because the variances that decide it are being measured.
    fn note_assumed_comparison(&mut self, relation: Relation, source: TypeId, target: TypeId) {
        match relation {
            Relation::Assignable => self.assumed_comparisons.push((source, target)),
            _ => self.has_other_assumptions = true,
        }
    }

    fn note_variances_awaiting_commit(&mut self) {
        let awaiting = self.variances_awaiting_commit.get_mut();
        let uses_no_others =
            (self.order_dependent.keys()).all(|noted| awaiting.iter().any(|(sym, _)| sym == noted));
        if uses_no_others
            && self.task.is_trusted_about_every_cycle()
            && !self.task.overlaps_a_cycle_commit()
            && !self.task.was_discarded()
        {
            awaiting.extend_from_slice(&self.variances_measured);
        }
    }

    pub(super) fn share_variances_awaiting_commit(&self) {
        let awaiting = self.variances_awaiting_commit.take();
        if !awaiting.is_empty() && !self.task.is_trusted() && !self.task.was_discarded() {
            self.p.share_variances(&awaiting, true, None);
            if let Some(file) = self.task.file {
                let mut by_file = self.p.variances_of_discarded_visits.lock();
                by_file.extend(awaiting.iter().map(|&(sym, _)| (sym, file)));
            }
        }
    }

    /// True if a visit of this file that a limit discarded shared the variances of `sym`. The last visit measures them
    /// again, because the queries in the measurement's cycles get their results from it.
    fn measures_again(&self, sym: Sym) -> bool {
        self.task.is_trusted()
            && self.task.file.is_some_and(|file| {
                self.p.variances_of_discarded_visits.lock().get(&sym) == Some(&file)
            })
    }

    /// Call right after `relate_variances` on the type arguments `sources` and `targets` of `sym`.
    /// `holds` means they're related.
    #[inline]
    fn note_compared_by_variances<const REPORT: bool>(
        &mut self,
        sym: Sym,
        sources: &[TypeId],
        targets: &[TypeId],
        holds: bool,
    ) {
        if !holds && self.in_variance_computation {
            self.note_decisive_symbol(sym);
        }
        if let Some(&at) = self.order_dependent.get(&sym) {
            self.order_dependent_uses += 1;
            self.task.hold_back();
            self.task.stop_writing_immediately();
            // How many pairs were compared.
            let count = match holds {
                true => sources.len().min(targets.len()),
                false => self.failed_type_argument as usize,
            };
            let pairs = || sources.iter().zip(targets).enumerate();
            let bits = |bits: u32, i: usize| bits | 1 << i.min(31);
            // During a variance computation, every variance that is read can set `reliability`.
            let is_measuring = self.in_variance_computation;
            let passed = (pairs().take(count))
                .filter(|(_, (source, target))| is_measuring || source != target)
                .fold(0, |so_far, (i, _)| bits(so_far, i));
            let noted = &mut self.task.order_dependent_variances[at as usize];
            // With other variances an earlier pair could fail first. That changes only the error elaboration.
            if holds || REPORT || is_measuring {
                noted.compared |= passed;
            }
            if !holds {
                noted.failed |= bits(0, count);
                noted.void_targets |= (pairs().filter(|(_, pair)| *pair.1 == TypeId::VOID))
                    .fold(0, |so_far, (i, _)| bits(so_far, i));
            }
        }
    }

    /// Call when `infer_from_type_arguments` has read the variances of the first `count` type parameters of `sym`.
    #[inline]
    pub(super) fn note_inferred_by_variances(&mut self, sym: Sym, count: usize) {
        if self.in_variance_computation {
            self.note_decisive_symbol(sym);
        }
        if let Some(&at) = self.order_dependent.get(&sym) {
            self.order_dependent_uses += 1;
            self.task.hold_back();
            self.task.stop_writing_immediately();
            let all = u32::MAX.checked_shr(32 - count.min(32) as u32).unwrap_or(0);
            self.task.order_dependent_variances[at as usize].inferred |= all;
        }
    }

    /// `hasCovariantVoidArgument`
    pub(super) fn has_covariant_void_argument(&self, args: &[TypeId], variances: &[u8]) -> bool {
        variances
            .iter()
            .zip(args)
            .any(|(&v, &a)| v & VARIANCE_MASK == COVARIANT && a == TypeId::VOID)
    }

    // ───────────────────────────── one comparison ─────────────────────────────

    #[inline]
    pub(super) fn is_related_to(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        recursion: u8,
    ) -> Ternary {
        self.is_related_to_ex::<false>(r, source, target, recursion, STATE_NONE)
    }

    /// `isRelatedToEx`. `REPORT` is `reportErrors`, here and in every function that has it.
    pub(super) fn is_related_to_ex<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        original_source: TypeId,
        original_target: TypeId,
        recursion: u8,
        state: u8,
    ) -> Ternary {
        if original_source == original_target {
            return Ternary::TRUE;
        }
        let head = if REPORT { r.head_message.take() } else { None };
        let (original_sd, original_td) = (self.data(original_source), self.data(original_target));
        let relation = r.relation;
        let is_from_related = std::mem::take(&mut r.is_from_related)
            && original_source == r.top_source
            && original_target == r.top_target;
        if !is_from_related
            && is_object_kind(original_sd)
            && self.has_primitive_flag_as(original_target, original_td)
        {
            let is_related = relation == Relation::Comparable
                && !original_target.is_never()
                && self.is_simple_type_related_to(
                    original_target,
                    original_td,
                    original_source,
                    original_sd,
                    relation,
                    None,
                )
                || self.is_simple_type_related_to(
                    original_source,
                    original_sd,
                    original_target,
                    original_td,
                    relation,
                    None,
                );
            if REPORT && !is_related {
                self.report_error_results(
                    r,
                    original_source,
                    original_target,
                    original_source,
                    original_target,
                    head,
                );
            }
            return Ternary::of(is_related);
        }
        // The texts alone decide it. Such a comparison isn't stored, and `r.relation_count` doesn't count it.
        if let TypeData::Template { texts, .. } = original_td
            && relation != Relation::Identity
            && self.is_definitely_not_related_to_template_literal(original_sd, texts, relation)
        {
            if REPORT {
                let (source, _) = self.normalized_as(original_source, original_sd, false);
                self.report_error_results(
                    r,
                    original_source,
                    original_target,
                    source,
                    original_target,
                    head,
                );
            }
            return Ternary::FALSE;
        }
        // The recursion stops here.
        if REPORT && self.is_stack_low() {
            self.report_error_results(
                r,
                original_source,
                original_target,
                original_source,
                original_target,
                head,
            );
            return Ternary::FALSE;
        }
        let (source, sd) = self.normalized_as(original_source, original_sd, false);
        let (mut target, mut td) = self.normalized_as(original_target, original_td, true);
        // `getRegularTypeOfObjectLiteral` recurses only into properties that are object literals
        // themselves.
        let state = if state & STATE_REGULAR != 0 && !is_object_literal_kind(sd) {
            state & !STATE_REGULAR
        } else {
            state
        };
        if source == target {
            cold_path();
            return Ternary::TRUE;
        }
        if relation == Relation::Identity {
            cold_path();
            if !(is_object_kind(sd) && is_object_kind(td)) {
                let flags = self.flags(source);
                if flags != self.flags(target) {
                    return Ternary::FALSE;
                }
                if flags & tf::SINGLETON != 0 {
                    return Ternary::TRUE;
                }
            }
            return self.recursive_type_related_to::<false>(
                r, source, sd, target, td, STATE_NONE, recursion,
            );
        }
        // Fast path: a type parameter compared with exactly its constraint, which is very common.
        if is_type_param_kind(sd) && self.constraint_of_type_param(source) == Some(target) {
            cold_path();
            return Ternary::TRUE;
        }
        // A source that is never null or undefined, compared with `X | null | undefined`, is
        // compared with `X`.
        if let TypeData::Union(types) = td
            && matches!(types.len(), 2 | 3)
            && self.is_definitely_non_nullable_as(source, sd)
        {
            // In tsgo `undefined` and `null` come first in a union. Here `void` comes before them.
            let mut others = types
                .iter()
                .copied()
                .filter(|t| !t.is_null() && !t.is_undefined());
            if let (Some(candidate), None) = (others.next(), others.next()) {
                target = self.normalized(candidate, true);
                if source == target {
                    return Ternary::TRUE;
                }
                td = self.data(target);
            }
        }
        let are_distinct_literals =
            are_literals_of_one_kind(sd, td) || Self::are_enum_members_with_other_values(sd, td);
        let error_reporter = REPORT.then_some(&mut *r);
        if !(is_from_related && source == original_source && target == original_target)
            && !are_distinct_literals
            && (relation == Relation::Comparable
                && !target.is_never()
                && self.is_simple_type_related_to(target, td, source, sd, relation, None)
                || self.is_simple_type_related_to(source, sd, target, td, relation, error_reporter))
        {
            return Ternary::TRUE;
        }
        let source_is_structured_or_instantiable = is_structured_or_instantiable_kind(sd);
        if source_is_structured_or_instantiable || is_structured_or_instantiable_kind(td) {
            if !REPORT
                && r.is_for_query
                && state & !STATE_REGULAR == 0
                && is_object_literal_kind(sd)
                && let Some(answer) = self.ask_about_nested_literal(r, source, target, state)
            {
                return answer;
            }
            if state & (STATE_TARGET | STATE_REGULAR) == 0
                && is_fresh_object_literal_kind(sd)
                && self.has_excess_properties::<REPORT>(r, source, target)
            {
                if REPORT {
                    let printed_target = if self.has_alias(original_target) {
                        original_target
                    } else {
                        target
                    };
                    self.report_relation_error(r, head, source, printed_target);
                }
                return Ternary::FALSE;
            }
            let is_performing_common_property_checks = state & STATE_TARGET == 0
                && (is_object_kind(td) || matches!(td, TypeData::Intersection(_)))
                && (is_object_kind(sd)
                    || matches!(sd, TypeData::Intersection(_))
                    || self.has_primitive_flag_as(source, sd))
                && (relation != Relation::Comparable || self.is_unit(source))
                && !(matches!(sd, TypeData::Ref { .. })
                    && self.is_reference_to_global(source, known::Object, 0))
                && self.is_weak_type_as(target, td)
                && {
                    cold_path();
                    let apparent = self.reduced_apparent_type_as_object(source);
                    self.members(apparent)
                        .is_some_and(|m| !m.shape().props.is_empty() || m.has_signatures())
                };
            if is_performing_common_property_checks && !self.has_common_properties(source, target) {
                if REPORT {
                    let shown_source = if self.has_alias(original_source) {
                        original_source
                    } else {
                        source
                    };
                    let shown_target = if self.has_alias(original_target) {
                        original_target
                    } else {
                        target
                    };
                    let mut is_intended_to_be_called = false;
                    for kind in [SignatureKind::Call, SignatureKind::Construct] {
                        if !is_intended_to_be_called
                            && let Some(&first) = self.signatures(source, kind).first()
                        {
                            let returned = self.sig_return(first);
                            is_intended_to_be_called =
                                self.is_related_to(r, returned, target, REC_SOURCE).holds();
                        }
                    }
                    let code = if is_intended_to_be_called { 2560 } else { 2559 };
                    self.report_error(r, code, &[Arg::Type(shown_source), Arg::Type(shown_target)]);
                }
                return Ternary::FALSE;
            }
            // `typeRelatedToSomeType`: each member of a union is related to the union. An object
            // literal is searched for by its regular (non-fresh) type. Cases where
            // `recursive_type_related_to` might give a different result are left to it.
            if let TypeData::Union(types) = td
                && !matches!(sd, TypeData::Union(_))
                && !is_object_literal_kind(sd)
                && !r.overflow
                && r.expanding == 0
                && r.relation_count > 0
                && r.source_stack.len() < 100
                && r.target_stack.len() < 100
                && self.contains_type(types, source)
            {
                return Ternary::TRUE;
            }
            let skip_caching = match (sd, td) {
                (TypeData::Union(s), t) if s.len() < 4 && !matches!(t, TypeData::Union(_)) => true,
                (_, TypeData::Union(t)) if t.len() < 4 && !source_is_structured_or_instantiable => {
                    true
                }
                _ => false,
            };
            let result = if skip_caching {
                self.union_or_intersection_related_to_as::<REPORT>(r, source, sd, target, td, state)
            } else {
                self.recursive_type_related_to::<REPORT>(
                    r, source, sd, target, td, state, recursion,
                )
            };
            if result.holds() {
                return result;
            }
        }
        if REPORT {
            // `typeRelatedToSomeType` continues with `getRegularTypeOfObjectLiteral(source)`.
            let regular = |c: &mut Self, ty| match state & STATE_REGULAR {
                0 => ty,
                _ => c.regular_type_of_object_literal(ty),
            };
            let (original_source, source) = (regular(self, original_source), regular(self, source));
            self.report_error_results(r, original_source, original_target, source, target, head);
        }
        Ternary::FALSE
    }

    // ───────────────────────────── object literals and weak types ─────────────────────────────

    /// `isImplementationCompatibleWithOverload`
    pub(super) fn is_implementation_compatible_with_overload(
        &mut self,
        implementation: SigId,
        overload: SigId,
    ) -> bool {
        let (source, target) = (self.erased_sig(implementation), self.erased_sig(overload));
        let (source_return, target_return) = (self.sig_return(source), self.sig_return(target));
        // Their return types must be related in one direction or the other.
        if target_return != TypeId::VOID
            && !self.is_assignable(target_return, source_return)
            && !self.is_assignable(source_return, target_return)
        {
            return false;
        }
        // `isSignatureAssignableTo`
        let mut r = Relater::new(Relation::Assignable, self.cycles, self.scopes_begun);
        r.compares_types_assignable = true;
        self.compare_signatures_related::<false>(
            &mut r,
            source,
            target,
            (implementation, overload),
            IGNORE_RETURN_TYPES,
            0,
        )
        .holds()
    }

    /// `hasExcessProperties`
    pub(super) fn has_excess_properties<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
    ) -> bool {
        if !self.is_excess_property_check_target(target) {
            return false;
        }
        let (sd, td) = (self.data(source), self.data(target));
        // `ObjectFlagsJSLiteral` on the target itself: without noImplicitAny a JS literal accepts any property.
        if self.has_js_literal_flag(target) {
            return false;
        }
        // A target that accepts anything accepts any object literal, but not any JSX attribute.
        let is_jsx =
            matches!(sd, TypeData::Synth(shape) if shape.literal == Literalness::JsxAttributes);
        if r.relation.is_lenient()
            && (self.contains_global_object_type(target)
                || !is_jsx && self.is_empty_object_type(target))
        {
            return false;
        }
        let mut reduced_target = target;
        let is_union = matches!(td, TypeData::Union(_));
        if is_union {
            let is_related_to_simple =
                |c: &mut Self, s, t| c.is_related_to(r, s, t, REC_BOTH).holds();
            let matching =
                self.find_matching_discriminant_type(source, target, is_related_to_simple);
            reduced_target = match matching {
                Some(found) => found,
                None => self.filter_primitives_if_contains_non_primitive(target),
            };
        }
        let literal = match *sd {
            TypeData::Anon {
                origin: Origin::ObjectLiteral(file, e, ..),
                ..
            } => Some((file, e)),
            _ => None,
        };
        let Some(sm) = self.members(source) else {
            return false;
        };
        for prop in &sm.shape().props {
            // `isIgnoredJsxProperty`
            if is_jsx && bun_core::strings::contains_char(self.atoms().bytes(prop.name), b'-') {
                continue;
            }
            // `shouldCheckAsExcessProperty`: properties copied by a spread aren't checked.
            let written_here = match (&prop.source, literal) {
                (PropSource::Literal(file, p), Some((of, e))) => {
                    *file == of && self.bound(of).prop_owner[p.idx()] == e
                }
                (PropSource::Literal(..), None) => true,
                // The synthesized children property is declared in the attributes node, so it's checked like an
                // explicit attribute. `JSX_CHILDREN` is set only where the attributes type is fresh. A property copied
                // by a spread is declared elsewhere.
                (PropSource::Type(_) | PropSource::Copy(..), None) => {
                    prop.flags.contains(PropFlags::DECLARED_IN_LITERAL)
                        || is_jsx && prop.flags.contains(PropFlags::JSX_CHILDREN)
                }
                _ => false,
            };
            if !written_here {
                continue;
            }
            if !self.is_known_property(reduced_target, prop.name) {
                if REPORT {
                    let error_target =
                        self.filter(reduced_target, |c, m| c.is_excess_property_check_target(m));
                    let args = [Arg::Prop(prop), Arg::Type(error_target)];
                    if self.is_in_jsx_opening_like_element(r.error_node) {
                        // `ast.IsJsxAttribute(prop.ValueDeclaration)`
                        if let Some(&PropSource::Literal(file, p)) = Self::value_declaration(prop)
                            && r.error_node.0 == file
                            && let Some(owner) = self.bound(file).prop_owner[p.idx()].some()
                            && matches!(self.hir(file)[owner].kind, ExprKind::Jsx(_))
                        {
                            let p = self.bound(file).first_declaration_of_literal_member(p);
                            let end = self.end_of_jsx_attr_name(file, p);
                            r.error_node = (file, self.hir(file)[p].pos, end);
                        }
                        self.report_unknown_jsx_attribute(r, prop, error_target);
                        return true;
                    }
                    // Only a name that is an identifier in the current file is treated as a
                    // possible misspelling.
                    // `prop.ValueDeclaration`
                    let is_identifier = match Self::value_declaration(prop) {
                        Some(&PropSource::Literal(file, p)) if r.error_node.0 == file => {
                            let p = self.bound(file).first_declaration_of_literal_member(p);
                            let (hir, prop_node) = (self.hir(file), &self.hir(file)[p]);
                            r.error_node = (file, prop_node.pos, self.end_of_prop_name(file, p));
                            matches!(prop_node.key, PropKey::Name(_))
                                && !matches!(
                                    hir.text.get(prop_node.pos as usize),
                                    Some(b'"' | b'\'' | b'.' | b'[' | b'0'..=b'9')
                                )
                        }
                        _ => false,
                    };
                    let mut suggestion = None;
                    if is_identifier {
                        let properties = self.properties_of_type(error_target);
                        let name_bytes = self.atoms().bytes(prop.name);
                        suggestion = self
                            .suggested_property(name_bytes, properties)
                            .map(|i| Arg::Atom(properties[i].name));
                    }
                    match suggestion {
                        Some(name) => self.report_error(r, 2561, &[args[0], args[1], name]),
                        None => self.report_error(r, 2353, &args),
                    }
                }
                return true;
            }
            if is_union {
                let actual = self.type_of_prop(prop, sm.mapper);
                let expected: SmallVec<[TypeId; 8]> = self
                    .parts(reduced_target)
                    .iter()
                    .map(|&t| self.type_of_property_in_type(t, prop.name))
                    .collect();
                let expected = self.union(&expected);
                if !self
                    .is_related_to_ex::<REPORT>(r, actual, expected, REC_BOTH, STATE_NONE)
                    .holds()
                {
                    if REPORT {
                        self.report_error(r, 2326, &[Arg::Prop(prop)]);
                    }
                    return true;
                }
            }
        }
        false
    }

    /// `ast.IsJsxOpeningLikeElement(node) || ast.IsJsxOpeningLikeElement(node.Parent)` for the error
    /// node at `error_span`: an opening fragment, or the tag name of an opening element. No error node
    /// is a `JsxAttributes`.
    fn is_in_jsx_opening_like_element(&self, error_span: FileSpan) -> bool {
        let hir = self.hir(error_span.0);
        hir.jsx.iter().any(|jsx| match jsx.tag.some() {
            Some(tag) => (hir[tag].pos, hir[tag].end) == (error_span.1, error_span.2),
            None => jsx.opening_end == error_span.2,
        })
    }

    /// `isTypeSubsetOf(globalObjectType, target)`
    pub(super) fn contains_global_object_type(&mut self, target: TypeId) -> bool {
        let is_large = self.has_many_members(target);
        if is_large && let Some(&has_object) = self.unions_with_global_object.get(&target) {
            return has_object;
        }
        let mut parts = self.parts(target).iter();
        let has_object = parts.any(|&p| self.is_reference_to_global(p, known::Object, 0));
        if is_large {
            self.unions_with_global_object.insert(target, has_object);
        }
        has_object
    }

    /// `getTypeOfPropertyInType`
    pub(super) fn type_of_property_in_type(&mut self, t: TypeId, name: Atom) -> TypeId {
        let t = self.apparent_type(t);
        let prop = match self.data(t) {
            // `getPropertyOfUnionOrIntersectionType`
            TypeData::Union(_) => self
                .union_property(t, name)
                .filter(|prop| !prop.flags.contains(PropFlags::READ_PARTIAL))
                .map(|prop| (prop, MapperId::IDENTITY)),
            TypeData::Intersection(_) => match self.members(t) {
                Some(members) => self.property_in_type(t, &members, name),
                None => None,
            },
            // `getPropertyOfObjectType`
            _ => self
                .members(t)
                .and_then(|members| Some((members.resolved.prop(name)?, members.mapper))),
        };
        if let Some((prop, mapper)) = prop {
            return self.type_of_prop(prop, mapper);
        }
        let Some(members) = self.members_for_index_infos(t) else {
            return TypeId::UNDEFINED;
        };
        self.applicable_index_info_for_name(&members, name)
            .map_or(TypeId::UNDEFINED, |info| info.value)
    }

    /// `isExcessPropertyCheckTarget`
    pub(super) fn is_excess_property_check_target(&self, t: TypeId) -> bool {
        match self.data(t) {
            TypeData::Union(parts) => parts
                .iter()
                .any(|&p| self.is_excess_property_check_target(p)),
            TypeData::Intersection(parts) => parts
                .iter()
                .all(|&p| self.is_excess_property_check_target(p)),
            TypeData::Substitution { base, .. } => {
                cold_path();
                self.is_excess_property_check_target(*base)
            }
            // `ObjectFlagsObjectLiteralPatternWithComputedProperties`: its other properties are
            // unknown.
            TypeData::Synth(shape) => shape.literal != Literalness::PatternWithComputedNames,
            data => t == TypeId::OBJECT || is_object_kind(data),
        }
    }

    /// `isKnownProperty`
    pub(super) fn is_known_property(&mut self, t: TypeId, name: Atom) -> bool {
        match self.data(t) {
            TypeData::Union(parts) | TypeData::Intersection(parts) => {
                cold_path();
                self.is_excess_property_check_target(t)
                    && parts.iter().any(|&p| self.is_known_property(p, name))
            }
            TypeData::Substitution { base, .. } => {
                cold_path();
                self.is_known_property(*base, name)
            }
            data => {
                if !is_object_kind(data) {
                    return false;
                }
                let Some(members) = self.members(t) else {
                    cold_path();
                    return true;
                };
                if members.resolved.prop(name).is_some()
                    || self
                        .applicable_index_info_for_name(&members, name)
                        .is_some()
                {
                    return true;
                }
                // A name derived from a symbol is accepted by a string index signature.
                self.atoms().is_symbol_name(name)
                    && members
                        .index_infos()
                        .iter()
                        .any(|i| i.key == TypeId::STRING)
            }
        }
    }

    /// `isWeakType`: the type has properties, all of them optional, and nothing else.
    pub(super) fn is_weak_type(&mut self, t: TypeId) -> bool {
        match self.data(t) {
            data if is_object_kind(data) => self.members(t).is_some_and(|m| m.resolved.is_weak()),
            TypeData::Substitution { base, .. } => {
                cold_path();
                self.is_weak_type(*base)
            }
            TypeData::Intersection(parts) => {
                cold_path();
                parts.iter().all(|&p| self.is_weak_type(p))
            }
            _ => {
                cold_path();
                false
            }
        }
    }

    #[inline]
    fn is_weak_type_as(&mut self, t: TypeId, data: &TypeData) -> bool {
        match is_object_kind(data) {
            true => self.members(t).is_some_and(|m| m.resolved.is_weak()),
            false => self.is_weak_type(t),
        }
    }

    /// `hasCommonProperties`
    pub(super) fn has_common_properties(&mut self, source: TypeId, target: TypeId) -> bool {
        let apparent = self.reduced_apparent_type_as_object(source);
        let Some(sm) = self.members(apparent) else {
            return false;
        };
        // An attribute with a hyphen in its name is treated as known.
        let is_jsx = matches!(self.data(source), TypeData::Synth(shape) if shape.literal == Literalness::JsxAttributes);
        sm.shape().props.iter().any(|p| {
            is_jsx && bun_core::strings::contains_char(self.atoms().bytes(p.name), b'-')
                || self.is_known_property(target, p.name)
        })
    }

    /// `filterPrimitivesIfContainsNonPrimitive`
    pub(super) fn filter_primitives_if_contains_non_primitive(&mut self, union: TypeId) -> TypeId {
        if self.maybe_type_of_kind(union, tf::NON_PRIMITIVE) {
            let result = self.filter(union, |c, m| !c.has_primitive_flag(m));
            if !result.is_never() {
                return result;
            }
        }
        union
    }

    /// `findMatchingDiscriminantType`. `is_related_to` is `isRelatedTo`, reduced to "isn't `TernaryFalse`".
    pub(super) fn find_matching_discriminant_type(
        &mut self,
        source: TypeId,
        target: TypeId,
        is_related_to: impl FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> Option<TypeId> {
        if !self.is_union(target) || !(self.is_object_type(source) || self.is_intersection(source))
        {
            return None;
        }
        if let Some(matching) = self.matching_union_constituent_for_type(target, source) {
            return Some(matching);
        }
        let sm = self.members(source)?;
        let discriminants: SmallVec<[&Prop; 4]> = sm
            .shape()
            .props
            .iter()
            .filter(|p| self.is_discriminant_property(target, p.name))
            .collect();
        if discriminants.is_empty() {
            return None;
        }
        let mut items: SmallVec<[(Atom, TypeId); 8]> = SmallVec::new();
        for prop in discriminants {
            items.push((prop.name, self.type_of_prop(prop, sm.mapper)));
        }
        let discriminated = self.discriminate_by_items(target, &items, is_related_to);
        (discriminated != target).then_some(discriminated)
    }

    // ───────────────────────────── unions and intersections ─────────────────────────────

    /// `unionOrIntersectionRelatedTo`. The order matters: unions before intersections, "each"
    /// before "some". `sd` and `td` are the `TypeData` of `source` and `target`.
    fn union_or_intersection_related_to_as<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
    ) -> Ternary {
        let target_is_union = matches!(td, TypeData::Union(_));
        if matches!(sd, TypeData::Union(_)) {
            // `A & B` is related to `A`: the source was distributed from an intersection that contains the target.
            if target_is_union
                && let UnionOrigin::Intersection(origin) = self.origin(source)
                && self.stored_alias(target).is_some()
                && origin.contains(&target)
            {
                return Ternary::TRUE;
            }
            // `A` is related to `A | B`: the list of unions the target was built from is often much
            // shorter than its resolved member list.
            if target_is_union
                && let UnionOrigin::Union(origin) = self.origin(target)
                && self.stored_alias(source).is_some()
                && origin.contains(&source)
            {
                return Ternary::TRUE;
            }
            // `TypeFlagsPrimitive`: `boolean` and an enum have it, but a union of only some members of an enum doesn't.
            if REPORT && !self.is_boolean(source) && self.union_enum_symbol(source).is_none() {
                return if r.relation == Relation::Comparable {
                    self.some_type_related_to_type::<true>(r, source, target, state)
                } else {
                    self.each_type_related_to_type::<true>(r, source, target, state)
                };
            }
            return if r.relation == Relation::Comparable {
                self.some_type_related_to_type::<false>(r, source, target, state)
            } else {
                self.each_type_related_to_type::<false>(r, source, target, state)
            };
        }
        if target_is_union {
            // `getRegularTypeOfObjectLiteral`: the regular type is no longer fresh but is still an
            // object literal type, which is what allows a subtype to omit optional properties, and
            // still a JSX attributes type, where a name with a hyphen is always known. Nothing in
            // it is widened, so alternatives don't get each other's properties.
            let state = if is_object_literal_kind(sd) {
                if state & STATE_REGULAR == 0 {
                    self.resolve_spread_symbols_of_regular_literal(source);
                }
                state | STATE_REGULAR
            } else {
                state
            };
            if REPORT && !self.has_primitive_flag(source) && !self.has_primitive_flag(target) {
                return self.type_related_to_some_type::<true>(r, source, target, state);
            }
            return self.type_related_to_some_type::<false>(r, source, target, state);
        }
        if matches!(td, TypeData::Intersection(_)) {
            let state = STATE_TARGET | state & STATE_REGULAR;
            return self.type_related_to_each_type::<REPORT>(r, source, target, state);
        }
        // The source is an intersection. `T & 1` with `T extends 1 | 2` must not be comparable to
        // `2`.
        let mut source = source;
        if r.relation == Relation::Comparable && self.has_primitive_flag_as(target, td) {
            let types = self.constituents(source);
            let constraints: SmallVec<[TypeId; 8]> = types
                .iter()
                .map(|&t| {
                    if self.is_instantiable(t) {
                        self.base_constraint_of(t).unwrap_or(TypeId::UNKNOWN)
                    } else {
                        t
                    }
                })
                .collect();
            if constraints[..] != types[..] {
                source = self.intersection(&constraints);
                if source.is_never() {
                    return Ternary::FALSE;
                }
                if !self.is_intersection(source) {
                    let result = self.is_related_to(r, source, target, REC_SOURCE);
                    if result.holds() {
                        return result;
                    }
                    // Comparable in the other direction.
                    let (source, target) = (target, source);
                    return self.is_related_to(r, source, target, REC_SOURCE);
                }
            }
        }
        // Not reported, because whether some member of it is related gives no useful elaboration.
        self.some_type_related_to_type::<false>(r, source, target, STATE_SOURCE)
    }

    pub(super) fn constituents(&self, t: TypeId) -> &'p [TypeId] {
        match self.data(t) {
            TypeData::Union(parts) | TypeData::Intersection(parts) => parts,
            _ => &[],
        }
    }

    /// `constituents`, plus a flag that's true if `t` is a union.
    #[inline]
    fn constituents_and_is_union(&self, t: TypeId) -> (&'p [TypeId], bool) {
        match self.data(t) {
            TypeData::Union(parts) => (parts, true),
            TypeData::Intersection(parts) => (parts, false),
            _ => (&[], false),
        }
    }

    /// `someTypeRelatedToType`: the failure of the last member is reported.
    fn some_type_related_to_type<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        let (types, is_union) = self.constituents_and_is_union(source);
        if is_union && self.contains_type(types, target) {
            return Ternary::TRUE;
        }
        let as_met = (REPORT && is_union)
            .then(|| self.members_as_met(types))
            .flatten();
        let types = as_met.as_deref().unwrap_or(types);
        for (i, &t) in types.iter().enumerate() {
            let related = if REPORT && i + 1 == types.len() {
                self.is_related_to_ex::<true>(r, t, target, REC_SOURCE, state)
            } else {
                self.is_related_to_ex::<false>(r, t, target, REC_SOURCE, state)
            };
            if related.holds() {
                return related;
            }
        }
        Ternary::FALSE
    }

    /// `eachTypeRelatedToType`: the failure of the first unrelated member is reported.
    fn each_type_related_to_type<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        let mut result = Ternary::TRUE;
        let sources = self.constituents(source);
        if REPORT && let Some(sources) = self.members_as_met(sources) {
            for t in sources {
                let related = self.is_related_to_ex::<true>(r, t, target, REC_SOURCE, state);
                if !related.holds() {
                    return Ternary::FALSE;
                }
                result &= related;
            }
            return result;
        }
        let StrippedTarget {
            targets,
            skipped,
            count,
            corresponds,
        } = self.undefined_stripped_target_if_needed(sources, target);
        let (mut walk, in_common) = self.begin_literal_walk(sources, target);
        for (i, &t) in sources.iter().enumerate().skip(in_common) {
            if self.is_ahead(&mut walk, t) {
                continue;
            }
            // Many unions are mappings of one another, so the members at the same index are related.
            if corresponds {
                let at = i % count;
                let at = if at < skipped.start {
                    at
                } else {
                    at + skipped.len()
                };
                let related = self.is_related_to_ex::<false>(r, t, targets[at], REC_BOTH, state);
                if related.holds() {
                    result &= related;
                    continue;
                }
            }
            let related = self.is_related_to_ex::<REPORT>(r, t, target, REC_SOURCE, state);
            if !related.holds() {
                return Ternary::FALSE;
            }
            result &= related;
        }
        result
    }

    /// The walk over the constituents of `target`, and how many of `sources` it begins with, which the walk is already past.
    fn begin_literal_walk(&self, sources: &[TypeId], target: TypeId) -> (LiteralWalk<'p>, usize) {
        let targets: &'p [TypeId] = match self.data(target) {
            TypeData::Union(parts) if parts.len() >= MANY_TARGETS => parts,
            _ => return (LiteralWalk::default(), 0),
        };
        let only_literals = self.types().member_flags(target) & !tf::LITERAL == 0;
        let in_common = match only_literals {
            true => common_prefix_len(sources, targets),
            false => 0,
        };
        let walk = LiteralWalk {
            ahead: &targets[in_common..],
            only_literals,
            members: targets,
        };
        (walk, in_common)
    }

    /// True if `walk` has `t` ahead of it. The members of a filtered union are met on one way through the union.
    fn is_ahead(&self, walk: &mut LiteralWalk<'p>, t: TypeId) -> bool {
        if self.is_literal_ahead(walk, t) {
            return true;
        }
        let found = walk.members.iter().position(|&member| member == t);
        walk.members = found.map_or(&[], |at| &walk.members[at + 1..]);
        found.is_some()
    }

    /// True if `t` is a literal that `walk` has ahead of it. The walk moves behind `t`, or to where it would be.
    #[inline]
    fn is_literal_ahead(&self, walk: &mut LiteralWalk<'p>, t: TypeId) -> bool {
        let Some((&first, rest)) = walk.ahead.split_first() else {
            return false;
        };
        if walk.only_literals && first == t {
            walk.ahead = rest;
            return true;
        }
        if self.flags(t) & tf::LITERAL == 0 {
            return false;
        }
        let (is_found, passed) = match self.binary_search_types(walk.ahead, t) {
            Ok(at) => (true, at + 1),
            Err(at) => (false, at),
        };
        walk.ahead = &walk.ahead[passed..];
        is_found
    }

    /// `getUndefinedStrippedTargetIfNeeded`: `undefined`, which optionality adds, would break the
    /// positional correspondence with `sources`. It's found by position, because a union's
    /// constituents are in `CompareTypes` order, which starts with the flags.
    fn undefined_stripped_target_if_needed(
        &self,
        sources: &[TypeId],
        target: TypeId,
    ) -> StrippedTarget<'p> {
        let targets: &'p [TypeId] = match self.data(target) {
            TypeData::Union(parts) => parts,
            _ => &[],
        };
        let undefined_in = |types: &[TypeId]| {
            let is_before = |t: &&TypeId| self.flags(**t) < tf::UNDEFINED;
            let from = types.iter().take_while(is_before).count();
            from..from
                + types[from..]
                    .iter()
                    .take_while(|t| t.is_undefined())
                    .count()
        };
        let skipped = if undefined_in(sources).is_empty() {
            undefined_in(targets)
        } else {
            0..0
        };
        let count = targets.len() - skipped.len();
        let corresponds =
            count > 1 && sources.len() >= count && sources.len().is_multiple_of(count);
        StrippedTarget {
            targets,
            skipped,
            count,
            corresponds,
        }
    }

    /// `getMatchingUnionConstituentForType`
    pub(super) fn matching_union_constituent_for_type(
        &mut self,
        union: TypeId,
        ty: TypeId,
    ) -> Option<TypeId> {
        let (name, constituents) = self.key_property(union)?;
        let key = self.type_of_property(ty, *name)?;
        // `getConstituentTypeForKeyType`
        let found = constituents.get(&self.regular(key)).copied();
        found.filter(|&member| member != TypeId::UNKNOWN)
    }

    /// `typeRelatedToSomeType`
    fn type_related_to_some_type<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        let (types, is_union) = self.constituents_and_is_union(target);
        if is_union {
            if self.contains_type(types, source) {
                return Ternary::TRUE;
            }
            // A literal is related to a union of primitives only if the union contains it, in its
            // fresh or its regular form, or contains its primitive type.
            let sd = self.data(source);
            let is_plain_literal = match sd {
                TypeData::StringLit { .. }
                | TypeData::BoolLit { .. }
                | TypeData::BigIntLit { .. } => true,
                // Beyond that, a number is only assignable to an enum or to a member of one.
                TypeData::NumberLit { .. } => {
                    r.relation.is_subtype()
                        || self.types().member_flags(target) & tf::ENUM_LIKE == 0
                }
                _ => false,
            };
            if r.relation != Relation::Comparable
                && is_plain_literal
                && self.is_union_of_primitives(target)
            {
                let alternate = self.with_freshness(source, !is_fresh_literal_kind(sd));
                let primitive = match sd {
                    TypeData::StringLit { .. } => Some(TypeId::STRING),
                    TypeData::NumberLit { .. } => Some(TypeId::NUMBER),
                    TypeData::BigIntLit { .. } => Some(TypeId::BIGINT),
                    _ => None,
                };
                // Pattern literal types are primitives too, and need a full comparison.
                if !self.maybe_type_of_kind(target, tf::TEMPLATE_LITERAL | tf::STRING_MAPPING) {
                    return Ternary::of(
                        primitive.is_some_and(|p| self.contains_type(types, p))
                            || self.contains_type(types, alternate),
                    );
                }
            }
            if let Some(matching) = self.matching_union_constituent_for_type(target, source) {
                let related =
                    self.is_related_to_ex::<false>(r, source, matching, REC_TARGET, state);
                if related.holds() {
                    return related;
                }
            }
        }
        for &t in types {
            let related = self.is_related_to_ex::<false>(r, source, t, REC_TARGET, state);
            if related.holds() {
                return related;
            }
        }
        // Elaborates only against the best matching member.
        if REPORT {
            let best = self.best_matching_type(source, target, &mut |c, s, t| {
                c.is_related_to(r, s, t, REC_BOTH).holds()
            });
            if let Some(best) = best {
                self.is_related_to_ex::<true>(r, source, best, REC_TARGET, state);
            }
        }
        Ternary::FALSE
    }

    /// True if every member of `union` is primitive.
    fn is_union_of_primitives(&self, union: TypeId) -> bool {
        // An intersection is never primitive.
        self.types().member_flags(union) & !tf::PRIMITIVE == 0 && !self.may_be_reduced(union)
    }

    /// `typeRelatedToEachType`
    fn type_related_to_each_type<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        let mut result = Ternary::TRUE;
        for &t in self.constituents(target) {
            let related = self.is_related_to_ex::<REPORT>(r, source, t, REC_TARGET, state);
            if !related.holds() {
                return Ternary::FALSE;
            }
            result &= related;
        }
        result
    }

    /// `eachTypeRelatedToSomeType`
    fn each_type_related_to_some_type(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
    ) -> Ternary {
        let mut result = Ternary::TRUE;
        for &t in self.constituents(source) {
            let related = self.type_related_to_some_type::<false>(r, t, target, STATE_NONE);
            if !related.holds() {
                return Ternary::FALSE;
            }
            result &= related;
        }
        result
    }

    // ───────────────────────────── recursive types ─────────────────────────────

    /// `isTypeReferenceWithGenericArguments`. A tuple is a reference to its tuple target. A marker
    /// doesn't count as a type parameter. The reliability flags cached with a comparison depend on its
    /// markers, so it must not share a key with a comparison that has type parameters in their place.
    #[inline]
    fn is_type_reference_with_generic_arguments(&self, t: TypeId) -> bool {
        self.has_type_variables(t) && self.has_generic_arguments(t)
    }

    fn has_generic_arguments(&self, t: TypeId) -> bool {
        if let Some(known) = self.types().has_generic_arguments(t) {
            return known;
        }
        // The worker reads the type and its type arguments.
        let has_generic_arguments = self.has_generic_arguments_worker(t);
        (self.types()).set_has_generic_arguments(t, has_generic_arguments);
        has_generic_arguments
    }

    fn has_generic_arguments_worker(&self, t: TypeId) -> bool {
        // `isNonDeferredTypeReference`
        let (TypeData::Ref {
            args: TypeArguments::Given(args),
            ..
        }
        | TypeData::Tuple {
            elems: TypeArguments::Given(args),
            ..
        }) = self.data(t)
        else {
            return false;
        };
        args.iter().any(|&arg| {
            matches!(
                self.data(arg),
                TypeData::TypeParam(..) | TypeData::ThisParam(_)
            ) || self.is_type_reference_with_generic_arguments(arg)
        })
    }

    /// `getTupleKey`: the element flags, the labels and `readonly` identify a tuple target. A label
    /// is hashed by its text, because the id of a HIR atom depends on which parser thread came first.
    fn write_tuple_target(&self, hasher: &mut FxHasher, flags: &[ElemFlags], readonly: bool) {
        hasher.write_u8(if readonly { b'!' } else { b't' });
        hasher.write_usize(flags.len());
        for flag in flags {
            hasher.write_u32(flag.with_label(LabeledDeclaration::NONE).bits() as u32);
            let label = flag.labeled_declaration();
            if !label.name.is_none() {
                hasher.write(self.atoms().bytes(label.name));
                hasher.write_u32(label.file.0);
                hasher.write_u32(label.pos);
            }
        }
    }

    /// The `writeTypeReference` closure of `writeGenericTypeReferences`.
    fn write_type_reference(
        &mut self,
        key: &mut GenericKeyBuilder,
        reference: TypeId,
        depth: u32,
        ignore_constraints: bool,
    ) {
        match self.data(reference) {
            TypeData::Ref { target, .. } => {
                key.hasher.write_u8(b'r');
                key.hasher.write_u32(target.file.0);
                key.hasher.write_u32(target.id.0);
            }
            TypeData::Tuple {
                flags, readonly, ..
            } => self.write_tuple_target(&mut key.hasher, flags, *readonly),
            _ => return,
        }
        for &arg in self.type_arguments(reference) {
            let is_this = matches!(self.data(arg), TypeData::ThisParam(_));
            if is_this || matches!(self.data(arg), TypeData::TypeParam(..)) {
                // The constraint of a `this` type is the class or interface it belongs to.
                let is_unconstrained =
                    ignore_constraints || !is_this && self.constraint_of_type_param(arg).is_none();
                if !is_unconstrained {
                    key.constrained = true;
                } else if let Some(index) = key.type_param_index(arg) {
                    key.hasher.write_u8(b'=');
                    key.hasher.write_usize(index);
                    continue;
                }
            } else if depth < 4 && self.is_type_reference_with_generic_arguments(arg) {
                key.hasher.write_u8(b'<');
                self.write_type_reference(key, arg, depth + 1, ignore_constraints);
                key.hasher.write_u8(b'>');
                continue;
            }
            key.hasher.write_u8(b'-');
            key.hasher.write_u32(arg.0);
            key.has_own_id |= arg.is_local();
        }
    }

    /// `getRelationKey`. The second value is `constrained`, true if a constrained type parameter was written by id.
    #[inline]
    pub(super) fn relation_key(
        &mut self,
        source: TypeId,
        target: TypeId,
        relation: Relation,
        state: u8,
        ignore_constraints: bool,
    ) -> (Key, bool) {
        let flags = u32::from(relation as u8 | state << 4);
        // tsgo orders the pair by id. The order decides how `generic_relation_key` numbers the type parameters.
        let is_swapped =
            relation == Relation::Identity && self.content_order(source, target).is_gt();
        let (source, target) = if is_swapped {
            (target, source)
        } else {
            (source, target)
        };
        if !self.both_have_generic_arguments(source, target) {
            return (Key(source, target, flags), false);
        }
        self.generic_relation_key(source, target, flags, ignore_constraints)
    }

    /// `relation_key` that doesn't ignore constraints. `sd` and `td` are the `TypeData` of `source` and `target`.
    #[inline]
    fn relation_key_as(
        &mut self,
        source: TypeId,
        sd: &TypeData,
        target: TypeId,
        td: &TypeData,
        relation: Relation,
        state: u8,
    ) -> (Key, bool) {
        // Nothing else has type arguments.
        let is_reference =
            |data: &TypeData| matches!(data, TypeData::Ref { .. } | TypeData::Tuple { .. });
        let flags = u32::from(relation as u8 | state << 4);
        let is_swapped =
            relation == Relation::Identity && self.content_order(source, target).is_gt();
        let (source, target) = if is_swapped {
            (target, source)
        } else {
            (source, target)
        };
        if is_reference(sd) && is_reference(td) && self.both_have_generic_arguments(source, target)
        {
            return self.generic_relation_key(source, target, flags, false);
        }
        (Key(source, target, flags), false)
    }

    #[inline(never)]
    fn both_have_generic_arguments(&mut self, source: TypeId, target: TypeId) -> bool {
        self.is_type_reference_with_generic_arguments(source)
            && self.is_type_reference_with_generic_arguments(target)
    }

    /// `writeGenericTypeReferences`. `flags` are the key's flags.
    fn generic_relation_key(
        &mut self,
        source: TypeId,
        target: TypeId,
        flags: u32,
        ignore_constraints: bool,
    ) -> (Key, bool) {
        let cycles_before = self.cycles;
        let mut key = GenericKeyBuilder {
            hasher: FxHasher::default(),
            type_params: [TypeId::NEVER; 8],
            type_param_count: 0,
            constrained: false,
            has_own_id: false,
        };
        self.write_type_reference(&mut key, source, 0, ignore_constraints);
        key.hasher.write_u8(b',');
        self.write_type_reference(&mut key, target, 0, ignore_constraints);
        // If a constraint couldn't be resolved, it's unknown whether its type parameter is constrained.
        if self.cycles != cycles_before {
            return (Key(source, target, flags), false);
        }
        let hash = key.hasher.finish();
        // In a hash the bit `LOCAL` is noise. Symbols, indices and published ids are the same for
        // every task, now and later.
        let local = match key.has_own_id {
            true => crate::local::LOCAL,
            false => 0,
        };
        (
            Key(
                TypeId(hash as u32 & !crate::local::LOCAL | local),
                TypeId((hash >> 32) as u32 & !crate::local::LOCAL),
                flags | GENERIC_KEY,
            ),
            key.constrained,
        )
    }

    /// Returns the key of the comparison that `recursive_type_related_to` makes. `sd` and `td` are
    /// the `TypeData` of `source` and `target`.
    #[inline]
    fn recursive_relation_key(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &TypeData,
        target: TypeId,
        td: &TypeData,
        state: u8,
    ) -> RecursiveRelationKey {
        // `related` has already done the cache lookup.
        let missed = r
            .top_key
            .take()
            .filter(|_| state == STATE_NONE && source == r.top_source && target == r.top_target);
        let (key, constrained) = match missed {
            Some(key) => key,
            None => self.relation_key_as(source, sd, target, td, r.relation, state),
        };
        RecursiveRelationKey {
            key,
            constrained,
            missed: missed.is_some(),
        }
    }

    /// `recursiveTypeRelatedTo`. Returns the cached result if there is one, `MAYBE` if the
    /// comparison is in progress or both types expand infinitely, and otherwise compares
    /// structurally. `sd` and `td` are the `TypeData` of `source` and `target`.
    fn recursive_type_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
        recursion: u8,
    ) -> Ternary {
        if r.overflow {
            cold_path();
            return Ternary::FALSE;
        }
        let RecursiveRelationKey {
            key,
            constrained,
            missed,
        } = self.recursive_relation_key(r, source, sd, target, td, state);
        let cached = match missed {
            true => None,
            false if r.is_for_query => self.relations_of_query.get(&key).copied(),
            false => self.known_relation(&key),
        };
        if let Some(entry) = cached
            // A cached failure is recomputed to produce its error elaboration.
            && !(REPORT && entry & FAILED != 0 && entry & COMPLEXITY_OVERFLOW == 0)
        {
            self.reliability |= entry & (REPORTS_UNMEASURABLE | REPORTS_UNRELIABLE);
            if REPORT && entry & COMPLEXITY_OVERFLOW != 0 {
                self.report_error(r, 2859, &[Arg::Type(source), Arg::Type(target)]);
            }
            if entry & COMPLEXITY_OVERFLOW != 0 {
                cold_path();
                // The comparison was aborted when it ran.
                r.hit_cached_overflow = true;
            }
            let succeeded = entry & SUCCEEDED != 0;
            if !succeeded {
                self.note_failed_comparison(r, sd, td);
            }
            return Ternary::of(succeeded);
        }
        if !REPORT && r.stores_failures_locally && r.failed.contains(&key) {
            cold_path();
            return Ternary::FALSE;
        }
        let waiting = if r.is_for_query {
            r.maybe_keys.len() as i32
        } else {
            0
        };
        if r.relation_count <= waiting {
            if !r.is_for_query {
                self.note_gave_up();
            }
            r.overflow = true;
            return Ternary::FALSE;
        }
        if r.has_maybe_key(key) {
            return Ternary::MAYBE;
        }
        // `broadestEquivalentId`: the key the comparison would have if no type parameter had a constraint.
        if constrained {
            cold_path();
            let (broadest, _) = self.relation_key(source, target, r.relation, state, true);
            if broadest != key && r.has_maybe_key(broadest) {
                return Ternary::MAYBE;
            }
        }
        // A backstop for infinite recursion that `is_deeply_nested_type` didn't catch. Which comparison is the 100th
        // depends on where the outermost one started and on what is cached, so only the last round's task answers. Any
        // other task is discarded, and ends the comparison right away. The results that follow from the answer stay in
        // the task, like those of `REC_BOTH` below. A question of `aot::Queries` is given up: what is built on its answer takes no comparison on trust.
        if r.source_stack.len() == 100 || r.target_stack.len() == 100 {
            if r.is_for_query {
                r.overflow = true;
                return Ternary::FALSE;
            }
            self.note_gave_up();
            if self.task.was_discarded() {
                r.overflow = true;
                return Ternary::FALSE;
            }
            self.comparisons_of_deeply_nested_types += 1;
            return Ternary::MAYBE;
        }
        if self.is_stack_low() || self.rejects_comparison() {
            r.overflow = true;
            return Ternary::FALSE;
        }
        let maybe_start = r.maybe_keys.len();
        let variance_reads = self.in_progress_variance_reads;
        let (scope, other_taints) = (self.begin_scope(), self.taints_not_by_circular_returns);
        let returns_inferred = self.returns_inferred;
        let cuts = self.comparisons_of_deeply_nested_types;
        let any_returns = self.any_returns_in_resolution;
        r.push_maybe_key(key);
        let save_expanding = r.expanding;
        // A member of a union or a constraint is pushed on one stack only, so an index doesn't give the push order.
        let push = 2 * (r.source_stack.len() + r.target_stack.len()) as u32;
        if recursion & REC_SOURCE != 0 {
            r.source_stack.push((source, push + 1));
            if r.expanding & REC_SOURCE == 0
                && r.source_stack.len() >= 3
                && self.is_last_deeply_nested(
                    [&r.source_stack, &r.target_stack],
                    RelationSide::Source,
                    &mut r.source_identities,
                )
            {
                let is_among_aliases =
                    self.is_among_declared_aliases(&r.source_stack, &r.not_pushed, r.first_scope);
                r.expanding |= match is_among_aliases {
                    true => REC_SOURCE << REC_AMONG_ALIASES,
                    false => REC_SOURCE,
                };
            }
        } else {
            r.not_pushed.push((source, push + 1));
        }
        if recursion & REC_TARGET != 0 {
            r.target_stack.push((target, push));
            if r.expanding & REC_TARGET == 0
                && r.target_stack.len() >= 3
                && self.is_last_deeply_nested(
                    [&r.source_stack, &r.target_stack],
                    RelationSide::Target,
                    &mut r.target_identities,
                )
            {
                let is_among_aliases =
                    self.is_among_declared_aliases(&r.target_stack, &r.not_pushed, r.first_scope);
                r.expanding |= match is_among_aliases {
                    true => REC_TARGET << REC_AMONG_ALIASES,
                    false => REC_TARGET,
                };
            }
        } else {
            r.not_pushed.push((target, push));
        }
        let save_reliability = std::mem::replace(&mut self.reliability, 0);
        let after_failed_variances = self.comparisons_after_failed_variances;
        let result = if r.expanding & REC_BOTH != 0
            && (r.expanding | r.expanding >> REC_AMONG_ALIASES) & REC_BOTH == REC_BOTH
        {
            cold_path();
            self.comparisons_of_deeply_nested_types += 1;
            self.task.hold_back();
            Ternary::MAYBE
        } else {
            self.structured_type_related_to::<REPORT>(r, source, sd, target, td, state)
        };
        // Without `REPORT` the same comparison fails.
        if REPORT
            && result.holds()
            && self.comparisons_after_failed_variances != after_failed_variances
        {
            self.close_cycle(self.stack.len().saturating_sub(1));
            // A task that finds this result has run no query for it, and what it infers from it is stored further down.
            self.task.log_at_cycles_until_idle();
        }
        // Past the limit, the entry waits for the commit. An entry about the visited file is never shared in the
        // first place, as long as it isn't held back. If it were, the commit would publish it.
        if !r.is_for_query
            && r.relation_count < r.waits_for_commit_below
            && !key.is_of_visited_file(&self.task.own)
        {
            cold_path();
            self.task.hold_back();
        }
        let limits = scope.counters.1;
        let has_any_for_return =
            self.any_returns_in_resolution != any_returns && self.lowest_taint == self.frames.len();
        let stored = self.end_scope(scope).ok();
        // tsc stores the result no matter what the comparison ran into. One that got the error type from a circular
        // type resolution is found from then on, so it doesn't ask for that type again.
        let is_circular = stored.is_none()
            && self.limits == limits
            && self.taints_not_by_circular_returns == other_taints;
        // A task that found the result wouldn't ask for the type here. It would infer it later, when `this` or a
        // parameter of the function can have another type.
        let is_circular = is_circular
            || stored.is_some() && self.returns_inferred != returns_inferred && self.task.commits();
        let replaces = self.in_progress_variance_reads != variance_reads;
        let propagating = self.reliability;
        self.reliability |= save_reliability;
        if recursion & REC_SOURCE != 0 {
            r.source_stack.pop();
            if r.source_identities.len() > r.source_stack.len() {
                r.source_identities.truncate(r.source_stack.len());
            }
        } else {
            r.not_pushed.pop();
        }
        if recursion & REC_TARGET != 0 {
            r.target_stack.pop();
            if r.target_identities.len() > r.target_stack.len() {
                r.target_identities.truncate(r.target_stack.len());
            }
        } else {
            r.not_pushed.pop();
        }
        r.expanding = save_expanding;
        if result.holds() {
            if result == Ternary::TRUE || r.source_stack.is_empty() && r.target_stack.is_empty() {
                // Results that were true under assumptions are definite now that no assumption is
                // left. Unknown results stay unknown.
                // Where two types count as deeply nested depends on the comparisons around this one.
                let is_cut = self.comparisons_of_deeply_nested_types != cuts;
                let outer_per_task = std::mem::replace(
                    &mut self.stores_relations_per_task,
                    is_cut && self.task.commits() || is_circular,
                );
                let stored = stored.or_else(|| is_circular.then(Stored::new));
                let keys = match result == Ternary::TRUE || result == Ternary::MAYBE {
                    true if REPORT || replaces => MaybeKeys::SucceededReplacing,
                    true => MaybeKeys::Succeeded,
                    false => MaybeKeys::Forgotten,
                };
                self.reset_maybe_stack(r, maybe_start, propagating, keys, stored);
                self.stores_relations_per_task = outer_per_task;
            }
        } else {
            self.note_failed_comparison(r, sd, td);
            if !r.replaces.is_empty() {
                self.forget_replaced_comparison(r, key);
            }
            // A result that's false under assumptions is false without them, and so is one that an overflow cut
            // off. That doesn't hold if the native stack ran low, which isn't an overflow in typescript-go.
            let is_cut_short = r.overflow && (r.is_for_query || r.relation_count > 0);
            if r.stores_failures_locally {
                cold_path();
                if !is_cut_short {
                    r.failed.insert(key);
                    if let Some(stored) = stored {
                        let entry = FAILED | propagating;
                        r.failures_to_store.push((key, entry, stored, replaces));
                    }
                }
            } else if is_circular {
                cold_path();
                if !is_cut_short && cached.is_none() {
                    let relations = match r.is_for_query {
                        true => &mut self.relations_of_query,
                        false => &mut self.relations_of_this_task,
                    };
                    relations.entry(key).or_insert(FAILED | propagating);
                }
            } else if let Some(stored) = stored
                && !is_cut_short
                && cached.is_none()
            {
                // A variance measurement during this comparison may have compared the same generic key and stored its own
                // result. As in typescript-go, this one replaces it (see `note_variance_cycle`).
                // Otherwise the first result stays. That matches typescript-go's output where a comparison re-enters
                // itself through the type of a variable whose initializer is being checked.
                match replaces {
                    _ if r.is_for_query => {
                        self.relations_of_query.insert(key, FAILED | propagating);
                    }
                    true => self.set_relation(key, FAILED | propagating, stored),
                    false => self.insert_relation(key, FAILED | propagating, stored),
                }
            }
            r.relation_count -= 1;
            r.forget_maybe_keys_from(maybe_start);
        }
        // After `forget_replaced_comparison`, because an entry that is there stays.
        if has_any_for_return && !r.is_for_query && !r.overflow {
            self.keep_any_return_comparison(key, result, propagating);
        }
        result
    }

    #[inline]
    /// `checkTypeRelatedToEx` after a run with `reportErrors` that set `r.overflow`. Returns the error
    /// code. The comparison is recorded as failed, "such that we don't attempt the overflowing operation
    /// again". Returns `None` if the native stack ran low, which isn't an overflow in typescript-go.
    pub(super) fn record_overflow(
        &mut self,
        r: &Relater,
        source: TypeId,
        target: TypeId,
    ) -> Option<u32> {
        if r.relation_count > 0 {
            return None;
        }
        self.set_relation_overflow(source, target, r.relation);
        Some(2859)
    }

    /// `relation.set(id, RelationComparisonResultFailed|RelationComparisonResultComplexityOverflow)`
    /// of `checkTypeRelatedToEx`. It replaces the plain failure that `recursive_type_related_to` has
    /// stored for the two types.
    fn set_relation_overflow(&mut self, source: TypeId, target: TypeId, relation: Relation) {
        self.note_gave_up();
        let (key, _) = self.relation_key(source, target, relation, STATE_NONE, false);
        let scope = self.begin_scope();
        if let Ok(stored) = self.end_scope_as(scope, false) {
            self.set_relation(key, FAILED | COMPLEXITY_OVERFLOW, stored);
        }
    }

    /// `relation.set(key, entry)`
    fn set_relation(&mut self, key: Key, entry: u8, stored: Stored) {
        if self.stores_relations_per_task || self.p.relations.get(&self.task, &key).is_none() {
            if self.stores_relations_per_task {
                self.flow_memo.assignment_reduced_types.clear();
            }
            self.insert_relation(key, entry, stored);
        } else {
            (self.p.relations).rewrite(&self.task, key, entry, stored);
            self.flow_memo.assignment_reduced_types.clear();
            // The failure is published already.
            if entry & SUCCEEDED != 0 && self.p.relations.get(&self.task, &key) != Some(entry) {
                self.relations_of_this_task.insert(key, entry);
            }
        }
    }

    /// `getNonCircularReturnTypeOfSignature`, for the comparisons of `r`.
    fn return_type_to_compare(&mut self, r: &mut Relater, sig: SigId) -> TypeId {
        if let Some(cached_type) = self.cached_return_type(sig) {
            return cached_type;
        }
        let waiting = std::mem::take(&mut r.maybe_keys);
        self.comparisons_waiting_for_returns.push(waiting);
        let stored_before = self.replaced_any_return_comparisons.len();
        let ty = self.non_circular_return_type_of_signature(sig);
        r.maybe_keys = (self.comparisons_waiting_for_returns.pop()).unwrap_or_default();
        if self.replaced_any_return_comparisons.len() > stored_before {
            self.take_over_any_return_comparisons(r, stored_before);
        }
        ty
    }

    /// `relation.set(key, entry)` for a comparison that read `any` for a return type another comparison waits for. If that
    /// one compares the same types, it replaces the entry. It's only valid for the task, which began there.
    #[cold]
    #[inline(never)]
    fn keep_any_return_comparison(&mut self, key: Key, result: Ternary, propagating: u8) {
        let entry = match result {
            Ternary::TRUE => SUCCEEDED,
            _ if result.holds() => return,
            _ => FAILED,
        };
        self.insert_relation_of_this_task(key, entry | propagating);
    }

    fn insert_relation_of_this_task(&mut self, key: Key, entry: u8) {
        let entries = &mut self.relations_of_this_task;
        let count = entries.len();
        entries.entry(key).or_insert(entry);
        if entries.len() != count
            && (self.comparisons_waiting_for_returns.iter()).any(|keys| keys.contains(&key))
        {
            self.replaced_any_return_comparisons.push(key);
        }
    }

    /// `r` has the return type that it waited for. `r.relation.get` finds what was stored since `stored_before` for the
    /// comparisons that `r` has in progress, until `r.relation.set` stores their own results. So the entries stay, and
    /// `r` notes which ones its results replace.
    #[cold]
    #[inline(never)]
    fn take_over_any_return_comparisons(&mut self, r: &mut Relater, stored_before: usize) {
        let in_progress = &r.maybe_keys;
        let stored = &mut self.replaced_any_return_comparisons;
        (r.replaces).extend(stored.extract_if(stored_before.., |key| in_progress.contains(key)));
    }

    /// `r` has its own result for `key`. If `r` took over an entry for it, that entry goes, as with `r.relation.set`.
    #[cold]
    #[inline(never)]
    fn forget_replaced_comparison(&mut self, r: &mut Relater, key: Key) {
        if let Some(at) = r.replaces.iter().position(|&replaced| replaced == key) {
            r.replaces.swap_remove(at);
            self.relations_of_this_task.remove(&key);
        }
    }

    /// `relation.set(key, entry)` for a key that has no entry.
    fn insert_relation(&mut self, key: Key, entry: u8, stored: Stored) {
        self.relation_sizes[(key.2 & 0xf) as usize] += 1;
        if self.stores_relations_per_task {
            cold_path();
            self.insert_relation_of_this_task(key, entry);
            return;
        }
        // A task that finds a comparison of marker types doesn't measure the variances that it's part of. So they're
        // published together, by the commit.
        let stored = match self.in_variance_computation {
            true => stored.held_back(),
            false => stored,
        };
        self.p.relations.insert(&self.task, key, entry, stored);
    }

    fn forget_relations_of_query(&mut self) {
        const MOST_ENTRIES_KEPT_ALLOCATED: usize = 1 << 10;
        match self.relations_of_query.capacity() > MOST_ENTRIES_KEPT_ALLOCATED {
            true => self.relations_of_query = FxHashMap::default(),
            false => self.relations_of_query.clear(),
        }
    }

    /// `getIndexedAccessTypeOrUndefined(baseObjectType, baseIndexType, accessFlags)` of `structuredTypeRelatedToWorker`: what can be written to `T[K]`.
    fn write_constraint(
        &mut self,
        object: TypeId,
        index: TypeId,
        access_flags: AccessFlags,
    ) -> Option<TypeId> {
        // With no query in progress, what is evaluated here depends on the arguments alone.
        if !self.is_comparing_for_query || !self.stack.is_empty() {
            return self.indexed_access_with_flags(object, index, access_flags);
        }
        let key = (object, index, access_flags.bits());
        if self.write_constraints_refused_for_size.contains(&key) {
            debug_assert!(
                self.indexed_access_with_flags(object, index, access_flags) == Some(TypeId::ERROR)
            );
            self.refuse_cross_product_of_two_unions();
            return Some(TypeId::ERROR);
        }
        // Whatever else keeps a result from being stored.
        let other_marks = |c: &Self| {
            let refusals = c.size_refusals_in_queries;
            let (unmarked_rejections, cuts, rejected_at) = c.interruptions();
            (
                c.cycles,
                c.taints.wrapping_sub(refusals),
                unmarked_rejections,
                cuts.wrapping_sub(refusals),
                rejected_at,
            )
        };
        let (refusals, before) = (self.size_refusals_in_queries, other_marks(self));
        let constraint = self.indexed_access_with_flags(object, index, access_flags);
        if constraint == Some(TypeId::ERROR)
            && self.size_refusals_in_queries != refusals
            && other_marks(self) == before
        {
            self.write_constraints_refused_for_size.insert(key);
        }
        constraint
    }

    /// Returns the entry in `relations_of_this_task`, or else in `Program::relations`. Anything
    /// computed from the former is also only valid for this task.
    #[inline]
    fn known_relation(&mut self, key: &Key) -> Option<u8> {
        // Another task that doesn't find the failure can cut the comparison off where this one fails.
        let is_failure = |entry| entry & FAILED != 0;
        let known = (self.p.relations).get_and_hold_back_if(&self.task, key, is_failure);
        if self.relations_of_this_task.is_empty() || known.is_some_and(|entry| entry & FAILED == 0)
        {
            return known;
        }
        let Some(&cached_value) = self.relations_of_this_task.get(key) else {
            return known;
        };
        self.comparisons_of_deeply_nested_types += 1;
        self.task.hold_back();
        Some(cached_value)
    }

    /// `(16_000_000 - relation.size()) / 8`, see `Checker::relation_sizes`.
    pub(super) fn initial_relation_count(&self, relation: Relation) -> i32 {
        (16_000_000 - self.relation_sizes[relation as usize]) / 8
    }

    /// `resetMaybeStack`
    fn reset_maybe_stack(
        &mut self,
        r: &mut Relater,
        maybe_start: usize,
        propagating: u8,
        keys: MaybeKeys,
        stored: Option<Stored>,
    ) {
        while r.maybe_keys.len() > maybe_start {
            let Some(key) = r.pop_maybe_key() else {
                break;
            };
            if !r.replaces.is_empty() && !matches!(keys, MaybeKeys::Forgotten) {
                self.forget_replaced_comparison(r, key);
            }
            match (keys, stored) {
                (MaybeKeys::Forgotten, _) => continue,
                (MaybeKeys::Succeeded | MaybeKeys::SucceededReplacing, Some(_))
                    if r.is_for_query =>
                {
                    self.relations_of_query.insert(key, SUCCEEDED | propagating);
                }
                (MaybeKeys::Succeeded, Some(stored)) => {
                    self.insert_relation(key, SUCCEEDED | propagating, stored);
                }
                (MaybeKeys::SucceededReplacing, Some(stored)) => {
                    self.set_relation(key, SUCCEEDED | propagating, stored);
                }
                (_, None) => {}
            }
            r.relation_count -= 1;
        }
    }

    /// `isDeeplyNestedType`. True if `stack` contains `max_depth` instantiations of the declaration
    /// that `t` is an instantiation of, each created later than the previous one. A homomorphic
    /// mapped type is as deeply nested as the type it's applied to. `stacks` are the source stack
    /// and the target stack, and `stack` is the one of `side`. `by_request`: see `is_at_least_as_new`.
    #[inline]
    pub(super) fn is_deeply_nested_type(
        &mut self,
        t: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
        side: RelationSide,
        max_depth: usize,
        by_request: Option<SigId>,
    ) -> bool {
        stacks[side as usize].len() >= max_depth
            && self.is_deeply_nested_among(t, stacks, side, &[], max_depth, by_request)
    }

    /// `isDeeplyNestedType(source, sourceStack, sourceDepth, 10)` for a conditional type. On the way into
    /// `Exclude<Exclude<.., A>, B>` tsgo compares the instantiations that the constraint of each level makes, which are
    /// newer level by level. Here a level's constraint is the type inside it, which is lower, so height says nothing
    /// about which is newer. Every level is pushed after the one around it.
    fn is_conditional_source_deeply_nested(
        &mut self,
        source: TypeId,
        source_stack: &[(TypeId, u32)],
    ) -> bool {
        let max_depth = 10;
        if source_stack.len() < max_depth {
            return false;
        }
        let identity = self.recursion_identity(source);
        let mut count = 0;
        for &(on_stack, _) in source_stack {
            if self.has_matching_recursion_identity(on_stack, identity) {
                count += 1;
                if count >= max_depth {
                    return true;
                }
            }
        }
        false
    }

    /// `known` has an `OnStack` for each entry of the stack, or is empty.
    pub(super) fn is_deeply_nested_among(
        &mut self,
        t: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
        side: RelationSide,
        known: &[OnStack],
        max_depth: usize,
        by_request: Option<SigId>,
    ) -> bool {
        let stack = stacks[side as usize];
        if stack.len() < max_depth {
            return false;
        }
        let (t, data) = self.recursion_identity_target(t);
        if let TypeData::Intersection(parts) = data {
            cold_path();
            return parts.iter().any(|&p| {
                self.is_deeply_nested_among(p, stacks, side, known, max_depth, by_request)
            });
        }
        let identity = self.recursion_identity_from_target(t, data);
        let bit = identity_bit(identity);
        let mut count = 0;
        let mut last = None;
        for (i, &(on_stack, _)) in stack.iter().enumerate() {
            if known.get(i).is_some_and(|known| known.may_match & bit == 0) {
                continue;
            }
            if self.has_matching_recursion_identity(on_stack, identity) {
                if last.is_none_or(|last| {
                    self.is_at_least_as_new(on_stack, last, stacks, max_depth, by_request)
                }) {
                    count += 1;
                    if count >= max_depth {
                        return true;
                    }
                }
                last = Some(on_stack);
            }
        }
        false
    }

    /// True if `Types::serial` is tsgo's order, which takes a program with one file to check. With more, timing decides
    /// which task creates a type, and a task that finds a result doesn't create the types that led to it.
    #[inline]
    pub(super) fn knows_order_of_creation(&self) -> bool {
        (self.file_with_known_order).is_some_and(|file| self.task.file == Some(file))
    }

    /// True if `t.id >= last.id` in tsgo, for `isDeeplyNestedType`.
    ///
    /// Unless `knows_order_of_creation`, it's an estimate. Height doesn't order two instantiations with the
    /// same height. Counting each as newer than the other would cut off a comparison that only swaps the same two
    /// types between the source stack and the target stack. tsgo creates an instantiation when a comparison first
    /// reaches it, and the target's before the source's, so the type that was pushed first is the older one. Push
    /// numbers grow with every level, and a level's target has a lower one than its source. No two entries share one,
    /// so of two different types with the same height, exactly one is newer. A lower type is older: a walk into a finite
    /// type meets its parts, and a declaration's own instantiations exist before the one that is compared. The exception
    /// is a type that only exists once something asks for it (`is_created_on_demand`), pushed later than a `last` of
    /// that kind which isn't built from it. The walk made it after `last`: `Exclude<A, 3>` for the constraint of
    /// `Exclude<Exclude<A, 2>, 3>`, or `then` of `Promise<string>` below `then` of `Promise<Promise<string>>`.
    ///
    /// `by_request`: the stacks are those of the inference of the type arguments of a call of this signature, where
    /// `is_asked_no_earlier` orders the instantiations of a function type.
    fn is_at_least_as_new(
        &mut self,
        t: TypeId,
        last: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
        max_depth: usize,
        by_request: Option<SigId>,
    ) -> bool {
        if self.types().is_constant(t) || self.types().is_constant(last) {
            return t.0 >= last.0;
        }
        if t != last
            && matches!(self.data(t), TypeData::IndexedAccess { .. })
            && let Some(newer) = self.conditional_type_created_after_keys(t, stacks)
            && self.comes_with_no_newer_type(newer, last, stacks)
        {
            return false;
        }
        if self.knows_order_of_creation() {
            return self.types().serial(t) >= self.types().serial(last);
        }
        let pushed = |t: TypeId| {
            let first = |stack: &[(TypeId, u32)]| Some(stack.iter().find(|it| it.0 == t)?.1);
            stacks.into_iter().filter_map(first).min()
        };
        #[cfg(feature = "baselines")]
        if self.questions.have_begun() {
            return self.compare_ids(t, last).is_ge();
        }
        if t == last || self.is_reached_through_checked_type_node(t, last, stacks) {
            return t == last;
        }
        // `inferFromTypes` makes the intersection without an alias from the members of the one that has it.
        if let (TypeData::Intersection(x), TypeData::Intersection(y)) =
            (self.data(t), self.data(last))
            && x[..] == y[..]
            && self.stored_alias(last).is_none()
        {
            return false;
        }
        if let Some(callee) = by_request
            && let Some(is_no_earlier) = self.is_asked_no_earlier(t, last, stacks, callee)
        {
            return is_no_earlier;
        }
        match self.types().nesting_order(t, last) {
            std::cmp::Ordering::Greater => true,
            std::cmp::Ordering::Equal => match (pushed(t), pushed(last)) {
                // The outermost two exist before they're compared.
                (Some(a @ 0..2), Some(b @ 0..2)) => {
                    self.is_written_after(t, last).unwrap_or(a >= b)
                }
                (a, b) => a >= b,
            },
            std::cmp::Ordering::Less => {
                // An inference, which stops at depth 2, causes false errors if it's wrongly cut off.
                (self.is_created_on_demand(t) && self.is_created_on_demand(last)
                    || max_depth > 2 && self.is_as_high_as_mapped_reference(t, last))
                    && pushed(t) > pushed(last)
                    && !self.is_type_built_from(last, t)
                    && !self.comes_with_no_newer_type(t, last, stacks)
            }
        }
    }

    /// True if `t` is no newer than `last`, where each counts as created with the outermost type that's built from it. Source
    /// and target swap at a parameter and at the keys of a mapped type, so that type can be on either stack.
    fn comes_with_no_newer_type(
        &mut self,
        t: TypeId,
        last: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
    ) -> bool {
        if self.knows_order_of_creation() {
            return self.types().serial(t) <= self.types().serial(last);
        }
        let mut push_of_outermost = |part: TypeId| {
            let outermost = stacks.into_iter().filter_map(|stack| {
                (stack.iter()).find(|it| it.0 == part || self.is_type_built_from(it.0, part))
            });
            outermost.map(|it| it.1).min()
        };
        let (Some(of_t), Some(of_last)) = (push_of_outermost(t), push_of_outermost(last)) else {
            return false;
        };
        // A level's target is created before its source, except for the branches of two conditional types.
        let level = of_t / 2;
        let is_branch = |stack: &[(TypeId, u32)]| {
            let outer = stack.iter().rfind(|it| it.1 / 2 < level);
            outer.is_some_and(|it| matches!(self.data(it.0), TypeData::Cond { .. }))
        };
        match of_last / 2 == level && stacks.into_iter().all(is_branch) {
            true => of_t >= of_last,
            false => of_t <= of_last,
        }
    }

    /// If `t` is a part of the simplified keys of a mapped type on one of the `stacks`, returns the conditional type below it
    /// that's built from that mapped type. tsgo simplifies the keys at the first `getConstraintTypeFromMappedType`
    /// (`hasNonCircularBaseConstraint`), which is when it decides to defer the conditional type. Here the comparison does.
    fn conditional_type_created_after_keys(
        &mut self,
        t: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
    ) -> Option<TypeId> {
        for stack in stacks {
            for (i, &(mapped, _)) in stack.iter().enumerate() {
                if let Some((file, node, mapper)) = self.mapped_origin(mapped)
                    && let Some(&(conditional, _)) = stack[..i].iter().rfind(|below| {
                        matches!(self.data(below.0), TypeData::Cond { .. })
                            && self.is_type_built_from(below.0, mapped)
                    })
                    && let keys = self.mapped_constraint(file, node, mapper)
                    && let keys = self.simplified(keys, false)
                    && (keys == t || self.is_type_built_from(keys, t))
                {
                    return Some(conditional);
                }
            }
        }
        None
    }

    /// True if `t` is written after `last` in one checked file. `None` unless a type literal among the type arguments of
    /// each tells where.
    #[cold]
    #[inline(never)]
    fn is_written_after(&self, t: TypeId, last: TypeId) -> Option<bool> {
        let place_of_literal = |&argument: &TypeId| match *self.data(argument) {
            TypeData::Anon {
                origin: Origin::TypeLiteral(file, node),
                mapper: MapperId::IDENTITY,
            } if self.alias_symbol_of_type(argument).is_none() => Some((file, node.0)),
            _ => None,
        };
        let place = |t: TypeId| match self.data(t) {
            TypeData::Ref { args, .. } => args.actual()?.iter().find_map(place_of_literal),
            _ => self.alias_of_type(t)?.1.iter().find_map(place_of_literal),
        };
        let (a, b) = (place(t)?, place(last)?);
        (a != b && a.0 == b.0 && self.reports_semantic_errors(a.0)).then_some(a.1 > b.1)
    }

    /// True for a type that tsgo may create only when something asks for it: a conditional type, which a comparison
    /// makes for a constraint, and what a function type, a type literal or a mapped type inside a generic declaration
    /// becomes in an instantiation of that declaration. Not an instantiation of an alias, which a type node can name.
    /// Where an earlier check has asked for the type, it's older in tsgo. Here it's as if the walk asks first.
    fn is_created_on_demand(&self, t: TypeId) -> bool {
        match self.data(t) {
            TypeData::Cond { .. } => true,
            &TypeData::Fns { mapper, .. } | &TypeData::Anon { mapper, .. } => {
                self.stored_alias(t).is_none()
                    && !(self.types().mapping(mapper).iter()).all(|pair| pair.0 == pair.1)
            }
            _ => false,
        }
    }

    /// True if `last` is a mapped type like `Omit<Query<A>, K>`, and `t` is a reference that's no lower than `Query<A>`. The
    /// members of `last` are those of `Query<A>`, so the height that the mapping adds says nothing about what they lead to.
    fn is_as_high_as_mapped_reference(&mut self, t: TypeId, last: TypeId) -> bool {
        matches!(self.data(t), TypeData::Ref { .. }) && {
            let (reference, _) = self.mapped_target_with_symbol(last, self.data(last));
            self.types().nesting_order(t, reference).is_ge()
        }
    }

    /// Notes that the check of the visited file asks for `t`, if `t` is an instantiation of a function type, as the type
    /// of a method of `Array<string>` is. tsgo creates such a type at the first request (`getTypeOfInstantiatedSymbol`),
    /// so its id says when that was. Only the requests that every check of the file makes are noted: those of the
    /// inference of a call's type arguments, of `a.b` and `a[b]`, of an iteration (`note_iteration_asked`), and of the
    /// comparison of a generator's type with its return type annotation (`note_generator_compared`). Any other comparison
    /// may find its result in the store of another task and ask for nothing.
    #[inline]
    pub(super) fn note_member_type_asked(&mut self, t: TypeId) {
        if let TypeData::Fns { mapper, .. } = self.data(t)
            && *mapper != MapperId::IDENTITY
        {
            let asked_before = self.requests_noted();
            (self.member_types_asked.entry(t)).or_insert(asked_before);
        }
    }

    /// The number of requests that the visit has noted so far.
    #[inline]
    pub(super) fn requests_noted(&self) -> u32 {
        let noted = self.member_types_asked.len() + self.iterations_asked.len();
        (noted + self.generators_compared.len()) as u32
    }

    /// Notes that the check of the visited file compares `generator`, the type of the generator `func`, with `annotation`,
    /// the type of its return type annotation (`check_generator_return_annotation`). That asks for the types of the
    /// annotation's methods, unless `isRelatedTo` finds its result. It stores two references with their type parameters
    /// by position, so every `function*<T>(): Iterable<T>` finds the result of the first one. So this also tells every
    /// task where in the program `func` is, under each key that `follow_comparison` gets to.
    pub(super) fn note_generator_compared(
        &mut self,
        file: FileId,
        func: FnId,
        generator: TypeId,
        annotation: TypeId,
    ) {
        let place = (self.files().rank_of_file(file), self.hir(file)[func].start);
        let by = (file, func, Some(place));
        self.follow_comparison(generator, annotation, by, &mut Vec::new(), &mut Vec::new());
        if !(self.generators_compared.iter()).any(|noted| (noted.0, noted.1) == (file, func)) {
            let asked_before = self.requests_noted();
            self.generators_compared.push((file, func, asked_before));
        }
    }

    /// True if `check_generator_return_annotation` of the generator `func` asked for `t`.
    pub(super) fn is_asked_by_check_of_generator(
        &mut self,
        t: TypeId,
        file: FileId,
        func: FnId,
    ) -> bool {
        let Some((generator, annotation)) = self.generator_comparison(file, func) else {
            return false;
        };
        // Which generators the earlier files have is only known once their checks are done.
        self.task.discard_unless_first(|| false);
        let mut asked = Vec::new();
        let by = (file, func, None);
        self.follow_comparison(generator, annotation, by, &mut Vec::new(), &mut asked);
        asked.contains(&t)
    }

    /// Adds to `asked` the types of properties that `isRelatedTo(source, target)` asks for in the check of the generator
    /// `by`, which comes with its place in the program where `note_generator_compared` registers it.
    ///
    /// Between two object types `structuredTypeRelatedTo` asks, for each property of the target that the source has as
    /// another symbol, for the type of the target's and then of the source's (`isPropertySymbolTypeRelated`), and
    /// compares those two types and what their only signatures return. It compares two references only if no generator
    /// before `by` compares two under the same key (`Program::generators_compared`), and two instantiations of one
    /// declaration by their type arguments.
    ///
    /// This takes every member of a union, which is right for an optional method, and goes on where the comparison
    /// fails. It leaves out parameters, generic signatures, arrays and tuples, a key that only this task has, and
    /// whatever is beyond `MOST_COMPARISONS_FOLLOWED` pairs of types.
    fn follow_comparison(
        &mut self,
        source: TypeId,
        target: TypeId,
        by: (FileId, FnId, Option<(u32, u32)>),
        compared: &mut Vec<(TypeId, TypeId)>,
        asked: &mut Vec<TypeId>,
    ) {
        if source == target
            || compared.len() == MOST_COMPARISONS_FOLLOWED
            || compared.contains(&(source, target))
        {
            return;
        }
        compared.push((source, target));
        if self.is_union(source) || self.is_union(target) {
            for &source in self.parts(source) {
                for &target in self.parts(target) {
                    self.follow_comparison(source, target, by, compared, asked);
                }
            }
            return;
        }
        if !self.is_object_type(source)
            || !self.is_object_type(target)
            || self.is_array_or_tuple(source)
            || self.is_array_or_tuple(target)
        {
            return;
        }
        if let TypeData::Ref { target: of, .. } = self.data(source)
            && let TypeData::Ref { target: other, .. } = self.data(target)
        {
            if of == other {
                let (sources, targets) = (self.type_arguments(source), self.type_arguments(target));
                for (&source, &target) in sources.iter().zip(targets) {
                    self.follow_comparison(source, target, by, compared, asked);
                }
                return;
            }
            let (key, _) =
                self.relation_key(source, target, Relation::Assignable, STATE_NONE, false);
            if key.0.is_local() || key.1.is_local() {
                return;
            }
            let (file, func, place) = by;
            let mut generators = self.p.generators_compared.lock();
            if let Some(place) = place {
                let first = generators.entry(key).or_insert((place, file, func));
                if place < first.0 {
                    *first = (place, file, func);
                }
            }
            if !matches!(generators.get(&key), Some(first) if (first.1, first.2) == (file, func)) {
                return;
            }
        }
        let (Some(sm), Some(tm)) = (self.members(source), self.members(target)) else {
            return;
        };
        for tp in &tm.shape().props {
            let Some((sp, source_mapper)) = self.get_property_of_type(source, tp.name) else {
                continue;
            };
            if self.is_same_property_symbol((sp, source_mapper), (tp, tm.mapper)) {
                continue;
            }
            let expected = self.type_of_prop_as_read(tp, tm.mapper);
            asked.extend_from_slice(self.parts(expected));
            if self.is_any(expected) || expected == TypeId::UNKNOWN {
                continue;
            }
            let actual = self.type_of_prop_as_read(sp, source_mapper);
            asked.extend_from_slice(self.parts(actual));
            self.follow_comparison(actual, expected, by, compared, asked);
        }
        if let (&[of_source], &[of_target]) = (sm.call_signatures(), tm.call_signatures())
            && self.sig_type_params(of_source).is_empty()
            && self.sig_type_params(of_target).is_empty()
        {
            let expected = self.sig_return(of_target);
            if expected != TypeId::VOID && !self.is_any(expected) {
                let actual = self.sig_return(of_source);
                self.follow_comparison(actual, expected, by, compared, asked);
            }
        }
    }

    /// True if `t.id >= last.id` in tsgo, for two types that `note_member_type_asked` has noted: the visit asked for
    /// `last` first. `None` for any other type. A lower one of them isn't older: nothing asks for the type of a method of
    /// `string[]` before something reads it, whatever has asked for the same method of `string[][]`. `callee`: see
    /// `is_at_least_as_new`.
    fn is_asked_no_earlier(
        &mut self,
        t: TypeId,
        last: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
        callee: SigId,
    ) -> Option<bool> {
        if !self.member_types_asked.contains_key(&t) || !self.member_types_asked.contains_key(&last)
        {
            return None;
        }
        // tsgo creates a type after those that it's built from, whatever it's asked for.
        if self.is_type_built_from(last, t) || self.is_type_built_from(t, last) {
            return None;
        }
        let of_t = self.first_request_for(t, stacks, callee)?;
        let of_last = self.first_request_for(last, stacks, callee)?;
        // What the visit has asked for depends on which nodes of the file the checks of other files have evaluated.
        if !std::mem::replace(&mut self.has_ordered_member_types, true)
            && let Some(file) = self.task.file
        {
            self.discard_task_unless_it_sees_earlier_visits(file);
        }
        Some(of_t >= of_last)
    }

    /// When `t` was first asked for, if `note_member_type_asked` has noted a request: 0 if the check of an earlier file
    /// asked for it (`is_asked_by_earlier_check_of_generator`), or else one more than the number of the visit's first
    /// request. That's the one noted, or before it the check of a generator (`is_asked_by_check_of_generator`) or the
    /// iteration of a type below `t` on its stack (`is_asked_by_iteration`).
    fn first_request_for(
        &mut self,
        t: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
        callee: SigId,
    ) -> Option<u32> {
        let mut first = *self.member_types_asked.get(&t)?;
        if self.is_asked_by_earlier_check_of_generator(t, callee) {
            return Some(0);
        }
        for at in 0..self.generators_compared.len() {
            let (file, func, asked) = self.generators_compared[at];
            if asked < first && self.is_asked_by_check_of_generator(t, file, func) {
                first = asked;
            }
        }
        if self.iterations_asked.is_empty() {
            return Some(first + 1);
        }
        for stack in stacks {
            let Some(at) = stack.iter().position(|it| it.0 == t) else {
                continue;
            };
            for &(iterated, _) in &stack[..at] {
                if let Some(&asked) = self.iterations_asked.get(&iterated)
                    && asked < first
                    && self.is_asked_by_iteration(t, iterated)
                {
                    first = asked;
                }
            }
        }
        Some(first + 1)
    }

    /// True if a type argument of `last` is on a stack between `last` and `t`, and it's a function type or a type literal
    /// as it's written, in a file that's checked. `checkTypeReferenceNode` checks the type arguments first, so what's
    /// written in them has lower ids than the reference. In a file that isn't checked, and in an instantiation, the
    /// types of signatures and members are created when they're first requested.
    fn is_reached_through_checked_type_node(
        &mut self,
        t: TypeId,
        last: TypeId,
        stacks: [&[(TypeId, u32)]; 2],
    ) -> bool {
        stacks.into_iter().any(|stack| {
            let from = stack.iter().position(|it| it.0 == last);
            let to = stack.iter().rposition(|it| it.0 == t);
            let path = match (from, to) {
                (Some(from), Some(to)) if from < to => &stack[from..=to],
                _ => return false,
            };
            let between = path[1..path.len() - 1].iter().map(|it| it.0);
            let mut written = between.filter(|&it| self.is_as_written_in_checked_file(it));
            match self.data(last) {
                &TypeData::Anon { mapper, .. } => {
                    written.any(|it| (self.types().mapping(mapper).iter()).any(|pair| pair.1 == it))
                }
                TypeData::Ref { args, .. } => written
                    .any(|it| (args.actual()).is_some_and(|arguments| arguments.contains(&it))),
                // A function type can also be a member of an instantiation that's written there.
                TypeData::Fns { .. } => {
                    written.next().is_some() && self.ends_at_part_of_first(path)
                }
                _ => false,
            }
        })
    }

    fn is_as_written_in_checked_file(&self, t: TypeId) -> bool {
        let (file, mapper) = match self.data(t) {
            TypeData::Fns { decls, mapper } => match decls.first() {
                Some(first) => (first.0, *mapper),
                None => return false,
            },
            &TypeData::Anon {
                origin: Origin::TypeLiteral(file, _),
                mapper,
            } => (file, mapper),
            _ => return false,
        };
        (self.types().mapping(mapper).iter()).all(|pair| pair.0 == pair.1)
            && self.reports_semantic_errors(file)
    }

    /// True if the last type of `path` is a part of the first. The parts of a type are the types that it's built from or that
    /// are written in it, and their parts.
    fn ends_at_part_of_first(&mut self, path: &[(TypeId, u32)]) -> bool {
        let mut part = 0;
        for i in 1..path.len() {
            if part + 1 == i && self.is_as_written_in_checked_file(path[part].0)
                || self.is_type_built_from(path[part].0, path[i].0)
            {
                part = i;
            }
        }
        part + 1 == path.len()
    }

    /// `Types::is_built_from`. Every comparison asks it about the same types on the stacks again.
    pub(super) fn is_type_built_from(&mut self, whole: TypeId, part: TypeId) -> bool {
        if let Some(&known) = self.types_built_from.get(&(whole, part)) {
            return known;
        }
        let is_built_from = self.types().is_built_from(whole, part);
        (self.types_built_from).insert((whole, part), is_built_from);
        is_built_from
    }

    /// Remembers what `normalized` has made of the deferred reference `t`, for `is_among_declared_aliases`.
    #[cold]
    #[inline(never)]
    fn note_reference_of_deferred(&mut self, t: TypeId, reference: TypeId) {
        let deferred = self.types().deferred(t);
        if !self.answers_lowering && deferred.is_some_and(|it| it.mapper == MapperId::IDENTITY) {
            self.references_of_declared_aliases
                .insert(reference, self.scopes_begun);
        }
    }

    /// True if the last type on `stack`, which is deeply nested, is so because the comparisons that the `Relater` has
    /// begun since `first_scope` go from one array or tuple to the next that aliases without type parameters declare.
    /// There are finitely many of those, so if it's true of both sides, the comparison ends without being cut off. tsgo
    /// may cut it off, depending on which types earlier comparisons have made, and the answer then depends on which of
    /// the comparisons below it have been made before. Those can be another task's.
    ///
    /// What isn't from such a declaration, as the types of the outermost comparison, is fine if it isn't nested deeply.
    #[cold]
    #[inline(never)]
    fn is_among_declared_aliases(
        &self,
        stack: &[(TypeId, u32)],
        not_pushed: &[(TypeId, u32)],
        first_scope: u64,
    ) -> bool {
        let declared = &self.references_of_declared_aliases;
        let is_declared = |t| declared.get(&t).is_some_and(|&noted| noted >= first_scope);
        let is_other_reference = |&&(t, _): &&(TypeId, u32)| {
            matches!(self.data(t), TypeData::Ref { .. } | TypeData::Tuple { .. }) && !is_declared(t)
        };
        let Some((&(t, at), below)) = stack.split_last() else {
            return false;
        };
        // A type literal or a union is nested in itself. A source's number is odd, a target's even.
        let before = below.iter().rfind(|below| below.0 == t);
        let is_since = |number| before.is_none_or(|before| number > before.1);
        let is_nested_by_declared = match self.data(t) {
            TypeData::Union(_) => true,
            TypeData::Anon { mapper, .. } => *mapper == MapperId::IDENTITY,
            _ => false,
        } && (below.iter().chain(not_pushed))
            .any(|&(t, number)| number % 2 == at % 2 && is_since(number) && is_declared(t));
        (is_nested_by_declared || is_declared(t))
            && !self.answers_lowering
            && stack.iter().filter(is_other_reference).count() < 3
    }

    /// `is_deeply_nested_type` of the last entry of the stack, at depth 3. `identities` has an `OnStack` for
    /// each entry of a prefix of the stack. The caller truncates it when it pops.
    fn is_last_deeply_nested(
        &mut self,
        stacks: [&[(TypeId, u32)]; 2],
        side: RelationSide,
        identities: &mut Vec<OnStack>,
    ) -> bool {
        let (stack, max_depth) = (stacks[side as usize], 3);
        if stack.len() < max_depth {
            cold_path();
            return false;
        }
        for &(on_stack, _) in &stack[identities.len()..] {
            let identity = self.plain_recursion_identity(on_stack);
            let may_match = if identity == NOT_PLAIN {
                self.identities_that_may_match(on_stack)
            } else if matches!(
                self.data(on_stack),
                TypeData::Ref { .. } | TypeData::Tuple { .. }
            ) {
                identity_bit(identity) | identity_bit((0, on_stack.0, 0))
            } else {
                identity_bit(identity)
            };
            identities.push(OnStack {
                identity,
                may_match,
            });
        }
        let (
            Some(&(t, _)),
            Some(&OnStack {
                identity: cached_value,
                ..
            }),
        ) = (stack.last(), identities.last())
        else {
            return false;
        };
        if cached_value == NOT_PLAIN {
            return self.is_deeply_nested_among(t, stacks, side, identities, max_depth, None);
        }
        let identity = self.current_recursion_identity(t, cached_value);
        let bit = identity_bit(identity);
        let mut count = 0;
        let mut last = None;
        for (&(on_stack, _), known) in stack.iter().zip(identities.iter()) {
            if known.may_match & bit == 0 {
                continue;
            }
            let cached_value = known.identity;
            let matches = if cached_value == NOT_PLAIN {
                self.has_matching_recursion_identity(on_stack, identity)
            } else {
                (cached_value == identity || identity == (0, on_stack.0, 0))
                    && self.current_recursion_identity(on_stack, cached_value) == identity
            };
            if matches {
                if last.is_none_or(|last| {
                    self.is_at_least_as_new(on_stack, last, stacks, max_depth, None)
                }) {
                    count += 1;
                    if count >= max_depth {
                        return true;
                    }
                }
                last = Some(on_stack);
            }
        }
        false
    }

    /// Returns the last entries of `known`, which are for `stack`. Fills in the last two, if that evaluates nothing.
    #[inline]
    pub(super) fn identities_on_stack<'a>(
        &self,
        stack: &[(TypeId, u32)],
        known: &'a mut [OnStack],
    ) -> &'a [OnStack] {
        for (&(t, _), known) in stack.iter().rev().zip(known.iter_mut().rev()).take(2) {
            if known.may_match == u64::MAX {
                known.may_match = self.known_identities(t);
            }
        }
        &known[known.len() - stack.len()..]
    }

    /// `identities_that_may_match`, or all bits where that would evaluate something.
    fn known_identities(&self, t: TypeId) -> u64 {
        let (mut t, mut data) = self.leftmost_object_type(t);
        if is_mapped_kind(data) {
            let Some(target) = self.p.mapped_targets.get(&self.task, &t) else {
                return u64::MAX;
            };
            (t, data) = (target, self.data(target));
        }
        match data {
            TypeData::Intersection(parts) => {
                (parts.iter()).fold(0, |bits, &part| bits | self.known_identities(part))
            }
            // It's one of the two. See `recursion_identity_given`.
            TypeData::Ref {
                target,
                args: TypeArguments::Given(_),
            } => identity_bit((0, t.0, 0)) | identity_bit((1, target.file.0, target.id.0)),
            TypeData::Tuple { .. } => {
                identity_bit((0, t.0, 0))
                    | identity_bit(self.recursion_identity_given(t, data, false))
            }
            _ => identity_bit(self.recursion_identity_given(t, data, false)),
        }
    }

    /// See `OnStack::may_match`.
    fn identities_that_may_match(&mut self, t: TypeId) -> u64 {
        let (t, data) = self.leftmost_object_type(t);
        let is_mapped = is_mapped_kind(data);
        let (of, data) = self.mapped_target_with_symbol(t, data);
        // The next request may find another target.
        if is_mapped && self.p.mapped_targets.get(&self.task, &t).is_none() {
            return u64::MAX;
        }
        match data {
            TypeData::Intersection(parts) => parts
                .iter()
                .fold(0, |bits, &part| bits | self.identities_that_may_match(part)),
            // See `current_recursion_identity`.
            TypeData::Ref { .. } | TypeData::Tuple { .. } => {
                identity_bit(self.recursion_identity_from_target(of, data))
                    | identity_bit((0, of.0, 0))
            }
            data => identity_bit(self.recursion_identity_from_target(of, data)),
        }
    }

    /// `recursion_identity`. Returns `NOT_PLAIN` for a mapped type, which uses the type it's
    /// applied to, for an indexed access, which uses its object type, and for an intersection,
    /// which uses its members.
    fn plain_recursion_identity(&self, t: TypeId) -> RecursionId {
        let data = self.data(t);
        if is_mapped_kind(data)
            || matches!(
                data,
                TypeData::Intersection(_) | TypeData::IndexedAccess { .. }
            )
        {
            NOT_PLAIN
        } else {
            self.recursion_identity_from_target(t, data)
        }
    }

    /// `recursion_identity` of `t`, given the identity `cached_value` computed earlier. `mark_from_type_node`
    /// may have run since then, and a reference or tuple with the flag is its own identity.
    #[inline]
    fn current_recursion_identity(&self, t: TypeId, cached_value: RecursionId) -> RecursionId {
        if matches!(cached_value.0, 1 | 5) && self.types().is_from_type_node(t) {
            (0, t.0, 0)
        } else {
            cached_value
        }
    }

    /// Returns `A` for `A[P1][P2][P3]`, and any other type as it is, with its `TypeData`.
    #[inline(always)]
    fn leftmost_object_type(&self, mut t: TypeId) -> (TypeId, &'p TypeData<'p>) {
        let mut data = self.data(t);
        while let TypeData::IndexedAccess { obj, .. } = data {
            cold_path();
            t = *obj;
            data = self.data(t);
        }
        (t, data)
    }

    /// `getRecursionIdentityTarget`: the leftmost object type of an indexed access, and then
    /// `mapped_target_with_symbol`. An indexed access has no symbol, so none follows a mapped type.
    #[inline(always)]
    pub(super) fn recursion_identity_target(&mut self, t: TypeId) -> (TypeId, &'p TypeData<'p>) {
        let (t, data) = self.leftmost_object_type(t);
        self.mapped_target_with_symbol(t, data)
    }

    /// Returns the type a homomorphic mapped type is applied to, through any number of nested ones, provided
    /// that type has a symbol. `Id<{ x: .. }>` is then distinguished by the type literal it's applied to.
    /// `data` is the `TypeData` of `t`, and the result has its own.
    #[inline(always)]
    fn mapped_target_with_symbol(
        &mut self,
        t: TypeId,
        data: &'p TypeData<'p>,
    ) -> (TypeId, &'p TypeData<'p>) {
        if is_mapped_kind(data) {
            let t = self.target_with_symbol_of_mapped(t);
            (t, self.data(t))
        } else {
            (t, data)
        }
    }

    fn target_with_symbol_of_mapped(&mut self, of: TypeId) -> TypeId {
        if let Some(known) = self.p.mapped_targets.get(&self.task, &of) {
            return known;
        }
        cold_path();
        let scope = self.begin_scope();
        let mut t = of;
        let has_symbol = |c: &Self, ty: TypeId| match c.data(ty) {
            TypeData::Ref { .. }
            | TypeData::Anon { .. }
            | TypeData::Fns { .. }
            | TypeData::TypeParam(..)
            | TypeData::ThisParam(_) => true,
            TypeData::Synth(shape) => Self::shape_has_symbol(shape),
            _ => false,
        };
        // Circular aliases are reported elsewhere. Here the loop must terminate.
        for _ in 0..64 {
            let Some((_, _, mapper)) = self.mapped_origin(t) else {
                break;
            };
            // `ObjectFlagsInstantiatedMapped`: not the declared mapped type.
            if self.types().mapping(mapper).iter().all(|p| p.0 == p.1) {
                break;
            }
            let Some(target) = self.mapped_modifiers_type(t) else {
                break;
            };
            let found = match self.data(target) {
                TypeData::Intersection(parts) => parts.iter().any(|&p| has_symbol(self, p)),
                _ => has_symbol(self, target),
            };
            if !found || target == t {
                break;
            }
            t = target;
        }
        match self.end_scope_by_counters(scope) {
            Ok(stored) => (self.p.mapped_targets).insert(&self.task, of, t, stored),
            Err(_) => t,
        }
    }

    /// `hasMatchingRecursionIdentity`
    pub(super) fn has_matching_recursion_identity(
        &mut self,
        t: TypeId,
        identity: RecursionId,
    ) -> bool {
        let (t, data) = self.recursion_identity_target(t);
        match data {
            TypeData::Intersection(parts) => parts
                .iter()
                .any(|&p| self.has_matching_recursion_identity(p, identity)),
            // Fast path: the identity of a reference that isn't deferred is either the type itself
            // or its target symbol.
            TypeData::Ref {
                target,
                args: TypeArguments::Given(_),
            } if identity != (0, t.0, 0) && identity != (1, target.file.0, target.id.0) => false,
            data => self.recursion_identity_from_target(t, data) == identity,
        }
    }

    /// True for the type of an array literal that contains object literals, widened or not. Here an object
    /// literal's members are resolved lazily. tsgo resolves them eagerly, so its `isDeeplyNestedType` never
    /// treats the inner array type as newer than the enclosing one. `data` is the `TypeData` of `t`.
    fn contains_object_literals(&self, t: TypeId, data: &TypeData) -> bool {
        let inside: &[TypeId] = match data {
            // A type declared by a type node isn't the type of an array literal.
            TypeData::Tuple {
                elems: TypeArguments::Given(elems),
                ..
            } => elems,
            TypeData::Ref {
                args: TypeArguments::Given(args),
                ..
            } if !args.is_empty() && self.is_array(t) => args,
            _ => return false,
        };
        inside.iter().any(|&e| {
            self.some_type(e, |c, m| match c.data(m) {
                TypeData::Anon {
                    origin: Origin::ObjectLiteral(..) | Origin::WidenedLiteral(..),
                    ..
                } => true,
                TypeData::Synth(shape) => shape.literal.is_of_expression(),
                _ => false,
            })
        })
    }

    /// `getRecursionIdentity`
    pub(super) fn recursion_identity(&mut self, t: TypeId) -> RecursionId {
        let (t, data) = self.recursion_identity_target(t);
        self.recursion_identity_from_target(t, data)
    }

    /// `recursion_identity` as if no type node had named `t`.
    pub(super) fn recursion_identity_of_family(&self, t: TypeId) -> RecursionId {
        let (t, data) = self.leftmost_object_type(t);
        self.recursion_identity_given(t, data, false)
    }

    /// `getRecursionIdentityFromTarget`. `data` is the `TypeData` of `t`.
    #[inline]
    fn recursion_identity_from_target(&self, t: TypeId, data: &TypeData) -> RecursionId {
        let is_from_type_node = matches!(data, TypeData::Ref { .. } | TypeData::Tuple { .. })
            && self.types().is_from_type_node(t);
        self.recursion_identity_given(t, data, is_from_type_node)
    }

    /// `data` is the `TypeData` of `t`, `is_from_type_node` its `ObjectFlagsFromTypeNode`.
    fn recursion_identity_given(
        &self,
        t: TypeId,
        data: &TypeData,
        is_from_type_node: bool,
    ) -> RecursionId {
        match data {
            // `t.AsTypeReference().node != nil`
            TypeData::Ref {
                args: TypeArguments::Deferred(deferred),
                ..
            }
            | TypeData::Tuple {
                elems: TypeArguments::Deferred(deferred),
                ..
            } => (2, deferred.file.0, deferred.node.0),
            // `ObjectFlagsFromTypeNode`, `isObjectOrArrayLiteralType`
            TypeData::Ref { .. } | TypeData::Tuple { .. }
                if is_from_type_node
                    || self.types().is_array_literal(t)
                    || self.contains_object_literals(t, data) =>
            {
                (0, t.0, 0)
            }
            // The `this` type has the symbol of its class or interface.
            TypeData::Ref { target: sym, .. }
            | TypeData::Anon {
                origin: Origin::Function(sym) | Origin::EnumObject(sym) | Origin::Module(sym),
                ..
            }
            | TypeData::ThisParam(sym) => (1, sym.file.0, sym.id.0),
            TypeData::Anon {
                origin: Origin::TypeLiteral(file, node) | Origin::Mapped(file, node),
                ..
            } => (2, file.0, node.0),
            // `getWidenedTypeOfObjectLiteral` creates an anonymous object type with the symbol of the literal.
            TypeData::Anon {
                origin: Origin::WidenedLiteral(file, e, ..),
                ..
            } => (6, file.0, e.0),
            TypeData::Fns { decls, .. } => (4, decls[0].0.0, decls[0].1.0),
            // All clones of a type parameter have its symbol.
            TypeData::TypeParam(file, tp, _) => (3, file.0, tp.0),
            TypeData::Marker(Marker::Distributed(of)) => match *self.data(*of) {
                TypeData::TypeParam(file, tp, _) => (3, file.0, tp.0),
                _ => (0, t.0, 0),
            },
            TypeData::Tuple {
                flags, readonly, ..
            } => {
                let mut hasher = FxHasher::default();
                self.write_tuple_target(&mut hasher, flags, *readonly);
                (5, flags.len() as u32, hasher.finish() as u32)
            }
            TypeData::Cond { file, node, .. } => (2, file.0, node.0),
            _ => (0, t.0, 0),
        }
    }

    /// `structuredTypeRelatedTo`. `sd` and `td` are the `TypeData` of `source` and `target`.
    fn structured_type_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
    ) -> Ternary {
        let saved = REPORT.then(|| r.get_error_state());
        let mut result =
            self.structured_type_related_to_worker::<REPORT>(r, source, sd, target, td, state);
        if r.relation == Relation::Identity {
            cold_path();
            return result;
        }
        let source_is_intersection = matches!(sd, TypeData::Intersection(_));
        let target_is_union = matches!(td, TypeData::Union(_));
        // The constraint of an intersection is the intersection of the constraints of its
        // constituents, and may resolve to a type that none of them resolves to: `T & U`, each
        // extending `string | number`; `V & number`.
        if !result.holds() && (source_is_intersection || is_type_param_kind(sd) && target_is_union)
        {
            let one = [source];
            let types: &[TypeId] = match sd {
                TypeData::Intersection(parts) => parts,
                _ => &one,
            };
            if let Some(constraint) =
                self.effective_constraint_of_intersection(types, target_is_union)
                && self.every_type(constraint, |_, c| c != source)
            {
                result = self.is_related_to_ex::<false>(r, constraint, target, REC_SOURCE, state);
            }
        }
        if result.holds()
            && state & STATE_TARGET == 0
            && matches!(td, TypeData::Intersection(_))
            && !self.is_generic_object_type(target)
            && (is_object_kind(sd) || source_is_intersection)
        {
            // A constituent-by-constituent comparison doesn't detect excess or missing properties in nested types. The
            // properties of a literal that's no longer fresh aren't fresh either (`getRegularTypeOfObjectLiteral`).
            result &= self.properties_of_apparent_type_related_to::<REPORT>(
                r,
                source,
                target,
                false,
                state & STATE_REGULAR,
            );
            if result.holds()
                && state & STATE_REGULAR == 0
                && self.is_fresh_object_literal_type(source)
            {
                result &= self.index_signatures_related_to::<REPORT>(r, source, target, STATE_NONE);
            }
        } else if result.holds()
            && is_object_kind(td)
            && !(is_mapped_kind(td) && self.is_generic(target))
            && source_is_intersection
            && !self.is_array_or_tuple(target)
            && self.is_source_intersection_needing_extra_check(source, target)
        {
            // `T & { a: boolean }` is related to `{ a?: string }` through its first constituent.
            result &= self
                .properties_of_apparent_type_related_to::<REPORT>(r, source, target, true, state);
        }
        if let Some(saved) = &saved
            && result.holds()
        {
            r.restore_error_state(saved);
        }
        result
    }

    /// `propertiesRelatedTo`, as `structuredTypeRelatedTo` calls it. `getPropertyOfType` reads the
    /// apparent type, which is a union for an intersection with a member whose constraint is a union.
    pub(super) fn properties_of_apparent_type_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        optionals_only: bool,
        state: u8,
    ) -> Ternary {
        let apparent = self.apparent_type(source);
        if !self.is_intersection(source) {
            // `getApparentTypeOfMappedType`: a tuple for `{ [P in keyof T]: T[P] }` with a `T` that extends a tuple.
            // A mapped type over a type parameter that extends an array type has that array's properties.
            return self.properties_related_to_ex::<REPORT>(
                r,
                source,
                (apparent != source).then_some(apparent),
                target,
                &[],
                optionals_only,
                state,
                &mut None,
            );
        }
        // `createUnionOrIntersectionProperty` reads the apparent type of each member.
        let mut members: SmallVec<[TypeId; 8]> = self
            .parts(apparent)
            .iter()
            .map(|&member| self.apparent_type(member))
            .collect();
        // `!c.isErrorType(t) && t.flags&TypeFlagsNever == 0`
        members.retain(|member| !self.is_error_type(*member) && !member.is_never());
        let properties = if members.len() < 2 {
            let apparent = members.first().copied().unwrap_or(TypeId::NEVER);
            // `getPropertyOfType` finds nothing in a type that isn't an object type, such as `any`,
            // which `T & U` resolves to if `U` extends `any`.
            match self.members(apparent) {
                Some(_) => apparent,
                None => self.synth(Shape::new_in(self.arena)),
            }
        } else if is_object_literal_kind(self.data(target)) {
            // `propertiesRelatedTo` lists the source's properties only if the target is the type of an object
            // literal. Otherwise it looks them up by the target's property names, and a union property is
            // created on lookup, along with the types of the properties it combines. If every member has an
            // index signature, the list would contain the names from all of them. One real case has 150 props
            // types with 300 properties each, where the target only has `theme` and `ownerState`.
            self.object_of_apparent_union(apparent)
        } else {
            apparent
        };
        self.properties_related_to_ex::<REPORT>(
            r,
            source,
            Some(properties),
            target,
            &[],
            optionals_only,
            state,
            &mut None,
        )
    }

    /// Returns an object type with the properties of the union `apparent`.
    fn object_of_apparent_union(&mut self, apparent: TypeId) -> TypeId {
        // `getPropertiesOfUnionOrIntersectionType`: "This type will be used as the representative for checking
        // properties of the union, as all properties must be present in all constituent types."
        let mut props: ArenaVec<Prop> = ArenaVec::new_in(self.arena);
        let mut names_of_props = FxHashSet::<Atom>::default();
        let representatives = self.constituents_naming_properties(apparent);
        let was_listing = self.union_members.set_listing(true);
        for &current in representatives {
            let Some(current_members) = self.listed_members_of_constituent(current) else {
                continue;
            };
            for prop in &current_members.shape().props {
                if !names_of_props.contains(&prop.name)
                    && let Some((combined, mapper)) = self.get_property_of_type(apparent, prop.name)
                {
                    let mut combined = combined.clone_in(self.arena);
                    self.instantiate_prop(&mut combined, mapper);
                    names_of_props.insert(combined.name);
                    props.push(combined);
                }
            }
        }
        self.union_members.set_listing(was_listing);
        self.synth(Shape {
            props,
            ..Shape::new_in(self.arena)
        })
    }

    /// `isSourceIntersectionNeedingExtraCheck`
    fn is_source_intersection_needing_extra_check(
        &mut self,
        source: TypeId,
        target: TypeId,
    ) -> bool {
        let apparent = self.apparent_type(source);
        (self.is_object_type(apparent) || self.is_union_or_intersection(apparent))
            && !self
                .constituents(source)
                .iter()
                .any(|&t| t == target || self.is_non_inferrable(t))
    }

    /// The `relateVariances` closure of `structuredTypeRelatedToWorker`. `Some` is the final result.
    fn relate_variances<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        sources: &[TypeId],
        targets: &[TypeId],
        variances: &[u8],
        state: u8,
        shared: &mut WorkerState,
    ) -> Option<Ternary> {
        let result =
            self.type_arguments_related_to::<REPORT>(r, sources, targets, variances, state);
        if result.holds() {
            return Some(result);
        }
        // The comparison failed assuming that the type arguments fully determine the relation,
        // which may not be true.
        if variances
            .iter()
            .any(|v| v & ALLOWS_STRUCTURAL_FALLBACK != 0)
        {
            // The errors from the type arguments may be unhelpful, because the type parameter was
            // assumed to be the same on both sides.
            if REPORT {
                shared.original_error_chain = None;
                r.restore_error_state(&shared.save_error_state);
            }
            return None;
        }
        // A `void` type argument in a covariant position accepts anything.
        let allow_structural_fallback = self.has_covariant_void_argument(targets, variances);
        shared.variance_check_failed = !allow_structural_fallback;
        if !variances.is_empty() && !allow_structural_fallback {
            // With an invariant type parameter the structural comparison shows why it is invariant.
            if !(REPORT && variances.iter().any(|v| v & VARIANCE_MASK == INVARIANT)) {
                return Some(Ternary::FALSE);
            }
            self.comparisons_after_failed_variances += 1;
            shared.original_error_chain = r.error_chain.clone();
            r.restore_error_state(&shared.save_error_state);
        }
        None
    }

    /// The case `r.relation == r.c.identityRelation` of `structuredTypeRelatedToWorker`. Returns `None` if the
    /// comparison continues as for any other relation. `sd` and `td` are the `TypeData` of `source` and `target`.
    fn structured_type_identical_to(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
    ) -> Option<Ternary> {
        match (sd, td) {
            (TypeData::Union(_), _) | (TypeData::Intersection(_), _) => {
                let mut result = self.each_type_related_to_some_type(r, source, target);
                if result.holds() {
                    let (source, target) = (target, source);
                    result &= self.each_type_related_to_some_type(r, source, target);
                }
                return Some(result);
            }
            (TypeData::Keyof(s), TypeData::Keyof(t)) => {
                return Some(self.is_related_to(r, *s, *t, REC_BOTH));
            }
            (
                TypeData::IndexedAccess {
                    obj: so, index: si, ..
                },
                TypeData::IndexedAccess {
                    obj: to, index: ti, ..
                },
            ) => {
                let mut result = self.is_related_to(r, *so, *to, REC_BOTH);
                if result.holds() {
                    result &= self.is_related_to(r, *si, *ti, REC_BOTH);
                    if result.holds() {
                        return Some(result);
                    }
                }
            }
            (
                TypeData::Substitution {
                    base: sb,
                    constraint: sc,
                },
                TypeData::Substitution {
                    base: tb,
                    constraint: tc,
                },
            ) => {
                let mut result = self.is_related_to(r, *sb, *tb, REC_BOTH);
                if result.holds() {
                    result &= self.is_related_to(r, *sc, *tc, REC_BOTH);
                    if result.holds() {
                        return Some(result);
                    }
                }
            }
            (TypeData::Cond { .. }, TypeData::Cond { .. }) => {
                if self.cond_distributes_over(source).is_some()
                    == self.cond_distributes_over(target).is_some()
                {
                    let (source, target) = (
                        self.non_distributed_conditional_type(source),
                        self.non_distributed_conditional_type(target),
                    );
                    let mut result = Ternary::TRUE;
                    for which in 0..4 {
                        let (s, t) = (
                            self.cond_piece(source, which),
                            self.cond_piece(target, which),
                        );
                        result &= self.is_related_to(r, s, t, REC_BOTH);
                        if !result.holds() {
                            break;
                        }
                    }
                    if result.holds() {
                        return Some(result);
                    }
                }
            }
            (
                TypeData::Template {
                    texts: st,
                    types: sy,
                },
                TypeData::Template {
                    texts: tt,
                    types: ty,
                },
            ) => {
                if st == tt {
                    let mut result = Ternary::TRUE;
                    for (&s, &t) in sy.iter().zip(ty.iter()) {
                        result &= self.is_related_to(r, s, t, REC_BOTH);
                        if !result.holds() {
                            return Some(result);
                        }
                    }
                    return Some(result);
                }
            }
            (
                TypeData::StringMapping { kind: sk, ty: s },
                TypeData::StringMapping { kind: tk, ty: t },
            ) if sk == tk => {
                return Some(self.is_related_to(r, *s, *t, REC_BOTH));
            }
            _ => {}
        }
        if !is_object_kind(sd) {
            return Some(Ternary::FALSE);
        }
        None
    }

    /// `structuredTypeRelatedToWorker`. `sd` and `td` are the `TypeData` of `source` and `target`.
    pub(super) fn structured_type_related_to_worker<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
    ) -> Ternary {
        let relation = r.relation;
        let mut shared = WorkerState::default();
        if REPORT {
            shared.save_error_state = r.get_error_state();
        }
        if relation == Relation::Identity {
            cold_path();
            if let Some(result) = self.structured_type_identical_to(r, source, sd, target, td) {
                return result;
            }
        } else if is_union_or_intersection_kind(sd) || is_union_or_intersection_kind(td) {
            let result = self
                .union_or_intersection_related_to_as::<REPORT>(r, source, sd, target, td, state);
            if result.holds() {
                return result;
            }
            // Decomposing unions and intersections in order doesn't cover a generic source, an object
            // type compared with a union (`{ a, b: boolean }` and `{ a, b: true } | { a, b: false }`),
            // or an intersection compared with an object type, a union or a generic type.
            let target_is_union = matches!(td, TypeData::Union(_));
            if !(is_instantiable_kind(sd)
                || is_object_kind(sd) && target_is_union
                || matches!(sd, TypeData::Intersection(_))
                    && (is_object_kind(td) || target_is_union || is_instantiable_kind(td)))
            {
                return Ternary::FALSE;
            }
        }
        // For two instantiations of the same generic alias, relate the type arguments by variance.
        // tsgo limits alias variance probing to object and conditional source types. The target can
        // be any type with that alias, including a union.
        if (is_object_kind(sd) || matches!(sd, TypeData::EvolvingArray(_) | TypeData::Cond { .. }))
            && let Some((alias, source_args, target_args, true)) = self.same_alias(source, target)
            && {
                let params = self.type_params_of_symbol(alias);
                !self.are_marker_arguments(alias, &params, &source_args)
                    && !self.are_marker_arguments(alias, &params, &target_args)
            }
        {
            let variances = self.variances_of(alias);
            // The variances are being measured.
            if variances.is_empty() {
                self.note_assumed_comparison(r.relation, source, target);
                return Ternary::UNKNOWN;
            }
            let result = self.relate_variances::<REPORT>(
                r,
                &source_args,
                &target_args,
                variances,
                state,
                &mut shared,
            );
            let holds = result.is_some_and(Ternary::holds);
            self.note_compared_by_variances::<REPORT>(alias, &source_args, &target_args, holds);
            // With `REPORT` this comparison continues, and two conditional types with the same `extends` type can be
            // related structurally. That result replaces the failure. See "counts as a cycle" in `commit.rs`.
            if shared.variance_check_failed
                && matches!((sd, td), (TypeData::Cond { .. }, TypeData::Cond { .. }))
                && variances.iter().any(|v| v & VARIANCE_MASK == INVARIANT)
                && self.cond_extends(source) == self.cond_extends(target)
            {
                self.task.hold_back();
            }
            if let Some(result) = result {
                return result;
            }
        }
        // `[...U]` is related to `T` if `U` is; `U` is related to `readonly [...T]`, and to
        // `[...T]` if `U` is a mutable array or tuple.
        if let TypeData::Tuple {
            flags, readonly, ..
        } = sd
            && flags.len() == 1
            && flags[0].contains(ElemFlags::VARIADIC)
            && !*readonly
        {
            cold_path();
            let element = self.type_arguments(source)[0];
            let result = self.is_related_to(r, element, target, REC_SOURCE);
            if result.holds() {
                return result;
            }
        }
        if let TypeData::Tuple {
            flags, readonly, ..
        } = td
            && flags.len() == 1
            && flags[0].contains(ElemFlags::VARIADIC)
            && (*readonly || {
                let constraint = self.base_constraint_or_type(source);
                self.is_mutable_array_or_tuple(constraint)
            })
        {
            let element = self.type_arguments(target)[0];
            let result = self.is_related_to(r, source, element, REC_TARGET);
            if result.holds() {
                return result;
            }
        }

        // ── by kind of target ──
        match *td {
            TypeData::TypeParam(..) | TypeData::ThisParam(_) | TypeData::Marker(_) => {
                // `{ [P in Q]: X }` is related to `T` if `keyof T` is related to `Q` and `X` is
                // related to `T[Q]`.
                if is_mapped_kind(sd) && self.mapped_name_type(source).is_none() {
                    let (keys, covered) = (self.keyof(target), self.mapped_keys(source));
                    if self.is_related_to(r, keys, covered, REC_BOTH).holds()
                        && self.mapped_optional_modifier(source) != MappedModifier::Add
                    {
                        let template = self.mapped_template(source);
                        let param = self.mapped_type_param(source);
                        let expected = self.indexed_access(target, param);
                        let result = self.is_related_to_ex::<REPORT>(
                            r, template, expected, REC_BOTH, STATE_NONE,
                        );
                        if result.holds() {
                            return result;
                        }
                    }
                }
                if relation == Relation::Comparable && self.is_type_param(source) {
                    // Two type parameters are comparable only if one is constrained to the other.
                    if let Some(constraint) = self.constraint_of_type_param(source)
                        && self.is_some_type_of_kind(constraint, tf::TYPE_PARAMETER)
                    {
                        return self.is_related_to(r, constraint, target, REC_SOURCE);
                    }
                    return Ternary::FALSE;
                }
            }
            TypeData::IndexedAccess {
                obj: object, index, ..
            } => {
                if let TypeData::IndexedAccess {
                    obj: so, index: si, ..
                } = *self.data(source)
                {
                    // `S[K]` is related to `T[J]` if `S` is related to `T` and `K` is related to
                    // `J`.
                    let mut result =
                        self.is_related_to_ex::<REPORT>(r, so, object, REC_BOTH, STATE_NONE);
                    if result.holds() {
                        result &=
                            self.is_related_to_ex::<REPORT>(r, si, index, REC_BOTH, STATE_NONE);
                    }
                    if result.holds() {
                        return result;
                    }
                    if REPORT {
                        shared.original_error_chain = r.error_chain.clone();
                    }
                }
                // `S` is related to `T[K]` if it's related to the type that can be written to
                // `T[K]` for any `T` and `K`. That type is computed from their constraints.
                if relation.is_lenient() {
                    let (base_object, base_index) = (
                        self.base_constraint_or_type(object),
                        self.base_constraint_or_type(index),
                    );
                    if !self.is_generic_object_type(base_object)
                        && !self.is_generic_index_type(base_index)
                        && let Some(constraint) = self.write_constraint(
                            base_object,
                            base_index,
                            if base_object != object {
                                AccessFlags::WRITING | AccessFlags::NO_INDEX_SIGNATURES
                            } else {
                                AccessFlags::WRITING
                            },
                        )
                    {
                        if REPORT && shared.original_error_chain.is_some() {
                            r.restore_error_state(&shared.save_error_state);
                        }
                        let result = self
                            .is_related_to_ex::<REPORT>(r, source, constraint, REC_TARGET, state);
                        if result.holds() {
                            return result;
                        }
                        // Keep the shorter of the two error chains.
                        if REPORT
                            && shared.original_error_chain.is_some()
                            && r.error_chain.is_some()
                            && chain_depth(&shared.original_error_chain)
                                <= chain_depth(&r.error_chain)
                        {
                            r.error_chain = shared.original_error_chain.clone();
                        }
                    }
                }
                if REPORT {
                    shared.original_error_chain = None;
                }
            }
            TypeData::Keyof(of) => {
                // `keyof S` is related to `keyof T` if `T` is related to `S`.
                if let TypeData::Keyof(s) = *self.data(source) {
                    let result = self.is_related_to(r, of, s, REC_BOTH);
                    if result.holds() {
                        return result;
                    }
                }
                if let TypeData::Tuple {
                    flags, readonly, ..
                } = self.data(of)
                {
                    // A deferred `keyof` of a tuple means the tuple has variadic elements.
                    let known = self.known_keys_of_tuple_type(flags, *readonly);
                    let result =
                        self.is_related_to_ex::<REPORT>(r, source, known, REC_TARGET, STATE_NONE);
                    if result.holds() {
                        return result;
                    }
                } else {
                    if let Some(constraint) = self.simplified_or_constraint(of) {
                        // Only a definite result counts, or `T extends { [K in keyof T]: string }`
                        // would accept anything.
                        // `IndexFlagsNoReducibleCheck`: a union is its own constraint, and its
                        // `keyof` must not be deferred again.
                        let keys =
                            self.get_index_type_ex(constraint, IndexFlags::NO_REDUCIBLE_CHECK);
                        if self.is_related_to_ex::<REPORT>(r, source, keys, REC_TARGET, STATE_NONE)
                            == Ternary::TRUE
                        {
                            return Ternary::TRUE;
                        }
                    } else if self.is_generic_mapped_type(of) {
                        let keys = match self.mapped_name_type(of) {
                            // The known keys, and the keys that are still generic.
                            Some(name) => match self.apparent_mapped_type_keys(name, of) {
                                Some(known) => self.union(&[known, name]),
                                None => name,
                            },
                            None => self.mapped_keys(of),
                        };
                        if self.is_related_to_ex::<REPORT>(r, source, keys, REC_TARGET, STATE_NONE)
                            == Ternary::TRUE
                        {
                            return Ternary::TRUE;
                        }
                    }
                }
            }
            TypeData::Cond { file, node, .. } => {
                let stacks: [&[_]; 2] = [&r.source_stack, &r.target_stack];
                if self.is_deeply_nested_type(target, stacks, RelationSide::Target, 10, None) {
                    return Ternary::MAYBE;
                }
                // Only without `infer`, when the result doesn't depend on distribution, and when
                // the source isn't instantiated from the same conditional type.
                let same_root = matches!(*self.data(source), TypeData::Cond { file: sf, node: sn, .. } if (sf, sn) == (file, node));
                if self.cond_infer_params(target).is_empty()
                    && !self.is_distribution_dependent(target)
                    && !same_root
                {
                    let (check, extends) = (self.cond_check(target), self.cond_extends(target));
                    // It may always take one branch and be deferred anyway.
                    let skip_true = !self.is_assignable_permissive(check, extends);
                    let skip_false = !skip_true && self.is_assignable_restrictive(check, extends);
                    let mut result = if skip_true {
                        Ternary::TRUE
                    } else {
                        let yes = self.cond_true(target);
                        self.is_related_to_ex::<false>(r, source, yes, REC_TARGET, state)
                    };
                    if result.holds() {
                        if !skip_false {
                            let no = self.cond_false(target);
                            result &=
                                self.is_related_to_ex::<false>(r, source, no, REC_TARGET, state);
                        }
                        if result.holds() {
                            return result;
                        }
                    }
                }
            }
            TypeData::Template {
                ref texts,
                ref types,
            } => {
                if let TypeData::Template { texts: st, .. } = self.data(source) {
                    if relation == Relation::Comparable {
                        return Ternary::of(!self.templates_definitely_unrelated(st, texts));
                    }
                    // `foo-${number}` is related to `foo-${string}` even though `number` isn't related to `string`.
                    self.report_unreliable(source);
                }
                if self.is_type_matched_by_template_literal_type(
                    source,
                    texts,
                    types,
                    &mut |c, s, t| c.is_related_to(r, s, t, REC_BOTH) != Ternary::FALSE,
                ) {
                    return Ternary::TRUE;
                }
            }
            TypeData::StringMapping { .. } => {
                if !matches!(self.data(source), TypeData::StringMapping { .. })
                    && self.is_member_of_string_mapping(source, target)
                {
                    return Ternary::TRUE;
                }
            }
            _ if relation != Relation::Identity
                && is_mapped_kind(td)
                && self.is_generic(target) =>
            {
                // `S` against `{ [P in Q]: T }` or `{ [P in Q as R]: T }`.
                let name_type = self.mapped_name_type(target);
                let keys_remapped = name_type.is_some();
                let template = self.mapped_template(target);
                let modifier = self.mapped_optional_modifier(target);
                let param = self.mapped_type_param(target);
                if modifier != MappedModifier::Remove {
                    // `S` is related to `{ [P in Q]: S[P] }`.
                    if !keys_remapped
                        && *self.data(template)
                            == (TypeData::IndexedAccess {
                                obj: source,
                                index: param,
                                undefined: false,
                            })
                    {
                        return Ternary::TRUE;
                    }
                    if !self.is_generic_mapped_type(source) {
                        let target_keys = match name_type {
                            Some(name) => name,
                            None => self.mapped_keys(target),
                        };
                        let source_keys =
                            self.get_index_type_ex(source, IndexFlags::NO_INDEX_SIGNATURES);
                        let include_optional = modifier == MappedModifier::Add;
                        let filtered = if include_optional {
                            Some(self.intersection(&[target_keys, source_keys]))
                        } else {
                            None
                        };
                        let keys_match = match filtered {
                            Some(filtered) => !filtered.is_never(),
                            None => self
                                .is_related_to(r, target_keys, source_keys, REC_BOTH)
                                .holds(),
                        };
                        if keys_match {
                            // For a template `Obj[P]`, comparing `S` with `Obj` is enough and doesn't create new types.
                            let non_null =
                                self.filter(template, |_, m| !m.is_null() && !m.is_undefined());
                            if !keys_remapped
                                && let TypeData::IndexedAccess { obj, index, .. } =
                                    *self.data(non_null)
                                && index == param
                            {
                                let result = self.is_related_to_ex::<REPORT>(
                                    r, source, obj, REC_TARGET, STATE_NONE,
                                );
                                if result.holds() {
                                    return result;
                                }
                            } else {
                                let indexing = if keys_remapped {
                                    filtered.unwrap_or(target_keys)
                                } else {
                                    match filtered {
                                        Some(filtered) => self.intersection(&[filtered, param]),
                                        None => param,
                                    }
                                };
                                let access = self.indexed_access(source, indexing);
                                let result = self.is_related_to_ex::<REPORT>(
                                    r, access, template, REC_BOTH, STATE_NONE,
                                );
                                if result.holds() {
                                    return result;
                                }
                            }
                        }
                        if REPORT {
                            shared.original_error_chain = r.error_chain.clone();
                            r.restore_error_state(&shared.save_error_state);
                        }
                    }
                }
            }
            _ => {}
        }

        // ── by kind of source ──
        match *sd {
            TypeData::TypeParam(..)
            | TypeData::ThisParam(_)
            | TypeData::Marker(_)
            | TypeData::IndexedAccess { .. } => {
                // `S[K]` against `T[J]` was handled above.
                if !(matches!(self.data(source), TypeData::IndexedAccess { .. })
                    && matches!(self.data(target), TypeData::IndexedAccess { .. }))
                {
                    let constraint = self.constraint_of(source).unwrap_or(TypeId::UNKNOWN);
                    let result =
                        self.is_related_to_ex::<false>(r, constraint, target, REC_SOURCE, state);
                    if result.holds() {
                        return result;
                    }
                    // `getTypeWithThisArgument`: in the members it has through its constraint,
                    // `this` is the type variable itself.
                    let with_this = self.type_with_this_argument(constraint, source);
                    if REPORT
                        && constraint != TypeId::UNKNOWN
                        && !(self.is_type_param(target) && self.is_type_param(source))
                    {
                        let result =
                            self.is_related_to_ex::<true>(r, with_this, target, REC_SOURCE, state);
                        if result.holds() {
                            return result;
                        }
                    } else if with_this != constraint {
                        let result =
                            self.is_related_to_ex::<false>(r, with_this, target, REC_SOURCE, state);
                        if result.holds() {
                            return result;
                        }
                    }
                    if self.is_mapped_type_generic_indexed_access(source)
                        && let TypeData::IndexedAccess { obj, index, .. } = *self.data(source)
                        && let Some(index_constraint) = self.constraint_of(index)
                    {
                        // For `{ [P in K]: E }[X]`, `E` with `X` substituted for `P` was already
                        // tried. Now try the constraint of `X`.
                        let access = self.indexed_access(obj, index_constraint);
                        let result = self
                            .is_related_to_ex::<REPORT>(r, access, target, REC_SOURCE, STATE_NONE);
                        if result.holds() {
                            return result;
                        }
                    }
                }
            }
            TypeData::Keyof(of) => {
                let any_key = self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]);
                let result = if REPORT && !self.is_generic_mapped_type(of) {
                    self.is_related_to_ex::<true>(r, any_key, target, REC_SOURCE, STATE_NONE)
                } else {
                    self.is_related_to(r, any_key, target, REC_SOURCE)
                };
                if result.holds() {
                    return result;
                }
                if self.is_generic_mapped_type(of) {
                    let keys = match self.mapped_name_type(of) {
                        // Without the generic keys, because they refer to a type parameter that
                        // isn't in scope outside the mapped type.
                        Some(name) => self.apparent_mapped_type_keys(name, of).unwrap_or(name),
                        None => self.mapped_keys(of),
                    };
                    let result =
                        self.is_related_to_ex::<REPORT>(r, keys, target, REC_SOURCE, STATE_NONE);
                    if result.holds() {
                        return result;
                    }
                }
            }
            TypeData::Cond { .. } => {
                if self.is_conditional_source_deeply_nested(source, &r.source_stack) {
                    return Ternary::MAYBE;
                }
                if matches!(self.data(target), TypeData::Cond { .. }) {
                    // The pieces of a distributive conditional type that isn't instantiated reference the
                    // distributed form of the check type. Both sides are compared in the other form, so that
                    // the result doesn't depend on whether a side is instantiated.
                    let (source, target) = (
                        self.non_distributed_conditional_type(source),
                        self.non_distributed_conditional_type(target),
                    );
                    // `T1 extends U1 ? X1 : Y1` is related to `T2 extends U2 ? X2 : Y2` if one of
                    // `T1` and `T2` is related to the other, `U1` and `U2` are identical, `X1` is
                    // related to `X2` and `Y1` is related to `Y2`.
                    let source_params = self.cond_infer_params(source);
                    let mut source_extends = self.cond_extends(source);
                    let target_extends = self.cond_extends(target);
                    let mut mapper = MapperId::IDENTITY;
                    // The inference also runs when both sides have the same extends type. It requests the variances of
                    // the generic types in it, and in a cycle of variance computations their values depend on which is
                    // requested first.
                    if !source_params.is_empty() {
                        let outer_mapper = self.cond_origin(source).2;
                        let inferred = self.infer_from_types_comparing(
                            &source_params,
                            target_extends,
                            source_extends,
                            outer_mapper,
                            &mut |c, s, t| c.is_related_to(r, s, t, REC_BOTH) != Ternary::FALSE,
                        );
                        mapper = self.mapper_from(&source_params, &inferred);
                        source_extends = self.instantiate(source_extends, mapper);
                    }
                    if self.is_identical(source_extends, target_extends) {
                        let (sc, tc) = (self.cond_check(source), self.cond_check(target));
                        if self.is_related_to(r, sc, tc, REC_BOTH).holds()
                            || self.is_related_to(r, tc, sc, REC_BOTH).holds()
                        {
                            let (sy, ty) = (self.cond_true(source), self.cond_true(target));
                            let sy = self.instantiate(sy, mapper);
                            let mut result =
                                self.is_related_to_ex::<REPORT>(r, sy, ty, REC_BOTH, STATE_NONE);
                            if result.holds() {
                                let (sn, tn) = (self.cond_false(source), self.cond_false(target));
                                result &= self
                                    .is_related_to_ex::<REPORT>(r, sn, tn, REC_BOTH, STATE_NONE);
                            }
                            if result.holds() {
                                return result;
                            }
                        }
                    }
                }
                // A conditional type is one of its branches.
                let default_constraint = self.default_constraint_of_conditional(source);
                let result = self.is_related_to_ex::<REPORT>(
                    r,
                    default_constraint,
                    target,
                    REC_SOURCE,
                    STATE_NONE,
                );
                if result.holds() {
                    return result;
                }
                // Skipped against another conditional type, because the check type is replaced by
                // its constraint and too much would be related.
                if !matches!(self.data(target), TypeData::Cond { .. })
                    && self.has_non_circular_base_constraint(source)
                    && let Some(distributive) = self.constraint_of_distributive_conditional(source)
                {
                    if REPORT {
                        r.restore_error_state(&shared.save_error_state);
                    }
                    let result = self.is_related_to_ex::<REPORT>(
                        r,
                        distributive,
                        target,
                        REC_SOURCE,
                        STATE_NONE,
                    );
                    if result.holds() {
                        return result;
                    }
                }
            }
            TypeData::Template { .. } if !self.is_object_type(target) => {
                if !matches!(self.data(target), TypeData::Template { .. })
                    && let Some(constraint) = self.base_constraint_of(source)
                    && constraint != source
                {
                    let result = self
                        .is_related_to_ex::<REPORT>(r, constraint, target, REC_SOURCE, STATE_NONE);
                    if result.holds() {
                        return result;
                    }
                }
            }
            TypeData::StringMapping { kind, ty } => {
                if let TypeData::StringMapping { kind: tk, ty: tt } = *self.data(target) {
                    if kind != tk {
                        return Ternary::FALSE;
                    }
                    let result = self.is_related_to_ex::<REPORT>(r, ty, tt, REC_BOTH, STATE_NONE);
                    if result.holds() {
                        return result;
                    }
                } else if let Some(constraint) = self.base_constraint_of(source) {
                    let result = self
                        .is_related_to_ex::<REPORT>(r, constraint, target, REC_SOURCE, STATE_NONE);
                    if result.holds() {
                        return result;
                    }
                }
            }
            _ => {
                return self.objects_related_to::<REPORT>(
                    r,
                    source,
                    sd,
                    target,
                    td,
                    state,
                    &mut shared,
                );
            }
        }
        Ternary::FALSE
    }

    /// The `default` case of the second `switch` of `structuredTypeRelatedToWorker`. `sd` and `td`
    /// are the `TypeData` of `source` and `target`.
    fn objects_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
        shared: &mut WorkerState,
    ) -> Ternary {
        let relation = r.relation;
        let target_is_mapped = is_mapped_kind(td);
        // `isPartialMappedType(target) && isEmptyObjectType(source)`
        if !relation.is_subtype()
            && target_is_mapped
            && self.mapped_optional_modifier(target) == MappedModifier::Add
            && self.is_empty_object_type(source)
        {
            return Ternary::TRUE;
        }
        if target_is_mapped && self.is_generic(target) {
            if self.is_generic_mapped_type(source) {
                let result = self.mapped_type_related_to::<REPORT>(r, source, target);
                if result.holds() {
                    return result;
                }
            }
            return Ternary::FALSE;
        }
        let source_is_primitive = self.has_primitive_flag_as(source, sd);
        let (mut source, mut sd) = (source, sd);
        if relation != Relation::Identity {
            // An object type other than a mapped one is its own apparent type.
            if !is_object_kind(sd) || is_mapped_kind(sd) {
                let apparent = self.apparent_type(source);
                // The diagnostic prints this type, and `apparent_type` leaves some intersections
                // unchanged. One that it has replaced is already the apparent type. For example,
                // the apparent type of `string & String` is `String`.
                if REPORT && apparent == source {
                    // If it's still an intersection, `printed_source` makes it again.
                    let printed = self.apparent_type_of_intersection(source);
                    if !self.is_intersection(printed) || printed != self.printed_source(source) {
                        source = printed;
                    }
                } else {
                    source = apparent;
                }
                sd = self.data(source);
            }
        } else if self.is_generic_mapped_type(source) {
            cold_path();
            return Ternary::FALSE;
        }
        match (sd, td) {
            (TypeData::Ref { target: st, .. }, TypeData::Ref { target: tt, .. })
                if st == tt && !self.is_marker_type(source) && !self.is_marker_type(target) =>
            {
                // "When strictNullChecks is disabled, the element type of the empty array literal is
                // undefinedWideningType, and an empty array literal wouldn't be assignable to a
                // `never[]` without this check."
                if self.is_empty_array_literal_type(source) {
                    return Ternary::TRUE;
                }
                // For two instantiations of the same generic type, relate the type arguments by variance.
                let variances = self.variances_of(*st);
                // The variance computation is in progress. So only occurrences that aren't inside
                // instantiations of the type itself count.
                if variances.is_empty() {
                    self.note_assumed_comparison(relation, source, target);
                    return Ternary::UNKNOWN;
                }
                let (sa, ta) = (self.type_arguments(source), self.type_arguments(target));
                let result = self.relate_variances::<REPORT>(r, sa, ta, variances, state, shared);
                let holds = result.is_some_and(Ternary::holds);
                self.note_compared_by_variances::<REPORT>(*st, sa, ta, holds);
                if let Some(result) = result {
                    return result;
                }
            }
            (_, TypeData::Ref { .. })
                if self.is_array(target)
                    && (self.is_reference_to_global(target, known::ReadonlyArray, 1)
                        && self.every_type(source, |c, m| c.is_array_or_tuple(m))
                        || self.every_type(source, |c, m| {
                            matches!(
                                c.data(m),
                                TypeData::Tuple {
                                    readonly: false,
                                    ..
                                }
                            )
                        })) =>
            {
                if relation != Relation::Identity {
                    let (s, t) = (
                        self.index_type_of_type(source, TypeId::NUMBER)
                            .unwrap_or(TypeId::ANY),
                        self.index_type_of_type(target, TypeId::NUMBER)
                            .unwrap_or(TypeId::ANY),
                    );
                    return self.is_related_to_ex::<REPORT>(r, s, t, REC_BOTH, STATE_NONE);
                }
                return Ternary::FALSE;
            }
            (TypeData::Tuple { .. }, TypeData::Tuple { .. })
                if is_generic_tuple_kind(sd) && !is_generic_tuple_kind(td) =>
            {
                let constraint = self.base_constraint_or_type(source);
                if constraint != source {
                    return self
                        .is_related_to_ex::<REPORT>(r, constraint, target, REC_SOURCE, STATE_NONE);
                }
            }
            _ if relation.is_subtype()
                && self.is_fresh_object_literal_type(target)
                && self.is_empty_object_type(target)
                && !self.is_empty_object_type(source) =>
            {
                return Ternary::FALSE;
            }
            _ => {}
        }
        // Regardless of the union, intersection and type argument comparisons, a structural
        // comparison may succeed. An intersection counts as one object type.
        let source_is_object_or_intersection =
            is_object_kind(sd) || matches!(sd, TypeData::Intersection(_));
        if source_is_object_or_intersection && is_object_kind(td) {
            // `reportStructuralErrors`: only if nothing has been reported yet.
            let result = if REPORT
                && is_same_chain(&r.error_chain, &shared.save_error_state.chain)
                && !source_is_primitive
            {
                self.object_members_related_to::<true>(
                    r,
                    source,
                    sd,
                    target,
                    td,
                    state,
                    source_is_primitive,
                )
            } else {
                self.object_members_related_to::<false>(
                    r,
                    source,
                    sd,
                    target,
                    td,
                    state,
                    source_is_primitive,
                )
            };
            if result.holds() {
                if !shared.variance_check_failed {
                    return result;
                }
                // The structural comparison has nothing to report, so the errors from the type arguments remain.
                if REPORT {
                    if shared.original_error_chain.is_some() {
                        r.error_chain = shared.original_error_chain.clone();
                    } else if r.error_chain.is_none() {
                        r.error_chain = shared.save_error_state.chain.clone();
                    }
                }
            }
        }
        // An object type is related to a discriminated union if every combination of its
        // discriminant values matches some member.
        if source_is_object_or_intersection && matches!(td, TypeData::Union(_)) {
            let object_only = self.filter(target, |c, m| {
                c.is_object_type(m)
                    || matches!(
                        c.data(m),
                        TypeData::Intersection(_) | TypeData::Substitution { .. }
                    )
            });
            if self.is_union(object_only) {
                let result = self.type_related_to_discriminated_type(
                    r,
                    source,
                    object_only,
                    state & STATE_REGULAR,
                );
                if result.holds() {
                    return result;
                }
            }
        }
        Ternary::FALSE
    }

    /// The four comparisons of `structuredTypeRelatedToWorker` under `reportStructuralErrors`,
    /// which is `REPORT` here.
    #[inline]
    fn object_members_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
        source_is_primitive: bool,
    ) -> Ternary {
        if !REPORT
            && let Some(result) = self.function_expression_related_to(r, sd, target, td, state)
        {
            return result;
        }
        let mut both = None;
        if REPORT {
            r.reports_brought_members_last = true;
        }
        let mut result = self.properties_related_to_ex::<REPORT>(
            r,
            source,
            None,
            target,
            &[],
            false,
            state,
            &mut both,
        );
        let lacks_brought_members = REPORT && std::mem::take(&mut r.lacks_brought_members);
        let target_members = match td {
            TypeData::Synth(_) => None,
            _ => both.map(|(_, tm)| tm),
        };
        let lacks_signatures =
            |kind| target_members.is_some_and(|tm| !tm.has_signatures_of_kind(kind));
        if result.holds() {
            if !lacks_signatures(SignatureKind::Call) {
                result &= self.signatures_related_to_among::<REPORT>(
                    r,
                    source,
                    sd,
                    target,
                    td,
                    SignatureKind::Call,
                    state,
                    both,
                );
            }
            if result.holds() {
                if !lacks_signatures(SignatureKind::Construct) {
                    result &= self.signatures_related_to_among::<REPORT>(
                        r,
                        source,
                        sd,
                        target,
                        td,
                        SignatureKind::Construct,
                        state,
                        both,
                    );
                }
                if result.holds() && !both.is_some_and(|(_, tm)| tm.index_infos().is_empty()) {
                    result &= self.index_signatures_related_to_among::<REPORT>(
                        r,
                        source,
                        target,
                        source_is_primitive,
                        state,
                        both,
                    );
                }
            }
        }
        if lacks_brought_members && result.holds() {
            return self.properties_related_to::<REPORT>(r, source, target, &[], false, state);
        }
        result
    }

    /// FOR SPEED. `object_members_related_to` for the type of a function expression and a target
    /// with one call signature and no other member. Such a source is compared about once, and its
    /// signature is all it has, so its members aren't resolved.
    fn function_expression_related_to(
        &mut self,
        r: &mut Relater,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        state: u8,
    ) -> Option<Ternary> {
        let TypeData::Fns { decls, mapper } = sd else {
            return None;
        };
        let [(file, func)] = decls[..] else {
            return None;
        };
        let (hir, bound) = (self.hir(file), self.bound(file));
        let symbol = bound.symbol_of_function(hir, func);
        if r.relation == Relation::Identity
            || !matches!(hir[func].kind, FnKind::Arrow | FnKind::Expr)
            || symbol.is_some() && bound.symbol(symbol).exports.is_some()
            || self.identity_of(*mapper) != *mapper
            || is_mapped_kind(td)
        {
            return None;
        }
        let provisional = self.provisional_shapes.len();
        let tm = self.members(target)?;
        let [expected] = tm.call_signatures()[..] else {
            return None;
        };
        if self.provisional_shapes.len() != provisional
            || !tm.shape().props.is_empty()
            || !tm.construct_signatures().is_empty()
            || !tm.index_infos().is_empty()
        {
            return None;
        }
        let expected = match tm.mapper {
            MapperId::IDENTITY => expected,
            _ => *self.signatures(target, SignatureKind::Call).first()?,
        };
        let actual = self.sig_of_declaration(file, func);
        let erase = r.relation == Relation::Comparable;
        Some(self.signature_related_to::<false>(
            r,
            actual,
            expected,
            erase,
            SignatureKind::Call,
            state,
        ))
    }

    /// Returns the type that `getPropertiesOfType`, `getPropertyOfType` and `getIndexInfosOfType`
    /// use: `getReducedApparentType(ty)`, and for a union the properties common to all its members
    /// (`getPropertiesOfUnionOrIntersectionType`).
    pub(super) fn reduced_apparent_type_as_object(&mut self, ty: TypeId) -> TypeId {
        let ty = self.reduced_apparent_type(ty);
        if self.is_union(ty) {
            cold_path();
            self.union_as_object(ty)
        } else {
            ty
        }
    }

    pub(super) fn is_mutable_array_or_tuple(&self, t: TypeId) -> bool {
        self.is_reference_to_global(t, known::Array, 1)
            || matches!(
                self.data(t),
                TypeData::Tuple {
                    readonly: false,
                    ..
                }
            )
    }

    /// True when both types are non-template, non-string-mapping primitives whose relation is O(1)
    /// and cannot trigger recursive instantiation.
    #[inline]
    fn is_cheap_primitive_pair(&self, s: TypeId, t: TypeId) -> bool {
        const CHEAP: u32 = tf::PRIMITIVE & !(tf::TEMPLATE_LITERAL | tf::STRING_MAPPING);
        self.flags(s) & CHEAP != 0 && self.flags(t) & CHEAP != 0
    }

    /// `typeArgumentsRelatedTo`
    pub(super) fn type_arguments_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        sources: &[TypeId],
        targets: &[TypeId],
        variances: &[u8],
        state: u8,
    ) -> Ternary {
        if sources.len() != targets.len() && r.relation == Relation::Identity {
            self.failed_type_argument = 0;
            return Ternary::FALSE;
        }
        let len = sources.len().min(targets.len());
        // Check cheap primitive arguments first when not reporting errors so mismatched
        // discriminants (e.g. status codes) short-circuit before expanding deep conditional/mapped types.
        let check_cheap_first = !REPORT && !self.in_variance_computation && len > 1;
        let mut result = Ternary::TRUE;
        for cheap_only in [true, false] {
            if !check_cheap_first && cheap_only {
                continue;
            }
            for i in 0..len {
                let (s, t) = (sources[i], targets[i]);
                if check_cheap_first && self.is_cheap_primitive_pair(s, t) != cheap_only {
                    continue;
                }
                // Covariant when the variance is unknown, which is while the variance of a recursive
                // type is being computed.
                let flags = variances.get(i).copied().unwrap_or(COVARIANT);
                let variance = flags & VARIANCE_MASK;
                // The type argument of an independent type parameter is never observed.
                if variance == INDEPENDENT {
                    continue;
                }
                let related = if flags & UNMEASURABLE != 0 {
                    // Stricter than invariant: with `-?` in a mapped type, the outputs may be unrelated
                    // no matter how the inputs relate.
                    if r.relation == Relation::Identity {
                        self.is_related_to(r, s, t, REC_BOTH)
                    } else {
                        Ternary::of(self.is_identical(s, t))
                    }
                } else {
                    if self.in_variance_computation && flags & UNRELIABLE != 0 {
                        self.report_unreliable(s);
                    }
                    match variance {
                        COVARIANT => self.is_related_to_ex::<REPORT>(r, s, t, REC_BOTH, state),
                        CONTRAVARIANT => self.is_related_to_ex::<REPORT>(r, t, s, REC_BOTH, state),
                        BIVARIANT => {
                            let related = self.is_related_to(r, t, s, REC_BOTH);
                            if related.holds() {
                                related
                            } else {
                                self.is_related_to_ex::<REPORT>(r, s, t, REC_BOTH, state)
                            }
                        }
                        _ => {
                            let mut related = self.is_related_to_ex::<REPORT>(r, s, t, REC_BOTH, state);
                            if related.holds() {
                                related &= self.is_related_to_ex::<REPORT>(r, t, s, REC_BOTH, state);
                            }
                            related
                        }
                    }
                };
                if !related.holds() {
                    self.failed_type_argument = i as u32;
                    return Ternary::FALSE;
                }
                result &= related;
            }
        }
        result
    }

    /// `modifiersRelated` in `mappedTypeRelatedTo`
    fn mapped_type_modifiers_related(
        &mut self,
        relation: Relation,
        source: TypeId,
        target: TypeId,
    ) -> bool {
        match relation {
            Relation::Comparable => true,
            Relation::Identity => {
                let modifiers = |c: &Self, t: TypeId| {
                    c.mapped_origin(t).map(|(f, n, _)| {
                        (
                            c.mapped_decl(f, n).optional(),
                            c.mapped_decl(f, n).readonly(),
                        )
                    })
                };
                modifiers(self, source) == modifiers(self, target)
            }
            _ => {
                self.combined_mapped_optionality(source) <= self.combined_mapped_optionality(target)
            }
        }
    }

    /// `mappedTypeRelatedTo`: `[P in S]: X` is related to `[Q in T]: Y` if `T` is related to `S`
    /// and `X`, with `Q` substituted for `P`, is related to `Y`.
    pub(super) fn mapped_type_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
    ) -> Ternary {
        if !self.mapped_type_modifiers_related(r.relation, source, target) {
            return Ternary::FALSE;
        }
        let target_keys = self.mapped_keys(target);
        let source_keys = self.mapped_keys(source);
        if self.combined_mapped_optionality(source) == MappedModifier::Remove {
            self.report_unmeasurable(source_keys);
        } else {
            self.report_unreliable(source_keys);
        }
        let result =
            self.is_related_to_ex::<REPORT>(r, target_keys, source_keys, REC_BOTH, STATE_NONE);
        if !result.holds() {
            return Ternary::FALSE;
        }
        let (sp, tp) = (
            self.mapped_type_param(source),
            self.mapped_type_param(target),
        );
        let mapper = self.mapper_from(&[sp], &[tp]);
        let name =
            |c: &mut Self, t: TypeId| c.mapped_name_type(t).map(|n| c.instantiate(n, mapper));
        if name(self, source) != name(self, target) {
            return Ternary::FALSE;
        }
        let (st, tt) = (self.mapped_template(source), self.mapped_template(target));
        let st = self.instantiate(st, mapper);
        result & self.is_related_to_ex::<REPORT>(r, st, tt, REC_BOTH, STATE_NONE)
    }

    /// `typeRelatedToDiscriminatedType`. `state` is `STATE_REGULAR` if `source` is an object
    /// literal that's no longer fresh.
    fn type_related_to_discriminated_type(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        let Some(sm) = self.members(source) else {
            return Ternary::FALSE;
        };
        // `findDiscriminantProperties`. It runs over all the properties before anything is counted,
        // because the test resolves the property's type in every member of `target`. Each property
        // is paired with its type in the source.
        let mut discriminants: Vec<(&Prop, TypeId)> = Vec::new();
        for prop in &sm.shape().props {
            if self.is_discriminant_property(target, prop.name) {
                discriminants.push((prop, TypeId::NEVER));
            }
        }
        if discriminants.is_empty() {
            return Ternary::FALSE;
        }
        let mut combinations = 1usize;
        for (prop, ty) in &mut discriminants {
            *ty = self.type_of_prop_as_read(prop, sm.mapper);
            combinations *= self.parts(*ty).len();
            if combinations > 25 || combinations == 0 {
                return Ternary::FALSE;
            }
        }
        let excluded: Vec<Atom> = discriminants.iter().map(|(p, _)| p.name).collect();
        // Every query on a member uses `getReducedApparentType`.
        let types: SmallVec<[TypeId; 8]> = self
            .parts(target)
            .iter()
            .map(|&t| self.reduced_apparent_type_as_object(t))
            .collect();
        // Every combination must match some member. `matching_types` is in match order.
        let mut matching_types: SmallVec<[TypeId; 8]> = SmallVec::new();
        let skip_optional =
            self.p.files.options.strict_null_checks || r.relation == Relation::Comparable;
        let mut combination: SmallVec<[TypeId; 4]> =
            SmallVec::from_elem(TypeId::NEVER, discriminants.len());
        for i in 0..combinations {
            let mut n = i;
            for (chosen, (_, ty)) in combination.iter_mut().zip(&discriminants).rev() {
                let source_types = self.parts(*ty);
                *chosen = source_types[n % source_types.len()];
                n /= source_types.len();
            }
            let mut has_match = false;
            'members: for &t in &types {
                let Some(tm) = self.members(t) else { continue };
                for (&(prop, _), &chosen) in discriminants.iter().zip(&combination) {
                    let Some((target_prop, target_mapper)) =
                        self.property_in_type(t, &tm, prop.name)
                    else {
                        continue 'members;
                    };
                    if self.is_same_property_symbol((prop, sm.mapper), (target_prop, target_mapper))
                    {
                        continue;
                    }
                    if !self
                        .property_related_to::<false>(
                            r,
                            (source, t),
                            prop,
                            |_| chosen,
                            target_prop,
                            target_mapper,
                            state,
                            skip_optional,
                        )
                        .holds()
                    {
                        continue 'members;
                    }
                }
                if !matching_types.contains(&t) {
                    matching_types.push(t);
                }
                has_match = true;
            }
            if !has_match {
                return Ternary::FALSE;
            }
        }
        // The remaining properties must be related to each of the matched members.
        let mut result = Ternary::TRUE;
        for t in matching_types {
            result &= self.properties_related_to::<false>(r, source, t, &excluded, false, state);
            if result.holds() {
                result &= self.signatures_related_to(r, source, t, SignatureKind::Call);
                if result.holds() {
                    result &= self.signatures_related_to(r, source, t, SignatureKind::Construct);
                    if result.holds() && !(self.is_tuple(source) && self.is_tuple(t)) {
                        result &= self.index_signatures_related_to::<false>(r, source, t, state);
                    }
                }
            }
            if !result.holds() {
                return result;
            }
        }
        result
    }

    // ───────────────────────────── properties ─────────────────────────────

    /// `propertiesRelatedTo`
    pub(super) fn properties_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        excluded: &[Atom],
        optionals_only: bool,
        state: u8,
    ) -> Ternary {
        self.properties_related_to_ex::<REPORT>(
            r,
            source,
            None,
            target,
            excluded,
            optionals_only,
            state,
            &mut None,
        )
    }

    /// `propertiesRelatedTo`. `properties` is an object type with the properties that `getPropertiesOfType(source)`
    /// returns, for when `members(source)` lacks them, or a union in which each property is looked up by name.
    /// `both` is set to the `members` of `source` and `target`, if they were requested and are final.
    fn properties_related_to_ex<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        properties: Option<TypeId>,
        target: TypeId,
        excluded: &[Atom],
        optionals_only: bool,
        state: u8,
        both: &mut Option<(Members<'p>, Members<'p>)>,
    ) -> Ternary {
        let reports_brought_members_last =
            REPORT && std::mem::take(&mut r.reports_brought_members_last);
        if r.relation == Relation::Identity {
            cold_path();
            return self.properties_identical_to(r, source, target);
        }
        let mut result = Ternary::TRUE;
        let td = self.data(target);
        if let TypeData::Tuple {
            flags: target_flags,
            readonly: target_readonly,
            ..
        } = td
        {
            cold_path();
            let target_elems = self.type_arguments(target);
            let variable = ElemFlags::REST | ElemFlags::VARIADIC;
            let target_has_rest_element = target_flags.iter().any(|f| f.contains(ElemFlags::REST));
            let target_has_variable_element = target_flags.iter().any(|f| f.intersects(variable));
            if self.is_array_or_tuple(source) {
                let one_element;
                let (source_elems, source_flags, source_readonly): (&[TypeId], &[ElemFlags], bool) =
                    match self.data(source) {
                        TypeData::Tuple {
                            flags, readonly, ..
                        } => (self.type_arguments(source), flags, *readonly),
                        _ => {
                            one_element = [self.array_element(source).unwrap_or(TypeId::ANY)];
                            (
                                &one_element,
                                &[ElemFlags::REST],
                                self.is_reference_to_global(source, known::ReadonlyArray, 1),
                            )
                        }
                    };
                if !*target_readonly && source_readonly {
                    return Ternary::FALSE;
                }
                let (source_arity, target_arity) = (source_elems.len(), target_elems.len());
                let source_rest = source_flags.iter().any(|f| f.contains(ElemFlags::REST));
                let source_min_length = Self::min_length(source_flags);
                let target_min_length = Self::min_length(target_flags);
                if !source_rest && source_arity < target_min_length {
                    if REPORT {
                        let args = [Arg::Number(source_arity), Arg::Number(target_min_length)];
                        self.report_error(r, 2618, &args);
                    }
                    return Ternary::FALSE;
                }
                if !target_has_variable_element && target_arity < source_min_length {
                    if REPORT {
                        let args = [Arg::Number(source_min_length), Arg::Number(target_arity)];
                        self.report_error(r, 2619, &args);
                    }
                    return Ternary::FALSE;
                }
                if !target_has_variable_element && (source_rest || target_arity < source_arity) {
                    if REPORT {
                        if source_min_length < target_min_length {
                            self.report_error(r, 2620, &[Arg::Number(target_min_length)]);
                        } else {
                            self.report_error(r, 2621, &[Arg::Number(target_arity)]);
                        }
                    }
                    return Ternary::FALSE;
                }
                let target_start_count = non_rest_start_element_count(target_flags, target_arity);
                let target_end_count = non_rest_end_element_count(target_flags, target_arity);
                let mut can_exclude_discriminants = !excluded.is_empty();
                for source_position in 0..source_arity {
                    let source_flag = source_flags[source_position];
                    let source_position_from_end = source_arity - 1 - source_position;
                    let target_position =
                        if target_has_rest_element && source_position >= target_start_count {
                            target_arity - 1 - source_position_from_end.min(target_end_count)
                        } else {
                            source_position
                        };
                    if target_position >= target_arity {
                        if REPORT {
                            self.report_error(r, 2621, &[Arg::Number(target_arity)]);
                        }
                        return Ternary::FALSE;
                    }
                    let target_flag = target_flags[target_position];
                    if target_flag.contains(ElemFlags::VARIADIC)
                        && !source_flag.contains(ElemFlags::VARIADIC)
                    {
                        if REPORT {
                            self.report_error(r, 2624, &[Arg::Number(target_position)]);
                        }
                        return Ternary::FALSE;
                    }
                    if source_flag.contains(ElemFlags::VARIADIC)
                        && !target_flag.intersects(variable)
                    {
                        if REPORT {
                            let args = [Arg::Number(source_position), Arg::Number(target_position)];
                            self.report_error(r, 2625, &args);
                        }
                        return Ternary::FALSE;
                    }
                    if target_flag.contains(ElemFlags::REQUIRED)
                        && !source_flag.contains(ElemFlags::REQUIRED)
                    {
                        if REPORT {
                            self.report_error(r, 2623, &[Arg::Number(target_position)]);
                        }
                        return Ternary::FALSE;
                    }
                    // "We can only exclude discriminant properties if we have not yet encountered a
                    // variable-length element."
                    if can_exclude_discriminants {
                        if source_flag.intersects(variable) || target_flag.intersects(variable) {
                            can_exclude_discriminants = false;
                        }
                        if can_exclude_discriminants
                            && excluded.contains(&self.number_name(source_position as f64))
                        {
                            continue;
                        }
                    }
                    // An optional element includes the missing type (`tuple`).
                    let source_type = self.remove_missing_type(
                        source_elems[source_position],
                        (source_flag & target_flag).contains(ElemFlags::OPTIONAL),
                    );
                    let target_type = target_elems[target_position];
                    let target_check_type = if source_flag.contains(ElemFlags::VARIADIC)
                        && target_flag.contains(ElemFlags::REST)
                    {
                        self.array_of(target_type)
                    } else {
                        self.remove_missing_type(
                            target_type,
                            target_flag.contains(ElemFlags::OPTIONAL),
                        )
                    };
                    let related = self.is_related_to_ex::<REPORT>(
                        r,
                        source_type,
                        target_check_type,
                        REC_BOTH,
                        state,
                    );
                    if !related.holds() {
                        if REPORT && (target_arity > 1 || source_arity > 1) {
                            if target_has_rest_element
                                && source_position >= target_start_count
                                && source_position_from_end >= target_end_count
                                && target_start_count != source_arity - target_end_count - 1
                            {
                                let args = [
                                    Arg::Number(target_start_count),
                                    Arg::Number(source_arity - target_end_count - 1),
                                    Arg::Number(target_position),
                                ];
                                self.report_error(r, 2627, &args);
                            } else {
                                let args =
                                    [Arg::Number(source_position), Arg::Number(target_position)];
                                self.report_error(r, 2626, &args);
                            }
                        }
                        return Ternary::FALSE;
                    }
                    result &= related;
                }
                return result;
            }
            if target_has_variable_element {
                return Ternary::FALSE;
            }
        }
        let provisional = self.provisional_shapes.len();
        let by_name = properties.filter(|&it| self.is_union(it));
        let has_properties = match by_name {
            Some(_) => self.synth(Shape::new_in(self.arena)),
            None => properties.unwrap_or(source),
        };
        // `getPropertiesOfType(target)`: `{ [K in keyof NoInfer<T[]>]: X }` isn't generic, and its apparent type is an
        // array.
        let has_target_properties = match self.is_mapped_type(target) {
            true => {
                cold_path();
                self.reduced_apparent_type_as_object(target)
            }
            false => target,
        };
        let is_target_intersection = self.is_intersection(has_target_properties);
        let require_optional_properties = r.relation.is_subtype()
            && !self.is_object_literal_type(source)
            && !self.is_empty_array_literal_type(source)
            && !self.is_tuple(source);
        // `SymbolFlagsPrototype`: the instance type of a class is compared through its construct
        // signatures.
        let target_is_class = matches!(
            td,
            TypeData::Anon {
                origin: Origin::ClassStatic(_),
                ..
            }
        );
        // `propertiesRelatedTo` resolves the members of the source to look a property up in it, or to list them if the
        // target is the type of an object literal. For a mapped type or a reverse mapped type nothing else does:
        // `signaturesRelatedTo` leaves them unresolved. The target's members come first, as in `getUnmatchedProperty`.
        if by_name.is_none()
            && self.is_mapped_or_reverse_mapped_type(has_properties)
            && let Some(tm) = self.members(has_target_properties)
            && !is_object_literal_kind(td)
            && !(tm.shape().props.iter()).any(|tp| {
                self.looks_up_property_of_source(
                    tp,
                    require_optional_properties,
                    excluded,
                    optionals_only,
                    target_is_class,
                )
            })
        {
            return result;
        }
        // While the members of a class or interface are being resolved, `getPropertyOfType(source, name)` finds what it
        // declares without resolving them again. `signaturesRelatedTo` does resolve them, if the properties are related.
        let is_resolving = properties.is_none()
            && !is_object_literal_kind(td)
            && self.is_resolving_object_type(source);
        let unlisted = match properties {
            None if !is_object_literal_kind(td) && !is_resolving => {
                self.declared_by_unlisted_class(source)
            }
            _ => None,
        };
        // The members of an intersection are its properties alone, and they are not handed back in `both`.
        let asks_for_properties_alone = |tm: Members<'p>| match tm.shape().properties_of() {
            Some(_) => is_target_intersection,
            None => tm.index_infos().is_empty(),
        };
        let target_members = unlisted.and_then(|_| self.members(has_target_properties));
        let (by_name, sm, tm) = match (unlisted, target_members) {
            (Some(_), Some(tm)) if asks_for_properties_alone(tm) => {
                (Some(source), unlisted, Some(tm))
            }
            (Some(_), tm) => (by_name, self.members(has_properties), tm),
            (None, _) if is_resolving => {
                let tm = self.members(has_target_properties);
                let nothing = self.synth(Shape::new_in(self.arena));
                (Some(source), self.members(nothing), tm)
            }
            (None, _) => (
                by_name,
                self.members(has_properties),
                self.members(has_target_properties),
            ),
        };
        let (Some(sm), Some(tm)) = (sm, tm) else {
            return Ternary::FALSE;
        };
        // A cached shape doesn't change. An intersection has its signatures elsewhere.
        if self.provisional_shapes.len() == provisional
            && !is_resolving
            && !self.is_intersection(has_properties)
            && !is_target_intersection
            && tm.shape().properties_of().is_none()
        {
            *both = Some((sm, tm));
        }
        // `getPropertyOfType(source, name)`
        if !self.never_in_progress.is_empty() && !tm.shape().props.is_empty() {
            cold_path();
            self.reduce_apparent_type_of_intersection_in_progress(source);
        }
        let mut inherited = self.inherited_of(sm.shape());
        let source_lookup = (by_name, has_properties, sm);
        let mut lacks_brought_members = false;
        // `getUnmatchedProperty`
        let may_be_required = match require_optional_properties {
            true => &tm.shape().props[..],
            false => tm.resolved.props_without_optional_ends(),
        };
        for tp in may_be_required {
            if !(require_optional_properties || !tp.flags.contains(PropFlags::OPTIONAL))
                || (self.property_of_source(source_lookup, &mut inherited, tp.name)).is_some()
                // `isStaticPrivateIdentifierProperty`
                || self.is_static_private_name(tp)
            {
                continue;
            }
            // It returns `getPropertyOfType(target, name)`, and nil means that nothing is unmatched.
            if self.is_type_only_member(target, tp.name) {
                break;
            }
            // `shouldReportUnmatchedPropertyError`: a function type that lacks the properties of an
            // object type is a mismatch of kind, not a missing property. It asks for the source's signatures.
            let sm = match is_resolving && REPORT {
                true => self.members(source).unwrap_or(sm),
                false => sm,
            };
            let both_have =
                |kind| tm.has_signatures_of_kind(kind) && sm.has_signatures_of_kind(kind);
            if REPORT
                && (!sm.has_signatures()
                    || !sm.shape().props.is_empty() && self.is_object_type(source)
                    || both_have(SignatureKind::Call)
                    || both_have(SignatureKind::Construct))
            {
                // `getUnmatchedProperties`
                let mut unmatched: Vec<&Prop> = Vec::new();
                for tp in &tm.shape().props {
                    if !self.is_static_private_name(tp)
                        && (require_optional_properties || !tp.flags.contains(PropFlags::OPTIONAL))
                        && (self.property_of_source(source_lookup, &mut inherited, tp.name))
                            .is_none()
                    {
                        unmatched.push(tp);
                    }
                }
                if reports_brought_members_last
                    && unmatched.iter().all(|prop| self.is_prop_brought(prop))
                {
                    lacks_brought_members = true;
                    break;
                }
                let printed = self.printed_source(source);
                self.report_unmatched_property(r, printed, target, &sm, &unmatched);
            }
            return Ternary::FALSE;
        }
        if is_object_literal_kind(td) {
            for sp in &sm.shape().props {
                if !excluded.contains(&sp.name) && tm.resolved.prop(sp.name).is_none() {
                    if REPORT {
                        self.report_error(r, 2339, &[Arg::Prop(sp), Arg::Type(target)]);
                    }
                    return Ternary::FALSE;
                }
            }
        }
        let printed = if REPORT {
            self.printed_source(source)
        } else {
            source
        };
        // `getWidenedProperty` creates a symbol if the widened type is another one. Only a subtype relation tells them apart:
        // of the members of a union with `{}` that leaves `{}`, to which no object literal is a subtype.
        let distinguishes_widened = !r.relation.is_lenient();
        let to_look_up = match by_name {
            Some(_) => None,
            None => self.properties_to_look_up(&sm, &tm),
        };
        let check_cheap_first = !REPORT && tm.shape().props.len() > 1;
        for cheap_only in [true, false] {
            if !check_cheap_first && cheap_only {
                continue;
            }
            for tp in wide_types::at_positions(&tm.shape().props, to_look_up.as_deref()) {
                if !excluded.is_empty() && excluded.contains(&tp.name)
                    || optionals_only && !tp.flags.contains(PropFlags::OPTIONAL)
                    || target_is_class && tp.name == known::prototype
                {
                    cold_path();
                    continue;
                }
                let Some((sp, source_mapper)) =
                    self.property_of_source(source_lookup, &mut inherited, tp.name)
                else {
                    continue;
                };
                let is_widened_copy =
                    distinguishes_widened && (sp.flags ^ tp.flags).contains(PropFlags::WIDEN);
                if !is_widened_copy
                    && self.is_same_property_symbol((sp, source_mapper), (tp, tm.mapper))
                {
                    continue;
                }
                if check_cheap_first {
                    let st = self.type_of_prop_as_read(sp, source_mapper);
                    let tt = self.type_of_prop_as_read(tp, tm.mapper);
                    if self.is_cheap_primitive_pair(st, tt) != cheap_only {
                        continue;
                    }
                }
                let related = self.property_related_to::<REPORT>(
                    r,
                    (printed, target),
                    sp,
                    |c| c.type_of_prop_as_read(sp, source_mapper),
                    tp,
                    tm.mapper,
                    state,
                    r.relation == Relation::Comparable,
                );
                if !related.holds() {
                    return Ternary::FALSE;
                }
                result &= related;
            }
        }
        if REPORT {
            r.lacks_brought_members = lacks_brought_members;
        }
        result
    }

    /// True if `instantiateSymbol` returns `sym`, the source of `prop`, itself. Then the class or interface that declares
    /// it and every type that inherits it have the same symbol.
    pub(super) fn is_uninstantiated_member(&mut self, prop: &Prop, sym: Sym) -> bool {
        prop.flags.contains(PropFlags::THISLESS) || self.is_thisless_for_this_mapper(sym)
    }

    /// True if `a` and `b` are the same member of a class or an interface, uninstantiated.
    fn have_same_uninstantiated_symbol(&mut self, a: &Prop, b: &Prop) -> bool {
        matches!((&a.source, &b.source), (&PropSource::Symbol(sym), &PropSource::Symbol(other))
            if sym == other
                && (b.flags.contains(PropFlags::THISLESS) || self.is_uninstantiated_member(a, sym)))
    }

    /// Same, for two properties that may be copies of a member. A spread copies a member with other modifiers, and the
    /// copy is another symbol.
    pub(super) fn is_same_uninstantiated_member(&mut self, a: &Prop, b: &Prop) -> bool {
        let differing = (a.flags ^ b.flags).difference(PropFlags::OF_INHERITANCE);
        differing.is_empty() && self.have_same_uninstantiated_symbol(a, b)
    }

    /// `a == b` for two property symbols, each with the mapper of the type that has it.
    #[inline]
    pub(super) fn is_same_property_symbol(
        &mut self,
        a: (&Prop, MapperId),
        b: (&Prop, MapperId),
    ) -> bool {
        if a.0.source != b.0.source {
            return false;
        }
        if (a.0.mapper, a.1) == (b.0.mapper, b.1)
            && self.types().separate_key(a.0) == self.types().separate_key(b.0)
        {
            return true;
        }
        if self.have_same_uninstantiated_symbol(a.0, b.0) {
            return true;
        }
        // A type that inherits the property has it from an instantiation of the mapped type, which is the mapped type
        // itself unless the mapper changes a type parameter that it refers to.
        if let PropSource::Mapped(of, ..) = a.0.source
            && a.0.mapper == b.0.mapper
            && self.types().separate_key(a.0) == self.types().separate_key(b.0)
        {
            return self.instantiate(of, a.1) == self.instantiate(of, b.1);
        }
        let (own_a, own_b) = (self.mapper_of_prop(a.0), self.mapper_of_prop(b.0));
        // A type has an inherited property from an instantiation of its base type. Which one that is depends only on
        // what becomes of the base type's type arguments.
        if own_a == own_b && own_a != MapperId::IDENTITY {
            // As in `compose_for_member`.
            if (a.0.flags | b.0.flags).contains(PropFlags::HAS_DEEP_MAPPER) {
                return self.mapping_by_levels(own_a, a.1) == self.mapping_by_levels(own_a, b.1);
            }
            let arguments = self.types().mapping(own_a);
            return (arguments.iter())
                .all(|pair| self.instantiate(pair.1, a.1) == self.instantiate(pair.1, b.1));
        }
        let mapper_a = self.compose_for_member(a.0, own_a, a.1);
        let mapper_b = self.compose_for_member(b.0, own_b, b.1);
        // A mapper stores `H.this -> H.this`, which maps nothing.
        let types = &self.types();
        let changed_pairs = |m| types.mapping(m).iter().filter(|pair| pair.0 != pair.1);
        mapper_a == mapper_b
            || changed_pairs(mapper_a).eq(changed_pairs(mapper_b))
            || self.is_same_inherited_member(a.0, mapper_a, mapper_b)
    }

    /// True if `a` and `b` map a member of a class in the same way. A class that inherits the member and passes it on adds its own
    /// `this`, which is the same type as the `this` of the class that declares the member.
    #[cold]
    #[inline(never)]
    fn is_same_inherited_member(&mut self, member: &Prop, a: MapperId, b: MapperId) -> bool {
        let PropSource::Symbol(sym) = member.source else {
            return false;
        };
        let Some(class) = self.declaring_class_of_symbol(sym) else {
            return false;
        };
        let this = self.this_param(class);
        let types = self.types();
        let this_in = |m| types.map(m, this);
        let Some(to) = this_in(a) else { return false };
        if this_in(b) != Some(to) {
            return false;
        }
        let concerns_member = |pair: &&(TypeId, TypeId)| {
            let is_this_of_subclass = pair.0 != this
                && pair.1 == to
                && matches!(self.data(pair.0), TypeData::ThisParam(_));
            pair.0 != pair.1 && !is_this_of_subclass
        };
        let pairs = |m| types.mapping(m).iter().filter(concerns_member);
        pairs(a).eq(pairs(b))
    }

    /// `propertyRelatedTo`. `of` is `source` and `target`, the two types that own the properties.
    fn property_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        of: (TypeId, TypeId),
        source_prop: &Prop,
        get_type_of_source_property: impl FnOnce(&mut Self) -> TypeId,
        target_prop: &Prop,
        target_mapper: MapperId,
        state: u8,
        skip_optional: bool,
    ) -> Ternary {
        let (source, target) = of;
        let (sf, tf) = (source_prop.flags, target_prop.flags);
        if sf.contains(PropFlags::PRIVATE) || tf.contains(PropFlags::PRIVATE) {
            if Self::value_declaration(source_prop) != Self::value_declaration(target_prop) {
                if REPORT {
                    let name = Arg::Prop(target_prop);
                    if sf.contains(PropFlags::PRIVATE) && tf.contains(PropFlags::PRIVATE) {
                        self.report_error(r, 2442, &[name]);
                    } else {
                        let (private_in, other) = if sf.contains(PropFlags::PRIVATE) {
                            (source, target)
                        } else {
                            (target, source)
                        };
                        let args = [name, Arg::Type(private_in), Arg::Type(other)];
                        self.report_error(r, 2325, &args);
                    }
                }
                return Ternary::FALSE;
            }
        } else if tf.contains(PropFlags::PROTECTED) {
            if !self.is_valid_override_of(source_prop, target_prop) {
                if REPORT {
                    // `getDeclaringClass`
                    let source_type = match self.declaring_class(source_prop) {
                        Some(class) => self.declared_type(class),
                        None => source,
                    };
                    let target_type = match self.declaring_class(target_prop) {
                        Some(class) => self.declared_type(class),
                        None => target,
                    };
                    let types = [source_type, target_type].map(Arg::Type);
                    self.report_error(r, 2443, &[Arg::Prop(target_prop), types[0], types[1]]);
                }
                return Ternary::FALSE;
            }
        } else if sf.contains(PropFlags::PROTECTED) {
            cold_path();
            if REPORT {
                let args = [Arg::Prop(target_prop), Arg::Type(source), Arg::Type(target)];
                self.report_error(r, 2444, &args);
            }
            return Ternary::FALSE;
        }
        // This way, which of `{ readonly a }` and `{ a }` survives in a union doesn't depend on their source order.
        if r.relation == Relation::StrictSubtype
            && sf.contains(PropFlags::READONLY)
            && !tf.contains(PropFlags::READONLY)
        {
            return Ternary::FALSE;
        }
        // `isPropertySymbolTypeRelated`
        let mut expected = self.type_of_prop_as_read(target_prop, target_mapper);
        // `targetIsOptional`: `CheckFlagsPartial`
        if tf.intersects(PropFlags::READ_PARTIAL | PropFlags::WRITE_PARTIAL) {
            cold_path();
            expected = self.optional(expected);
        }
        let related = if self.has_any_flag(expected)
            || expected == TypeId::UNRESOLVED
            || expected == TypeId::UNKNOWN && r.relation != Relation::StrictSubtype
        {
            Ternary::TRUE
        } else {
            let actual = get_type_of_source_property(self);
            self.is_related_to_ex::<REPORT>(r, actual, expected, REC_BOTH, state)
        };
        if !related.holds() {
            if REPORT {
                self.report_error(r, 2326, &[Arg::Prop(target_prop)]);
            }
            return Ternary::FALSE;
        }
        // `SymbolFlagsClassMember`: an export of a module, a namespace or an enum isn't a member.
        if !skip_optional
            && sf.contains(PropFlags::OPTIONAL)
            && !tf.contains(PropFlags::OPTIONAL)
            && !matches!(target_prop.source, PropSource::Symbol(sym) if !self.is_member_symbol(sym))
        {
            if REPORT {
                let args = [Arg::Prop(target_prop), Arg::Type(source), Arg::Type(target)];
                self.report_error(r, 2327, &args);
            }
            return Ternary::FALSE;
        }
        related
    }

    /// `getDeclaringClass`
    pub(super) fn declaring_class(&self, prop: &Prop) -> Option<Sym> {
        match *Self::value_declaration(prop)? {
            PropSource::Symbol(sym) => self.declaring_class_of_symbol(sym),
            _ => None,
        }
    }

    /// Returns the parent of `sym` if it's a class: `s.Parent != nil && s.Parent.Flags&SymbolFlagsClass != 0`. `s.Parent`
    /// isn't merged: an interface that another file adds to a class is no class.
    pub(super) fn declaring_class_of_symbol(&self, sym: Sym) -> Option<Sym> {
        let files = self.files();
        let parent = files.symbol_parent(sym)?;
        (files.flags(parent).contains(SymFlags::CLASS)).then(|| files.canonical(parent))
    }

    /// `isValidOverrideOf`
    pub(super) fn is_valid_override_of(&mut self, source_prop: &Prop, target_prop: &Prop) -> bool {
        if source_prop.source == target_prop.source {
            return true;
        }
        let (mut sources, mut targets) = (Vec::new(), Vec::new());
        for_each_property(source_prop, &mut |p| sources.push(p));
        for_each_property(target_prop, &mut |p| targets.push(p));
        for target in targets {
            if !target.flags.contains(PropFlags::PROTECTED) {
                continue;
            }
            let Some(base_class) = self.declaring_class(target) else {
                return false;
            };
            // `isPropertyInClassDerivedFrom`
            let mut is_derived = false;
            for &source in &sources {
                let Some(source_class) = self.declaring_class(source) else {
                    continue;
                };
                let declared = self.declared_type(source_class);
                if source_class == base_class || self.has_base(declared, base_class) {
                    is_derived = true;
                    break;
                }
            }
            if !is_derived {
                return false;
            }
        }
        true
    }

    /// `propertiesIdenticalTo`
    fn properties_identical_to(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
    ) -> Ternary {
        if !self.is_object_type(source) || !self.is_object_type(target) {
            return Ternary::FALSE;
        }
        let (Some(sm), Some(tm)) = (self.members(source), self.members(target)) else {
            return Ternary::FALSE;
        };
        if sm.shape().props.len() != tm.shape().props.len() {
            return Ternary::FALSE;
        }
        let mut result = Ternary::TRUE;
        for sp in &sm.shape().props {
            let Some(tp) = tm.resolved.prop(sp.name) else {
                return Ternary::FALSE;
            };
            // `compareProperties`
            let same = PropFlags::PRIVATE
                | PropFlags::PROTECTED
                | PropFlags::OPTIONAL
                | PropFlags::READONLY;
            if sp.flags & same != tp.flags & same
                || sp
                    .flags
                    .intersects(PropFlags::PRIVATE | PropFlags::PROTECTED)
                    && Self::value_declaration(sp) != Self::value_declaration(tp)
            {
                return Ternary::FALSE;
            }
            let (st, tt) = (
                self.type_of_prop_as_read(sp, sm.mapper),
                self.type_of_prop_as_read(tp, tm.mapper),
            );
            let related = self.is_related_to(r, st, tt, REC_BOTH);
            if !related.holds() {
                return Ternary::FALSE;
            }
            result &= related;
        }
        result
    }

    // ───────────────────────────── signatures ─────────────────────────────

    /// `SignatureFlagsAbstract`
    pub(super) fn is_abstract_signature(&self, sig: SigId) -> bool {
        match *self.types().sig(sig) {
            // `getDefaultConstructSignatures`, `getSignatureFromDeclaration`: of several class
            // declarations with the same name, the first is used.
            SigData::Construct { class, .. } | SigData::DefaultConstruct { class, .. } => self
                .files()
                .decls_of(class)
                .iter()
                .find_map(|&(file, decl)| match decl {
                    crate::bind::Decl::Class(c) => {
                        Some(self.hir(file)[c].flags.contains(Flags::ABSTRACT))
                    }
                    _ => None,
                })
                .unwrap_or(false),
            SigData::Decl { file, func, .. } => {
                self.hir(file)[func].flags.contains(Flags::ABSTRACT)
            }
            // `someSignature`: a union signature is abstract if the signature of some member is.
            SigData::Synth(SynthSig { of, .. }) => {
                of.iter().any(|&part| self.is_abstract_signature(part))
            }
            // `cloneSignature` preserves the flags.
            SigData::WithReturn { sig, .. } => self.is_abstract_signature(sig),
        }
    }

    /// Returns the `private` or `protected` modifier, or neither, of the constructor declaration of
    /// `sig`. Returns `None` if it has no declaration.
    pub(super) fn constructor_accessibility(&mut self, sig: SigId) -> Option<Flags> {
        let declared = self.declared_sig(sig);
        let (file, func, _) = self.sig_decl(declared)?;
        Some(self.hir(file)[func].flags & (Flags::PRIVATE | Flags::PROTECTED))
    }

    /// `signaturesRelatedTo`
    pub(super) fn signatures_related_to(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        kind: SignatureKind,
    ) -> Ternary {
        let (sd, td) = (self.data(source), self.data(target));
        self.signatures_related_to_among::<false>(r, source, sd, target, td, kind, STATE_NONE, None)
    }

    /// `signaturesRelatedTo`. `sd` and `td` are the `TypeData` of `source` and `target`. `both` is
    /// their `members`, if known.
    fn signatures_related_to_among<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sd: &'p TypeData<'p>,
        target: TypeId,
        td: &'p TypeData<'p>,
        kind: SignatureKind,
        state: u8,
        both: Option<(Members<'p>, Members<'p>)>,
    ) -> Ternary {
        // With respect to signatures, `anyFunctionType` is a subtype of every other function type.
        if r.relation != Relation::Identity {
            if matches!(sd, TypeData::Synth(shape) if Self::is_any_function_shape(shape)) {
                return Ternary::TRUE;
            }
            if matches!(td, TypeData::Synth(shape) if Self::is_any_function_shape(shape)) {
                cold_path();
                return Ternary::FALSE;
            }
        }
        // `getSignaturesOfStructuredType`: a mapped type and a reverse mapped type have no signatures, and their
        // members aren't resolved to find that out.
        let (sm, tm) = match both {
            Some((sm, tm)) => (Some(sm), tm),
            None => {
                let sm = match is_mapped_or_reverse_mapped_kind(sd) {
                    true => None,
                    false => match self.structured_members(source) {
                        Some(sm) => Some(sm),
                        None => return Ternary::FALSE,
                    },
                };
                match self.structured_members(target) {
                    Some(tm) => (sm, tm),
                    None => return Ternary::FALSE,
                }
            }
        };
        let pick = |m: &Members<'p>| -> &'p [SigId] {
            match kind {
                SignatureKind::Construct => m.construct_signatures(),
                SignatureKind::Call => m.call_signatures(),
            }
        };
        let source_len = sm.as_ref().map_or(0, |sm| pick(sm).len());
        if r.relation == Relation::Identity && source_len != pick(&tm).len() {
            cold_path();
            return Ternary::FALSE;
        }
        if pick(&tm).is_empty() {
            return Ternary::TRUE;
        }
        // Anything callable is a `Function`.
        let list =
            |c: &mut Self, ty: TypeId, data: &TypeData, m: &Members<'p>| -> List<'p, SigId> {
                let sigs = pick(m);
                match sigs {
                    _ if sigs.is_empty() || m.mapper == MapperId::IDENTITY => List::Permanent(sigs),
                    // An object type other than a mapped one is its own reduced apparent type.
                    _ if is_object_kind(data) && !is_mapped_kind(data) => c.signatures(ty, kind),
                    [only] => List::One(c.instantiate_sig(*only, m.mapper)),
                    _ => List::from(
                        sigs.iter()
                            .map(|&s| c.instantiate_sig(s, m.mapper))
                            .collect::<Vec<_>>(),
                    ),
                }
            };
        let source_sigs = match &sm {
            Some(sm) => list(self, source, sd, sm),
            None => List::Permanent(&[]),
        };
        let target_sigs = list(self, target, td, &tm);
        if r.relation == Relation::Identity {
            let mut result = Ternary::TRUE;
            for (&s, &t) in source_sigs.iter().zip(&target_sigs) {
                let mut is_related_to = |c: &mut Self, s, t| c.is_related_to(r, s, t, REC_BOTH);
                let related = self.compare_signatures_identical(
                    s,
                    t,
                    PartialMatch::No,
                    IgnoreThisTypes::No,
                    IgnoreReturnTypes::No,
                    &mut is_related_to,
                );
                if !related.holds() {
                    return Ternary::FALSE;
                }
                result &= related;
            }
            return result;
        }
        if kind == SignatureKind::Construct && !source_sigs.is_empty() {
            // Otherwise an abstract class could be instantiated.
            if self.is_abstract_signature(source_sigs[0])
                && !self.is_abstract_signature(target_sigs[0])
            {
                if REPORT {
                    self.report_error(r, 2517, &[]);
                }
                return Ternary::FALSE;
            }
            // `constructorVisibilitiesAreCompatible`
            if let (Some(s), Some(t)) = (
                self.constructor_accessibility(source_sigs[0]),
                self.constructor_accessibility(target_sigs[0]),
            ) && !are_accessibilities_compatible(s, t)
            {
                if REPORT {
                    let args = [s, t].map(|flags| Arg::Bytes(visibility_to_string(flags)));
                    self.report_error(r, 2672, &args);
                }
                return Ternary::FALSE;
            }
        }
        let mut result = Ternary::TRUE;
        // `ObjectFlagsInstantiated`: not the declared type.
        let is_instantiated =
            |c: &Self, mapper: MapperId| c.types().mapping(mapper).iter().any(|p| p.0 != p.1);
        let same_origin = match (sd, td) {
            (
                TypeData::Anon {
                    origin: a,
                    mapper: s,
                },
                TypeData::Anon {
                    origin: b,
                    mapper: t,
                },
            ) => a == b && is_instantiated(self, *s) && is_instantiated(self, *t),
            (
                TypeData::Fns {
                    decls: a,
                    mapper: s,
                },
                TypeData::Fns {
                    decls: b,
                    mapper: t,
                },
            ) => a == b && is_instantiated(self, *s) && is_instantiated(self, *t),
            (TypeData::Ref { target: a, .. }, TypeData::Ref { target: b, .. }) => a == b,
            (TypeData::Synth(_), _) | (_, TypeData::Synth(_)) => {
                let a = self.declaration_of_instantiated_function(sd);
                a.is_some() && a == self.declaration_of_instantiated_function(td)
            }
            _ => false,
        };
        if same_origin && source_sigs.len() == target_sigs.len() {
            // Instantiations of the same type are compared signature by signature. Their type parameters are the same.
            for (&s, &t) in source_sigs.iter().zip(&target_sigs) {
                let related = self.signature_related_to::<REPORT>(r, s, t, true, kind, state);
                if !related.holds() {
                    return Ternary::FALSE;
                }
                result &= related;
            }
        } else if source_sigs.len() == 1 && target_sigs.len() == 1 {
            // A generic source is instantiated in the context of the target. With more signatures
            // that would cost too much.
            result = self.signature_related_to::<REPORT>(
                r,
                source_sigs[0],
                target_sigs[0],
                r.relation == Relation::Comparable,
                kind,
                state,
            );
        } else {
            'targets: for &t in &target_sigs {
                let saved = REPORT.then(|| r.get_error_state());
                // Only the first failure is elaborated.
                let mut should_elaborate = REPORT;
                for &s in &source_sigs {
                    let related = if REPORT && should_elaborate {
                        self.signature_related_to::<true>(r, s, t, true, kind, state)
                    } else {
                        self.signature_related_to::<false>(r, s, t, true, kind, state)
                    };
                    if related.holds() {
                        result &= related;
                        if let Some(saved) = &saved {
                            r.restore_error_state(saved);
                        }
                        continue 'targets;
                    }
                    should_elaborate = false;
                }
                if REPORT && should_elaborate {
                    let printed = self.printed_source(source);
                    self.report_error(r, 2658, &[Arg::Type(printed), Arg::Sig(t)]);
                }
                return Ternary::FALSE;
            }
        }
        result
    }

    /// `signatureRelatedTo`. `kind` selects the `incompatibleReporter` passed to it.
    fn signature_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: SigId,
        target: SigId,
        erase: bool,
        kind: SignatureKind,
        state: u8,
    ) -> Ternary {
        let check_mode = match r.relation {
            Relation::Subtype => STRICT_TOP_SIGNATURE,
            Relation::StrictSubtype => STRICT_TOP_SIGNATURE | STRICT_ARITY,
            _ => 0,
        };
        let check_mode = if REPORT && kind == SignatureKind::Construct {
            check_mode | CONSTRUCT_SIGNATURE
        } else {
            check_mode
        };
        let (actual, expected) = (source, target);
        let (source, target) = if erase {
            (self.erased_sig(source), self.erased_sig(target))
        } else {
            (source, target)
        };
        self.compare_signatures_related::<REPORT>(
            r,
            source,
            target,
            (actual, expected),
            check_mode,
            state,
        )
    }

    /// `getErasedSignature`: `sig` with each of its own type parameters replaced by `any`.
    pub fn erased_sig(&mut self, sig: SigId) -> SigId {
        self.derived_sig(sig, DerivedSig::Erased, |c| {
            let params = c.sig_type_params(sig);
            if params.is_empty() {
                return sig;
            }
            let anys: SmallVec<[TypeId; 8]> = SmallVec::from_elem(TypeId::ANY, params.len());
            c.with_own_type_params(sig, &params, &anys)
        })
    }

    /// `erasedSignatureCache`, `baseSignatureCache`. Returns what `derive` makes of `sig`.
    pub(super) fn derived_sig(
        &mut self,
        sig: SigId,
        which: DerivedSig,
        derive: impl FnOnce(&mut Self) -> SigId,
    ) -> SigId {
        if let Some(cached_value) = self.recent_derived_sigs.get(sig.0, which as u32) {
            return SigId(cached_value);
        }
        let mark = self.non_cacheable_mark();
        let derived = derive(self);
        if derived != sig && self.non_cacheable_mark() == mark {
            (self.recent_derived_sigs).put(sig.0, which as u32, derived.0);
        }
        derived
    }

    /// Returns `sig` with its own type parameters `params` replaced by `values`, and nothing else.
    /// The type arguments already substituted for its outer type parameters may mention the same
    /// declarations (`then` of the return type of `then`), but they refer to other instances.
    pub(super) fn with_own_type_params(
        &mut self,
        sig: SigId,
        params: &[TypeId],
        values: &[TypeId],
    ) -> SigId {
        let extended = |c: &mut Self, own: MapperId| {
            let mut pairs: SmallVec<[(TypeId, TypeId); 8]> =
                SmallVec::from_slice(c.types().mapping(own));
            for (&param, &value) in params.iter().zip(values) {
                // In an instantiation it's a clone, represented by the declared one (`cloneTypeParameter`).
                // A mapper has one pair per parameter, so the order of the pairs doesn't matter.
                let declared = match *c.data(param) {
                    TypeData::TypeParam(file, tp, outer_mapper)
                        if outer_mapper != MapperId::IDENTITY =>
                    {
                        let declared = c.type_param(file, tp);
                        pairs.iter().position(|pair| *pair == (declared, param))
                    }
                    _ => None,
                };
                match declared {
                    Some(i) => pairs[i].1 = value,
                    None => pairs.push((param, value)),
                }
            }
            c.types().mapper_of(&pairs)
        };
        let data = match *self.types().sig(sig) {
            SigData::Decl { file, func, mapper } => SigData::Decl {
                file,
                func,
                mapper: extended(self, mapper),
            },
            SigData::Construct {
                class,
                file,
                func,
                mapper,
            } => SigData::Construct {
                class,
                file,
                func,
                mapper: extended(self, mapper),
            },
            // `cloneSignature`: the same signature, with its return type carried over.
            SigData::WithReturn { sig: inner, ret } => {
                let inner = self.with_own_type_params(inner, params, values);
                let mapper = self.mapper_from(params, values);
                SigData::WithReturn {
                    sig: inner,
                    ret: self.instantiate(ret, mapper),
                }
            }
            _ => {
                let mapper = self.mapper_from(params, values);
                return self.instantiate_sig(sig, mapper);
            }
        };
        self.types().intern_sig(data)
    }

    /// `isTopSignature`: `(...args: any[]) => any` and `(...args: never) => unknown`, the
    /// signatures that every function matches.
    pub(super) fn is_top_signature(&mut self, sig: SigId) -> bool {
        if !self.sig_type_params(sig).is_empty()
            || self.sig_this_type(sig).is_some_and(|t| !self.is_any(t))
        {
            return false;
        }
        let params = self.sig_params(sig);
        let [only] = &params[..] else { return false };
        if !only.is_rest() {
            return false;
        }
        let rest = self.array_element(only.ty).unwrap_or(only.ty);
        if !self.has_any_flag(rest) && !rest.is_never() {
            return false;
        }
        let ret = self.sig_return(sig);
        self.has_any_flag(ret) || ret == TypeId::UNKNOWN
    }

    /// `getCanonicalSignature`
    fn canonical_sig(&mut self, sig: SigId) -> SigId {
        let params = self.sig_type_params(sig);
        if params.is_empty() {
            return sig;
        }
        let mut type_arguments: SmallVec<[TypeId; 8]> = SmallVec::from_slice(&params);
        for argument in &mut type_arguments {
            if let TypeData::TypeParam(file, tp, outer_mapper) = *self.data(*argument)
                && outer_mapper != MapperId::IDENTITY
            {
                let declared = self.type_param(file, tp);
                if self.constraint_of_type_param(declared).is_none() {
                    *argument = declared;
                }
            }
        }
        self.with_own_type_params(sig, &params, &type_arguments)
    }

    /// `isInstantiatedGenericParameter`. `target` caches `Signature.target` of `sig` once it's known.
    fn is_instantiated_generic_parameter(
        &mut self,
        target: &mut Option<Option<SigId>>,
        sig: SigId,
        index: usize,
    ) -> bool {
        let Some(target) = *target.get_or_insert_with(|| self.sig_target(sig)) else {
            return false;
        };
        let params = self.sig_params(target);
        self.param_type_at(&params, index)
            .is_some_and(|ty| self.is_generic(ty))
    }

    /// `Signature.target`: the signature that `sig` was instantiated from, one step back. A
    /// signature is stored as a declaration with a single mapper. Type arguments for its own type
    /// parameters are the last step, because `getErasedSignature`, `getCanonicalSignature` and
    /// `getSignatureInstantiation` apply them to a signature that already has its outer mapping.
    fn sig_target(&mut self, sig: SigId) -> Option<SigId> {
        match *self.types().sig(sig) {
            // `cloneSignature` preserves the target.
            SigData::WithReturn { sig: inner, .. } => self.sig_target(inner),
            SigData::Synth(SynthSig { of, .. }) => match of[..] {
                [only] => self.sig_target(only),
                // `createUnionSignature`, `combineUnionOrIntersectionMemberSignatures`
                _ => None,
            },
            SigData::Decl { file, func, mapper } => {
                let declared = self.sig_of_fn(file, func);
                let own = self.hir(file)[func].type_params;
                if own
                    .iter()
                    .all(|tp| self.open_type_param(file, func, tp, mapper).is_some())
                {
                    return (declared != sig).then_some(declared);
                }
                let outer = (self.types().mapping(mapper).iter().copied())
                    .filter(|pair| !self.is_declared_among(pair.0, file, own))
                    .collect();
                let outer = self.types().mapper(outer);
                Some(self.instantiate_sig(declared, outer))
            }
            SigData::Construct {
                class,
                file,
                func,
                mapper,
            } => match self.without_type_arguments_of_class(class, mapper) {
                Some(mapper) => Some(self.types().intern_sig(SigData::Construct {
                    class,
                    file,
                    func,
                    mapper,
                })),
                None => {
                    let declared = self.sig_of_fn(file, func);
                    (declared != sig).then_some(declared)
                }
            },
            SigData::DefaultConstruct {
                class,
                base,
                mapper,
            } => {
                let mapper = match self.without_type_arguments_of_class(class, mapper) {
                    Some(mapper) => mapper,
                    None if self.is_instantiating(mapper) => {
                        let declared = (self.types().mapping(mapper).iter())
                            .map(|pair| (pair.0, pair.0))
                            .collect();
                        self.types().mapper(declared)
                    }
                    // `getDefaultConstructSignatures`: an instantiation of a generic signature of
                    // the base constructor type, a clone of any other.
                    None => return self.sig_target(base?),
                };
                Some(self.types().intern_sig(SigData::DefaultConstruct {
                    class,
                    base,
                    mapper,
                }))
            }
        }
    }

    /// Returns the mapper of a construct signature of `class` before its type parameters, which are those of
    /// the class, got the type arguments that `mapper` has for them. Returns `None` if `mapper` has none.
    pub(super) fn without_type_arguments_of_class(
        &self,
        class: Sym,
        mapper: MapperId,
    ) -> Option<MapperId> {
        let own = self.local_type_params_of_symbol(class);
        let mapping = self.types().mapping(mapper);
        if !mapping.iter().any(|pair| own.contains(&pair.0)) {
            return None;
        }
        let outer = (mapping.iter().copied())
            .filter(|pair| !own.contains(&pair.0))
            .collect();
        Some(self.types().mapper(outer))
    }

    /// `elementInfos` of the tuple type of the rest parameter, if it has one.
    fn rest_tuple(&self, params: &[SigParam]) -> Option<&'p [ElemFlags]> {
        let last = params.last().filter(|p| p.is_rest())?;
        cold_path();
        match self.data(last.ty) {
            TypeData::Tuple { flags, .. } => Some(flags),
            _ => None,
        }
    }

    /// True if the type of the last of `params` is the error of a cycle for a request after the one that found its type in
    /// `params`.
    #[inline(never)]
    fn is_rest_parameter_circular(&self, params: &[SigParam]) -> bool {
        (params.last().and_then(|rest| rest.declaration))
            .is_some_and(|(file, p)| self.is_circular_parameter(file, self.hir(file)[p].pat))
    }

    /// `TupleType.minLength`
    pub(super) fn min_length(flags: &[ElemFlags]) -> usize {
        let is_required = |f: &&ElemFlags| f.intersects(ElemFlags::REQUIRED | ElemFlags::VARIADIC);
        flags.iter().filter(is_required).count()
    }

    pub(super) fn fixed_length(flags: &[ElemFlags]) -> usize {
        flags
            .iter()
            .position(|f| f.intersects(ElemFlags::REST | ElemFlags::VARIADIC))
            .unwrap_or(flags.len())
    }

    /// `getParameterCount`: a rest parameter counts as one, and a rest parameter of tuple type
    /// counts as its number of elements.
    pub(super) fn parameter_count(&self, params: &[SigParam]) -> usize {
        match self.rest_tuple(params) {
            Some(flags) => {
                let fixed = Self::fixed_length(flags);
                params.len() + fixed - usize::from(fixed == flags.len())
            }
            None => params.len(),
        }
    }

    /// `hasEffectiveRestParameter`
    pub(super) fn has_effective_rest_parameter(&self, params: &[SigParam]) -> bool {
        match params.last() {
            Some(last) if last.is_rest() => self.rest_tuple(params).is_none_or(|flags| {
                Self::fixed_length(flags) != flags.len() || self.is_rest_parameter_circular(params)
            }),
            _ => false,
        }
    }

    /// `getMinArgumentCount`
    pub(super) fn min_argument_count(&mut self, params: &[SigParam]) -> usize {
        self.min_argument_count_for(None, params)
    }

    /// `sig_params` of a signature that's compared. `getParameterCount` and `getMinArgumentCount` resolve the type of a
    /// rest parameter, so a cycle through it is found here.
    pub(super) fn sig_params_for_comparison(&mut self, sig: SigId) -> List<'p, SigParam> {
        let mut params = self.sig_params_early(sig);
        if matches!(params, List::Own(_)) && params.last().is_some_and(|last| last.is_rest()) {
            let last = params.len() - 1;
            self.request_compared_parameters(sig, &mut params, last..last + 1);
        }
        params
    }

    /// `getMinArgumentCount` of a signature that's compared. `params` is `sig_params_for_comparison(sig)`. `getTypeAtPosition`
    /// is called for the last required parameter, and for the one before it if that accepts `void`, and so on. So a cycle
    /// through the type of one of them is found here.
    pub(super) fn min_argument_count_for_comparison(
        &mut self,
        sig: SigId,
        params: &mut List<'p, SigParam>,
    ) -> usize {
        if let Some(known) = self.known_min_argument_count(sig) {
            return known;
        }
        let mut least = self.min_argument_count_for(Some(sig), params);
        if matches!(params, List::Own(_)) {
            let mut required = Self::min_args(params);
            while required > 0 && least <= required {
                self.request_compared_parameters(sig, params, required - 1..required);
                least = self.min_argument_count(params);
                if least == required {
                    break;
                }
                required -= 1;
            }
        }
        least
    }

    /// `getMinArgumentCount`. If `sig` is given, `params` is its list from `sig_params_with_first`.
    pub(super) fn min_argument_count_for(
        &mut self,
        sig: Option<SigId>,
        params: &[SigParam],
    ) -> usize {
        if let Some(known) = sig.and_then(|sig| self.known_min_argument_count(sig)) {
            return known;
        }
        let mut count = None;
        let mut is_requested = false;
        if let Some(rest) = params.last().filter(|p| p.is_rest()) {
            self.get_type_of_parameter(rest);
        }
        let mut rest_tuple = self.rest_tuple(params);
        if rest_tuple.is_some() && self.is_rest_parameter_circular(params) {
            rest_tuple = None;
            is_requested = true;
        }
        if let Some(flags) = rest_tuple {
            let required = flags
                .iter()
                .position(|f| !f.contains(ElemFlags::REQUIRED))
                .unwrap_or_else(|| Self::fixed_length(flags));
            if required > 0 {
                count = Some(params.len() - 1 + required);
            }
        }
        let mut count = count.unwrap_or_else(|| Self::min_args(params));
        let is_open = |param: &&SigParam| param.ty == TypeId::UNRESOLVED && !param.is_rest();
        // Trailing parameters that accept `void` are optional.
        while count > 0 {
            let mut ty = self.param_type_at(params, count - 1);
            if ty == Some(TypeId::UNRESOLVED)
                && let Some(sig) = sig
                && let Some(param) = params.get(count - 1).filter(is_open)
            {
                cold_path();
                is_requested |=
                    (param.declaration).is_some_and(|(file, p)| self.hir(file)[p].ty.is_none());
                ty = self.param_type_asked_at(sig, params, count - 1);
            }
            let ty = ty.unwrap_or(TypeId::ANY);
            if !self.is_some_type_of_kind(ty, tf::VOID) {
                break;
            }
            count -= 1;
        }
        if is_requested
            && let Some(sig) = sig
            && let Some(outermost) = self.frames.first()
        {
            (self.min_argument_counts).insert(sig, (outermost.serial, count));
        }
        count
    }

    /// `signature.resolvedMinArgumentCount`, if a query in progress has assigned it.
    #[inline]
    pub(super) fn known_min_argument_count(&self, sig: SigId) -> Option<usize> {
        if self.min_argument_counts.is_empty() {
            return None;
        }
        let &(serial, count) = self.min_argument_counts.get(&sig)?;
        let outermost = self.frames.first()?;
        (outermost.serial == serial).then_some(count)
    }

    /// `getEffectiveRestType`
    #[inline(always)]
    pub(super) fn effective_rest_type(&mut self, params: &[SigParam]) -> Option<TypeId> {
        let last = params.last().filter(|p| p.is_rest())?;
        cold_path();
        self.effective_type_of_rest_parameter(last)
    }

    fn effective_type_of_rest_parameter(&mut self, last: &SigParam) -> Option<TypeId> {
        let rest = self.get_type_of_parameter(last);
        match self.data(rest) {
            TypeData::Tuple { flags, .. } => {
                let elems = self.type_arguments(rest);
                let fixed = Self::fixed_length(flags);
                (fixed != flags.len()).then(|| self.slice_tuple(elems, flags, fixed, 0))
            }
            _ if self.is_any(rest) => Some(self.array_of(TypeId::ANY)),
            _ => Some(rest),
        }
    }

    /// `getNonArrayRestType`
    pub(super) fn non_array_rest_type(&mut self, params: &[SigParam]) -> Option<TypeId> {
        self.effective_rest_type(params)
            .filter(|&rest| !self.is_array(rest) && !self.is_any(rest))
    }

    /// `getRestOrAnyTypeAtPosition`
    pub(super) fn rest_or_any_type_at_position(
        &mut self,
        params: &[SigParam],
        pos: usize,
    ) -> TypeId {
        let rest = self.rest_type_at_position(params, pos, false);
        match self.array_element(rest) {
            Some(element) if self.is_any(element) => TypeId::ANY,
            _ => rest,
        }
    }

    /// `compareTypes` of `compareSignaturesRelated`: `isRelatedToEx` of `r`, as `signatureRelatedTo`
    /// passes it, or `compareTypesAssignable`.
    #[inline]
    fn compare_types_related<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        if r.compares_types_assignable {
            return Ternary::of(self.is_assignable(source, target));
        }
        self.is_related_to_ex::<REPORT>(r, source, target, REC_BOTH, state)
    }

    /// The start of `compareSignaturesRelated`, up to the check of the arity: `Some` when it decides.
    fn compare_identical_or_top_signatures(
        &mut self,
        source: SigId,
        target: SigId,
        check_mode: u8,
    ) -> Option<Ternary> {
        if source == target {
            return Some(Ternary::TRUE);
        }
        // tsgo creates the type of the target's rest parameter, and then the source's parameter types before the target's.
        if self.knows_order_of_creation()
            && !matches!(&self.sig_params_with_first(target, 0)[..], [only] if only.is_rest())
        {
            self.sig_params_early(source);
        }
        let strict_top = check_mode & STRICT_TOP_SIGNATURE != 0;
        let (source_is_top, target_is_top) = (
            strict_top && self.is_top_signature(source),
            self.is_top_signature(target),
        );
        if !source_is_top && target_is_top {
            return Some(Ternary::TRUE);
        }
        if source_is_top && !target_is_top {
            return Some(Ternary::FALSE);
        }
        None
    }

    /// `compareSignaturesRelated`. `as_passed` is the two signatures before type parameter erasure.
    pub(super) fn compare_signatures_related<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: SigId,
        target: SigId,
        as_passed: (SigId, SigId),
        check_mode: u8,
        state: u8,
    ) -> Ternary {
        if let Some(result) = self.compare_identical_or_top_signatures(source, target, check_mode) {
            return result;
        }
        let (mut source, mut target) = (source, target);
        let mut tp = self.sig_params_for_comparison(target);
        let target_count = self.parameter_count(&tp);
        let mut sp = self.sig_params_for_comparison(source);
        let source_has_more_parameters = !self.has_effective_rest_parameter(&tp)
            && if check_mode & STRICT_ARITY != 0 {
                self.has_effective_rest_parameter(&sp) || self.parameter_count(&sp) > target_count
            } else {
                self.min_argument_count_for_comparison(source, &mut sp) > target_count
            };
        if source_has_more_parameters {
            if REPORT && check_mode & STRICT_ARITY == 0 {
                let least = self.min_argument_count(&sp);
                self.report_error(r, 2849, &[Arg::Number(least), Arg::Number(target_count)]);
            }
            return Ternary::FALSE;
        }
        // `instantiateSignatureEx`: `result.target = sig`
        let mut signature_targets = (
            (source != as_passed.0).then_some(Some(as_passed.0)),
            (target != as_passed.1).then_some(Some(as_passed.1)),
        );
        let source_type_params = self.sig_type_params(source);
        if !source_type_params.is_empty()
            && (source_type_params != self.sig_type_params(target)
                || self.function_with_type_parameters_cloned_for_it(source)
                    != self.function_with_type_parameters_cloned_for_it(target))
        {
            let canonical = self.canonical_sig(target);
            if canonical != target {
                signature_targets.1 = Some(Some(target));
                target = canonical;
                tp = self.sig_params_early(target);
            }
            signature_targets.0 = Some(Some(source));
            source = self.instantiate_sig_in_context(source, target, true, &mut |c, s, t| {
                c.compare_types_related::<false>(r, s, t, state) != Ternary::FALSE
            });
            sp = self.sig_params_early(source);
        }
        let source_count = self.parameter_count(&sp);
        let (source_rest, target_rest) =
            (self.non_array_rest_type(&sp), self.non_array_rest_type(&tp));
        if let Some(rest) = source_rest.or(target_rest) {
            self.report_unreliable(rest);
        }
        // Method parameters are compared bivariantly, all other parameters contravariantly.
        let declared = self.declared_sig(target);
        let is_method = match self.sig_decl(declared) {
            Some((file, func, _)) => matches!(
                self.hir(file)[func].kind,
                FnKind::Method | FnKind::Constructor
            ),
            None => false,
        };
        let strict_variance = check_mode & CALLBACK == 0
            && !is_method
            && self.is_under_strict_function_types(source)
            && self.is_under_strict_function_types(target);
        let mut result = Ternary::TRUE;
        if let Some(source_this) = self.sig_this_type(source)
            && source_this != TypeId::VOID
            && let Some(target_this) = self.sig_this_type(target)
        {
            let mut related = if strict_variance {
                Ternary::FALSE
            } else {
                self.compare_types_related::<false>(r, source_this, target_this, state)
            };
            if !related.holds() {
                related = self.compare_types_related::<REPORT>(r, target_this, source_this, state);
            }
            if !related.holds() {
                if REPORT {
                    self.report_error(r, 2685, &[]);
                }
                return Ternary::FALSE;
            }
            result &= related;
        }
        let has_rest = source_rest.is_some() || target_rest.is_some();
        let param_count = if has_rest {
            source_count.min(target_count)
        } else {
            source_count.max(target_count)
        };
        let rest_index = if has_rest {
            param_count.checked_sub(1)
        } else {
            None
        };
        let is_open = [&sp, &tp].map(|params| matches!(params, List::Own(_)));
        for i in 0..param_count {
            // `tryGetTypeAtPosition`: a cycle through the type of a parameter is found here, unless the parameters
            // before it aren't related.
            let end = if Some(i) == rest_index {
                usize::MAX
            } else {
                i + 1
            };
            if is_open[0] {
                self.request_compared_parameters(source, &mut sp, i..end);
            }
            if is_open[1] {
                self.request_compared_parameters(target, &mut tp, i..end);
            }
            let (source_type, target_type) = if Some(i) == rest_index {
                (
                    Some(self.rest_or_any_type_at_position(&sp, i)),
                    Some(self.rest_or_any_type_at_position(&tp, i)),
                )
            } else {
                (self.param_type_at(&sp, i), self.param_type_at(&tp, i))
            };
            let (Some(source_type), Some(target_type)) = (source_type, target_type) else {
                continue;
            };
            if source_type == target_type && check_mode & STRICT_ARITY == 0 {
                continue;
            }
            // Parameters are compared bivariantly, so that `Foo<T>` is at least covariant in `T` no
            // matter how it uses it. Two callback parameters are compared signature to signature in
            // the reverse direction, because the parameters of a callback are outputs, like a
            // return value. That keeps `Promise<T>` covariant and not bivariant.
            let (mut source_sig, mut target_sig) = (None, None);
            if check_mode & CALLBACK == 0 {
                if !self.is_instantiated_generic_parameter(&mut signature_targets.0, source, i) {
                    let non_nullable = self.non_nullable(source_type);
                    source_sig = self.single_call_signature(non_nullable);
                }
                if !self.is_instantiated_generic_parameter(&mut signature_targets.1, target, i) {
                    let non_nullable = self.non_nullable(target_type);
                    target_sig = self.single_call_signature(non_nullable);
                }
            }
            // `TypeFactsIsUndefinedOrNull` of a function type, or a union of one with others that
            // `GetNonNullableType` removes.
            let nullish = |c: &Self, ty: TypeId| {
                (
                    c.is_some_type_of_kind(ty, tf::UNDEFINED),
                    c.is_some_type_of_kind(ty, tf::NULL),
                )
            };
            let callbacks = source_sig
                .zip(target_sig)
                .filter(|&(source_sig, target_sig)| {
                    self.sig_predicate(source_sig).is_none()
                        && self.sig_predicate(target_sig).is_none()
                        && nullish(self, source_type) == nullish(self, target_type)
                });
            let mut related = match callbacks {
                Some((source_sig, target_sig)) => {
                    let mode = check_mode & STRICT_ARITY
                        | if strict_variance {
                            STRICT_CALLBACK
                        } else {
                            BIVARIANT_CALLBACK
                        };
                    self.compare_signatures_related::<REPORT>(
                        r,
                        target_sig,
                        source_sig,
                        (target_sig, source_sig),
                        mode,
                        state,
                    )
                }
                None => {
                    let mut related = if check_mode & CALLBACK == 0 && !strict_variance {
                        self.compare_types_related::<false>(r, source_type, target_type, state)
                    } else {
                        Ternary::FALSE
                    };
                    if !related.holds() {
                        related = self.compare_types_related::<REPORT>(
                            r,
                            target_type,
                            source_type,
                            state,
                        );
                    }
                    related
                }
            };
            // `(x: number | undefined) => void` is a subtype of `(x?: number | undefined) => void`,
            // and not the other way around.
            if related.holds()
                && check_mode & STRICT_ARITY != 0
                && i >= self.min_argument_count(&sp)
                && i < self.min_argument_count(&tp)
                && self
                    .compare_types_related::<false>(r, source_type, target_type, state)
                    .holds()
            {
                related = Ternary::FALSE;
            }
            if !related.holds() {
                if REPORT {
                    let names = [
                        Arg::Atom(self.labeled_parameter_name_at_position(source, &sp, i)),
                        Arg::Atom(self.labeled_parameter_name_at_position(target, &tp, i)),
                    ];
                    self.report_error(r, 2328, &names);
                }
                return Ternary::FALSE;
            }
            result &= related;
        }
        if check_mode & IGNORE_RETURN_TYPES != 0 {
            return result;
        }
        let target_return = self.return_type_to_compare(r, target);
        if target_return == TypeId::VOID || target_return == TypeId::ANY {
            return result;
        }
        let source_return = self.return_type_to_compare(r, source);
        if let Some(expected) = self.sig_predicate(target) {
            match self.sig_predicate(source) {
                Some(actual) => {
                    result &= self
                        .compare_type_predicate_related_to::<REPORT>(r, &actual, &expected, state);
                }
                // Only a type predicate is related to a target that has a type predicate.
                None if !expected.asserts => {
                    if REPORT {
                        self.report_error(r, 1224, &[Arg::Sig(source)]);
                    }
                    return Ternary::FALSE;
                }
                None => {}
            }
        } else {
            // The return types of callbacks are compared bivariantly too, or
            // `interface Foo<T> { add(cb: () => T): void }` wouldn't be covariant in `T`.
            let mut related = if check_mode & BIVARIANT_CALLBACK != 0 {
                self.compare_types_related::<false>(r, target_return, source_return, state)
            } else {
                Ternary::FALSE
            };
            if !related.holds() {
                related =
                    self.compare_types_related::<REPORT>(r, source_return, target_return, state);
            }
            result &= related;
            // `incompatibleErrorReporter`
            if REPORT && !result.holds() {
                let construct = check_mode & CONSTRUCT_SIGNATURE != 0;
                let marker = match (sp.is_empty() && tp.is_empty(), construct) {
                    (true, true) => 2205,
                    (true, false) => 2204,
                    (false, true) => 2203,
                    (false, false) => 2202,
                };
                self.report_error(r, marker, &[]);
            }
        }
        result
    }

    /// `compareTypePredicateRelatedTo`
    fn compare_type_predicate_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        actual: &super::decl::Predicate,
        expected: &super::decl::Predicate,
        state: u8,
    ) -> Ternary {
        let mut related = Ternary::FALSE;
        if (actual.asserts, actual.param.is_none()) != (expected.asserts, expected.param.is_none())
        {
            if REPORT {
                self.report_error(r, 2518, &[]);
            }
        } else if actual.param != expected.param {
            if REPORT {
                let names = [Arg::Atom(actual.name), Arg::Atom(expected.name)];
                self.report_error(r, 1227, &names);
            }
        } else {
            related = match (actual.ty, expected.ty) {
                (a, b) if a == b => Ternary::TRUE,
                (Some(a), Some(b)) => self.compare_types_related::<REPORT>(r, a, b, state),
                _ => Ternary::FALSE,
            };
        }
        if REPORT && !related.holds() {
            let actual = self.type_predicate_text(actual);
            let expected = self.type_predicate_text(expected);
            self.report_error(r, 1226, &[Arg::Bytes(&actual), Arg::Bytes(&expected)]);
        }
        related
    }

    // ───────────────────────────── index signatures ─────────────────────────────

    /// `indexSignaturesRelatedTo`
    pub(super) fn index_signatures_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        state: u8,
    ) -> Ternary {
        self.index_signatures_related_to_among::<REPORT>(r, source, target, false, state, None)
    }

    /// `indexSignaturesRelatedTo`. `both` is the `members` of `source` and `target`, if known.
    fn index_signatures_related_to_among<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        target: TypeId,
        source_is_primitive: bool,
        state: u8,
        both: Option<(Members<'p>, Members<'p>)>,
    ) -> Ternary {
        let tm = match both {
            Some((_, tm)) => tm,
            None => match self.structured_members(target) {
                Some(tm) => tm,
                None => return Ternary::FALSE,
            },
        };
        if r.relation == Relation::Identity {
            // `indexSignaturesIdenticalTo`
            let Some(sm) = self.structured_members(source) else {
                return Ternary::FALSE;
            };
            if sm.index_infos().len() != tm.index_infos().len() {
                return Ternary::FALSE;
            }
            for info in tm.index_infos() {
                let Some(other) = sm.index_infos().iter().find(|i| i.key == info.key) else {
                    return Ternary::FALSE;
                };
                let (s, t) = (
                    self.instantiate(other.value, sm.mapper),
                    self.instantiate(info.value, tm.mapper),
                );
                if other.readonly != info.readonly || !self.is_related_to(r, s, t, REC_BOTH).holds()
                {
                    return Ternary::FALSE;
                }
            }
            return Ternary::TRUE;
        }
        if tm.index_infos().is_empty() {
            return Ternary::TRUE;
        }
        let target_has_string_index = tm.index_infos().iter().any(|i| i.key == TypeId::STRING);
        let mut result = Ternary::TRUE;
        for info in tm.index_infos() {
            let expected = self.instantiate(info.value, tm.mapper);
            let related = if r.relation != Relation::StrictSubtype
                && !source_is_primitive
                && target_has_string_index
                && self.is_any(expected)
            {
                Ternary::TRUE
            } else if target_has_string_index && self.is_generic_mapped_type(source) {
                let template = self.mapped_template(source);
                self.is_related_to_ex::<REPORT>(r, template, expected, REC_BOTH, STATE_NONE)
            } else {
                self.type_related_to_index_info::<REPORT>(r, source, info.key, expected, state)
            };
            if !related.holds() {
                return Ternary::FALSE;
            }
            result &= related;
        }
        result
    }

    /// `typeRelatedToIndexInfo`
    fn type_related_to_index_info<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        key: TypeId,
        expected: TypeId,
        state: u8,
    ) -> Ternary {
        let Some(sm) = self.members(source) else {
            return Ternary::FALSE;
        };
        let indexed = self.structured(sm);
        if let Some(info) = self.applicable_index_info(&indexed, key) {
            let (source, target) = ((info.key, info.value), (key, expected));
            return self.index_info_related_to::<REPORT>(r, source, target, state);
        }
        // A constituent of an intersection never gets an implicit index signature from its
        // properties. Under the strict subtype relation only a fresh object literal does, so that
        // `{ [x: string]: X }` is a strict subtype of `{}` and not also the reverse.
        if state & STATE_SOURCE == 0
            && (r.relation != Relation::StrictSubtype
                || state & STATE_REGULAR == 0 && self.is_fresh_object_literal_type(source))
        {
            let apparent_source = self.apparent_type_of_intersection(source);
            if self.is_object_type_with_inferable_index(apparent_source) {
                return self
                    .members_related_to_index_info::<REPORT>(r, source, &sm, key, expected, state);
            }
        }
        if REPORT {
            let printed = self.printed_source(source);
            self.report_error(r, 2329, &[Arg::Type(key), Arg::Type(printed)]);
        }
        Ternary::FALSE
    }

    /// `indexInfoRelatedTo`. Each index signature is its key type and its value type.
    fn index_info_related_to<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: (TypeId, TypeId),
        target: (TypeId, TypeId),
        state: u8,
    ) -> Ternary {
        // `getRegularTypeOfObjectLiteral` leaves the index signatures unchanged.
        let state = state & !STATE_REGULAR;
        let related = self.is_related_to_ex::<REPORT>(r, source.1, target.1, REC_BOTH, state);
        if REPORT && !related.holds() {
            if source.0 == target.0 {
                self.report_error(r, 2634, &[Arg::Type(source.0)]);
            } else {
                self.report_error(r, 2330, &[Arg::Type(source.0), Arg::Type(target.0)]);
            }
        }
        related
    }

    /// `getApparentTypeOfIntersectionType`: the intersection of the apparent types of the members of
    /// `intersection`. `apparent_type` returns an intersection unchanged if its members are all their own
    /// apparent types. `getTypeWithThisArgument` also replaces a member that's a reference with a
    /// `this` type. Neither the new reference nor the new intersection has an alias.
    pub(super) fn apparent_type_of_intersection(&mut self, intersection: TypeId) -> TypeId {
        let TypeData::Intersection(parts) = self.data(intersection) else {
            return intersection;
        };
        if !parts.iter().any(|&p| {
            self.intersection_member_has_other_apparent_type(p) || self.takes_this_argument(p)
        }) {
            return intersection;
        }
        let apparent_parts: Vec<TypeId> = parts
            .iter()
            .map(|&p| {
                if self.intersection_member_has_other_apparent_type(p) {
                    self.apparent_type(p)
                } else if self.takes_this_argument(p) {
                    // `this` in the members stays `intersection`, with its aliases, not the type returned here.
                    self.type_with_this_argument(p, intersection)
                } else {
                    p
                }
            })
            .collect();
        self.intersection(&apparent_parts)
    }

    /// The type that a diagnostic prints for the source of a structural comparison. The comparison
    /// goes on with the intersection that `apparent_type` has left unchanged, so that `this` in its
    /// members is that intersection, with its aliases. A tuple has no slot for `this`.
    fn printed_source(&mut self, source: TypeId) -> TypeId {
        if self.is_intersection(source) && self.apparent_type(source) == source {
            self.apparent_type_of_intersection(source)
        } else {
            source
        }
    }

    /// `apparent_type_of_intersection(ty).is_never()`. FOR SPEED: an intersection whose members are
    /// their own apparent types isn't rebuilt.
    pub(super) fn is_apparent_type_of_intersection_never(&mut self, ty: TypeId) -> bool {
        let TypeData::Intersection(parts) = self.data(ty) else {
            return false;
        };
        parts
            .iter()
            .any(|&p| self.intersection_member_has_other_apparent_type(p))
            && self.apparent_type_of_intersection(ty).is_never()
    }

    /// True if `apparent_type_of_intersection` replaces the member `p` with another type.
    pub(super) fn intersection_member_has_other_apparent_type(&self, p: TypeId) -> bool {
        p == TypeId::OBJECT || self.is_deferred(p) || self.has_primitive_flag(p)
    }

    /// `isObjectTypeWithInferableIndex`: the type is known to have no properties other than the visible ones.
    pub(super) fn is_object_type_with_inferable_index(&mut self, t: TypeId) -> bool {
        // `t.symbol.Flags`
        let flags = match *self.data(t) {
            TypeData::Intersection(ref parts) => {
                return parts
                    .iter()
                    .all(|&p| self.is_object_type_with_inferable_index(p));
            }
            // A reverse mapped type has no symbol.
            TypeData::ReverseMapped { source, .. } => {
                return self.is_object_type_with_inferable_index(source);
            }
            // The symbol of an instantiation expression type has no flags.
            TypeData::Synth(ref shape)
                if !Self::shape_has_symbol(shape) || shape.instantiation_expression().is_some() =>
            {
                return false;
            }
            // Or it has `ObjectFlagsObjectRestType`.
            TypeData::Synth(_)
            | TypeData::Anon {
                origin: Origin::ObjectLiteral(..) | Origin::WidenedLiteral(..),
                ..
            } => SymFlags::OBJECT_LITERAL,
            TypeData::Anon {
                origin: Origin::TypeLiteral(..) | Origin::Mapped(..),
                ..
            } => SymFlags::TYPE_LITERAL,
            TypeData::Anon {
                origin: Origin::GlobalThis,
                ..
            } => SymFlags::VALUE_MODULE,
            // `cloneTypeAsModuleType`: its symbol has the flags of the imported symbol.
            TypeData::Anon {
                origin:
                    Origin::ClassStatic(symbol)
                    | Origin::Function(symbol)
                    | Origin::EnumObject(symbol)
                    | Origin::Module(symbol)
                    | Origin::Namespace { module: symbol, .. },
                ..
            }
            | TypeData::Ref { target: symbol, .. }
            | TypeData::Enum { symbol, .. } => self.files().flags(symbol),
            _ => return false,
        };
        flags.intersects(
            SymFlags::OBJECT_LITERAL
                | SymFlags::TYPE_LITERAL
                | SymFlags::ENUM
                | SymFlags::VALUE_MODULE,
        ) && !flags.contains(SymFlags::CLASS)
            && !self.has_call_or_construct_signatures(t)
    }

    /// `isApplicableIndexType(getLiteralTypeFromProperty(prop, ..), key)`. `owner` is the type that has `prop`.
    pub(super) fn is_property_applicable_to_index(
        &mut self,
        owner: TypeId,
        prop: &Prop,
        key: TypeId,
    ) -> bool {
        let name = prop.name;
        let is_symbol = || self.atoms().is_symbol_name(name);
        match key {
            TypeId::SYMBOL => return is_symbol(),
            TypeId::STRING => return !is_symbol(),
            TypeId::NUMBER => return !is_symbol() && self.is_numeric_name(name),
            _ => {}
        }
        // A name that's a numeric literal in the source is a number, which no template literal type
        // accepts. `neverType`, for a private name, is assignable to every type.
        match self.key_type_of_prop(owner, prop) {
            Some(literal) => self.is_assignable(literal, key),
            None => true,
        }
    }

    /// `membersRelatedToIndexInfo`
    fn members_related_to_index_info<const REPORT: bool>(
        &mut self,
        r: &mut Relater,
        source: TypeId,
        sm: &Members<'p>,
        key: TypeId,
        expected: TypeId,
        state: u8,
    ) -> Ternary {
        let mut result = Ternary::TRUE;
        let is_jsx = sm.shape().literal == Literalness::JsxAttributes;
        for prop in &sm.shape().props {
            // `isIgnoredJsxProperty`
            if is_jsx && bun_core::strings::contains_char(self.atoms().bytes(prop.name), b'-') {
                continue;
            }
            if !self.is_property_applicable_to_index(source, prop, key) {
                continue;
            }
            // An optional property is compared with the index signature by its type when present.
            let declared = self.type_of_prop_as_read(prop, sm.mapper);
            let actual = if self.p.files.options.exact_optional_property_types
                || declared.is_undefined()
                || key == TypeId::NUMBER
                || !prop.flags.contains(PropFlags::OPTIONAL)
            {
                declared
            } else {
                self.type_with_ne_undefined(declared)
            };
            let related = self.is_related_to_ex::<REPORT>(r, actual, expected, REC_BOTH, state);
            if !related.holds() {
                if REPORT {
                    self.report_error(r, 2530, &[Arg::Prop(prop)]);
                }
                return Ternary::FALSE;
            }
            result &= related;
        }
        for info in self.structured(*sm).index_infos() {
            if info.key == key || self.is_applicable_index_type(info.key, key) {
                let actual = self.instantiate(info.value, sm.mapper);
                let (source, target) = ((info.key, actual), (key, expected));
                let related = self.index_info_related_to::<REPORT>(r, source, target, state);
                if !related.holds() {
                    return Ternary::FALSE;
                }
                result &= related;
            }
        }
        result
    }

    // ───────────────────────────── pattern literal types ─────────────────────────────

    /// `templateLiteralTypesDefinitelyUnrelated`: they start or end differently.
    fn templates_definitely_unrelated(&self, source: &[Atom], target: &[Atom]) -> bool {
        let atoms = &self.atoms();
        let (ss, ts) = (atoms.bytes(source[0]), atoms.bytes(target[0]));
        let (se, te) = (
            atoms.bytes(source[source.len() - 1]),
            atoms.bytes(target[target.len() - 1]),
        );
        let (start, end) = (ss.len().min(ts.len()), se.len().min(te.len()));
        ss[..start] != ts[..start] || se[se.len() - end..] != te[te.len() - end..]
    }

    /// `isDefinitelyNotRelatedToTemplateLiteral`: the texts of the source with the data `sd` can't fit `target`, the
    /// texts of a template literal type. True only if `is_type_matched_by_template_literal_type` finds no match and no
    /// other rule of the relation relates the two.
    fn is_definitely_not_related_to_template_literal(
        &self,
        sd: &TypeData,
        target: &[Atom],
        relation: Relation,
    ) -> bool {
        let atoms = &self.atoms();
        let last = target.len() - 1;
        let target_ends = || (atoms.bytes(target[0]), atoms.bytes(target[last]));
        match sd {
            // `TypeFlagsStringLiteral`, which a string enum member has too.
            TypeData::StringLit { value, .. }
            | TypeData::EnumLit {
                value: EnumValue::String(value),
                ..
            } => {
                let (value, (target_start, target_end)) = (atoms.bytes(*value), target_ends());
                if value.len() < target_start.len() + target_end.len()
                    || !value.starts_with(target_start)
                    || !value.ends_with(target_end)
                {
                    return true;
                }
                // Each middle text of the target that isn't empty occurs in the rest of the source, in order.
                let mut middle = &value[target_start.len()..value.len() - target_end.len()];
                for &delimiter in &target[1..last] {
                    let delimiter = atoms.bytes(delimiter);
                    if !delimiter.is_empty() {
                        let Some(at) = bun_core::strings::index_of(middle, delimiter) else {
                            return true;
                        };
                        middle = &middle[at + delimiter.len()..];
                    }
                }
                false
            }
            TypeData::Template { texts, types } => {
                if relation == Relation::Comparable {
                    return self.templates_definitely_unrelated(texts, target);
                }
                let (source_start, source_end) =
                    (atoms.bytes(texts[0]), atoms.bytes(texts[texts.len() - 1]));
                let (target_start, target_end) = target_ends();
                if source_start.starts_with(target_start) && source_end.ends_with(target_end) {
                    return false;
                }
                self.are_plain_placeholders(types)
            }
            _ => false,
        }
    }

    /// False if a placeholder is a type variable or another instantiable type. Then a template literal type can be
    /// related by another rule than its texts.
    pub(super) fn are_plain_placeholders(&self, types: &[TypeId]) -> bool {
        types.iter().all(|&t| {
            let flags = self.flags(t);
            flags & tf::PRIMITIVE != 0 && flags & tf::INSTANTIABLE == 0
        })
    }

    /// `isTypeMatchedByTemplateLiteralType`. `compare` is `compareTypes`, reduced to "isn't `TernaryFalse`".
    pub(super) fn is_type_matched_by_template_literal_type(
        &mut self,
        source: TypeId,
        texts: &[Atom],
        types: &[TypeId],
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> bool {
        let Some(inferences) =
            self.infer_types_from_template_literal_type(source, texts, types, compare)
        else {
            return false;
        };
        inferences.into_iter().zip(types).all(|(inference, &t)| {
            self.is_valid_type_for_template_literal_placeholder(inference, t, compare)
        })
    }

    /// `inferTypesFromTemplateLiteralType`. See `is_type_matched_by_template_literal_type` for `compare`.
    pub(super) fn infer_types_from_template_literal_type(
        &mut self,
        source: TypeId,
        texts: &[Atom],
        types: &[TypeId],
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> Option<Vec<TypeId>> {
        match self.data(source) {
            // `TypeFlagsStringLiteral`, which a string enum member has too.
            TypeData::StringLit { value, .. }
            | TypeData::EnumLit {
                value: EnumValue::String(value),
                ..
            } => self.infer_from_literal_parts_to_template_literal(&[*value], &[], texts),
            TypeData::Template {
                texts: st,
                types: sy,
            } if st[..] == *texts => {
                let mut pieces = Vec::with_capacity(sy.len());
                for (&s, &t) in sy.iter().zip(types) {
                    let (sb, tb) = (self.constraint_or_self(s), self.constraint_or_self(t));
                    // An `infer` in a template represents a substring, even though it doesn't
                    // declare such a constraint.
                    let tb = if tb == TypeId::UNKNOWN {
                        TypeId::STRING
                    } else {
                        tb
                    };
                    pieces.push(
                        if compare(self, sb, tb)
                            || self.is_any(s)
                            || self.is_every_type_of_kind(s, tf::STRING_LIKE)
                        {
                            s
                        } else {
                            let empty = self.atoms().intern(b"");
                            self.template_type(&[empty, empty], &[s])
                        },
                    );
                }
                Some(pieces)
            }
            TypeData::Template {
                texts: st,
                types: sy,
            } => self.infer_from_literal_parts_to_template_literal(st, sy, texts),
            _ => None,
        }
    }

    /// `isMemberOfStringMapping`
    fn is_member_of_string_mapping(&mut self, source: TypeId, target: TypeId) -> bool {
        match *self.data(target) {
            _ if self.is_any(target) => true,
            TypeData::Intrinsic(Intrinsic::String) | TypeData::Template { .. } => {
                self.is_assignable(source, target)
            }
            TypeData::StringMapping { .. } => {
                // Applying the same string mappings leaves it unchanged, and it's related to the type that's mapped.
                let (mapped, inner) = self.apply_target_string_mapping_to_source(source, target);
                mapped == source && self.is_member_of_string_mapping(source, inner)
            }
            _ => false,
        }
    }

    fn apply_target_string_mapping_to_source(
        &mut self,
        source: TypeId,
        target: TypeId,
    ) -> (TypeId, TypeId) {
        let TypeData::StringMapping { kind, ty } = *self.data(target) else {
            return (source, target);
        };
        let (source, inner) = self.apply_target_string_mapping_to_source(source, ty);
        (self.string_mapping(kind, source), inner)
    }

    /// `inferFromLiteralPartsToTemplateLiteral`
    fn infer_from_literal_parts_to_template_literal(
        &mut self,
        texts: &[Atom],
        types: &[TypeId],
        target_texts: &[Atom],
    ) -> Option<Vec<TypeId>> {
        let atoms = &self.atoms();
        let last_source = texts.len() - 1;
        let last_target = target_texts.len() - 1;
        let (start, end) = (atoms.bytes(texts[0]), atoms.bytes(texts[last_source]));
        let (target_start, target_end) = (
            atoms.bytes(target_texts[0]),
            atoms.bytes(target_texts[last_target]),
        );
        if (last_source == 0 && start.len() < target_start.len() + target_end.len())
            || !start.starts_with(target_start)
            || !end.ends_with(target_end)
        {
            return None;
        }
        let remaining_end = &end[..end.len() - target_end.len()];
        let text_of = |index: usize| {
            if index < last_source {
                atoms.bytes(texts[index])
            } else {
                remaining_end
            }
        };
        // (from segment, from position, to segment, to position)
        let mut spans: Vec<(usize, usize, usize, usize)> = Vec::with_capacity(last_target);
        let (mut seg, mut pos) = (0, target_start.len());
        for &delimiter in &target_texts[1..last_target.max(1)] {
            let delimiter = atoms.bytes(delimiter);
            let (s, p) = if !delimiter.is_empty() {
                let (mut s, mut p) = (seg, pos);
                loop {
                    let text = text_of(s);
                    if let Some(at) = text
                        .get(p..)
                        .and_then(|rest| bun_core::strings::index_of(rest, delimiter))
                    {
                        p += at;
                        break;
                    }
                    s += 1;
                    if s == texts.len() {
                        return None;
                    }
                    p = 0;
                }
                (s, p)
            } else if pos < text_of(seg).len() {
                let first_byte = text_of(seg)[pos];
                (
                    seg,
                    pos + usize::from(bun_core::strings::wtf8_byte_sequence_length(first_byte)),
                )
            } else if seg < last_source {
                (seg + 1, 0)
            } else {
                return None;
            };
            spans.push((seg, pos, s, p));
            seg = s;
            pos = p + delimiter.len();
        }
        spans.push((seg, pos, last_source, text_of(last_source).len()));
        let mut pieces = Vec::with_capacity(spans.len());
        for (from, at, to, until) in spans {
            if from == to {
                let text = text_of(from).get(at..until)?;
                let literal = if text.contains(&0xED) {
                    let mut combined = text.to_vec();
                    super::mapped::combine_surrogate_pairs(&mut combined);
                    atoms.intern(&combined)
                } else {
                    atoms.intern(text)
                };
                pieces.push(self.string_literal(literal, false));
                continue;
            }
            let mut piece_texts = Vec::with_capacity(to - from + 1);
            piece_texts.push(atoms.intern(atoms.bytes(texts[from]).get(at..)?));
            piece_texts.extend_from_slice(&texts[from + 1..to]);
            piece_texts.push(atoms.intern(text_of(to).get(..until)?));
            pieces.push(self.template_type(&piece_texts, &types[from..to]));
        }
        Some(pieces)
    }

    fn constraint_or_self(&mut self, ty: TypeId) -> TypeId {
        if self.is_deferred(ty) {
            self.base_constraint(ty)
        } else {
            self.base_constraint_or_type(ty)
        }
    }

    /// `isValidTypeForTemplateLiteralPlaceholder`
    fn is_valid_type_for_template_literal_placeholder(
        &mut self,
        piece: TypeId,
        hole: TypeId,
        compare: &mut dyn FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> bool {
        if let TypeData::Intersection(parts) = self.data(hole) {
            return parts.iter().all(|&p| {
                p == TypeId::EMPTY_TYPE_LITERAL
                    || self.is_valid_type_for_template_literal_placeholder(piece, p, compare)
            });
        }
        if hole == TypeId::STRING || compare(self, piece, hole) {
            return true;
        }
        match self.data(piece) {
            TypeData::StringLit { value, .. } => {
                let text = self.atoms().bytes(*value);
                match self.data(hole) {
                    TypeData::Intrinsic(Intrinsic::Number) => is_valid_number_string(text),
                    TypeData::Intrinsic(Intrinsic::BigInt) => is_valid_bigint_string(text),
                    TypeData::BoolLit { value, .. } => {
                        text == if *value { &b"true"[..] } else { &b"false"[..] }
                    }
                    _ if hole.is_undefined() => text == b"undefined",
                    _ if hole.is_null() => text == b"null",
                    // A string mapping or a template literal type that it's a member of accepts it
                    // as is, which was checked above.
                    _ => false,
                }
            }
            TypeData::Template { texts, types } => {
                texts.len() == 2
                    && texts.iter().all(|&t| self.atoms().bytes(t).is_empty())
                    && compare(self, types[0], hole)
            }
            _ => false,
        }
    }
}

/// The test in `constructorVisibilitiesAreCompatible`. `source` and `target` are
/// `sourceAccessibility` and `targetAccessibility`.
fn are_accessibilities_compatible(source: Flags, target: Flags) -> bool {
    target == Flags::PRIVATE
        || target == Flags::PROTECTED && source != Flags::PRIVATE
        || target != Flags::PROTECTED && source.is_empty()
}

/// `getStartElementCount(t, ElementFlagsNonRest)`. `flags` are those of the elements of `t`.
/// `arity` is the result if none of them is a rest element.
fn non_rest_start_element_count(flags: &[ElemFlags], arity: usize) -> usize {
    let is_rest = |f: &ElemFlags| f.contains(ElemFlags::REST);
    flags.iter().position(is_rest).unwrap_or(arity)
}

/// `getEndElementCount(t, ElementFlagsNonRest)`. See `non_rest_start_element_count`.
fn non_rest_end_element_count(flags: &[ElemFlags], arity: usize) -> usize {
    let is_rest = |f: &ElemFlags| f.contains(ElemFlags::REST);
    flags.iter().rev().position(is_rest).unwrap_or(arity)
}

/// `forEachProperty`: a property of an intersection represents the constituents' properties, and
/// any other property represents itself.
pub(super) fn for_each_property<'a>(prop: &'a Prop, callback: &mut impl FnMut(&'a Prop)) {
    match &prop.source {
        PropSource::Intersected(_, parts) => parts
            .iter()
            .for_each(|part| for_each_property(part, callback)),
        _ => callback(prop),
    }
}

/// `isValidNumberString(s, false)`: `Number(s)` is a finite number.
fn is_valid_number_string(s: &[u8]) -> bool {
    !s.is_empty() && number_from_string(s).is_finite()
}

/// `jsnum.FromString`: `Number(s)`.
pub(super) fn number_from_string(s: &[u8]) -> f64 {
    let Ok(s) = std::str::from_utf8(s) else {
        return f64::NAN;
    };
    // `isStrWhiteSpace`: NEL is white space to Rust but not to JavaScript, and the byte order mark
    // is the other way around.
    let s = s.trim_matches(|c: char| c.is_whitespace() && c != '\u{85}' || c == '\u{feff}');
    match s {
        "" => return 0.0,
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    if let Some(digits) = s.get(2..)
        && s.as_bytes()[0] == b'0'
    {
        let radix: u32 = match s.as_bytes()[1] | 0x20 {
            b'x' => 16,
            b'o' => 8,
            b'b' => 2,
            _ => 0,
        };
        if radix != 0 {
            let value = digits.chars().try_fold(0f64, |value, c| {
                c.to_digit(radix)
                    .map(|digit| value * f64::from(radix) + f64::from(digit))
            });
            return value.filter(|_| !digits.is_empty()).unwrap_or(f64::NAN);
        }
    }
    // `parse_f64` accepts other spellings of infinity and of NaN.
    let unsigned = s.strip_prefix(['-', '+']).unwrap_or(s);
    if !unsigned.starts_with(|c: char| c.is_ascii_digit() || c == '.') {
        return f64::NAN;
    }
    bun_core::fmt::parse_f64(s.as_bytes()).unwrap_or(f64::NAN)
}

/// `isValidBigIntString(s, false)`: with an `n` appended, `s` scans as a bigint literal without
/// separators, optionally after a `-`.
fn is_valid_bigint_string(s: &[u8]) -> bool {
    // `Scan` continues to the next token after U+0085, U+2028 and U+2029 even with `skipTrivia` off.
    fn next_token(mut s: &[u8]) -> &[u8] {
        while let [0xC2, 0x85, rest @ ..] | [0xE2, 0x80, 0xA8 | 0xA9, rest @ ..] = s {
            s = rest;
        }
        s
    }
    let s = next_token(s);
    match s.strip_prefix(b"-").map_or(s, next_token) {
        [] => false,
        [b'0'] => true,
        [b'0', prefix, digits @ ..] => {
            let radix: u32 = match prefix | 0x20 {
                b'x' => 16,
                b'o' => 8,
                b'b' => 2,
                // A decimal literal doesn't start with a zero.
                _ => return false,
            };
            !digits.is_empty() && digits.iter().all(|&b| char::from(b).is_digit(radix))
        }
        digits => digits.iter().all(u8::is_ascii_digit),
    }
}

#[cfg(test)]
mod tests {
    use super::{GENERIC_KEY, Key, TypeId};
    use crate::util::{WindowedMap, spread_in_window};

    #[test]
    fn keys_that_differ_in_one_bit_have_their_own_entries() {
        let bits = |count: u32| std::iter::once(0).chain((0..count).map(|bit| 1 << bit));
        let ids = || bits(if cfg!(miri) { 2 } else { 20 }).map(|bit| TypeId(0x2_5A5A ^ bit));
        let map = WindowedMap::<Key, u8>::new_in(std::alloc::Global);
        let mut added = Vec::new();
        for (source, target) in ids().flat_map(|a| ids().map(move |b| (a, b))) {
            for flags in bits(GENERIC_KEY.ilog2() + 1) {
                let (key, value) = (Key(source, target, flags), added.len() as u8);
                let spread = spread_in_window(&key);
                assert_eq!(map.get(spread, &key), None);
                assert!(match value % 2 {
                    0 => map.add_if_absent(spread, &key, value),
                    _ => map.add_pushed_if_absent(spread, map.push(&key, value)),
                });
                assert!(!map.add_if_absent(spread, &key, !value));
                added.push((key, value));
            }
        }
        for (key, value) in added {
            assert_eq!(map.get(spread_in_window(&key), &key), Some(value));
        }
    }

    #[test]
    fn keys_with_the_same_window_and_tag_have_their_own_entries() {
        let (low, high, next) = (TypeId(7), TypeId(0x1000), TypeId(0x1001));
        let keys = [
            Key(low, high, 0),
            Key(low, high, 1),
            Key(high, low, 0),
            Key(low, next, 0),
        ];
        let colliding = spread_in_window(&keys[0]);
        let map = WindowedMap::<Key, u8>::new_in(std::alloc::Global);
        for (value, key) in (0..).zip(&keys) {
            assert_eq!(map.get(colliding, key), None);
            assert!(map.add_if_absent(colliding, key, value));
        }
        for (value, key) in (0..).zip(&keys) {
            assert_eq!(map.get(colliding, key), Some(value));
        }
    }
}
