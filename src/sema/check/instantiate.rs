//! Instantiation: substituting type arguments for type parameters.

use super::alias::NewAlias;
use super::links::FixedMapper;
use super::*;
use crate::check::services::SignatureKind;
use bun_sort::{SharedSort, SortByNumber};
use smallvec::SmallVec;

/// See `Checker::end_height`. Nearly every evaluation nests fewer instantiations.
const LEAST_HEIGHT_ALWAYS_SHARED: u32 = 16;

/// A set of function types with their mappers, at one bit each. The functions are numbered in the order in which they're
/// added, so the methods of one type share a few words.
#[derive(Default)]
pub(super) struct SkippedInstantiations {
    numbers: crate::util::FxHashMap<TypeId, u32>,
    words: crate::util::FxHashMap<(MapperId, u32), u64>,
    /// The entry of `words` that was read last. It may lack the bits that were added since.
    last_read: Option<((MapperId, u32), u64)>,
}

impl SkippedInstantiations {
    fn insert(&mut self, function: TypeId, mapper: MapperId) {
        let next = self.numbers.len() as u32;
        let number = *self.numbers.entry(function).or_insert(next);
        *self.words.entry((mapper, number / 64)).or_default() |= 1 << (number % 64);
    }

    #[inline]
    fn contains(&mut self, function: TypeId, mapper: MapperId) -> bool {
        let Some(&number) = self.numbers.get(&function) else {
            return false;
        };
        let (key, bit) = ((mapper, number / 64), 1 << (number % 64));
        let has_bit = |(of, word): (_, u64)| of == key && word & bit != 0;
        self.last_read.is_some_and(has_bit) || {
            self.last_read = self.words.get(&key).map(|&word| (key, word));
            self.last_read.is_some_and(has_bit)
        }
    }

    pub(super) fn clear(&mut self) {
        self.numbers.clear();
        self.words.clear();
        self.last_read = None;
    }
}

/// `Checker::type_parameters_in` of each type asked about and of each type under one. A type never changes, and refers only
/// to types created before it.
#[derive(Default)]
pub(super) struct TypeParametersIn {
    ranges: crate::util::FxHashMap<TypeId, (u32, u32, u32)>,
    pool: Vec<TypeId>,
}

impl TypeParametersIn {
    fn keep(&mut self, found: &TypeParametersUnder) -> (u32, u32, u32) {
        let from = self.pool.len() as u32;
        for &parameter in found.mentioned.iter() {
            self.pool.push(parameter);
        }
        let middle = self.pool.len() as u32;
        for &parameter in found.own.iter() {
            self.pool.push(parameter);
        }
        let range = (from, middle, self.pool.len() as u32);
        self.ranges.insert(found.ty, range);
        range
    }
}

/// A type whose list is being made.
struct TypeParametersUnder {
    ty: TypeId,
    /// Those still to visit.
    parts: SmallVec<[TypeId; 16]>,
    mentioned: SmallVec<[TypeId; 8]>,
    own: SmallVec<[TypeId; 4]>,
}

impl TypeParametersUnder {
    fn note_mentioned(&mut self, parameter: TypeId) {
        if !self.mentioned.contains(&parameter) {
            self.mentioned.push(parameter);
        }
    }

    fn note_own(&mut self, parameter: TypeId) {
        if !self.own.contains(&parameter) {
            self.own.push(parameter);
        }
    }
}

/// `getTypeAliasInstantiationKey` with an alias: the declared type of the symbol, the type arguments as a mapper, and
/// the alias.
pub(super) type AliasInstantiationKey = (TypeId, MapperId, (Sym, Box<[TypeId]>));

impl crate::util::Windowed for AliasInstantiationKey {
    #[inline]
    fn window(&self) -> crate::util::Window {
        crate::util::Window::of_mapper(self.1.0)
    }
}

/// A direct-mapped cache of results keyed by two numbers, not both 0. It belongs to one checker and
/// sits in front of a slower lookup. A new entry overwrites whatever occupied its slot.
#[derive(Default)]
pub(super) struct Recent {
    /// The two key numbers, the result and a tag. Initially empty, then a power-of-two number of
    /// entries.
    slots: Box<[[u32; 4]]>,
    /// `mark_of` the key in each slot. Most lookups miss, and these stay in the processor's cache when `slots` doesn't.
    marks: Box<[u8]>,
    /// A hash shifted right by this amount is a slot index.
    shift: u32,
    /// Number of entries inserted since the table last grew.
    added: usize,
}

impl Recent {
    const MAX_SLOTS: usize = 1 << 14;

    #[inline]
    fn slot(&self, a: u32, b: u32) -> usize {
        let both = u64::from(a) << 32 | u64::from(b);
        (both.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> self.shift) as usize
    }

    #[inline]
    fn mark_of(a: u32, b: u32) -> u8 {
        (a ^ b) as u8
    }

    /// Returns `slot`, unless its mark says that it has another key.
    #[inline]
    fn slot_with_mark(&self, a: u32, b: u32) -> Option<usize> {
        let slot = self.slot(a, b);
        // A miss is followed by a `put`.
        std::hint::prefetch_read(
            self.slots.as_ptr().wrapping_add(slot),
            std::hint::Locality::L1,
        );
        (*self.marks.get(slot)? == Self::mark_of(a, b)).then_some(slot)
    }

    #[inline]
    pub(super) fn get(&self, a: u32, b: u32) -> Option<u32> {
        match self.slots.get(self.slot_with_mark(a, b)?) {
            Some(&[x, y, answer, _]) if x == a && y == b => Some(answer),
            _ => None,
        }
    }

    /// Returns the result, and the tag for the caller to read and replace.
    #[inline]
    fn get_tagged(&mut self, a: u32, b: u32) -> Option<(u32, &mut u32)> {
        let slot = self.slot_with_mark(a, b)?;
        match self.slots.get_mut(slot) {
            Some([x, y, answer, tag]) if *x == a && *y == b => Some((*answer, tag)),
            _ => None,
        }
    }

    #[cold]
    fn forget(&mut self, a: u32, b: u32) {
        let slot = self.slot(a, b);
        match self.slots.get_mut(slot) {
            Some(entry) if entry[..2] == [a, b] => *entry = [0; 4],
            _ => {}
        }
    }

    #[inline]
    pub(super) fn put(&mut self, a: u32, b: u32, answer: u32) {
        self.put_tagged(a, b, answer, 0);
    }

    #[inline]
    fn put_tagged(&mut self, a: u32, b: u32, answer: u32, tag: u32) {
        if self.added == self.slots.len() && self.added < Self::MAX_SLOTS {
            self.grow();
        }
        self.added += 1;
        let slot = self.slot(a, b);
        self.slots[slot] = [a, b, answer, tag];
        self.marks[slot] = Self::mark_of(a, b);
    }

    /// Most files need few slots, and the few that need many dominate the time.
    #[cold]
    fn grow(&mut self) {
        let len = (self.slots.len() * 4).max(64);
        let old = std::mem::replace(&mut self.slots, vec![[0; 4]; len].into());
        self.marks = vec![0; len].into();
        self.shift = 64 - len.trailing_zeros();
        self.added = 0;
        for entry @ [a, b, ..] in old {
            if (a, b) != (0, 0) {
                let slot = self.slot(a, b);
                self.slots[slot] = entry;
                self.marks[slot] = Self::mark_of(a, b);
            }
        }
    }
}

/// The arguments of `steps_of_sig_mapper` and its result.
pub(super) type Steps = ((FileId, FnId, MapperId), Option<(MapperId, MapperId)>);

/// `activeMappers`. tsgo caches the instantiations under a mapper for as long as an instantiation
/// with that mapper is in progress (`activeTypeMappersCaches`), and a hit in that cache doesn't add
/// to `instantiationCount`. The results are cached elsewhere here. This records what that cache
/// would hold, for the count.
#[derive(Default)]
pub(super) struct ActiveMappers {
    mappers: Vec<MapperId>,
    activations: Vec<Activation>,
    pushed: u32,
    /// How often `find` has found one.
    pub(super) hits: std::cell::Cell<u64>,
    recent_mapped: Recent,
}

struct Activation {
    /// Unique, and never 0. Entries of `recent_instantiations` made under it are tagged with it.
    serial: u32,
    /// The type parameters instantiated under it.
    params: SeenParams,
}

struct SeenParams {
    few: [TypeId; SeenParams::MOST_IN_LIST],
    count: usize,
    many: Option<Box<crate::util::FxHashSet<TypeId>>>,
}

impl Default for SeenParams {
    fn default() -> Self {
        SeenParams {
            few: [TypeId::UNRESOLVED; Self::MOST_IN_LIST],
            count: 0,
            many: None,
        }
    }
}

impl SeenParams {
    const MOST_IN_LIST: usize = 16;

    #[inline]
    fn insert(&mut self, param: TypeId) -> bool {
        if self.many.is_some() {
            return self.insert_among_many(param);
        }
        for &seen in &self.few[..self.count] {
            if seen == param {
                return false;
            }
        }
        match self.few.get_mut(self.count) {
            Some(free) => {
                *free = param;
                self.count += 1;
                true
            }
            None => self.insert_among_many(param),
        }
    }

    #[inline(never)]
    fn insert_among_many(&mut self, param: TypeId) -> bool {
        let few = &self.few;
        let many = (self.many).get_or_insert_with(|| Box::new(few.iter().copied().collect()));
        many.insert(param)
    }
}

impl ActiveMappers {
    /// `findActiveMapper`
    #[inline]
    fn find(&self, mapper: MapperId) -> Option<usize> {
        let at = self.mappers.iter().rposition(|&m| m == mapper)?;
        self.hits.set(self.hits.get() + 1);
        Some(at)
    }

    pub(super) fn all(&self) -> &[MapperId] {
        &self.mappers
    }

    /// 0 if there is none.
    pub(super) fn serial_of_outermost(&self) -> u32 {
        self.activations.first().map_or(0, |it| it.serial)
    }

    /// True if an `instantiate_cached` with `mapper` is in progress.
    #[inline]
    pub(super) fn is_active(&self, mapper: MapperId) -> bool {
        self.find(mapper).is_some()
    }

    /// True if no `instantiate_cached` is in progress.
    #[inline]
    pub(super) fn is_empty(&self) -> bool {
        self.mappers.is_empty()
    }

    /// `pushActiveMapper`
    #[inline]
    fn push(&mut self, mapper: MapperId) {
        self.pushed = self.pushed.wrapping_add(1).max(1);
        let depth = self.mappers.len();
        self.mappers.push(mapper);
        match self.activations.get_mut(depth) {
            Some(activation) => {
                activation.serial = self.pushed;
                activation.params.count = 0;
            }
            None => {
                cold_path();
                self.activations.push(Activation {
                    serial: self.pushed,
                    params: SeenParams::default(),
                });
            }
        }
    }

    /// `popActiveMapper`
    #[inline]
    fn pop(&mut self) {
        self.mappers.pop();
        if let Some(activation) = self.activations.get_mut(self.mappers.len())
            && activation.params.many.is_some()
        {
            cold_path();
            activation.params.many = None;
        }
    }
}

/// The one field that instantiating a property replaces, with its new value. It lets an
/// uninstantiated property be compared with an instantiated one without copying it.
#[derive(Copy, Clone)]
pub(super) enum PropInstantiation {
    /// The type in `PropSource::Type` or `PropSource::Copy`.
    Type(TypeId),
    /// `Prop::mapper`, with any other source.
    Mapper(MapperId),
    /// `Prop::mapper` of a mapped type's property whose key was stored separately
    /// (`Types::separate_key`). This mapper includes the key.
    MapperWithKey(MapperId),
}

impl PropInstantiation {
    /// Instantiates `prop`, the property it was computed for.
    pub(super) fn apply_to(self, prop: &mut Prop) {
        match (self, &mut prop.source) {
            (Self::Type(new), PropSource::Type(ty) | PropSource::Copy(ty, ..)) => *ty = new,
            (Self::Type(_), _) => {}
            (Self::Mapper(mapper), _) => prop.mapper = mapper,
            (Self::MapperWithKey(mapper), _) => {
                (prop.mapper, prop.name_type) = (mapper, TypeId::UNRESOLVED);
            }
        }
    }

    /// True if `apply_to(own)` and `other.apply_to(theirs)` would make `own` and `theirs` equal.
    /// They have the same name.
    pub(super) fn yields_same_prop_as(self, own: &Prop, other: Self, theirs: &Prop) -> bool {
        let name_type = |it: Self, source_prop: &Prop| match it {
            Self::MapperWithKey(_) => TypeId::UNRESOLVED,
            Self::Type(_) | Self::Mapper(_) => source_prop.name_type,
        };
        let mapper = |it: Self, source_prop: &Prop| match it {
            Self::Mapper(mapper) | Self::MapperWithKey(mapper) => mapper,
            Self::Type(_) => source_prop.mapper,
        };
        own.flags == theirs.flags
            && name_type(self, own) == name_type(other, theirs)
            && mapper(self, own) == mapper(other, theirs)
            && match (self, other) {
                (Self::Type(new), Self::Type(other_new)) => {
                    new == other_new
                        && match (&own.source, &theirs.source) {
                            (PropSource::Type(_), PropSource::Type(_)) => true,
                            (
                                PropSource::Copy(_, declared, has_value_declaration),
                                PropSource::Copy(_, other_declared, other_has_value_declaration),
                            ) => {
                                has_value_declaration == other_has_value_declaration
                                    && declared == other_declared
                            }
                            _ => false,
                        }
                }
                (Self::Type(_), _) | (_, Self::Type(_)) => false,
                _ => own.source == theirs.source,
            }
    }

