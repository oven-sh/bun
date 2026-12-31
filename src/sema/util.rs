//! Small containers shared by the rest of the crate.

mod helpers;
pub mod memory;

pub use bun_alloc::prefault;
pub use helpers::{InParallel, has_helpers, lend_helpers, with_helpers};
pub(crate) use memory::out_of_bounds;
pub use memory::{AppendVec, LocalVec, SmallLocalVec};

use crate::table::Alloc;
use memory::{
    AppendVecInRuns, Count, Fixed, FreeWhenUnread, Growing, Newest, Series, free_with_all,
};
use smallvec::{SmallVec, smallvec};
use std::alloc::{Allocator, Global};
use std::hash::Hasher;
use std::hint::cold_path;
use std::marker::PhantomData;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

/// rustc's hash, which `bun_collections::AutoContext` also uses. It suits the keys here, which are
/// small integers and short tuples of them. Nothing may depend on a map's or a set's iteration order.
pub use rustc_hash::{FxBuildHasher as FxBuild, FxHashMap, FxHashSet, FxHasher};

pub use bun_sort::SharedSort;

#[inline(always)]
pub fn fx_hash<T: std::hash::Hash + ?Sized>(value: &T) -> u64 {
    let mut h = FxHasher::default();
    value.hash(&mut h);
    h.finish()
}

/// The length from which `is_listed` keeps its set up to date.
pub(crate) const LONG_LIST: usize = 16;

/// True if `list` has `entry`. Whoever gets `false` adds `entry` to `list`. `listed` starts empty, belongs to `list`, and
/// answers once the list has more than a few entries.
pub fn is_listed<T: Copy + Eq + std::hash::Hash>(
    list: &[T],
    listed: &mut FxHashSet<T>,
    entry: T,
) -> bool {
    if list.len() < LONG_LIST {
        return list.contains(&entry);
    }
    if listed.is_empty() {
        listed.extend(list.iter().copied());
    }
    !listed.insert(entry)
}

/// The value of `key` in `list`, which is sorted by key.
#[inline]
pub fn find_by_key<K: Copy + Ord, V: Copy>(list: &[(K, V)], key: K) -> Option<V> {
    let index = list.binary_search_by_key(&key, |entry| entry.0).ok()?;
    Some(list[index].1)
}

/// Numbers each key that occurs more than once: 0, 1, .. in order of first occurrence.
pub fn number_repeated<K: Copy + Eq + std::hash::Hash>(keys: &[K]) -> FxHashMap<K, usize> {
    let mut numbers: FxHashMap<K, usize> = FxHashMap::default();
    // Fast path: nearly always, every key occurs once.
    if keys.len() <= 32 && (1..keys.len()).all(|i| !keys[..i].contains(&keys[i])) {
        return numbers;
    }
    let mut times: FxHashMap<K, usize> = FxHashMap::default();
    for &key in keys {
        *times.entry(key).or_default() += 1;
    }
    for &key in keys {
        if times[&key] > 1 {
            let next = numbers.len();
            numbers.entry(key).or_insert(next);
        }
    }
    numbers
}

/// `orderedSet`: a set that keeps its keys in the order they were added. Up to `FEW` keys are searched one by one. Beyond
/// that a hash map finds them, so adding `n` keys is never `n * n` steps. tsgo builds an intersection in one. Here it also
/// replaces the symbol table that makes type parameters with the same name one symbol.
pub(crate) struct OrderedSet<K> {
    /// `values`
    keys: SmallVec<[K; OrderedSet::<()>::FEW]>,
    /// `valuesByKey`, with the index of each key in `keys`. Empty while there are at most `FEW` keys.
    indexes: FxHashMap<K, u32>,
}

impl<K> OrderedSet<K> {
    /// `orderedSetMapThreshold`
    const FEW: usize = 16;

    pub(crate) fn into_keys(self) -> SmallVec<[K; OrderedSet::<()>::FEW]> {
        self.keys
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }
}

impl<K> Default for OrderedSet<K> {
    fn default() -> Self {
        OrderedSet {
            keys: SmallVec::new(),
            indexes: FxHashMap::default(),
        }
    }
}

