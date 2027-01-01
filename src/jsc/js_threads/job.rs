//! What a thread remembers until its job and the microtasks of that have run. It has it on whatever VM it runs, and other threads that run meanwhile do not end it.

use core::cell::RefCell;
use core::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use bun_collections::HashMap;
use bun_threading::Guarded;

use super::runner::current_id;
use crate::virtual_machine::VirtualMachine;

/// The last that were added, between `LIMIT` and twice as many.
struct Latest<K, V, const LIMIT: usize> {
    newer: HashMap<K, V>,
    older: HashMap<K, V>,
    has_dropped_some: bool,
}

impl<K: Eq + core::hash::Hash + Copy, V: Clone, const LIMIT: usize> Latest<K, V, LIMIT> {
    fn new() -> Self {
        Self {
            newer: HashMap::default(),
            older: HashMap::default(),
            has_dropped_some: false,
        }
    }

    fn get(&mut self, key: K) -> Option<V> {
        if let Some(found) = self.newer.get(&key) {
            return Some(found.clone());
        }
        let found = self.older.remove(&key)?;
        self.add(key, found.clone());
        Some(found)
    }

    /// It does not count as another use, which could push out others.
    fn peek(&self, key: K) -> Option<V> {
        self.newer
            .get(&key)
            .or_else(|| self.older.get(&key))
            .cloned()
    }

    fn add(&mut self, key: K, value: V) {
        if self.newer.len() == LIMIT {
            self.has_dropped_some |= !self.older.is_empty();
            self.older = core::mem::take(&mut self.newer);
        }
        self.newer.insert(key, value);
    }

    fn remove(&mut self, key: K) {
        self.newer.remove(&key);
        self.older.remove(&key);
    }
}

/// False for one that was forgotten after some were dropped.
type Ids = Latest<u64, bool, 256>;

/// Its ID, which is that of no other Thread of the same root, and the address of what it shares with those.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Thread {
    id: u64,
    group: usize,
}

impl Thread {
    fn current() -> Self {
        let vm = VirtualMachine::get();
        Self {
            id: current_id(vm),
            group: match vm.js_thread_group() {
                Some(group) => Arc::as_ptr(group).addr(),
                None => core::ptr::from_ref(vm).addr(),
            },
        }
    }

    fn shard(self) -> &'static Shard {
        &SHARDS[(self.id % SHARDS.len() as u64) as usize]
    }
}

/// A Thread that ends with its function ends no job here. So an entry can be that of one that is gone.
/// Boxed, so that an unused shard is all zeros and takes no room in the executable.
type Shard = Guarded<Option<Box<Latest<Thread, Arc<Guarded<Ids>>, 32>>>>;

/// Relaxed: only a Thread that has called `remember` has to see it set.
static IS_USED: AtomicBool = AtomicBool::new(false);
static SHARDS: [Shard; 64] = [const { Guarded::new(None) }; 64];

/// The one that has run here last.
#[thread_local]
static RECENT: RefCell<Option<(Thread, Arc<Guarded<Ids>>)>> = RefCell::new(None);

fn with_ids_of_this_thread<R>(creates: bool, f: impl FnOnce(&mut Ids) -> R) -> Option<R> {
    let this = Thread::current();
    let mut recent = RECENT.borrow_mut();
    if let Some((_, ids)) = recent.as_ref().filter(|(it, _)| *it == this) {
        return Some(f(&mut ids.lock()));
    }
    let mut shard = this.shard().lock();
    let threads = shard.get_or_insert_with(|| Box::new(Latest::new()));
    let ids = match threads.get(this) {
        Some(ids) => ids,
        None if !creates => return None,
        None => {
            let ids = Arc::new(Guarded::new(Ids::new()));
            threads.add(this, Arc::clone(&ids));
            ids
        }
    };
    let result = f(&mut ids.lock());
    *recent = Some((this, ids));
    Some(result)
}

pub(crate) fn remember(id: u64) {
    if !IS_USED.load(Ordering::Relaxed) {
        IS_USED.store(true, Ordering::Relaxed);
    }
    with_ids_of_this_thread(true, |ids| {
        if ids.peek(id).is_none() {
            ids.add(id, true);
        }
    });
}

pub(crate) fn forget(id: u64) {
    with_ids_of_this_thread(false, |ids| {
        ids.remove(id);
        if ids.has_dropped_some {
            ids.add(id, false);
        }
    });
}

/// Or may have had to drop it.
pub(crate) fn remembers(id: u64) -> bool {
    with_ids_of_this_thread(false, |ids| ids.peek(id).unwrap_or(ids.has_dropped_some))
        .unwrap_or(false)
}

/// The job and its microtasks have run.
#[inline]
pub(crate) fn did_end() {
    #[cold]
    fn forget_all() {
        let this = Thread::current();
        RECENT.borrow_mut().take_if(|(it, _)| *it == this);
        if let Some(threads) = &mut *this.shard().lock() {
            threads.remove(this);
        }
    }

    if IS_USED.load(Ordering::Relaxed) {
        forget_all();
    }
}

/// The native thread is about to end.
pub(super) fn destroy() {
    RECENT.take();
}