    /// True if `apply_to(source)` would make `source` equal to `instantiated`, which has the same
    /// name.
    pub(super) fn makes(self, instantiated: &Prop, source: &Prop) -> bool {
        let name_type = match self {
            Self::MapperWithKey(_) => TypeId::UNRESOLVED,
            Self::Type(_) | Self::Mapper(_) => source.name_type,
        };
        instantiated.flags == source.flags
            && instantiated.name_type == name_type
            && match self {
                Self::Mapper(mapper) | Self::MapperWithKey(mapper) => {
                    instantiated.mapper == mapper && instantiated.source == source.source
                }
                Self::Type(new) => {
                    instantiated.mapper == source.mapper
                        && match (&instantiated.source, &source.source) {
                            (PropSource::Type(ty), PropSource::Type(_)) => *ty == new,
                            (
                                PropSource::Copy(ty, declared, has_value_declaration),
                                PropSource::Copy(
                                    _,
                                    declared_of_source,
                                    source_has_value_declaration,
                                ),
                            ) => {
                                *ty == new
                                    && has_value_declaration == source_has_value_declaration
                                    && declared == declared_of_source
                            }
                            _ => false,
                        }
                }
            }
    }
}

impl<'p, 's> Checker<'p, 's> {
    pub fn mapper_from(&mut self, params: &[TypeId], args: &[TypeId]) -> MapperId {
        let mut pairs: smallvec::SmallVec<[(TypeId, TypeId); 8]> = smallvec::SmallVec::new();
        for (&param, &arg) in params.iter().zip(args) {
            pairs.push((param, arg));
        }
        self.types().mapper_of(&pairs)
    }