impl<K: Copy + Eq + std::hash::Hash> OrderedSet<K> {
    /// Returns how many keys were added before `key`, or `None` if it isn't in the set.
    #[inline]
    pub(crate) fn index_of(&self, key: K) -> Option<usize> {
        match self.indexes.is_empty() {
            true => self.keys.iter().position(|&known| known == key),
            false => {
                cold_path();
                self.indexes.get(&key).map(|&index| index as usize)
            }
        }
    }

    /// Returns `index_of(key)`, and true if this call added the key.
    #[inline]
    pub(crate) fn insert_full(&mut self, key: K) -> (usize, bool) {
        if let Some(index) = self.index_of(key) {
            return (index, false);
        }
        let index = self.keys.len();
        self.keys.push(key);
        if index == Self::FEW {
            cold_path();
            self.indexes.extend(self.keys.iter().copied().zip(0..));
        } else if index > Self::FEW {
            cold_path();
            self.indexes.insert(key, index as u32);
        }
        (index, true)
    }

    /// Returns true if this call added the key.
    #[inline]
    pub(crate) fn insert(&mut self, key: K) -> bool {
        self.insert_full(key).1
    }
}

/// A bit set of positions in a list. Methods that combine two sets expect both to be for lists of the same length. Sets
/// of up to 128 positions are stored inline.
#[derive(Clone, Default)]
pub(crate) struct PositionSet(SmallVec<[u64; 2]>);

/// Iterates over the positions of the set bits in a word, lowest first.
struct BitsOfWord(u64);

impl Iterator for BitsOfWord {
    type Item = usize;

    #[inline]
    fn next(&mut self) -> Option<usize> {
        if self.0 == 0 {
            return None;
        }
        let bit = self.0.trailing_zeros() as usize;
        self.0 &= self.0 - 1;
        Some(bit)
    }
}

impl PositionSet {
    /// Returns an empty set for a list of `len` items.
    pub(crate) fn new(len: usize) -> PositionSet {
        PositionSet(smallvec![0; len.div_ceil(64)])
    }

    /// Resets the set to `new(len)` and reuses the allocation.
    pub(crate) fn reset(&mut self, len: usize) {
        self.0.clear();
        self.0.resize(len.div_ceil(64), 0);
    }

    #[inline]
    pub(crate) fn insert(&mut self, position: usize) {
        let words: &mut [u64] = &mut self.0;
        words[position / 64] |= 1 << (position % 64);
    }

    #[inline]
    pub(crate) fn contains(&self, position: usize) -> bool {
        let words: &[u64] = &self.0;
        words[position / 64] >> (position % 64) & 1 != 0
    }

    /// Iterates over the positions in ascending order.
    pub(crate) fn iter(&self) -> impl Iterator<Item = usize> {
        let words = self.0.iter().enumerate();
        words.flat_map(|(at, &word)| BitsOfWord(word).map(move |bit| at * 64 + bit))
    }
}

/// A list that is either borrowed from permanent storage or was built for the caller.
#[derive(Clone, Debug)]
pub enum List<'p, T> {
    Permanent(&'p [T]),
    /// Its items are behind one pointer, as those of `Shared` are. A `Vec` would take more code to drop.
    Own(Arc<Vec<T>>),
    Shared(Arc<Vec<T>>),
    One(T),
}

impl<T> std::ops::Deref for List<'_, T> {
    type Target = [T];
    #[inline]
    fn deref(&self) -> &[T] {
        match self {
            List::Permanent(borrowed) => borrowed,
            List::One(one) => std::slice::from_ref(one),
            List::Own(_) | List::Shared(_) => self.heap_items(),
        }
    }
}

impl<T> List<'_, T> {
    #[cold]
    #[inline(never)]
    fn heap_items(&self) -> &[T] {
        match self {
            List::Own(items) | List::Shared(items) => items,
            List::Permanent(_) | List::One(_) => &[],
        }
    }
}

impl<T: Clone> List<'_, T> {
    #[inline]
    pub fn into_vec(self) -> Vec<T> {
        match self {
            List::Permanent(borrowed) => borrowed.to_vec(),
            List::Own(items) | List::Shared(items) => Arc::unwrap_or_clone(items),
            List::One(one) => vec![one],
        }
    }
}

impl<T> Default for List<'_, T> {
    #[inline]
    fn default() -> Self {
        List::Permanent(&[])
    }
}

impl<T> From<Vec<T>> for List<'_, T> {
    #[inline]
    fn from(own: Vec<T>) -> Self {
        List::Own(Arc::new(own))
    }
}

