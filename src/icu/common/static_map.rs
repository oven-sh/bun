//! Process-wide maps. A value is built before locking, and dropped after unlocking if another thread was first.

use crate::common::maps::Map;
use crate::common::memory::{
    Appendable, check_oom, insert_within_capacity, try_box, try_map_reserve, try_with_capacity,
};
use crate::common::utypes::UErrorCode;
use crate::sys::ptr::AtomicRef;
use bun_core::Mutex;
use std::borrow::Borrow;
use std::hash::{BuildHasher, BuildHasherDefault, Hash};
use std::sync::OnceLock;

/// Cloning a `V` must not allocate: a `&'static`, an `Arc`, a number.
pub(crate) struct StaticMap<K, V>(Mutex<Map<K, V>>);

impl<K: Eq + Hash, V> StaticMap<K, V> {
    pub(crate) const fn new() -> Self {
        Self(Mutex::new(Map::with_hasher(BuildHasherDefault::new())))
    }

    pub(crate) fn with_lock<R>(&self, f: impl FnOnce(&mut Map<K, V>) -> R) -> R {
        f(&mut self.0.lock())
    }

    pub(crate) fn get<Q: Eq + Hash + ?Sized>(&self, key: &Q) -> Option<V>
    where
        K: Borrow<Q>,
        V: Clone,
    {
        self.with_lock(|map| map.get(key).cloned())
    }

    /// Returns the value for `key`, or inserts the result of `finish`, which runs under the lock.
    pub(crate) fn get_or_insert_with(
        &self,
        key: K,
        finish: impl FnOnce() -> V,
    ) -> Result<V, UErrorCode>
    where
        V: Clone,
    {
        self.get_or_insert_by(
            (key, finish),
            |map, new| map.get(&new.0).cloned(),
            |(key, finish)| (key, finish()),
        )
    }

    /// Returns the result of `find`, or inserts `finish(new)`. The key may borrow from the value.
    pub(crate) fn get_or_insert_by<T>(
        &self,
        new: T,
        find: impl FnOnce(&Map<K, V>, &T) -> Option<V>,
        finish: impl FnOnce(T) -> (K, V),
    ) -> Result<V, UErrorCode>
    where
        V: Clone,
    {
        let result = self.with_reserved(|map| match find(map, &new) {
            Some(found) => (found, Some(new)),
            None => {
                let (key, value) = finish(new);
                insert_within_capacity(map, key, value.clone());
                (value, None)
            }
        });
        result.map(|(value, _unused)| value)
    }

    /// Runs `f` under the lock, with spare capacity for one entry.
    pub(crate) fn with_reserved<R>(
        &self,
        f: impl FnOnce(&mut Map<K, V>) -> R,
    ) -> Result<R, UErrorCode> {
        let mut map = self.0.lock();
        try_map_reserve(&mut map, 1)?;
        Ok(f(&mut map))
    }

    /// Moves the entries that match `predicate` to `out`, up to the capacity of `out`.
    pub(crate) fn drain_matching(
        &self,
        out: &mut Vec<(K, V)>,
        predicate: impl FnMut(&K, &mut V) -> bool,
    ) {
        let spare = out.capacity() - out.len();
        self.with_lock(|map| {
            map.extract_if(predicate)
                .take(spare)
                .for_each(|entry| out.add(entry))
        });
    }
}

/// Only grows. Perf: it is read without a lock, for which threads would queue, and shares its cache line with no other lock.
#[repr(align(64))]
pub(crate) struct StaticSet<T: 'static> {
    table: AtomicRef<Table<T>>,
    len: Mutex<usize>,
}

struct Table<T: 'static> {
    /// None, or a power of two of which a quarter is free.
    slots: Vec<OnceLock<(u32, T)>>,
    /// It is leaked, as other threads may still read it. This keeps it reachable for leak checks.
    _outgrown: Option<&'static Self>,
}

#[inline(always)]
pub(crate) fn hash_of(key: impl Hash) -> u32 {
    bun_wyhash::BuildHasher::default().hash_one(key) as u32
}

impl<T: Copy> StaticSet<T> {
    pub(crate) const fn new() -> Self {
        let empty = const {
            &Table {
                slots: Vec::new(),
                _outgrown: None,
            }
        };
        Self {
            table: AtomicRef::new(empty),
            len: Mutex::new(0),
        }
    }

    /// Can miss what another thread inserts at the same time.
    #[inline(always)]
    pub(crate) fn find(&self, hash: u32, matches: impl Fn(T) -> bool) -> Option<T> {
        let mut candidates = self.table.get().probe(hash).map_while(OnceLock::get);
        let found = candidates.find(|it| it.0 == hash && matches(it.1));
        found.map(|it| it.1)
    }

    /// Returns what matches `new`, or inserts `finish(new)`, which runs under the lock.
    pub(crate) fn find_or_insert<N>(
        &self,
        hash: u32,
        new: N,
        matches: impl Fn(T, &N) -> bool,
        finish: impl FnOnce(N) -> T,
    ) -> Result<T, UErrorCode> {
        check_oom()?;
        let mut len = self.len.lock();
        if let Some(found) = self.find(hash, |it| matches(it, &new)) {
            return Ok(found);
        }
        if 4 * (*len + 1) > 3 * self.table.get().slots.len() {
            self.table.set(self.table.get().grow()?);
        }
        let item = finish(new);
        self.table.get().add(hash, item);
        *len += 1;
        Ok(item)
    }
}

impl<T: Copy> Table<T> {
    /// The steps grow, so that it soon leaves a run of chosen keys. It still reaches all slots.
    #[inline(always)]
    fn probe(&self, hash: u32) -> impl Iterator<Item = &OnceLock<(u32, T)>> {
        let (mask, mut at) = (self.slots.len().wrapping_sub(1), hash as usize);
        (0..).map_while(move |step| {
            at = (at + step) & mask;
            self.slots.get(at)
        })
    }

    fn add(&self, hash: u32, item: T) {
        if let Some(free) = self.probe(hash).find(|slot| slot.get().is_none()) {
            free.get_or_init(|| (hash, item));
        }
    }

    fn grow(&'static self) -> Result<&'static Self, UErrorCode> {
        let len = (2 * self.slots.len()).max(16);
        let mut slots = try_with_capacity(len)?;
        slots.resize_with(len, OnceLock::new);
        let _outgrown = Some(self);
        let grown = try_box(Self { slots, _outgrown })?;
        for &(hash, item) in self.slots.iter().filter_map(OnceLock::get) {
            grown.add(hash, item);
        }
        Ok(Box::leak(grown))
    }
}