    /// Returns `mapper`'s pairs sorted by type parameter declaration, like `typeParameters` and
    /// `outerTypeParameters`. A mapper stores them in `arrival_order`, which depends on the
    /// schedule, so nothing observable may depend on the stored order. That includes evaluation
    /// order: a creation stamp is exact only if a transaction evaluates in the same order as
    /// sequential execution.
    pub(super) fn mapping_in_declaration_order(
        &self,
        mapper: MapperId,
    ) -> std::borrow::Cow<'p, [(TypeId, TypeId)]> {
        let declaration = |param: TypeId| match *self.data(param) {
            TypeData::TypeParam(file, tp, _) => (0u8, file.0, tp.0),
            _ => (1, 0, 0),
        };
        let stored = self.types().mapping(mapper);
        if stored.len() <= 1 || stored.is_sorted_by(|x, y| declaration(x.0) < declaration(y.0)) {
            return stored.into();
        }
        let mut pairs = stored.to_vec();
        // Clones of one declaration, and the `this` types of nested classes, share a key.
        pairs.sort_short_by_number(|it| declaration(it.0));
        for same in pairs.chunk_by_mut(|x, y| declaration(x.0) == declaration(y.0)) {
            same.shared_sort_by(|x, y| self.types().compare_contents(x.0, y.0));
        }
        pairs.into()
    }

    #[inline]
    fn instantiates_only_type_parameters(&self, pairs: &[(TypeId, TypeId)]) -> bool {
        let types = self.types();
        self.instantiation_depth < 100
            && self.instantiation_count as usize + pairs.len() < 5_000_000
            && pairs.iter().all(|pair| {
                matches!(
                    types.instantiation_class(pair.1),
                    InstantiationClass::Unchanged | InstantiationClass::TypeParameter
                )
            })
    }

    /// Returns the mapper that applies `first`, then `second`.
    #[inline(always)]
    pub fn compose(&mut self, first: MapperId, second: MapperId) -> MapperId {
        if first == MapperId::IDENTITY {
            return second;
        }
        if second == MapperId::IDENTITY {
            return first;
        }
        self.compose_two(first, second)
    }

    /// `compose` of the mapper of an inherited member and that of the type that has the member.
    /// `resolveObjectTypeMembers` instantiates one base type after another. If each has an argument with one level more than
    /// the one before, `T[][]..`, all levels are never instantiated at once, so they don't count as depth.
    #[inline]
    pub(super) fn compose_for_member(
        &mut self,
        prop: &Prop,
        first: MapperId,
        second: MapperId,
    ) -> MapperId {
        match prop.flags.contains(PropFlags::HAS_DEEP_MAPPER) {
            false => self.compose(first, second),
            true => self.compose_by_levels(first, second),
        }
    }

    #[cold]
    #[inline(never)]
    fn compose_by_levels(&mut self, first: MapperId, second: MapperId) -> MapperId {
        if first == MapperId::IDENTITY || second == MapperId::IDENTITY {
            return self.compose(first, second);
        }
        if self.index_infos_in_instantiation.is_empty()
            && let Some(known) = self.composed_by_levels.get(first.0, second.0)
        {
            return MapperId(known);
        }
        let (scope, hits) = (self.begin_scope(), self.instantiation_limit_hits);
        let mut pairs = self.mapping_by_levels(first, second);
        for &(param, value) in self.types().mapping(second) {
            if self.types().map(first, param).is_none() {
                pairs.push((param, value));
            }
        }
        let composed = self.types().mapper_of(&pairs);
        let is_final = self.end_scope_of_levels(scope, hits);
        // Same rule as for `recent_instantiations`.
        if is_final && (first.is_local() || second.is_local() || !composed.is_local()) {
            (self.composed_by_levels).put(first.0, second.0, composed.0);
        }
        composed
    }

    /// True if nothing provisional was read since `scope` began, when `instantiation_limit_hits` was `hits`.
    fn end_scope_of_levels(&mut self, scope: Scope, hits: u64) -> bool {
        self.end_scope_by_counters(scope).is_ok()
            && self.instantiation_limit_hits == hits
            && self.index_infos_in_instantiation.is_empty()
    }

    /// `map_mapper`, as `compose_for_member`.
    pub(super) fn map_mapper_for_member(
        &mut self,
        first: MapperId,
        second: MapperId,
        is_first_deep: bool,
    ) -> MapperId {
        if second == MapperId::IDENTITY || !is_first_deep {
            return self.map_mapper(first, second);
        }
        let pairs = self.mapping_by_levels(first, second);
        self.types().mapper_of(&pairs)
    }

    /// True if `mapper` maps to a type reference with so many levels that `instantiationDepth` might reach its limit.
    pub(super) fn maps_to_deep_references(&self, mapper: MapperId) -> bool {
        (self.types().mapping(mapper).iter()).any(|&(_, value)| {
            let next = |&ty: &TypeId| {
                let mut args = self.arguments_of_open_reference(ty)?.iter().copied();
                args.find(|&arg| self.arguments_of_open_reference(arg).is_some())
            };
            std::iter::successors(Some(value), next).nth(32).is_some()
        })
    }

    /// The arguments of a type reference that mentions type parameters, if it's instantiated by its arguments alone.
    fn arguments_of_open_reference(&self, ty: TypeId) -> Option<&'p [TypeId]> {
        if self.types().instantiation_class(ty) != InstantiationClass::Other {
            return None;
        }
        match self.data(ty) {
            TypeData::Ref { args, .. } if self.stored_alias(ty).is_none() => args.actual(),
            _ => None,
        }
    }

    #[cold]
    #[inline(never)]
    pub(super) fn mapping_by_levels(
        &mut self,
        first: MapperId,
        second: MapperId,
    ) -> SmallVec<[(TypeId, TypeId); 8]> {
        let mapping = self.mapping_in_declaration_order(first);
        let mut instantiated = FxHashMap::default();
        (mapping.iter())
            .map(|&(param, value)| {
                let new = match value == param {
                    true => self.types().map(second, param).unwrap_or(param),
                    false => self.instantiate_by_levels(value, second, &mut instantiated),
                };
                (param, new)
            })
            .collect()
    }

    /// `instantiate` from the innermost level of nested type references outward.
    fn instantiate_by_levels(
        &mut self,
        ty: TypeId,
        mapper: MapperId,
        instantiated: &mut FxHashMap<TypeId, TypeId>,
    ) -> TypeId {
        let TypeData::Ref { target, .. } = self.data(ty) else {
            return self.instantiate(ty, mapper);
        };
        let args = match self.arguments_of_open_reference(ty) {
            Some(args) if !self.is_stack_low() => args,
            _ => return self.instantiate(ty, mapper),
        };
        if self.index_infos_in_instantiation.is_empty()
            && let Some(known) = self.instantiated_by_levels.get(ty.0, mapper.0)
        {
            return TypeId(known);
        }
        if let Some(&known) = instantiated.get(&ty) {
            return known;
        }
        let (scope, hits) = (self.begin_scope(), self.instantiation_limit_hits);
        let new_args: SmallVec<[TypeId; 8]> = (args.iter())
            .map(|&arg| self.instantiate_by_levels(arg, mapper, instantiated))
            .collect();
        let new = self.intern_key(TypeKey::Ref {
            target: *target,
            args: &new_args,
        });
        let is_final = self.end_scope_of_levels(scope, hits);
        if is_final && (ty.is_local() || mapper.is_local() || !new.is_local()) {
            (self.instantiated_by_levels).put(ty.0, mapper.0, new.0);
        }
        instantiated.insert(ty, new);
        new
    }

    /// `compose` of two mappers that aren't the identity.
    fn compose_two(&mut self, first: MapperId, second: MapperId) -> MapperId {
        if let Some(cached_mapper) = self.recent_composed.get(first.0, second.0) {
            return MapperId(cached_mapper);
        }
        let spread = match self.p.composed.get_or_hash(&self.task, &(first, second)) {
            Ok(cached_mapper) => {
                self.recent_composed.put(first.0, second.0, cached_mapper.0);
                return cached_mapper;
            }
            Err(spread) => spread,
        };
        let (scope, in_place) = (self.begin_scope(), self.members_in_place_hits);
        let mut pairs: smallvec::SmallVec<[(TypeId, TypeId); 8]> = smallvec::SmallVec::new();
        for &(param, value) in self.mapping_in_declaration_order(first).iter() {
            let new = match self.is_distributed_pair((param, value)) {
                true => value,
                false => self.instantiate(value, second),
            };
            pairs.push((param, new));
        }
        for &(param, value) in self.types().mapping(second) {
            if self.types().map(first, param).is_none() {
                pairs.push((param, value));
            }
        }
        self.keep_distributed_pairs_of_identity_only(&mut pairs);
        let composed = self.types().mapper_of(&pairs);
        // `resolveObjectTypeMembers` installs the members with the base types it has instantiated,
        // regardless of which members were installed in the meantime. See `members_in_place_hits`.
        let marks = self.members_in_place_hits - in_place;
        let is_open = self.non_cacheable_mark() != (scope.counters.0 + marks, scope.counters.1);
        match self.end_scope_as(scope, is_open) {
            Ok(stored) => {
                let key = (first, second);
                let stored_mapper =
                    (self.p.composed).insert_absent(&self.task, spread, key, composed, stored);
                // Same rule as for `recent_instantiations`.
                if first.is_local() || second.is_local() || !stored_mapper.is_local() {
                    self.recent_composed.put(first.0, second.0, stored_mapper.0);
                }
                stored_mapper
            }
            Err(_) => composed,
        }
    }

    /// Applies `first`, then `second`, but only for the parameters `first` maps.
    pub fn map_mapper(&mut self, first: MapperId, second: MapperId) -> MapperId {
        if first == MapperId::IDENTITY || second == MapperId::IDENTITY {
            return first;
        }
        if let Some(mapped) = self.active_mappers.recent_mapped.get(first.0, second.0) {
            return MapperId(mapped);
        }
        let types = self.types();
        let stored = types.mapping(first);
        let mut few = [(TypeId::UNRESOLVED, TypeId::UNRESOLVED); 8];
        let Some(pairs) = few.get_mut(..stored.len()) else {
            return self.map_mapper_in_declaration_order(first, second);
        };
        let (mut changed, mut instantiated) = (false, None);
        for (at, (pair, &(param, value))) in pairs.iter_mut().zip(stored).enumerate() {
            let new = if value == param {
                types.map(second, param).unwrap_or(param)
            } else if types.instantiation_class(value) == InstantiationClass::Unchanged {
                value
            } else if instantiated.is_none() && !self.is_distributed_pair((param, value)) {
                instantiated = Some(at);
                value
            } else {
                return self.map_mapper_in_declaration_order(first, second);
            };
            changed |= new != value;
            *pair = (param, new);
        }
        if let Some(at) = instantiated {
            let new = self.instantiate(pairs[at].1, second);
            changed |= new != pairs[at].1;
            pairs[at].1 = new;
        }
        let mapped = match changed {
            true => types.mapper_of_or(pairs, second),
            false => first,
        };
        if instantiated.is_none() {
            let recent = &mut self.active_mappers.recent_mapped;
            recent.put(first.0, second.0, mapped.0);
        }
        mapped
    }

    #[inline(never)]
    fn map_mapper_in_declaration_order(&mut self, first: MapperId, second: MapperId) -> MapperId {
        let mapping = self.mapping_in_declaration_order(first);
        let mut pairs: smallvec::SmallVec<[(TypeId, TypeId); 8]> =
            smallvec::SmallVec::with_capacity(mapping.len());
        let mut changed = false;
        for &(param, value) in mapping.iter() {
            // What is left when a type argument changes is no identity instantiation: see `identity_instantiation_mapper`.
            if self.is_distributed_pair((param, value)) {
                continue;
            }
            let new = if value == param {
                self.types().map(second, param).unwrap_or(param)
            } else {
                self.instantiate(value, second)
            };
            changed |= new != value;
            pairs.push((param, new));
        }
        if !changed {
            return first;
        }
        self.types().mapper_of(&pairs)
    }

    /// True if `pair` maps the distributed form of a type parameter back to the type parameter. Only the mapper of an
    /// identity instantiation has such pairs: see `identity_instantiation_mapper`.
    #[inline]
    pub(super) fn is_distributed_pair(&self, pair: (TypeId, TypeId)) -> bool {
        pair.0 != pair.1
            && self.types().instantiation_class(pair.0)
                == InstantiationClass::DistributedTypeParameter
    }

    /// Removes the pairs for which `is_distributed_pair` from `pairs`, unless every other pair maps a type parameter to
    /// itself. With a type argument that isn't the type parameter, the pairs are those of an ordinary instantiation.
    pub(super) fn keep_distributed_pairs_of_identity_only(
        &self,
        pairs: &mut SmallVec<[(TypeId, TypeId); 8]>,
    ) {
        let (mut has_distributed, mut is_identity) = (false, true);
        for &pair in pairs.iter() {
            if self.is_distributed_pair(pair) {
                has_distributed = true;
            } else {
                is_identity &= pair.0 == pair.1;
            }
        }
        if has_distributed && !is_identity {
            pairs.retain(|pair| !self.is_distributed_pair(*pair));
        }
    }

    /// `getObjectTypeInstantiation`, `getConditionalTypeInstantiation`: the instantiation of a type declared at `node`
    /// with its outer type parameters as the type arguments is the declared type, except in a distributive context.
    /// There the declared type references distributed type parameters, and the instantiation maps them back.
    ///
    /// `new` is the mapper of an instantiation of that type. If it maps every type parameter to itself, this returns
    /// it with a pair for each distributed type parameter around `node`, which maps that to its type parameter.
    /// `Types::mapped_type` then maps every distributed type parameter back, and `is_instantiating` holds, as for a
    /// mapper that isn't nil in tsgo. Any other mapper has no such pair, so one type has one mapper.
    pub(super) fn identity_instantiation_mapper(
        &mut self,
        file: FileId,
        node: Node,
        new: MapperId,
    ) -> MapperId {
        if new == MapperId::IDENTITY || self.is_instantiating(new) {
            return new;
        }
        let distributed = self.distributed_type_params_around(file, node);
        if distributed.is_empty() {
            return new;
        }
        let mut pairs: SmallVec<[(TypeId, TypeId); 8]> =
            SmallVec::from_slice(self.types().mapping(new));
        for param in distributed {
            pairs.push((param, self.non_distributed(param)));
        }
        self.types().mapper_of(&pairs)
    }

    /// True if a type or a signature has the mapper `new` after it was instantiated with `mapper`, and that makes it the
    /// identity instantiation of the declared one: every type argument is the type parameter, and `mapper` isn't a
    /// mapper of identity pairs, which is no mapper in tsgo and leaves the declared one as it is.
    #[inline]
    pub(super) fn is_identity_instantiation(&self, new: MapperId, mapper: MapperId) -> bool {
        new != MapperId::IDENTITY && !self.is_instantiating(new) && self.is_instantiating(mapper)
    }

    /// `instantiate` with a mapper that tsgo has just created, so it isn't an active mapper.
    pub(super) fn instantiate_with_new_mapper(&mut self, ty: TypeId, mapper: MapperId) -> TypeId {
        self.active_mappers.push(mapper);
        let instantiated = self.instantiate(ty, mapper);
        self.active_mappers.pop();
        instantiated
    }

    /// `c.instantiationStack = append(c.instantiationStack, t)`
    #[inline]
    fn push_instantiation(&mut self, ty: TypeId) {
        if let Some(entry) = (self.instantiation_stack).get_mut(self.instantiation_depth as usize) {
            *entry = ty;
        }
        self.instantiation_depth += 1;
    }

    /// Call before the evaluation of a conditional type or a mapped property. Pass the result to `end_height`.
    #[inline]
    pub(super) fn begin_height(&mut self) -> u32 {
        std::mem::replace(&mut self.deepest_instantiation, self.instantiation_depth)
    }

    /// Call before the query with `key` is left. An entry about a visited file stays in the task unless it's held back,
    /// and a later file may need a deep one to stay below the depth limit.
    #[inline]
    pub(super) fn end_height(&mut self, key: &impl crate::types::Follow, outer: u32) {
        let height = (self.deepest_instantiation).saturating_sub(self.instantiation_depth);
        self.deepest_instantiation = self.deepest_instantiation.max(outer);
        if height >= LEAST_HEIGHT_ALWAYS_SHARED {
            cold_path();
            if key.is_of_visited_file(&self.task.own) && !key.is_bound(&self.task.own) {
                self.task.hold_back();
            }
        }
    }

    /// Runs `worker` inside `instantiateTypeWithAlias`'s bookkeeping for `ty`. `worker` instantiates with
    /// `mapper` and neither reads nor writes `Program::instantiations`.
    pub(super) fn in_instantiation(
        &mut self,
        ty: TypeId,
        mapper: MapperId,
        worker: impl FnOnce(&mut Self) -> TypeId,
    ) -> TypeId {
        if (self.instantiation_depth >= 100 || self.instantiation_count >= 5_000_000)
            && !self.reset_instantiation_count_if_idle()
        {
            return self.instantiation_too_deep();
        }
        let is_active = self.active_mappers.is_active(mapper);
        self.instantiation_count += 1;
        self.push_instantiation(ty);
        if !is_active {
            self.active_mappers.push(mapper);
        }
        self.instantiations_computed += 1;
        let result = worker(self);
        if !is_active {
            self.active_mappers.pop();
        }
        self.instantiation_depth -= 1;
        result
    }

    /// `instantiateType(baseType, mapper)` in `resolveObjectTypeMembers` of a tuple with the
    /// elements `flags`, and `instantiateIndexInfos` for the members of the result. Here `Array`'s
    /// members are instantiated lazily, so nothing is created. This only counts the calls, and
    /// fails where the innermost of them would.
    pub(super) fn count_instantiation_of_tuple_base_type(
        &mut self,
        flags: &[ElemFlags],
        index_infos: u32,
    ) {
        // `getTupleBaseType`: a variadic element `T` is `T[number]`.
        let is_variadic = |flag: &&ElemFlags| flag.contains(ElemFlags::VARIADIC);
        let (elements, variadic) = (
            flags.len() as u32,
            flags.iter().filter(is_variadic).count() as u32,
        );
        // `Array<..>`, the union if there is more than one element, the elements, and the type
        // parameters in `T[number]`.
        let (levels, calls) = match elements {
            0 => (0, 0),
            1 => (1, 2),
            _ => (2, 2 + elements),
        };
        let levels = levels + u32::from(variadic != 0);
        if (self.instantiation_depth + levels >= 100 || self.instantiation_count >= 5_000_000)
            && !self.reset_instantiation_count_if_idle()
        {
            self.instantiation_too_deep();
        }
        self.instantiation_count =
            (self.instantiation_count).saturating_add(calls + variadic + index_infos);
    }

    pub fn instantiate_all(&mut self, types: &[TypeId], mapper: MapperId) -> SmallVec<[TypeId; 8]> {
        let mut instantiated: SmallVec<[TypeId; 8]> = SmallVec::new();
        if types.len() > instantiated.inline_size() {
            instantiated.reserve(types.len());
        }
        for &t in types {
            instantiated.push(self.instantiate(t, mapper));
        }
        instantiated
    }

    /// `instantiate_all`, returning a list that can be stored.
    pub(super) fn instantiate_list(
        &mut self,
        types: &[TypeId],
        mapper: MapperId,
    ) -> ArenaBox<'s, [TypeId]> {
        let arena = self.arena;
        ArenaBox::from_iter_in(types.iter().map(|&t| self.instantiate(t, mapper)), arena)
    }

    /// `getInstantiatedSymbol`
    pub(super) fn instantiate_prop(&mut self, prop: &mut Prop, mapper: MapperId) {
        self.instantiation_of_prop(prop, mapper).apply_to(prop);
    }

    /// Returns what `instantiate_prop` would change in `prop`.
    pub(super) fn instantiation_of_prop(
        &mut self,
        prop: &Prop,
        mapper: MapperId,
    ) -> PropInstantiation {
        match &prop.source {
            PropSource::Type(ty) | PropSource::Copy(ty, ..) => {
                cold_path();
                PropInstantiation::Type(self.instantiate(*ty, mapper))
            }
            // FOR SPEED: a mapped type's property keeps its mapper if that maps only to types
            // without type variables. Its type is the template under that mapper, which has an
            // entry for every type parameter the template mentions, so there's nothing left for
            // `mapper` to replace. An interface that extends `Omit<..>` has hundreds of these, each
            // with its own mapper, and every intersection that contains the interface maps its
            // `this` again.
            PropSource::Mapped(..)
                if mapper != MapperId::IDENTITY
                    && self.maps_to_closed_types(prop.mapper)
                    && (self.types().separate_key(prop))
                        .is_none_or(|key| self.is_closed_type(key)) =>
            {
                PropInstantiation::Mapper(prop.mapper)
            }
            PropSource::Mapped(..)
                if mapper != MapperId::IDENTITY && self.types().separate_key(prop).is_some() =>
            {
                let with_key = self.mapper_of_prop(prop);
                let composed = self.compose(with_key, mapper);
                match composed == with_key {
                    true => PropInstantiation::Mapper(prop.mapper),
                    false => PropInstantiation::MapperWithKey(composed),
                }
            }
            _ => PropInstantiation::Mapper(self.compose_for_member(prop, prop.mapper, mapper)),
        }
    }

    /// True if no mapper changes `ty`, and `instantiateType` has nothing to do in it. False for a type without type
    /// variables that has `ObjectFlags::HAS_OTHER_INSTANTIATION`.
    #[inline]
    pub(super) fn is_closed_type(&self, ty: TypeId) -> bool {
        self.types().instantiation_class(ty) == InstantiationClass::Unchanged
    }

    /// True if no mapper changes any of the types that `mapper` maps to.
    fn maps_to_closed_types(&self, mapper: MapperId) -> bool {
        let types = self.types();
        let is_closed = |pair: &(TypeId, TypeId)| {
            types.instantiation_class(pair.1) == InstantiationClass::Unchanged
        };
        types.mapping(mapper).iter().all(is_closed)
    }

    /// True if tsgo reaches the depth limit when it instantiates `ty`, to which a mapper maps `param`, one level below the
    /// current one. It goes through `T["a"]["b"]` from the last access to `T`, one level for each.
    pub(super) fn is_access_too_deep(&self, param: TypeId, ty: TypeId) -> bool {
        let outermost = self.instantiation_depth + 1;
        let (mut depth, mut next) = (outermost, ty);
        while depth < 100
            && let TypeData::IndexedAccess { obj, .. } = *self.data(next)
        {
            (depth, next) = (depth + 1, obj);
        }
        depth >= 100
            && param != ty
            && self.does_access_reach_limit(ty, outermost, &mut Default::default())
    }

    /// The type arguments of an alias are instantiated before the rest. What is in `instantiated` isn't entered again.
    #[cold]
    fn does_access_reach_limit(
        &self,
        ty: TypeId,
        depth: u32,
        instantiated: &mut crate::util::FxHashSet<TypeId>,
    ) -> bool {
        if self.is_closed_type(ty) {
            return false;
        }
        if depth >= 100 {
            return true;
        }
        let TypeData::IndexedAccess { obj, .. } = *self.data(ty) else {
            return false;
        };
        if !instantiated.insert(ty) {
            return false;
        }
        let arguments = self.stored_alias(ty).map_or(&[][..], |alias| &alias.1);
        (arguments.iter().chain([&obj]))
            .any(|&part| self.does_access_reach_limit(part, depth + 1, instantiated))
    }

    /// `instantiateType(t, c.restrictiveMapper)` and `instantiateType(t, c.permissiveMapper)`, with
    /// `map` as the mapper. A deferred type records the mapping of each of its outer type
    /// parameters, so a mapper reaches the type parameters `any_type_in` finds and no others.
    /// `getObjectTypeInstantiation` maps the outer type parameters, so those declared by a
    /// signature in `t` are left as they are. tsgo makes the call once per `t`. `may_cache` is
    /// called after `map` was used, and returns whether `map` will return the same results from now
    /// on.
    fn instantiate_type_parameters(
        &mut self,
        t: TypeId,
        fixed: FixedMapper,
        map: fn(&Self, TypeId) -> TypeId,
        may_cache: fn(&Self) -> bool,
    ) -> TypeId {
        if self.flags(t) & (tf::PRIMITIVE | tf::ANY | tf::UNKNOWN | tf::NEVER) != 0 {
            return t;
        }

        if let Some(cached_type) = self.cached_with_fixed_mapper(fixed, t) {
            return cached_type;
        }
        cold_path();
        let forgotten = self.links.restrictive_resets();
        let ((instantiated, _), stored) = self.derive_settled(
            |c| c.derive_instantiation_of_type_parameters(t, map),
            |c, &(_, mapper)| {
                c.is_mapper_idle(mapper)
                    && may_cache(c)
                    && c.links.restrictive_resets() == forgotten
            },
        );
        if let Some(stored) = stored {
            self.cache_with_fixed_mapper(fixed, t, instantiated, stored);
        }
        instantiated
    }

    /// Also returns the mapper.
    fn derive_instantiation_of_type_parameters(
        &mut self,
        t: TypeId,
        map: fn(&Self, TypeId) -> TypeId,
    ) -> (TypeId, MapperId) {
        let (from, middle, to) = self.type_parameters_in(t);
        if from == middle {
            // tsgo's mapper maps nothing in `t`, and `instantiateType` still gets to what has
            // `ObjectFlags::HAS_OTHER_INSTANTIATION`.
            let mapper = self.mapper_of_context_not_mentioned_in(t);
            return (self.instantiate(t, mapper), MapperId::IDENTITY);
        }
        if let TypeData::Cond { mapper, .. } = *self.data(t)
            && (self.types().mapping(mapper).iter())
                .any(|&(param, ty)| self.is_access_too_deep(param, ty))
        {
            return (self.instantiation_too_deep(), MapperId::IDENTITY);
        }
        let pool = &self.type_parameters_in.pool;
        let mentioned = &pool[from as usize..middle as usize];
        let own = &pool[middle as usize..to as usize];
        let mut pairs: SmallVec<[(TypeId, TypeId); 8]> = SmallVec::new();
        for &part in mentioned {
            let mapped = map(self, part);
            if part != mapped && !own.contains(&part) {
                pairs.push((part, mapped));
            }
        }
        // Every type parameter here maps to itself, as under `restrictiveMapper` where none has a constraint. That is
        // still a mapper in tsgo: it maps the distributed check type of a conditional type back, which makes the
        // identity instantiation of one that isn't instantiated. See `identity_instantiation_mapper`.
        if pairs.is_empty() {
            let instantiated = match self.data(t) {
                TypeData::Cond { .. } => self.non_distributed_conditional_type(t),
                _ => {
                    let mapper = self.mapper_of_context_not_mentioned_in(t);
                    self.instantiate(t, mapper)
                }
            };
            return (instantiated, MapperId::IDENTITY);
        }
        let mapper = self.types().mapper_of(&pairs);
        (self.instantiate(t, mapper), mapper)
    }

    /// Where `TypeParametersIn::pool` lists what `any_type_in(t, true, ..)` meets: from the first number to the second the
    /// type parameters, in the order in which it first meets them, and from there to the third those that signatures made
    /// by the checker declare.
    fn type_parameters_in(&mut self, t: TypeId) -> (u32, u32, u32) {
        if !self.may_mention_type_parameter(t)
            && self.flags(t) & tf::TYPE_PARAMETER == 0
            && !matches!(self.data(t), TypeData::Synth(_))
        {
            return (0, 0, 0);
        }
        if let Some(&known) = self.type_parameters_in.ranges.get(&t) {
            return known;
        }
        let mut signatures: SmallVec<[SigId; 4]> = SmallVec::new();
        let mut innermost = self.begin_listing_type_parameters(t, &mut signatures);
        let mut enclosing = Vec::new();
        loop {
            // The last listed first, like `any_type_in`.
            let range = if let Some(part) = innermost.parts.pop() {
                if let Some(&known) = self.type_parameters_in.ranges.get(&part) {
                    known
                } else if self.flags(part) & tf::TYPE_PARAMETER != 0 {
                    // A mapper maps the type parameter that a distributed one is made from.
                    innermost.note_mentioned(self.types().non_distributed(part));
                    continue;
                } else if self.may_mention_type_parameter(part)
                    || matches!(self.data(part), TypeData::Synth(_))
                {
                    let inner = self.begin_listing_type_parameters(part, &mut signatures);
                    enclosing.push(std::mem::replace(&mut innermost, inner));
                    continue;
                } else {
                    continue;
                }
            } else {
                let range = self.type_parameters_in.keep(&innermost);
                let Some(outer) = enclosing.pop() else {
                    #[cfg(debug_assertions)]
                    self.assert_lists_what_the_walk_meets(t, range);
                    return range;
                };
                innermost = outer;
                range
            };
            let (from, middle, to) = (range.0 as usize, range.1 as usize, range.2 as usize);
            let pool = &self.type_parameters_in.pool;
            pool[from..middle]
                .iter()
                .for_each(|&it| innermost.note_mentioned(it));
            pool[middle..to]
                .iter()
                .for_each(|&it| innermost.note_own(it));
        }
    }

    fn begin_listing_type_parameters(
        &self,
        ty: TypeId,
        signatures: &mut SmallVec<[SigId; 4]>,
    ) -> TypeParametersUnder {
        let mut under = TypeParametersUnder {
            ty,
            parts: SmallVec::new(),
            mentioned: SmallVec::new(),
            own: SmallVec::new(),
        };
        if self.flags(ty) & tf::TYPE_PARAMETER != 0 {
            under.mentioned.push(self.types().non_distributed(ty));
        } else if let TypeData::Synth(shape) = self.data(ty) {
            for &sig in shape.call().iter().chain(shape.construct()) {
                if let SigData::Synth(SynthSig { type_params, .. }) = self.types().sig(sig) {
                    type_params.iter().for_each(|&it| under.note_own(it));
                }
            }
        }
        if self.may_mention_type_parameter(ty) {
            self.list_parts(ty, true, &mut under.parts, signatures);
        }
        under
    }

    #[cfg(debug_assertions)]
    fn assert_lists_what_the_walk_meets(&self, t: TypeId, range: (u32, u32, u32)) {
        let (mut mentioned, mut own): (Vec<TypeId>, Vec<TypeId>) = Default::default();
        self.any_type_in(t, true, |part| {
            if matches!(self.data(part), TypeData::Marker(Marker::Distributed(_))) {
                // A mapper maps the type parameter that it's made from, which is visited next.
            } else if self.flags(part) & tf::TYPE_PARAMETER != 0 {
                if !mentioned.contains(&part) {
                    mentioned.push(part);
                }
            } else if let TypeData::Synth(shape) = self.data(part) {
                for &sig in shape.call().iter().chain(shape.construct()) {
                    if let SigData::Synth(SynthSig { type_params, .. }) = self.types().sig(sig) {
                        for &it in type_params.iter() {
                            if !own.contains(&it) {
                                own.push(it);
                            }
                        }
                    }
                }
            }
            false
        });
        let pool = &self.type_parameters_in.pool;
        assert_eq!(mentioned, pool[range.0 as usize..range.1 as usize]);
        let mut kept = pool[range.1 as usize..range.2 as usize].to_vec();
        own.sort_by_number(|it| it.0);
        kept.sort_by_number(|it| it.0);
        assert_eq!(own, kept);
    }

    /// `getRestrictiveInstantiation`, with `getRestrictiveTypeParameter`. Restrictive type
    /// parameters map to themselves, so the restrictive instantiation of a restrictive instantiation is itself.
    pub(super) fn restrictive_instantiation(&mut self, t: TypeId) -> TypeId {
        if !self.pinned_restrictive_instantiations.is_empty()
            && let Some(&pinned) = self.pinned_restrictive_instantiations.get(&t)
        {
            return pinned;
        }
        let outer_flag = self.left_a_renamed_param_unchanged.replace(false);
        let map: fn(&Self, TypeId) -> TypeId = |c, param| match c.data(param) {
            // `tp.constraint == nil && getConstraintDeclaration(tp) == nil`
            TypeData::TypeParam(..) if c.unresolved_renamed_params.contains(&param) => {
                c.left_a_renamed_param_unchanged.set(true);
                param
            }
            TypeData::Marker(
                Marker::Super | Marker::Other | Marker::SuperForCheck | Marker::Restrictive(_),
            ) => param,
            // `getConstraintDeclaration(tp) == nil`
            // A clone may have been assigned a constraint (`tp.constraint == nil`):
            // `syntheticParam` of `reportErrorResults`.
            TypeData::TypeParam(file, tp, MapperId::IDENTITY)
                if c.hir(*file)[*tp].constraint.is_none() =>
            {
                param
            }
            _ => c.intern(TypeData::Marker(Marker::Restrictive(param))),
        };
        // A result with such a type parameter goes in `pinned_restrictive_instantiations`, for as
        // long as it's valid.
        let result = self.instantiate_type_parameters(t, FixedMapper::Restrictive, map, |c| {
            !c.left_a_renamed_param_unchanged.get()
        });
        // Only `getConstraintOfDistributiveConditionalType` reads this set.
        if matches!(self.data(result), TypeData::Cond { .. }) {
            self.restrictive_instantiations.insert(result);
        }
        if self.left_a_renamed_param_unchanged.replace(outer_flag) {
            self.pinned_restrictive_instantiations.insert(t, result);
            self.pinned_restrictive_instantiations
                .insert(result, result);
        }
        result
    }

    /// `getPermissiveInstantiation`
    pub(super) fn permissive_instantiation(&mut self, t: TypeId) -> TypeId {
        let map: fn(&Self, TypeId) -> TypeId = |_, _| TypeId::WILDCARD;
        self.instantiate_type_parameters(t, FixedMapper::Permissive, map, |_| true)
    }

    /// `instantiateType(t, c.uniqueLiteralMapper)`
    pub(super) fn unique_literal_filled_instantiation(&mut self, t: TypeId) -> TypeId {
        let map: fn(&Self, TypeId) -> TypeId = |_, _| TypeId::UNIQUE_LITERAL;
        self.instantiate_type_parameters(t, FixedMapper::UniqueLiteral, map, |_| true)
    }

    pub(super) fn is_assignable_restrictive(&mut self, source: TypeId, target: TypeId) -> bool {
        let (source, target) = (
            self.restrictive_instantiation(source),
            self.restrictive_instantiation(target),
        );
        self.is_assignable(source, target)
    }

    pub(super) fn is_assignable_permissive(&mut self, source: TypeId, target: TypeId) -> bool {
        let (source, target) = (
            self.permissive_instantiation(source),
            self.permissive_instantiation(target),
        );
        self.is_assignable(source, target)
    }

    /// `instantiateTypeWithAlias`
    #[inline]
    pub fn instantiate(&mut self, ty: TypeId, mapper: MapperId) -> TypeId {
        if mapper == MapperId::IDENTITY {
            return ty;
        }
        self.instantiate_with(ty, mapper)
    }

    fn instantiate_with(&mut self, ty: TypeId, mapper: MapperId) -> TypeId {
        self.instantiate_as::<false, false>(ty, mapper)
    }

    /// Same as `instantiate`, but caches the result in `Program::instantiations` if it's slow to compute again. Use it
    /// where tsgo caches the result permanently: the type of an instantiated symbol (`links.resolvedType`) and a type
    /// alias instantiation (`links.instantiations`). A program can re-read more of these than `recent_instantiations`
    /// holds, and from other files, which another checker may check.
    fn instantiate_and_cache(&mut self, ty: TypeId, mapper: MapperId) -> TypeId {
        if mapper == MapperId::IDENTITY {
            return ty;
        }
        self.instantiate_as::<true, false>(ty, mapper)
    }

    fn instantiate_and_cache_after_recent_miss(&mut self, ty: TypeId, mapper: MapperId) -> TypeId {
        if mapper == MapperId::IDENTITY {
            return ty;
        }
        self.instantiate_as::<true, true>(ty, mapper)
    }

    #[inline(always)]
    fn instantiate_as<const IS_CACHED_BY_TSGO: bool, const HAS_MISSED_RECENT: bool>(
        &mut self,
        ty: TypeId,
        mapper: MapperId,
    ) -> TypeId {
        let class = self.types().instantiation_class(ty);
        if class == InstantiationClass::Unchanged {
            return ty;
        }
        // This comes before any cache, because at the limit tsgo fails every instantiation, even a
        // type parameter's.
        if self.instantiation_depth >= 100 || self.instantiation_count >= 5_000_000 {
            cold_path();
            if !self.reset_instantiation_count_if_idle() {
                return self.instantiation_too_deep();
            }
        }
        let active = self.active_mappers.find(mapper);
        if class != InstantiationClass::Other {
            let seen = active.map(|at| &mut self.active_mappers.activations[at].params);
            if seen.is_none_or(|seen| seen.insert(ty)) {
                self.instantiation_count += 1;
            }
            return match class {
                InstantiationClass::TypeParameter => self.types().map(mapper, ty).unwrap_or(ty),
                _ => self.types().mapped_type(mapper, ty),
            };
        }
        let serial = active.map_or(0, |at| self.active_mappers.activations[at].serial);
        if !HAS_MISSED_RECENT
            && self.index_infos_in_instantiation.is_empty()
            && let Some((known, tag)) = self.recent_instantiations.get_tagged(ty.0, mapper.0)
        {
            if serial == 0 || *tag != serial {
                *tag = serial;
                self.instantiation_count += 1;
            }
            return TypeId(known);
        }
        self.instantiation_count += 1;
        self.instantiate_cached(ty, mapper, serial, IS_CACHED_BY_TSGO)
    }

    /// `instantiate` of the type parameter `param` with a mapper that tsgo creates for this one call, so it isn't an
    /// active mapper. `target` is the type it maps `param` to, if any. No mapper is created here.
    pub(super) fn instantiate_type_parameter_once(
        &mut self,
        param: TypeId,
        target: Option<TypeId>,
    ) -> TypeId {
        if (self.instantiation_depth >= 100 || self.instantiation_count >= 5_000_000)
            && !self.reset_instantiation_count_if_idle()
        {
            return self.instantiation_too_deep();
        }
        self.instantiation_count += 1;
        target.unwrap_or(param)
    }

    /// Returns `instantiate(ty, mapper)` if nothing has to be computed for it.
    pub(super) fn instantiation_if_known(
        &mut self,
        ty: TypeId,
        mapper: MapperId,
    ) -> Option<TypeId> {
        if mapper == MapperId::IDENTITY {
            return Some(ty);
        }
        match self.types().instantiation_class(ty) {
            InstantiationClass::Unchanged => Some(ty),
            InstantiationClass::TypeParameter | InstantiationClass::DistributedTypeParameter => {
                Some(self.types().mapped_type(mapper, ty))
            }
            _ if !self.index_infos_in_instantiation.is_empty() => None,
            _ => match self.recent_instantiations.get_tagged(ty.0, mapper.0) {
                Some((known, _)) => Some(TypeId(known)),
                None => self.p.instantiations.get(&self.task, &(ty, mapper)),
            },
        }
    }

    /// `type_of_instantiated_symbol` for a caller that has no use for a function type: counts the instantiation and
    /// creates nothing. Returns false, and does nothing, unless `declared` is a function type whose instantiation only
    /// looks up type parameters, and so neither resolves another type nor fails at a limit.
    pub(super) fn skip_instantiation_of_function(
        &mut self,
        declared: TypeId,
        mapper: MapperId,
    ) -> bool {
        let TypeData::Fns { mapper: own, .. } = *self.data(declared) else {
            return false;
        };
        if self.skipped_instantiations.contains(declared, mapper) {
            return true;
        }
        if mapper == MapperId::IDENTITY
            || self.instantiation_depth >= 100
            || self.instantiation_count >= 5_000_000
            || self.stored_alias(declared).is_some()
            || (self.types().mapping(own).iter()).any(|(param, value)| param != value)
        {
            return false;
        }
        self.skipped_instantiations.insert(declared, mapper);
        let was_created = (self.recent_instantiations.get_tagged(declared.0, mapper.0)).is_some()
            || (self.index_infos_in_instantiation.last()).is_some_and(|innermost| {
                innermost.instantiations.contains_key(&(declared, mapper))
            });
        if !was_created {
            self.instantiation_count += 1;
            self.instantiations_computed += 1;
        }
        true
    }

    /// `getTypeOfInstantiatedSymbol`. `links.resolvedType` caches the result, so only the first
    /// request for a symbol's type reaches `instantiateType`, adds to `instantiationCount` and can
    /// fail at a limit. There's no symbol here, so a cached result is treated as a symbol whose
    /// type is already resolved.
    pub(super) fn type_of_instantiated_symbol(
        &mut self,
        name: Atom,
        declared: TypeId,
        mapper: MapperId,
    ) -> TypeId {
        let key = (name, declared, mapper);
        if self.instantiation_limit_hits != 0
            && let Some(&known) = self.property_types_up_to_a_limit.get(&key)
        {
            self.instantiation_limit_hits += 1;
            return known;
        }
        if self.index_infos_in_instantiation.is_empty()
            && let Some((known, _)) = self.recent_instantiations.get_tagged(declared.0, mapper.0)
        {
            return TypeId(known);
        }
        if self.skipped_instantiations.contains(declared, mapper) {
            // tsgo has resolved this symbol's type, so neither limit applies.
            let count = std::mem::take(&mut self.instantiation_count);
            let depth = std::mem::take(&mut self.instantiation_depth);
            let outermost = self.instantiation_stack[0];
            let ty = self.instantiate_and_cache_after_recent_miss(declared, mapper);
            self.instantiation_stack[0] = outermost;
            (self.instantiation_count, self.instantiation_depth) = (count, depth);
            return ty;
        }
        let (count, computed) = (self.instantiation_count, self.instantiations_computed);
        let limits = self.limits;
        let ty = self.instantiate_and_cache_after_recent_miss(declared, mapper);
        if self.instantiation_count >= 5_000_000 {
            cold_path();
            // Otherwise the next statement that gets here goes on from here, up to the limit again.
            if self.limits == limits && ty != TypeId::UNRESOLVED {
                self.property_types_up_to_a_limit.insert(key, ty);
            }
        } else if self.instantiations_computed == computed {
            self.instantiation_count = count;
        }
        ty
    }

    /// Returns `links.resolvedType` of the symbol that `instantiateSymbol` creates from `sym` for `prop`, if
    /// `assign_resolved_type_of_instantiated_symbol` has stored one.
    pub(super) fn link_of_instantiated_symbol(
        &mut self,
        prop: &Prop,
        sym: Sym,
        outer: MapperId,
    ) -> Option<TypeId> {
        let mapper = self.compose(prop.mapper, outer);
        if let Some(links) = self.instantiated_symbol_links.get(&sym)
            && let Some(link) = links.iter().find(|link| link.0 == mapper)
        {
            return Some(link.1);
        }
        (self.p.instantiated_symbol_types).get(&self.task, &(sym, mapper))
    }

    /// True if `resolveObjectTypeMembers` calls `instantiateSymbol` for `sym`. It doesn't if every type argument is the type
    /// parameter itself, as in `this.p`.
    fn is_member_instantiated(&mut self, sym: Sym, mapper: MapperId) -> bool {
        let mut mapping = self.types().mapping(mapper).iter();
        mapping.any(|&(parameter, argument)| parameter != argument)
            && !self.is_thisless_for_this_mapper(sym)
    }

    /// True if `link_of_instantiated_symbol` may find something.
    #[inline]
    pub(super) fn has_links_of_instantiated_symbols(&self) -> bool {
        !self.instantiated_symbol_links.is_empty()
            || (self.p.has_instantiated_symbol_types).load(std::sync::atomic::Ordering::Relaxed)
    }

    /// `getTypeOfVariableOrParameterOrProperty` assigns `links.resolvedType` only if it's nil, but returns its own result.
    /// `getTypeOfInstantiatedSymbol` assigns that result, here `target_type`, to the instantiated symbol.
    #[cold]
    #[inline(never)]
    fn keep_type_of_instantiated_symbol(
        &mut self,
        prop: &Prop,
        sym: Sym,
        outer: MapperId,
        target_type: TypeId,
        work: u64,
    ) {
        let Some(stored) = self.stored_in_cycle_since(work + 1) else {
            return;
        };
        if prop.flags.contains(PropFlags::THISLESS) {
            return;
        }
        let mapper = self.compose(prop.mapper, outer);
        if !self.is_member_instantiated(sym, mapper) {
            return;
        }
        let ty = self.instantiate(target_type, mapper);
        (self.p.has_instantiated_symbol_types).store(true, std::sync::atomic::Ordering::Relaxed);
        (self.p.instantiated_symbol_types).rewrite(&self.task, (sym, mapper), ty, stored);
    }

    /// The assignment in `getTypeOfInstantiatedSymbol`, after a `getTypeOfSymbol(links.target)`
    /// that made a query. `self.work` was `work` before. When `pushTypeResolution` fails,
    /// `getTypeOfAccessors` returns `errorType` without assigning it.
    #[inline(never)]
    pub(super) fn assign_resolved_type_of_instantiated_symbol(
        &mut self,
        prop: &Prop,
        sym: Sym,
        outer: MapperId,
        target_type: TypeId,
        work: u64,
    ) {
        let assigned = self.p.symbol_types.get(&self.task, &sym);
        if assigned.is_some_and(|assigned| assigned != target_type) {
            self.keep_type_of_instantiated_symbol(prop, sym, outer, target_type, work);
            return;
        }
        let is_unassigned =
            self.found_cycle && self.is_resolving(Query::Symbol(sym)) && assigned.is_none();
        if !is_unassigned && !self.instantiated_symbol_links.contains_key(&sym) {
            return;
        }
        if prop.flags.contains(PropFlags::THISLESS) {
            return;
        }
        let mapper = self.compose(prop.mapper, outer);
        if !self.is_member_instantiated(sym, mapper) {
            return;
        }
        // If `sym`'s type is assigned, the link is just its instantiation, so drop whatever a
        // nested request stored.
        let resolved_type = match is_unassigned {
            true => Some(self.instantiate(target_type, mapper)),
            false => None,
        };
        let links = self.instantiated_symbol_links.entry(sym).or_default();
        links.retain(|link| link.0 != mapper);
        links.extend(resolved_type.map(|ty| (mapper, ty)));
        if links.is_empty() {
            self.instantiated_symbol_links.remove(&sym);
        }
    }

    /// `getTypeAliasInstantiation` without an alias. `declared` is the symbol's declared type.
    /// `links.instantiations` is read no matter what's in progress.
    pub(super) fn type_alias_instantiation(
        &mut self,
        declared: TypeId,
        mapper: MapperId,
    ) -> TypeId {
        if !self.index_infos_in_instantiation.is_empty()
            && let Some(known) = self.p.instantiations.get(&self.task, &(declared, mapper))
        {
            return known;
        }
        self.instantiate_and_cache(declared, mapper)
    }

    /// `getTypeAliasInstantiation`, given an alias. `links.instantiations` has the alias in its key, so what reports
    /// a limit at `currentNode` reports it for the first reference with these type arguments and this alias.
    pub(super) fn type_alias_instantiation_with_alias(
        &mut self,
        declared: TypeId,
        mapper: MapperId,
        alias: (Sym, &[TypeId]),
    ) -> TypeId {
        let key: AliasInstantiationKey = (declared, mapper, (alias.0, Box::from(alias.1)));
        let table = &self.p.alias_instantiations;
        if let Some(known) = table.get(&self.task, &key) {
            return known;
        }
        let hits_before = self.instantiation_limit_hits;
        let scope = self.begin_scope();
        let result = self.instantiate_with_alias(declared, mapper, alias);
        // As in `instantiate_cached`: the next caller of a type that was cut short at the depth limit hits it itself.
        let hit_the_limit = self.instantiation_limit_hits != hits_before;
        match self.end_scope_by_counters(scope) {
            Ok(stored) if !hit_the_limit && self.index_infos_in_instantiation.is_empty() => {
                table.insert(&self.task, key, result, stored)
            }
            _ => result,
        }
    }

    /// `instantiate` for a type that mentions type parameters, isn't one itself and isn't in the
    /// cache of recent results. `serial` is the serial of `mapper`'s activation, or 0 if it isn't
    /// active.
    #[inline(never)]
    fn instantiate_cached(
        &mut self,
        ty: TypeId,
        mapper: MapperId,
        serial: u32,
        is_cached_by_tsgo: bool,
    ) -> TypeId {
        let mut absent = None;
        let data = self.data(ty);
        // `links.instantiations` of a type alias holds what the first request got, also inside a cycle of resolutions, where
        // another request gets something else. So the result is kept there, and looked up everywhere.
        let is_alias_result = is_cached_by_tsgo && matches!(data, TypeData::Cond { .. });
        let skips_lookup =
            Self::skips_instantiations_table(data, is_cached_by_tsgo) && !is_alias_result;
        if let Some(innermost) = self.index_infos_in_instantiation.last() {
            cold_path();
            if let Some(&(known, is_marked)) = innermost.instantiations.get(&(ty, mapper)) {
                // A cache hit records the same marks as recomputing it would.
                if is_marked {
                    self.note_no_members_in_place();
                }
                return known;
            }
        } else if !skips_lookup {
            match self.p.instantiations.get_or_hash(&self.task, &(ty, mapper)) {
                Ok(known) => {
                    self.recent_instantiations
                        .put_tagged(ty.0, mapper.0, known.0, serial);
                    return known;
                }
                Err(spread) => absent = Some(spread),
            }
        }
        if self.instantiation_limit_hits != 0
            && let Some(&(under, known, tainted_under)) =
                self.instantiations_up_to_a_limit.get(&(ty, mapper))
            && (under == 0 || under == serial)
            && tainted_under.is_none_or(|outermost| outermost == self.serial_of_outermost())
        {
            cold_path();
            // A cache hit records the same marks as recomputing it would.
            self.instantiation_limit_hits += 1;
            if tainted_under.is_some() {
                self.mark_tainted_by_limit();
            }
            return known;
        }
        let (hits_before, limits_before) = (self.instantiation_limit_hits, self.limits);
        let in_place_before = self.members_in_place_hits;
        if self.instantiation_depth == 0 && self.stack.is_empty() {
            self.reset_instantiation_count_if_idle();
        }
        self.push_instantiation(ty);
        if self.leaves_depth_limit_unreported {
            self.instantiation_chain.push((ty, mapper));
        }
        if serial == 0 {
            self.active_mappers.push(mapper);
        }
        let cycles_before = self.cycles;
        let restarts_before = self.variance_restarts_ended;
        let scope = self.begin_scope();

        self.instantiations_computed += 1;
        // See `instantiations_in_progress`. A call that stores nothing in the table doesn't need to be listed.
        let is_listed = !skips_lookup && self.task.writes_immediately();
        let is_inner = is_listed && self.instantiations_in_progress.contains(&(ty, mapper));
        if is_listed {
            self.instantiations_in_progress.push((ty, mapper));
        }
        let result = self.instantiate_uncached(ty, data, mapper);
        let result = match self.stored_alias(ty) {
            Some(_) => self.with_new_alias(ty, mapper, result, None),
            None => result,
        };
        if is_listed {
            cold_path();
            self.instantiations_in_progress.pop();
        }
        if serial == 0 {
            self.active_mappers.pop();
        }
        if self.leaves_depth_limit_unreported {
            self.instantiation_chain.pop();
        }
        self.instantiation_depth -= 1;
        // tsgo's only instantiation cache is the active mappers' one. So a result that contains the
        // limit's error type is recomputed by a caller that has more depth left.
        let hit_the_limit = self.instantiation_limit_hits != hits_before;
        // See `IndexInfosInInstantiation::instantiations`. Until the index signatures are
        // instantiated, the results are cached only there.
        let marks = self.members_in_place_hits - in_place_before;
        if !hit_the_limit
            && self.non_cacheable_mark() == (scope.counters.0 + marks, scope.counters.1)
            && let Some(innermost) = self.index_infos_in_instantiation.last_mut()
        {
            cold_path();
            let cache_entry = (result, marks != 0);
            innermost.instantiations.insert((ty, mapper), cache_entry);
        }
        match self.end_scope_by_counters(scope) {
            Ok(stored) if !hit_the_limit && self.index_infos_in_instantiation.is_empty() => {
                // `data.instantiations[key] = result`. When two instantiations with the same key
                // nest, the outer one assigns last.
                let (table, key) = (&self.p.instantiations, (ty, mapper));
                let stored = match is_inner {
                    true => stored.held_back(),
                    false => stored,
                };
                let skips_store = skips_lookup || is_alias_result && !self.task.is_in_cycle();
                match absent {
                    _ if skips_store => {}
                    Some(spread) => table.rewrite_absent(&self.task, spread, key, result, stored),
                    None => table.rewrite(&self.task, key, result, stored),
                }
                // The table stores nothing task-local under a shared key.
                if ty.is_local() || mapper.is_local() || !result.is_local() {
                    self.recent_instantiations
                        .put_tagged(ty.0, mapper.0, result.0, serial);
                }
                result
            }
            _ => {
                if self.variance_restarts_ended != restarts_before {
                    self.replace_what_a_restart_stored(ty, mapper, result);
                }
                let is_tainted = self.limits != limits_before;
                // `getObjectTypeInstantiation`, `getConditionalTypeInstantiation` and
                // `getTypeAliasInstantiation` store a result that contains the limit's error type
                // like any other, at any depth, so the next caller doesn't reach the limit and 2589
                // is reported once. `type A = [F<X>]; type B = F<X>;` meet at the object type in
                // `F`, not at `F<X>`, whose key has the alias `B`. The entry is valid until the end
                // of the task, because no activation has the serial number 0.
                let has_instantiations = self.instantiation_depth == 0
                    || matches!(self.data(ty), TypeData::Anon { .. } | TypeData::Cond { .. })
                    || self.types().deferred(ty).is_some();
                let is_stored =
                    has_instantiations && self.instantiation_count < 5_000_000 && !is_tainted;
                // Otherwise `cache[key] = result`, which `popActiveMapper` clears. When two instantiations
                // with the same key nest, the outer one assigns last.
                if hit_the_limit
                    && (is_stored || serial != 0)
                    && (self.cycles == cycles_before
                        || (self.instantiations_up_to_a_limit).contains_key(&(ty, mapper)))
                {
                    let under = if is_stored { 0 } else { serial };
                    let tainted_under = is_tainted.then(|| self.serial_of_outermost());
                    self.instantiations_up_to_a_limit
                        .insert((ty, mapper), (under, result, tainted_under));
                }
                result
            }
        }
    }

    /// While a type's variances are measured again from the start of their cycle, they read as empty further in, and the
    /// alias instantiation that began it may be asked for there. What it got there has been stored. The outer one
    /// assigns last.
    #[cold]
    #[inline(never)]
    fn replace_what_a_restart_stored(&mut self, ty: TypeId, mapper: MapperId, result: TypeId) {
        self.recent_instantiations.forget(ty.0, mapper.0);
        let key = (ty, mapper);
        if !matches!(self.data(ty), TypeData::Cond { .. })
            || self.p.instantiations.get(&self.task, &key).is_none()
        {
            return;
        }
        let scope = self.begin_scope();
        if let Ok(stored) = self.end_scope_as(scope, false) {
            (self.p.instantiations).rewrite(&self.task, key, result, stored.held_back());
        }
    }

    /// Returns true if instantiations of `ty` skip `Program::instantiations`.
    ///
    /// - A reference, object type, function type or conditional type always skips it. Instantiating one maps its type
    ///   arguments and looks up the type that has them, as `getObjectTypeInstantiation` and
    ///   `getConditionalTypeInstantiation` do. A second cache in front of that lookup costs more than it saves.
    /// - A union never skips it: rebuilding one is slow and the same unions are requested often. A synthesized object
    ///   type is copied, so it doesn't skip it either.
    /// - Anything else skips it unless `is_cached_by_tsgo`: see `instantiate_and_cache`.
    #[inline]
    fn skips_instantiations_table(data: &TypeData, is_cached_by_tsgo: bool) -> bool {
        match data {
            TypeData::Ref { .. } | TypeData::Fns { .. } | TypeData::Cond { .. } => true,
            TypeData::Anon { origin, .. } if !matches!(origin, Origin::Mapped(..)) => true,
            TypeData::Union(_) | TypeData::Synth(_) | TypeData::ReverseMapped { .. } => false,
            _ => !is_cached_by_tsgo,
        }
    }

    /// True if `getOuterTypeParameters` of the object literal that `literal_prop` is a property of
    /// returns only type parameters declared in its enclosing declarations. A context sensitive
    /// function adds those of its contextual signature (`assignContextualParameterTypes`).
    fn has_only_declared_outer_type_params(&self, file: FileId, literal_prop: PropId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let literal = bound.prop_owner[literal_prop.idx()];
        if literal.is_none() || !matches!(hir[literal].kind, ExprKind::Object(_)) {
            return false;
        }
        let mut scope = self.enclosing_scope_of_expr(file, literal);
        while scope.is_some() {
            let enclosing = &bound.scopes[scope.idx()];
            if let crate::bind::ScopeKind::Fn(func) = enclosing.kind
                && let crate::bind::FnOwner::Expr(owner) = bound.fns[func.idx()].owner
                && self.is_context_sensitive(file, owner)
            {
                return false;
            }
            scope = enclosing.parent;
        }
        true
    }

    /// `getObjectTypeInstantiation` for a deferred type reference: only the mapping of the type
    /// parameters enclosing the node changes. `alias` is the alias passed in, or else
    /// `instantiateTypeAlias(t.alias, m)`.
    pub(super) fn instantiate_deferred_type_reference(
        &mut self,
        ty: TypeId,
        mapper: MapperId,
        alias: Option<(Sym, &[TypeId])>,
    ) -> TypeId {
        let Some(deferred) = self.types().deferred(ty) else {
            return ty;
        };
        let (file, node) = (deferred.file, deferred.node);
        let mut new = self.map_mapper(deferred.mapper, mapper);
        if self.is_identity_instantiation(new, mapper) {
            new = self.identity_instantiation_mapper(file, self.hir(file).node(node), new);
        }
        let arguments = TypeArguments::deferred_in(file, node, new, self.arena);
        let reference = match self.data(ty) {
            TypeData::Ref { target, .. } => TypeData::Ref {
                target: *target,
                args: arguments,
            },
            TypeData::Tuple {
                flags, readonly, ..
            } => TypeData::Tuple {
                elems: arguments,
                flags: flags.clone_in(self.arena),
                readonly: *readonly,
            },
            _ => return ty,
        };
        let instantiated;
        let alias = match (alias, self.stored_alias(ty)) {
            (None, Some((symbol, type_arguments))) => {
                instantiated = self.instantiate_all(type_arguments, mapper);
                Some((*symbol, &instantiated[..]))
            }
            _ => alias,
        };
        self.deferred_type_reference(reference, alias)
    }

    fn instantiate_uncached(
        &mut self,
        ty: TypeId,
        data: &'p TypeData<'p>,
        mapper: MapperId,
    ) -> TypeId {
        match data {
            TypeData::Ref { .. } | TypeData::Tuple { .. }
                if self.types().deferred(ty).is_some() =>
            {
                self.instantiate_deferred_type_reference(ty, mapper, None)
            }
            // `instantiateTypeWorker`: an unchanged type is returned as is, unreduced if it was.
            TypeData::Union(_) | TypeData::Intersection(_) => {
                self.instantiate_union_or_intersection(ty, mapper, None)
            }
            TypeData::Ref { target, .. } => {
                let resolved_type_arguments = self.type_arguments(ty);
                let mut args: SmallVec<[TypeId; 8]> = SmallVec::new();
                if resolved_type_arguments.len() > args.inline_size() {
                    args.reserve(resolved_type_arguments.len());
                }
                let mut is_changed = false;
                for &t in resolved_type_arguments {
                    let new = self.instantiate(t, mapper);
                    is_changed |= new != t;
                    args.push(new);
                }
                if !is_changed {
                    return ty;
                }
                self.intern_key(TypeKey::Ref {
                    target: *target,
                    args: &args,
                })
            }
            TypeData::Tuple {
                flags, readonly, ..
            } => {
                let resolved_type_arguments = self.type_arguments(ty);
                let elems = self.instantiate_all(resolved_type_arguments, mapper);
                if elems[..] == *resolved_type_arguments {
                    return ty;
                }
                self.normalized_tuple(&elems, flags, *readonly)
            }
            TypeData::Anon {
                origin,
                mapper: own,
            } => {
                let new = match *origin {
                    Origin::TypeLiteral(file, node) | Origin::Mapped(file, node)
                        if self.resolves_names_at_first_instantiation(file, node) =>
                    {
                        self.instantiate_below_import_type_arguments(file, node, *own, mapper)
                    }
                    _ => self.map_mapper(*own, mapper),
                };
                // `declaration` of `getObjectTypeInstantiation`, where the result may be an identity instantiation.
                let new = match *origin {
                    _ if !self.is_identity_instantiation(new, mapper) => new,
                    Origin::TypeLiteral(file, node) | Origin::Mapped(file, node) => {
                        self.identity_instantiation_mapper(file, self.hir(file).node(node), new)
                    }
                    Origin::ObjectLiteral(file, literal, ..)
                    | Origin::WidenedLiteral(file, literal, ..) => {
                        self.identity_instantiation_mapper(file, self.hir(file).node(literal), new)
                    }
                    Origin::ClassStatic(class) => match self.files().decls_of(class).first() {
                        Some(&(file, declaration)) => {
                            let declaration = self.hir(file).node(declaration);
                            self.identity_instantiation_mapper(file, declaration, new)
                        }
                        None => new,
                    },
                    _ => new,
                };
                // A declared type has no mapper in tsgo. Here it has one of identity pairs.
                let is_under_its_own_key = (self.types().provenance(ty))
                    .is_none_or(|provenance| provenance.stored_under.is_none());
                if new == *own && (is_under_its_own_key || !self.is_instantiating(mapper)) {
                    return ty;
                }
                if let Origin::Mapped(file, node) = *origin {
                    // `newAlias`: `instantiateTypeAlias(t.alias, m)`
                    let instantiated_alias =
                        self.stored_alias(ty).map(|(alias, type_arguments)| {
                            (*alias, self.instantiate_all(type_arguments, mapper))
                        });
                    let alias = match &instantiated_alias {
                        Some((alias, type_arguments)) => NewAlias::Given(*alias, type_arguments),
                        None => NewAlias::OfNode,
                    };
                    return self.instantiate_mapped_type(file, node, new, alias);
                }
                self.intern(TypeData::Anon {
                    origin: *origin,
                    mapper: new,
                })
            }
            TypeData::Fns { decls, mapper: own } => {
                let new = match decls[..] {
                    // FOR SPEED: most files have no such node.
                    [(file, func)] if !self.bound(file).resolved_on_demand.is_empty() => {
                        match self.bound(file).fns[func.idx()].owner {
                            crate::bind::FnOwner::Type(node)
                                if self.resolves_names_at_first_instantiation(file, node) =>
                            {
                                let new = self.instantiate_below_import_type_arguments(
                                    file, node, *own, mapper,
                                );
                                // Its key alone isn't the declared type (`intern_type_of_node`).
                                if *own == MapperId::IDENTITY && new == *own {
                                    return ty;
                                }
                                new
                            }
                            _ => self.map_mapper(*own, mapper),
                        }
                    }
                    _ => self.map_mapper(*own, mapper),
                };
                let new = match decls.first() {
                    // FOR SPEED: the binder knows the signatures inside a conditional type.
                    Some(&(file, func))
                        if (self.trees_of_any_file(file).bound.fns[func.idx()])
                            .is_in_conditional_type
                            && self.is_identity_instantiation(new, mapper) =>
                    {
                        self.identity_instantiation_mapper(file, self.hir(file).node(func), new)
                    }
                    _ => new,
                };
                self.intern_key(TypeKey::Fns { decls, mapper: new })
            }
            TypeData::Synth(shape) => {
                // `getObjectTypeInstantiation`: `newMapper` maps `links.outerTypeParameters`, and
                // `instantiateAnonymousType` instantiates the members of `target` with it, whatever
                // else they mention. If it maps them to what they're already mapped to, the type is
                // its own instantiation. See `Shape::mapper`.
                let (mut shape, mut mapper, mut target) = (shape, mapper, None);
                let mut new_mapper = shape.mapper;
                if shape.instantiation_expression().is_some() || shape.mapper != MapperId::IDENTITY
                {
                    new_mapper = self.map_mapper(shape.mapper, mapper);
                    new_mapper = match shape.instantiation_expression() {
                        _ if !self.is_identity_instantiation(new_mapper, mapper) => new_mapper,
                        Some(InstantiationExpression::TypeNode(file, node)) => {
                            let node = self.hir(file).node(node);
                            self.identity_instantiation_mapper(file, node, new_mapper)
                        }
                        Some(InstantiationExpression::Expr(file, e)) => {
                            let node = self.hir(file).node(e);
                            self.identity_instantiation_mapper(file, node, new_mapper)
                        }
                        None => new_mapper,
                    };
                    if new_mapper == shape.mapper {
                        return ty;
                    }
                    let created = shape.instantiation_target().unwrap_or(ty);
                    if let TypeData::Synth(as_created) = self.data(created) {
                        if new_mapper == as_created.mapper {
                            return created;
                        }
                        (shape, mapper, target) = (as_created, new_mapper, Some(created));
                    }
                }
                let scope = self.begin_scope();
                let mut new = Shape {
                    literal: shape.literal,
                    is_regular: shape.is_regular,
                    contains_widening_type: shape.contains_widening_type,
                    ..Shape::new_in(self.arena)
                };
                for p in &shape.props {
                    let mut p = p.clone_in(self.arena);
                    match p.source {
                        // `getObjectTypeInstantiation` maps the literal's outer type parameters and
                        // nothing else. `p.mapper` has an entry for each of them.
                        PropSource::Literal(file, literal_prop)
                            if self.has_only_declared_outer_type_params(file, literal_prop) =>
                        {
                            p.mapper = self.map_mapper(p.mapper, mapper)
                        }
                        _ => self.instantiate_prop(&mut p, mapper),
                    }
                    new.props.push(p);
                }
                for i in shape.index() {
                    new.index.push(IndexInfo {
                        key: self.instantiate(i.key, mapper),
                        value: self.instantiate(i.value, mapper),
                        ..*i
                    });
                }
                new.call.reserve_exact(shape.call().len());
                new.call.extend(
                    shape
                        .call()
                        .iter()
                        .map(|&s| self.instantiate_sig(s, mapper)),
                );
                new.construct.reserve_exact(shape.construct().len());
                (new.construct).extend(
                    shape
                        .construct()
                        .iter()
                        .map(|&s| self.instantiate_sig(s, mapper)),
                );
                new.symbol_declared_at = shape.symbol_declared_at;
                new.symbol = shape.symbol();
                new.spread_rank = shape.spread_rank;
                new.created_from = shape.created_from.map(|(left, right)| {
                    (
                        self.instantiate(left, mapper),
                        self.instantiate(right, mapper),
                    )
                });
                // `instantiateAnonymousType`
                new.instantiation_expression = shape.instantiation_expression();
                new.instantiation_target = target;
                new.is_js_literal = shape.is_js_literal;
                new.is_object_rest_type = shape.is_object_rest_type();
                new.mapper = new_mapper;
                let stored = self.end_scope_by_counters(scope);
                let is_unchanged =
                    *new.call == *shape.call() && *new.construct == *shape.construct();
                if self.signature_with_inferred_type_params(shape).is_some() {
                    let created = (!is_unchanged).then_some(ty);
                    new.instantiation_target = shape.instantiation_target().or(created);
                }
                if let Some(arguments) = shape.single_signature_arguments() {
                    // `new` has no arguments, so it never equals `shape`.
                    let instantiated = if is_unchanged { ty } else { self.synth(new) };
                    return self.single_signature_instantiation(
                        ty,
                        arguments,
                        mapper,
                        instantiated,
                        stored,
                    );
                }
                self.synth(new)
            }
            TypeData::Cond {
                file,
                node,
                mapper: own,
                ..
            } => {
                // A declared type has no mapper in tsgo. Here it has one of identity pairs.
                if self.types().mapping(mapper).iter().all(|p| p.0 == p.1) {
                    return ty;
                }
                let mut new = self.map_mapper(*own, mapper);
                if self.is_identity_instantiation(new, mapper) {
                    let conditional = self.hir(*file).node(*node);
                    new = self.identity_instantiation_mapper(*file, conditional, new);
                }
                self.conditional_type(*file, *node, new)
            }
            // `instantiateReverseMappedType`
            TypeData::ReverseMapped {
                source, mapped, of, ..
            } => {
                let (source, mapped, of) = (*source, *mapped, *of);
                let mapped = self.instantiate(mapped, mapper);
                if self.mapped_origin(mapped).is_none() {
                    return ty;
                }
                let of = self.instantiate(of, mapper);
                let keys = self.keyof(of);
                let TypeData::Keyof(of) = *self.data(keys) else {
                    return ty;
                };
                let source = self.instantiate(source, mapper);
                self.reverse_mapped_type(source, mapped, of).unwrap_or(ty)
            }
            TypeData::IndexedAccess { .. } => self.instantiate_indexed_access(ty, mapper, None),
            TypeData::Keyof(t) => {
                let t = self.instantiate(*t, mapper);
                self.keyof(t)
            }
            &TypeData::Substitution { base, constraint } => {
                // A declared type has no mapper in tsgo. Here it has one of identity pairs, and the members of an
                // interface without a `thisType` have one for `this`.
                let mut pairs = self.types().mapping(mapper).iter();
                if pairs.all(|&(source, target)| {
                    source == target
                        || matches!(*self.data(source), TypeData::ThisParam(owner) if !self.has_this_type(owner))
                }) {
                    return ty;
                }
                let base = self.instantiate(base, mapper);
                if constraint == TypeId::UNKNOWN {
                    return self.no_infer(base);
                }
                let constraint = self.instantiate(constraint, mapper);
                // It can be resolved to the base type in the same cases as the conditional type
                // resolves to its true branch.
                let is_variable = self.is_type_variable(base);
                if is_variable && self.is_generic(constraint) {
                    return self.substitution_type(base, constraint);
                }
                if self.is_any(constraint)
                    || constraint == TypeId::UNKNOWN
                    || self.is_assignable_restrictive(base, constraint)
                {
                    return base;
                }
                if is_variable {
                    return self.substitution_type(base, constraint);
                }
                self.intersection(&[constraint, base])
            }
            TypeData::Template { texts, types } => {
                let types = self.instantiate_all(types, mapper);
                self.template_type(texts, &types)
            }
            TypeData::StringMapping { kind, ty } => {
                let ty = self.instantiate(*ty, mapper);
                self.string_mapping(*kind, ty)
            }
            _ => ty,
        }
    }

    /// The variadic element part of `createNormalizedTupleType`: `...T` is expanded wherever `T` is
    /// known. `tuple` does the rest.
    pub fn normalized_tuple(
        &mut self,
        elems: &[TypeId],
        flags: &[ElemFlags],
        readonly: bool,
    ) -> TypeId {
        self.normalized_tuple_as(elems, flags, readonly, FirstRequest::NONE)
    }

    /// `normalized_tuple`. `first_request` applies to the result if it's a single tuple or array,
    /// see `Types::as_first_request`.
    pub(super) fn normalized_tuple_as(
        &mut self,
        elems: &[TypeId],
        flags: &[ElemFlags],
        readonly: bool,
        first_request: FirstRequest,
    ) -> TypeId {
        if !flags.iter().any(|f| f.contains(ElemFlags::VARIADIC)) {
            return self.tuple_as(elems, flags, readonly, first_request);
        }
        let is_spread = |i: usize| flags[i].contains(ElemFlags::VARIADIC);
        // `[A, ...(X | Y)]` is `[A, ...X] | [A, ...Y]`, and `[A, ...never]` is `never`.
        if let Some(i) = (0..elems.len())
            .find(|&i| is_spread(i) && (elems[i].is_never() || self.is_union(elems[i])))
        {
            // A union that's too complex to distribute is normalized as one element.
            let spread: Vec<TypeId> = (0..elems.len())
                .filter(|&j| is_spread(j))
                .map(|j| elems[j])
                .collect();
            if self.check_cross_product_union(&spread) {
                let mut with = elems.to_vec();
                return self.map_type(elems[i], |c, member| {
                    with[i] = member;
                    c.normalized_tuple(&with, flags, readonly)
                });
            }
        }
        // `TupleNormalizer.normalize`
        let mut out_elems = Vec::with_capacity(elems.len());
        let mut out_flags = Vec::with_capacity(elems.len());
        for (&elem, &flag) in elems.iter().zip(flags) {
            if !flag.contains(ElemFlags::VARIADIC) {
                out_elems.push(elem);
                out_flags.push(flag);
                continue;
            }
            if self.is_any(elem) {
                out_elems.push(elem);
                out_flags.push(ElemFlags::REST.with_label(flag.labeled_declaration()));
                continue;
            }
            // A generic element is left as is. `someContainedType`: a union or an intersection is
            // generic if one of its members is.
            let contained: &[TypeId] = match self.data(elem) {
                TypeData::Union(parts) | TypeData::Intersection(parts) => &parts[..],
                _ => std::slice::from_ref(&elem),
            };
            let stays_variadic = contained.iter().any(|&member| {
                self.flags(member) & tf::INSTANTIABLE_NON_PRIMITIVE != 0
                    || self.is_generic_mapped_type(member)
            });
            if stays_variadic {
                out_elems.push(elem);
                out_flags.push(flag);
                continue;
            }
            if let TypeData::Tuple {
                flags: inner_flags, ..
            } = self.data(elem)
            {
                let inner = self.type_arguments(elem);
                if inner.len() + out_elems.len() >= 10_000 {
                    return self.tuple_too_large();
                }
                out_elems.extend_from_slice(inner);
                out_flags.extend_from_slice(inner_flags);
                continue;
            }
            // Anything else is treated as an array.
            let element = match self.array_element(elem) {
                Some(element) => element,
                None => {
                    // `isArrayLikeType`, `getIndexTypeOfType(t, numberType)`. A type that isn't
                    // array-like is an error.
                    let found = if self.is_array_like(elem) {
                        self.index_type_of_type(elem, TypeId::NUMBER)
                    } else {
                        None
                    };
                    found.unwrap_or(TypeId::ERROR)
                }
            };
            out_elems.push(element);
            out_flags.push(ElemFlags::REST.with_label(flag.labeled_declaration()));
        }
        self.tuple_as(&out_elems, &out_flags, readonly, first_request)
    }

    /// Returns the key under which `instantiations` caches the entry for the single signature type
    /// `ty` and `arguments`. It uses a mapper from `ty` itself, which no instantiation uses.
    fn single_signature_key(&self, ty: TypeId, arguments: TypeId) -> (TypeId, MapperId) {
        (ty, self.types().mapper_of(&[(ty, arguments)]))
    }

    /// The `couldContainTypeVariables` test for the type `getOrCreateTypeFromSignature` creates for
    /// `sig`, which has `sig.declaration`'s symbol. True if that's a function, a method or a type
    /// literal. A call or construct signature, a constructor and an accessor aren't.
    pub(super) fn has_instantiable_symbol(&self, sig: SigId) -> bool {
        let declared = self.sig_decl(self.types().sig_origin(sig));
        declared.is_some_and(|(file, func, _)| {
            matches!(
                self.hir(file)[func].kind,
                FnKind::Decl
                    | FnKind::Expr
                    | FnKind::Arrow
                    | FnKind::Method
                    | FnKind::FunctionType
                    | FnKind::ConstructorType
            )
        })
    }

    /// `getSignatureInstantiation` with `inferredTypeParameters`. Returns the type of `sig`, the
    /// clone of `returned`'s signature (`ObjectFlagsSingleSignatureType`), with `inferred` as its
    /// mapper (`instantiatedSignature.mapper`).
    pub(super) fn single_signature_type(
        &mut self,
        sig: SigId,
        kind: SignatureKind,
        returned: TypeId,
        inferred: MapperId,
    ) -> TypeId {
        let created = self.type_of_signature(sig, kind);
        let TypeData::Synth(shape) = self.data(created) else {
            return created;
        };
        let TypeData::Fns { mapper: outer, .. } = self.data(returned) else {
            return created;
        };
        let mut arguments: Vec<TypeId> = (self.mapping_in_declaration_order(*outer).iter())
            .filter(|pair| !self.is_distributed_pair(**pair))
            .map(|&(param, _)| self.types().map(inferred, param).unwrap_or(param))
            .collect();
        if arguments.is_empty() || !self.has_type_variables(created) {
            return created;
        }
        // tsgo leaves these out, so every instantiation has the constraints of the first. Here timing would decide which
        // that is.
        for &param in self.sig_type_params(sig).iter() {
            arguments.extend(self.unmapped_outer_type_params(param));
        }
        let flags = vec![ElemFlags::REQUIRED; arguments.len()];
        let arguments = self.tuple(&arguments, &flags, false);
        self.synth(Shape {
            single_signature_arguments: Some(arguments),
            ..shape.to_shape(self.arena)
        })
    }

    /// The signature of a `single_signature_type`, or of an instantiation of one.
    fn signature_with_inferred_type_params(&self, shape: &StoredShape) -> Option<SigId> {
        let ((&[sig], []) | ([], &[sig])) = (shape.call(), shape.construct()) else {
            return None;
        };
        let is_generic_clone = matches!(self.types().sig(sig),
            SigData::Synth(it) if it.of.len() == 1 && !it.type_params.is_empty());
        (is_generic_clone && shape.mapper == MapperId::IDENTITY).then_some(sig)
    }

    /// The declaration of `t.symbol`, if `data` is a function type or a `single_signature_type` that has
    /// `ObjectFlagsInstantiated`.
    pub(super) fn declaration_of_instantiated_function(
        &self,
        data: &TypeData,
    ) -> Option<(FileId, FnId)> {
        match data {
            TypeData::Fns { decls, mapper } if self.is_instantiating(*mapper) => {
                decls.first().copied()
            }
            TypeData::Synth(shape) if shape.instantiation_target().is_some() => {
                let sig = self.signature_with_inferred_type_params(shape)?;
                let (file, func, _) = self.sig_decl(self.types().sig_origin(sig))?;
                Some((file, func))
            }
            _ => None,
        }
    }

    /// `getObjectTypeInstantiation` of a type with `single_signature_arguments`.
    /// `ObjectType.instantiations` is keyed on the type arguments for the declaration's outer type
    /// parameters, so the first instantiation with the same ones is the result, whatever else
    /// `mapper` maps. `instantiated` is `ty` under `mapper`, and `stored` records how its computation
    /// ended.
    fn single_signature_instantiation(
        &mut self,
        ty: TypeId,
        arguments: TypeId,
        mapper: MapperId,
        instantiated: TypeId,
        stored: Result<Stored, Open>,
    ) -> TypeId {
        let arguments = self.instantiate(arguments, mapper);
        let key = self.single_signature_key(ty, arguments);
        if let Some(first) = self.p.instantiations.get(&self.task, &key) {
            return first;
        }
        match stored {
            Ok(stored) if instantiated != ty => {
                (self.p.instantiations).insert(&self.task, key, instantiated, stored)
            }
            _ => instantiated,
        }
    }

    pub fn instantiate_sig(&mut self, sig: SigId, mapper: MapperId) -> SigId {
        if mapper == MapperId::IDENTITY {
            return sig;
        }
        let data = match self.types().sig(sig) {
            SigData::Decl {
                file,
                func,
                mapper: own,
            } => {
                let (file, func) = (*file, *func);
                let mapper = self.sig_mapper(file, func, *own, mapper);
                #[cfg(feature = "baselines")]
                if self.is_asked_before_check() {
                    self.note_parameters_instantiated(file, func, mapper);
                }
                SigData::Decl { file, func, mapper }
            }
            SigData::Construct {
                class,
                file,
                func,
                mapper: own,
            } => SigData::Construct {
                class: *class,
                file: *file,
                func: *func,
                mapper: self.class_sig_mapper(*class, *own, mapper),
            },
            SigData::DefaultConstruct {
                class,
                base,
                mapper: own,
            } => SigData::DefaultConstruct {
                class: *class,
                base: *base,
                mapper: self.class_sig_mapper(*class, *own, mapper),
            },
            SigData::Synth(SynthSig {
                type_params,
                params,
                this,
                of,
                composite,
                ..
            }) => {
                // The signature that `getSignatureInstantiation` cloned to give it the `inferredTypeParameters`.
                let original = match of[..] {
                    [it] if self.sig_type_params(it).is_empty() => Some(it),
                    _ => None,
                };
                // `instantiateSignatureEx`: the type parameters that have no type arguments yet are
                // cloned where their outer mapping changes, and everything in the signature refers
                // to the clones.
                let mut remaining = Vec::with_capacity_in(type_params.len(), self.arena);
                let mut fresh: Vec<(TypeId, TypeId)> = Vec::new();
                for &param in type_params.iter() {
                    if self.types().map(mapper, param).is_some() {
                        continue;
                    }
                    let mut new = param;
                    if let TypeData::TypeParam(file, tp, mut outer_mapper) = *self.data(param) {
                        if original.is_some()
                            && let outer = self.unmapped_outer_type_params(param)
                            && !outer.is_empty()
                        {
                            let mut pairs = self.types().mapping(outer_mapper).to_vec();
                            pairs.extend(outer.into_iter().map(|it| (it, it)));
                            outer_mapper = self.types().mapper(pairs);
                        }
                        let mapped = self.map_mapper(outer_mapper, mapper);
                        if mapped != outer_mapper {
                            new = self.cloned_type_param(file, tp, mapped);
                        }
                    }
                    if new != param {
                        fresh.push((param, new));
                    }
                    remaining.push(new);
                }
                let mapper = if fresh.is_empty() {
                    mapper
                } else {
                    let fresh = self.types().mapper(fresh);
                    self.compose(fresh, mapper)
                };
                let arena = self.arena;
                // `cloneSignature` shares the parameter symbols, for which `instantiateSymbol` goes back to the declared
                // type and combines the mappers. In two steps, `P & X` would lose the alias of an intersection `P`.
                let original = original.map(|it| (it, self.instantiate_sig(it, mapper)));
                let params = params.iter().enumerate().map(|(i, p)| match original {
                    Some((original, instantiated))
                        if self.could_contain_type_variables(p.ty)
                            && self.sig_params(original).get(i) == Some(p)
                            && let Some(&param) = self.sig_params(instantiated).get(i) =>
                    {
                        param
                    }
                    _ => SigParam {
                        ty: self.instantiate(p.ty, mapper),
                        ..*p
                    },
                });
                let params = ArenaBox::from_iter_in(params, arena);
                // `getReturnTypeOfSignature`, `case sig.target != nil`
                let ret = self.sig_return(sig);
                SigData::Synth(arena.alloc(SynthSig {
                    type_params: remaining.into(),
                    params,
                    ret: self.instantiate(ret, mapper),
                    this: this.and_then(|this| match original {
                        Some((original, instantiated))
                            if self.could_contain_type_variables(this)
                                && self.sig_this_type(original) == Some(this) =>
                        {
                            self.sig_this_type(instantiated)
                        }
                        _ => Some(self.instantiate(this, mapper)),
                    }),
                    of: match original {
                        Some((_, instantiated)) => self.list(&[instantiated]),
                        None => ArenaBox::from_iter_in(
                            of.iter().map(|&part| self.instantiate_sig(part, mapper)),
                            arena,
                        ),
                    },
                    composite: *composite,
                }))
            }
            // `cloneSignature` with its own return type, which is instantiated with the same mapper
            // as the rest.
            SigData::WithReturn { sig: inner, ret } => {
                let (inner, ret) = (*inner, *ret);
                let sig = self.instantiate_sig(inner, mapper);
                // That mapper starts with the cloned type parameters.
                let (old, new) = (self.sig_type_params(inner), self.sig_type_params(sig));
                let mapper = if old.len() == new.len() && old != new {
                    let fresh = self.mapper_from(&old, &new);
                    self.compose(fresh, mapper)
                } else {
                    mapper
                };
                SigData::WithReturn {
                    sig,
                    ret: self.instantiate(ret, mapper),
                }
            }
        };
        self.types().intern_sig(data)
    }

    /// True if `ty` is one of `file`'s type parameters `list`, as declared.
    #[inline]
    pub(super) fn is_declared_among(
        &self,
        ty: TypeId,
        file: FileId,
        list: Span<TypeParamId>,
    ) -> bool {
        matches!(*self.data(ty), TypeData::TypeParam(f, tp, MapperId::IDENTITY) if f == file && list.range().contains(&tp.idx()))
    }

    /// Returns the type parameter `tp` of `func` as seen by a signature of `func` that has
    /// `mapper`, if it has no type argument yet. That's the declared one, or the clone created for
    /// how `mapper` maps the signature's outer type parameters. Anything else it maps to is a type
    /// argument, whether that's the declared one (`f<T>(x)` inside `f`) or another instantiation's.
    pub(super) fn open_type_param(
        &self,
        file: FileId,
        func: FnId,
        tp: TypeParamId,
        mapper: MapperId,
    ) -> Option<TypeId> {
        let declared = self.type_param(file, tp);
        let Some(value) = self.types().map(mapper, declared) else {
            return Some(declared);
        };
        let TypeData::TypeParam(f, t, outer_mapper) = *self.data(value) else {
            return None;
        };
        if (f, t) != (file, tp) || outer_mapper == MapperId::IDENTITY {
            return None;
        }
        let own = self.hir(file)[func].type_params;
        let mut outer: smallvec::SmallVec<[(TypeId, TypeId); 8]> = smallvec::SmallVec::new();
        for &pair in self.types().mapping(mapper) {
            if !self.is_declared_among(pair.0, file, own) {
                outer.push(pair);
            }
        }
        (outer_mapper == self.types().mapper_of(&outer)).then_some(value)
    }

    /// `instantiateSignatureEx`. Returns the mapper of a signature of `func` that has `own`,
    /// composed with `second`. It maps the signature's outer type parameters and records the type
    /// arguments of its own. One of its own without a type argument maps to a clone
    /// (`cloneTypeParameter`) wherever an outer type parameter is instantiated, because the
    /// instantiation may mention the declared one (`then` of the return type of `then`) and mean a
    /// different one.
    fn sig_mapper(
        &mut self,
        file: FileId,
        func: FnId,
        own: MapperId,
        second: MapperId,
    ) -> MapperId {
        let type_params = self.trees_of_any_file(file).hir[func].type_params;
        let types = self.types();
        let stored = types.mapping(own);
        let mut pairs: smallvec::SmallVec<[(TypeId, TypeId); 8]> = smallvec::SmallVec::new();
        if stored.len() + type_params.len() > pairs.inline_size() {
            pairs.reserve_exact(stored.len() + type_params.len());
        }
        // The pairs of `own` for which `is_distributed_pair`.
        let mut distributed: SmallVec<[(TypeId, TypeId); 2]> = SmallVec::new();
        if second != MapperId::IDENTITY && self.instantiates_only_type_parameters(stored) {
            let active = self.active_mappers.find(second);
            for &(param, value) in stored {
                if !type_params.is_empty() && self.is_declared_among(param, file, type_params) {
                    continue;
                }
                if self.is_distributed_pair((param, value)) {
                    distributed.push((param, value));
                    continue;
                }
                let mut new = value;
                if types.instantiation_class(value) != InstantiationClass::Unchanged {
                    let seen = active.map(|at| &mut self.active_mappers.activations[at].params);
                    if seen.is_none_or(|seen| seen.insert(value)) {
                        self.instantiation_count += 1;
                    }
                    new = types.map(second, value).unwrap_or(value);
                    if new != value && self.is_this_of_thisless_interface(value) {
                        new = value;
                    }
                }
                pairs.push((param, new));
            }
        } else {
            for &(param, value) in self.mapping_in_declaration_order(own).iter() {
                if self.is_distributed_pair((param, value)) {
                    distributed.push((param, value));
                } else if !self.is_declared_among(param, file, type_params) {
                    let new = match self.is_this_of_thisless_interface(value) {
                        true => value,
                        false => self.instantiate(value, second),
                    };
                    pairs.push((param, new));
                }
            }
        }
        // The pairs so far map the signature's outer type parameters. See `identity_instantiation_mapper`: a signature
        // of an identity instantiation stays one until a type argument changes, and the declared signature becomes one
        // with a mapper that maps none of its type parameters.
        let is_in_conditional_type =
            (self.trees_of_any_file(file).bound.fns[func.idx()]).is_in_conditional_type;
        if (is_in_conditional_type || !distributed.is_empty())
            && pairs.iter().all(|pair| pair.0 == pair.1)
        {
            if distributed.is_empty()
                && !pairs.is_empty()
                && !self.is_instantiating(own)
                && self.is_instantiating(second)
                && (type_params.iter())
                    .all(|tp| types.map(second, self.type_param(file, tp)).is_none())
            {
                let node = self.hir(file).node(func);
                let around = self.distributed_type_params_around(file, node);
                distributed.extend(around.iter().map(|&it| (it, self.non_distributed(it))));
            }
            pairs.extend_from_slice(&distributed);
        }
        if type_params.is_empty() {
            // `sig.typeParameters = context.typeParameters`: they're its own, and `own` need not
            // mention them.
            if self.takes_context(file, func).is_some() {
                for param in self.adopted_type_params_of(file, func, own) {
                    if let Some(actual) = self.types().map(second, param)
                        && !pairs.iter().any(|pair| pair.0 == param)
                    {
                        pairs.push((param, actual));
                    }
                }
            }
            return self.types().mapper_of_or(&pairs, second);
        }
        let outer = pairs.len();
        let mut outer_mapper = None;
        for tp in type_params.iter() {
            let declared = self.type_param(file, tp);
            match self.open_type_param(file, func, tp, own) {
                // `second` is keyed by the type parameter the signature has.
                Some(open) => match self.types().map(second, open) {
                    Some(actual) => pairs.push((declared, actual)),
                    None => {
                        // Where no outer type parameter is instantiated it's the declared one,
                        // which needs no entry.
                        let outer_mapper = *outer_mapper
                            .get_or_insert_with(|| self.types().mapper_of(&pairs[..outer]));
                        let fresh = self.cloned_type_param(file, tp, outer_mapper);
                        if fresh != declared {
                            pairs.push((declared, fresh));
                        }
                    }
                },
                // `CompositeTypeMapper.Map` instantiates a type argument when its type parameter
                // is mapped, which is never if the signature has no reference to it.
                None => {
                    if let Some(mut actual) = self.types().map(own, declared) {
                        if !self.is_closed_type(actual)
                            && self.is_own_type_parameter_possibly_referenced(file, func, tp)
                        {
                            actual = self.instantiate(actual, second);
                        }
                        pairs.push((declared, actual));
                    }
                }
            }
        }
        self.types().mapper_of(&pairs)
    }

    /// True if `ty` stands for the `this` type of an interface that has none. `resolveObjectTypeMembers` has no mapper
    /// for such an interface and doesn't instantiate its signatures, so their type parameters aren't cloned.
    fn is_this_of_thisless_interface(&mut self, ty: TypeId) -> bool {
        matches!(*self.data(ty), TypeData::ThisParam(owner) if !self.has_this_type(owner))
    }

    /// `sig_mapper` for a construct signature of `class`, whose type parameters are the class's.
    /// They aren't cloned.
    fn class_sig_mapper(&mut self, class: Sym, own: MapperId, second: MapperId) -> MapperId {
        let mut pairs: smallvec::SmallVec<[(TypeId, TypeId); 8]> = smallvec::SmallVec::new();
        for &(param, value) in self.mapping_in_declaration_order(own).iter() {
            pairs.push((param, self.instantiate(value, second)));
        }
        // The type parameters of the declarations enclosing the class count too, because its static
        // side is instantiated with them (`getObjectTypeInstantiation`,
        // `resolveAnonymousTypeMembers`).
        for param in self.all_type_params_of_symbol(class).iter().copied() {
            if self.types().map(own, param).is_none()
                && let Some(value) = self.types().map(second, param)
            {
                pairs.push((param, value));
            }
        }
        self.types().mapper_of(&pairs)
    }

    /// `getReturnTypeOfSignature` and `getTypePredicateOfSignature`. Returns `signature.target`'s
    /// value, instantiated with `signature.mapper`. `ty` is `func`'s declared return type or
    /// predicate type. After the first step `unknown | F<U>` is `unknown` and `any & F<U>` is
    /// `any`, whatever `F<U>` is with the type arguments.
    pub(super) fn instantiate_result_of_sig(
        &mut self,
        ty: TypeId,
        file: FileId,
        func: FnId,
        mapper: MapperId,
    ) -> TypeId {
        if self.types().instantiation_class(ty) == InstantiationClass::Unchanged {
            return ty;
        }
        match self.steps_of_sig_mapper(file, func, mapper) {
            Some((first, second)) => {
                let open = self.instantiate(ty, first);
                self.instantiate(open, second)
            }
            None => self.instantiate(ty, mapper),
        }
    }

    /// Returns `signature.target.mapper` and `signature.mapper` of the signature of `func` that's
    /// stored with `mapper`. One with type arguments is an instantiation of the signature whose
    /// outer type parameters are mapped as `mapper` specifies and whose own are cloned
    /// (`sig_mapper`). Returns `None` if it has no type arguments, or its target is the declared
    /// signature, which has no mapper.
    pub(super) fn steps_of_sig_mapper(
        &self,
        file: FileId,
        func: FnId,
        mapper: MapperId,
    ) -> Option<(MapperId, MapperId)> {
        let own = self.trees_of_any_file(file).hir[func].type_params;
        if own.is_empty() {
            return None;
        }
        let recent = &self.recent_steps[mapper.0 as usize % RECENT_SIGS];
        if recent.get().0 == (file, func, mapper) {
            return recent.get().1;
        }
        let steps = self.derive_steps_of_sig_mapper(file, func, mapper);
        recent.set(((file, func, mapper), steps));
        steps
    }

    fn derive_steps_of_sig_mapper(
        &self,
        file: FileId,
        func: FnId,
        mapper: MapperId,
    ) -> Option<(MapperId, MapperId)> {
        let own = self.hir(file)[func].type_params;
        let mut first: smallvec::SmallVec<[(TypeId, TypeId); 8]> = smallvec::SmallVec::new();
        let mut is_identity = true;
        for &pair in self.types().mapping(mapper) {
            if !self.is_declared_among(pair.0, file, own) {
                is_identity &= pair.0 == pair.1;
                first.push(pair);
            }
        }
        if is_identity {
            return None;
        }
        let outer_mapper = self.types().mapper_of(&first);
        let mut second: smallvec::SmallVec<[(TypeId, TypeId); 4]> = smallvec::SmallVec::new();
        for tp in own.iter() {
            let declared = self.type_param(file, tp);
            if let Some(actual) = self.types().map(mapper, declared) {
                let open = self.cloned_type_param(file, tp, outer_mapper);
                first.push((declared, open));
                if actual != open {
                    second.push((open, actual));
                }
            }
        }
        if second.is_empty() {
            return None;
        }
        Some((
            self.types().mapper_of(&first),
            self.types().mapper_of(&second),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_type_parameter_is_new_once_however_many_were_seen() {
        let mut seen = SeenParams::default();
        for round in 0..2 {
            for number in 1..=10 * SeenParams::MOST_IN_LIST as u32 {
                assert_eq!(seen.insert(TypeId(number)), round == 0);
            }
        }
    }
}