impl<T: Clone> From<List<'_, T>> for Box<[T]> {
    #[inline]
    fn from(list: List<'_, T>) -> Self {
        match list {
            List::Permanent(borrowed) => borrowed.into(),
            List::Own(items) | List::Shared(items) => items.as_slice().into(),
            List::One(one) => Box::new([one]),
        }
    }
}

impl<T: PartialEq> PartialEq for List<'_, T> {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        **self == **other
    }
}

impl<T: PartialEq> PartialEq<Vec<T>> for List<'_, T> {
    #[inline]
    fn eq(&self, other: &Vec<T>) -> bool {
        **self == **other
    }
}

impl<T: PartialEq> PartialEq<List<'_, T>> for Vec<T> {
    #[inline]
    fn eq(&self, other: &List<'_, T>) -> bool {
        **self == **other
    }
}

pub struct ListIter<'p, T> {
    list: List<'p, T>,
    next: usize,
}

impl<T: Copy> Iterator for ListIter<'_, T> {
    type Item = T;
    #[inline]
    fn next(&mut self) -> Option<T> {
        let item = self.list.get(self.next).copied();
        self.next += 1;
        item
    }
    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        let left = self.list.len().saturating_sub(self.next);
        (left, Some(left))
    }
}

impl<T: Copy> ExactSizeIterator for ListIter<'_, T> {}

impl<'p, T: Copy> IntoIterator for List<'p, T> {
    type Item = T;
    type IntoIter = ListIter<'p, T>;
    #[inline]
    fn into_iter(self) -> ListIter<'p, T> {
        ListIter {
            list: self,
            next: 0,
        }
    }
}

impl<'a, T> IntoIterator for &'a List<'_, T> {
    type Item = &'a T;
    type IntoIter = std::slice::Iter<'a, T>;
    #[inline]
    fn into_iter(self) -> std::slice::Iter<'a, T> {
        self.iter()
    }
}

const MAP_SHARDS: usize = 256;

/// Mixes a hash so that all of its bits are well distributed. The top bits select the shard, and the
/// low half is the tag, which determines the slot in the table.
#[inline]
fn spread(hash: u64) -> u64 {
    (hash ^ (hash >> 32)).wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

/// The parameters that differ between tables shared by threads and a single task's tables.
pub(crate) trait Placement {
    /// Slot count of the first table.
    const MIN_SLOTS: usize;
    /// Returns the slot where the search for a tag starts, modulo the slot count.
    fn start(tag: u32) -> usize;
}

/// Returns the slot value for entry `index` with hash `spread` in an open-addressed table: the
/// hash's tag in the upper 32 bits and `index + 1` in the lower 32. A free slot is 0.
#[inline]
pub(crate) fn slot_value(spread: u64, index: u32) -> u64 {
    u64::from(spread as u32) << 32 | u64::from(index + 1)
}

/// Searches a table of `len` slots, read through `slot`. `len` must be a power of two. Returns `Ok`
/// with the index of the entry that `is_match` accepts among those with hash `spread`. If there isn't
/// one, returns `Err` with the free slot that ended the search, which is where that entry would be
/// inserted.
#[inline(always)]
pub(crate) fn search<P: Placement>(
    len: usize,
    spread: u64,
    slot: impl Fn(usize) -> u64,
    mut is_match: impl FnMut(u32) -> bool,
) -> Result<u32, usize> {
    // The mask is computed from `len` here so the compiler can prove that `at` is in bounds.
    let (tag, mask) = (spread as u32, len - 1);
    let mut at = P::start(tag) & mask;
    loop {
        let packed = slot(at);
        if packed == 0 {
            return Err(at);
        }
        if (packed >> 32) as u32 == tag && is_match(packed as u32 - 1) {
            return Ok(packed as u32 - 1);
        }
        at = (at + 1) & mask;
    }
}

/// Returns the free slot for a new entry with `tag`. The entry must not be in the table yet. A
/// slot's position depends only on its value, so growing a table doesn't read the entries it
/// indexes.
#[inline]
pub(crate) fn free_slot<P: Placement>(len: usize, tag: u32, slot: impl Fn(usize) -> u64) -> usize {
    let mask = len - 1;
    let mut at = P::start(tag) & mask;
    while slot(at) != 0 {
        at = (at + 1) & mask;
    }
    at
}

/// True if `len` entries are too many for `slots` slots. The maximum load factor is 3/4.
#[inline]
pub(crate) fn is_too_full(len: usize, slots: usize) -> bool {
    len * 4 > slots * 3
}

/// Returns the new slot count when a table of `old` slots grows to store `len` entries.
pub(crate) fn slots_for<P: Placement>(len: usize, old: usize) -> usize {
    let needed = (len * 4).div_ceil(3).next_power_of_two();
    needed.max(old * 2).max(P::MIN_SLOTS)
}

/// The slots of a grow-only open-addressed table that threads share. See `slot_value` for the slot format. The table is
/// split into shards. Reads are lock-free. When a shard's slots fill up, a bigger array replaces them, and the old
/// array stays allocated for threads that are still reading it. Shards grow independently, so a resize moves only one
/// shard, and that's the most an insert may have to wait for.
pub(crate) struct Slots<P, A: Allocator + Clone, S: Series<AtomicU64, A>> {
    /// Each shard's slot count is a power of two.
    slots: Newest<AtomicU64, A, S>,
    free_when_unread: FreeWhenUnread<A>,
    placement: PhantomData<P>,
}

impl<P: Placement, A: Allocator + Clone, S: Series<AtomicU64, A>> Slots<P, A, S> {
    pub(crate) fn new_in(alloc: A) -> Self {
        Self::freeing_in(alloc, free_with_all)
    }

    fn freeing_in(alloc: A, free_when_unread: FreeWhenUnread<A>) -> Self {
        Slots {
            slots: Newest::new_in(alloc),
            free_when_unread,
            placement: PhantomData,
        }
    }

    /// Returns the index of the entry that `is_match` accepts among those in `shard` with hash `spread`. `order` must
    /// be `Acquire` if another thread may be inserting.
    #[inline(always)]
    pub(crate) fn find(
        &self,
        shard: usize,
        spread: u64,
        order: Ordering,
        is_match: impl FnMut(u32) -> bool,
    ) -> Option<u32> {
        let slots = self.slots.get(shard, order);
        if slots.is_empty() {
            return None;
        }
        search::<P>(slots.len(), spread, |at| slots[at].load(order), is_match).ok()
    }

    #[inline]
    fn put(slots: &[AtomicU64], packed: u64) {
        let slot = |at: usize| slots[at].load(Ordering::Relaxed);
        let at = free_slot::<P>(slots.len(), (packed >> 32) as u32, slot);
        slots[at].store(packed, Ordering::Release);
    }

    /// Returns the slots of `shard`, grown if needed so that `more` entries can be added. `len` is the shard's current
    /// entry count. Only one thread at a time may call this or `add` for a given shard.
    #[inline]
    fn reserve(&self, shard: usize, len: usize, more: usize) -> &[AtomicU64] {
        let old = self.slots.get(shard, Ordering::Relaxed);
        if !is_too_full(len + more, old.len()) {
            return old;
        }
        self.grow(shard, old, len + more)
    }

    #[cold]
    #[inline(never)]
    fn grow(&self, shard: usize, old: &[AtomicU64], len: usize) -> &[AtomicU64] {
        let (len, free) = (slots_for::<P>(len, old.len()), self.free_when_unread);
        (self.slots).replace_and_free(shard, len, free, |bigger| {
            for packed in old {
                let packed = packed.load(Ordering::Relaxed);
                if packed != 0 {
                    Self::put(bigger, packed);
                }
            }
        })
    }

    /// Adds an entry to `shard`, which must not be present already. `len` is the shard's entry count before the call.
    #[inline]
    fn add(&self, shard: usize, len: usize, spread: u64, index: u32) {
        Self::put(self.reserve(shard, len, 1), slot_value(spread, index));
    }
}

pub(crate) struct Shared;

impl Placement for Shared {
    const MIN_SLOTS: usize = 16;
    #[inline]
    fn start(tag: u32) -> usize {
        tag as usize
    }
}

/// A grow-only table that threads share. Only an insert locks, and it locks only its own shard.
///
/// A lookup loads one word with the address and length of its shard's slots, then the slot itself. The words of all
/// shards are adjacent and separate from the locks, so having many shards doesn't slow a lookup down.
pub(crate) struct GrowingSlots<A: Allocator + Clone = Global, const N: usize = 1> {
    slot_table: Slots<Shared, A, Fixed<AtomicU64, N>>,
    /// Entry count of each shard. Inserting into a shard requires its lock.
    lens: [Count; N],
}

impl<A: Allocator + Clone + Default, const N: usize> Default for GrowingSlots<A, N> {
    fn default() -> Self {
        Self::new_in(A::default())
    }
}

impl<A: Allocator + Clone, const N: usize> GrowingSlots<A, N> {
    pub(crate) fn new_in(alloc: A) -> Self {
        GrowingSlots {
            slot_table: Slots::new_in(alloc),
            lens: std::array::from_fn(|_| Count::default()),
        }
    }

    #[inline]
    pub(crate) fn find(&self, spread: u64, is_match: impl FnMut(u32) -> bool) -> Option<u32> {
        (self.slot_table).find(shard_among(spread, N), spread, Ordering::Acquire, is_match)
    }

    /// Calls `read` with every shard locked, so no thread can insert while it runs. This can't deadlock, because the
    /// locks are acquired in shard order, and no other code waits for a second shard lock while holding one.
    pub(crate) fn with_all_locked<R>(&self, read: impl FnOnce() -> R) -> R {
        let _held: Vec<_> = self.lens.iter().map(Count::lock).collect();
        read()
    }

    /// Returns the entry that `is_match` accepts. If there isn't one, adds the entry that `make` creates and returns
    /// it.
    pub(crate) fn find_or_add(
        &self,
        spread: u64,
        is_match: impl FnMut(u32) -> bool,
        make: impl FnOnce() -> u32,
    ) -> u32 {
        let shard = shard_among(spread, N);
        let mut len = self.lens[shard].lock();
        // Another thread may have inserted it first.
        if let Some(found) = self
            .slot_table
            .find(shard, spread, Ordering::Relaxed, is_match)
        {
            return found;
        }
        let index = make();
        self.slot_table
            .add(shard, len.value as usize, spread, index);
        len.value += 1;
        index
    }
}

/// Selects one of the tables of a `WindowedSlots`.
///
/// Ids are assigned in order, and most lookups of a key happen soon after the youngest id in the key was assigned. So
/// a key belongs to the window of that id, and `1 << IDS` consecutive ids share a window. The tables of the latest
/// windows are small, and they're next to each other in the directory, so a lookup usually hits the cache. With one
/// table for all keys, which is tens of megabytes, nearly every lookup is a cache miss and a page walk.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Window(u32);

type Windows<A> = Growing<AtomicU64, A>;

impl Window {
    pub(crate) const IDS: u32 = 6;
    /// Number of windows that `of_hash` spreads keys over.
    const HASHED: u32 = 64;

    #[inline]
    fn new(group: usize, index: u32) -> Window {
        Window(Windows::<Global>::series(group, index) as u32)
    }

    /// Returns the window of the type `id`.
    #[inline]
    pub fn of_type(id: u32) -> Window {
        Window::new(0, id >> Self::IDS)
    }

    /// Returns the window of the mapper `id`.
    #[inline]
    pub fn of_mapper(id: u32) -> Window {
        Window::new(1, id >> Self::IDS)
    }

    /// Returns the window of the atom `id`. Atoms are numbered in order of first appearance.
    #[inline]
    pub fn of_atom(id: u32) -> Window {
        Window::new(2, id >> Self::IDS)
    }

    /// Returns the window of a key that has no id in it but belongs to declaration `index` of `file`. Most
    /// declarations of a file are visited in order.
    #[inline]
    pub fn of_file_index(file: u32, index: u32) -> Window {
        Window::new(3, Self::HASHED + ((file << 2) | ((index >> 9) & 3)))
    }

    /// Returns the window of any other key.
    #[inline]
    pub fn of_hash<T: std::hash::Hash + ?Sized>(key: &T) -> Window {
        Window::of_hashed(fx_hash(key))
    }

    /// Returns `of_hash` for a key whose `fx_hash` is `hash`.
    #[inline]
    pub fn of_hashed(hash: u64) -> Window {
        Window::new(3, (hash >> 32) as u32 % Self::HASHED)
    }
}

/// A key for a table backed by a `WindowedSlots`.
pub trait Windowed: std::hash::Hash {
    /// True if `in_slot` can return `Some`. The values of a `WindowedMap` with such keys must be `u8`.
    const FITS_IN_SLOT: bool = false;

    fn window(&self) -> Window;

    #[inline(always)]
    fn in_slot(&self) -> Option<KeyInSlot> {
        None
    }
}

/// A key stored in the slot itself. It must be unique in its window, where either all keys have one or none has.
#[derive(Copy, Clone)]
pub struct KeyInSlot {
    pub word: u32,
    pub rest: u16,
}

impl KeyInSlot {
    /// Every step can be undone, so in one window and with one `rest`, equal tags mean equal words.
    #[inline]
    fn spread(self, window: Window) -> u64 {
        let salt =
            (window.0 << 16 ^ window.0 >> 16 ^ u32::from(self.rest)).wrapping_mul(0x85EB_CA6B);
        let mixed = (self.word ^ salt ^ salt >> 16).wrapping_mul(0x9E37_79B1);
        u64::from(window.0) << 32 | u64::from(mixed ^ mixed >> 16)
    }

    /// What the slot has in place of an index.
    #[inline]
    fn with_value(self, value: u8) -> u32 {
        u32::from(self.rest) << 8 | u32::from(value)
    }

    #[inline]
    fn is_in(self, with_value: u32) -> bool {
        with_value >> 8 == u32::from(self.rest)
    }
}

/// Converts a `u8` that's only known as a `V`.
pub struct Byte<V> {
    of_value: fn(V) -> u8,
    to_value: fn(u8) -> V,
}

/// A value of a `WindowedMap`.
pub trait MapValue: Copy {
    const BYTE: Option<Byte<Self>> = None;
}

impl MapValue for u8 {
    const BYTE: Option<Byte<u8>> = Some(Byte {
        of_value: std::convert::identity,
        to_value: std::convert::identity,
    });
}

impl MapValue for () {}
impl MapValue for u32 {}
impl MapValue for crate::types::TypeId {}
impl MapValue for crate::types::MapperId {}
impl<T: Copy> MapValue for Option<T> {}
impl<T: Copy, U: Copy> MapValue for (T, U) {}

/// Returns the hash that a `WindowedSlots` finds `value` by: the window in the upper half, the tag in the lower half.
#[inline]
pub(crate) fn spread_in_window<T: Windowed + ?Sized>(value: &T) -> u64 {
    match value.in_slot() {
        Some(key) => key.spread(value.window()),
        None => spread_of(value.window(), fx_hash(value)),
    }
}

/// Returns `spread_in_window` for a key whose window is `window` and whose `fx_hash` is `hash`.
#[inline]
pub(crate) fn spread_of(window: Window, hash: u64) -> u64 {
    (u64::from(window.0) << 32) | (spread(hash) & u64::from(u32::MAX))
}

pub(crate) struct InWindow;

impl Placement for InWindow {
    /// When a table grows, the old one stays allocated next to the bigger one, so starting smaller uses more memory,
    /// not less.
    const MIN_SLOTS: usize = 32;
    #[inline]
    fn start(tag: u32) -> usize {
        tag as usize
    }
}

/// A `GrowingSlots` with a shard for each `Window`.
pub(crate) struct WindowedSlots<A: Allocator + Clone = Global> {
    /// A series' counter is the window's entry count. Inserting into a window requires its lock.
    slot_table: Slots<InWindow, A, Windows<A>>,
}

impl<A: Alloc> WindowedSlots<A> {
    pub(crate) fn new_in(alloc: A) -> Self {
        WindowedSlots {
            slot_table: Slots::freeing_in(alloc, A::free_when_unread),
        }
    }
}

impl<A: Allocator + Clone> WindowedSlots<A> {
    #[inline(always)]
    pub(crate) fn find(&self, spread: u64, is_match: impl FnMut(u32) -> bool) -> Option<u32> {
        (self.slot_table).find((spread >> 32) as usize, spread, Ordering::Acquire, is_match)
    }

    /// Returns the entry that `is_match` accepts. If there isn't one, adds the entry that `make` creates and returns
    /// it.
    pub(crate) fn find_or_add(
        &self,
        spread: u64,
        is_match: impl FnMut(u32) -> bool,
        make: impl FnOnce() -> u32,
    ) -> u32 {
        let window = (spread >> 32) as usize;
        let mut len = self.slot_table.slots.series().count(window).lock();
        let slots = self.slot_table.slots.get(window, Ordering::Relaxed);
        // Another thread may have inserted it first.
        let free = match slots.is_empty() {
            true => None,
            false => {
                let slot = |at: usize| slots[at].load(Ordering::Relaxed);
                match search::<InWindow>(slots.len(), spread, slot, is_match) {
                    Ok(found) => return found,
                    Err(free) => Some(free),
                }
            }
        };
        let index = make();
        let before = len.value;
        match free {
            Some(free) if !is_too_full(before as usize + 1, slots.len()) => {
                slots[free].store(slot_value(spread, index), Ordering::Release);
            }
            _ => {
                cold_path();
                self.slot_table.add(window, before as usize, spread, index);
            }
        }
        len.value += 1;
        index
    }
}

/// Returns the shard for a hash in a table of `shards` shards, from the hash's top bits. `shards`
/// must be a power of two and at most 256.
#[inline]
pub(crate) fn shard_among(spread: u64, shards: usize) -> usize {
    ((spread >> 56) as usize * shards) >> 8
}

#[inline]
pub(crate) fn spread_hash<T: std::hash::Hash + ?Sized>(value: &T) -> u64 {
    spread(fx_hash(value))
}

pub(crate) const SHARDS: usize = MAP_SHARDS;

/// Number of lists that a `ShardedMap` splits its entries into, by the top bits of their hashes. Every insert writes to
/// its list's length, so several lists spread out that contention. Every lookup reads its list's header, so the count
/// is small.
const LISTS: usize = 8;

/// A concurrent memo table. Two threads may compute the same entry, but they compute the same value.
/// A lookup is lock-free and doesn't write to shared memory. An insert locks one of the `N` shards.
pub struct ShardedMap<K, V, A: Allocator + Clone = Global, const N: usize = MAP_SHARDS> {
    /// Maps a hash to an entry's index in its list.
    slot_table: Box<GrowingSlots<A, N>, A>,
    entries: Box<[AppendVec<(K, V), A>; LISTS], A>,
}

impl<K, V, A: Allocator + Clone + Default, const N: usize> Default for ShardedMap<K, V, A, N> {
    fn default() -> Self {
        Self::new_in(A::default())
    }
}

impl<K, V, A: Allocator + Clone, const N: usize> ShardedMap<K, V, A, N> {
    pub fn new_in(alloc: A) -> Self {
        let list = |_| AppendVec::new_in(alloc.clone());
        ShardedMap {
            slot_table: Box::new_in(GrowingSlots::new_in(alloc.clone()), alloc.clone()),
            entries: Box::new_in(std::array::from_fn(list), alloc.clone()),
        }
    }

    #[inline]
    fn list(&self, spread: u64) -> &AppendVec<(K, V), A> {
        &self.entries[shard_among(spread, LISTS)]
    }
}

impl<K: std::hash::Hash + Eq, V, A: Allocator + Clone, const N: usize> ShardedMap<K, V, A, N> {
    #[cfg(any(test, feature = "test_support"))]
    pub fn entries(&self) -> usize {
        self.entries.iter().map(|list| list.len() as usize).sum()
    }

    /// Returns the value of `key`. Stored values never move.
    #[inline]
    pub fn get_ref<Q>(&self, key: &Q) -> Option<&V>
    where
        K: std::borrow::Borrow<Q>,
        Q: std::hash::Hash + Eq + ?Sized,
    {
        let spread = spread_hash(key);
        let list = self.list(spread);
        (self.slot_table)
            .find(spread, |i| list.get(i).0.borrow() == key)
            .map(|i| &list.get(i).1)
    }

    /// Inserts `value` unless `key` already has a value. Returns the stored value.
    pub fn insert_ref(&self, key: K, value: V) -> &V {
        let spread = spread_hash(&key);
        let list = self.list(spread);
        let entry = std::cell::RefCell::new(Some((key, value)));
        let index = self.slot_table.find_or_add(
            spread,
            |i| {
                entry
                    .borrow()
                    .as_ref()
                    .is_some_and(|e| list.get(i).0 == e.0)
            },
            || list.push(entry.borrow_mut().take().unwrap()),
        );
        &list.get(index).1
    }
}

/// A `ShardedMap` backed by a `WindowedSlots`. Every `spread` argument is `spread_in_window(key)`.
pub(crate) struct WindowedMap<K, V, A: Allocator + Clone = Global> {
    /// Maps a hash to an entry's index in `entries`.
    slot_table: Box<WindowedSlots<A>, A>,
    entries: Box<AppendVecInRuns<(K, V), A>, A>,
}

impl<K, V, A: Alloc> WindowedMap<K, V, A> {
    pub(crate) fn new_in(alloc: A) -> Self {
        let entries = AppendVecInRuns::new_in(alloc.clone());
        WindowedMap {
            slot_table: Box::new_in(WindowedSlots::new_in(alloc.clone()), alloc.clone()),
            entries: Box::new_in(entries, alloc),
        }
    }
}

impl<K: Windowed + Eq, V: MapValue, A: Allocator + Clone> WindowedMap<K, V, A> {
    #[cfg(test)]
    pub(crate) fn entries(&self) -> usize {
        self.entries.count()
    }

    #[inline(always)]
    fn in_slot(key: &K) -> Option<(KeyInSlot, Byte<V>)> {
        const {
            assert!(
                !K::FITS_IN_SLOT || V::BYTE.is_some(),
                "a slot only has room for a `u8`"
            )
        };
        key.in_slot().zip(V::BYTE)
    }

    #[inline(always)]
    pub(crate) fn get(&self, spread: u64, key: &K) -> Option<V> {
        if let Some((key, byte)) = Self::in_slot(key) {
            let found = self.slot_table.find(spread, |it| key.is_in(it))?;
            return Some((byte.to_value)(found as u8));
        }
        let list = &*self.entries;
        (self.slot_table)
            .find(spread, |i| list.get(i).0 == *key)
            .map(|i| list.get(i).1)
    }

    /// Inserts `value` unless `key` already has a value. Returns true if `value` was inserted.
    pub(crate) fn add_if_absent(&self, spread: u64, key: &K, value: V) -> bool
    where
        K: Clone,
    {
        if let Some((key, byte)) = Self::in_slot(key) {
            return self.add_in_slot_if_absent(spread, key.with_value((byte.of_value)(value)));
        }
        let list = &*self.entries;
        let mut is_added = false;
        self.slot_table.find_or_add(
            spread,
            |i| list.get(i).0 == *key,
            || {
                is_added = true;
                list.push((key.clone(), value))
            },
        );
        is_added
    }

    fn add_in_slot_if_absent(&self, spread: u64, with_value: u32) -> bool {
        let mut is_added = false;
        self.slot_table.find_or_add(
            spread,
            |other| other >> 8 == with_value >> 8,
            || {
                is_added = true;
                with_value
            },
        );
        is_added
    }

    /// Set in a result of `push` that isn't an index, but `KeyInSlot::with_value`.
    const IN_SLOT: u32 = 1 << 31;

    /// The first half of `add_if_absent`, which takes no lock. Puts the pair where `add_pushed_if_absent` finds it, and
    /// returns its index. No lookup finds it yet. A pair that's never added stays allocated, and nothing refers to it.
    pub(crate) fn push(&self, key: &K, value: V) -> u32
    where
        K: Clone,
    {
        match Self::in_slot(key) {
            Some((key, byte)) => key.with_value((byte.of_value)(value)) | Self::IN_SLOT,
            None => self.entries.push((key.clone(), value)),
        }
    }

    /// Inserts the pair at `index`, which `push` returned, unless its key already has a value. Returns true
    /// if it was inserted.
    pub(crate) fn add_pushed_if_absent(&self, spread: u64, index: u32) -> bool {
        if index & Self::IN_SLOT != 0 {
            return self.add_in_slot_if_absent(spread, index & !Self::IN_SLOT);
        }
        let list = &*self.entries;
        let key = &list.get(index).0;
        let mut is_added = false;
        self.slot_table.find_or_add(
            spread,
            |i| list.get(i).0 == *key,
            || {
                is_added = true;
                index
            },
        );
        is_added
    }
}

#[cfg(test)]
mod tests {
    use super::OrderedSet;

    #[test]
    fn an_ordered_set_keeps_insertion_order_at_any_length() {
        let mut keys = OrderedSet::default();
        assert_eq!(keys.index_of(0u32), None);
        for round in 0..2 {
            for key in 0..40u32 {
                assert_eq!(keys.insert_full(key * 7), (key as usize, round == 0));
            }
        }
        assert_eq!(keys.index_of(39 * 7), Some(39));
        assert!(keys.index_of(1).is_none() && keys.insert(1) && !keys.insert(1));
        assert!(
            keys.into_keys()
                .into_iter()
                .eq((0..40).map(|key| key * 7).chain([1]))
        );
    }
}
