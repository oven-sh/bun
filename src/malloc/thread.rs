//! The start and end of threads and of the process, and `fork`.

use core::sync::atomic::Ordering::{Acquire, Release, SeqCst};
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize};

use crate::bitmap::Stash;
use crate::cell::{Link, Plain};
use crate::heap::{HEAPS, Heap, MAIN, RECENT};
use crate::inbox::Inbox;
use crate::list::List;
use crate::lock::Lock;
use crate::meta::{Pool, PoolLinks, Pooled, Record};
use crate::options::{self, Opt};
use crate::page::Page;
use crate::shard::Shard;
use crate::spares::Spares;
use crate::{arena, map, orphans, os, sample, scavenger, slab, stats, sweep};

#[repr(C)]
pub(crate) struct Thread {
    /// Of the main heap.
    pub(crate) main: Shard,
    /// From 1. New for each thread, which would otherwise take the orphans of the record's last one for its own.
    pub(crate) number: AtomicU32,
    /// From 1. For locks: `number` wraps around, so two live threads can share it.
    pub(crate) record_number: AtomicU32,
    pub(crate) park: AtomicU32,
    pub(crate) spares: Spares,
    /// For single slices and for runs of them, so that the two take new memory in different places.
    pub(crate) homes: [arena::Home; 2],
    /// The classes that needed more than a light slice since the last sweep.
    pub(crate) heavy_classes: AtomicU64,
    /// Shards of heaps in which this was not the first thread to allocate. They may have been reused since.
    pub(crate) recent: [Link<Shard>; RECENT],
    pub(crate) spare_heap: Link<Heap>,
    /// Guards `shards`. Without it, the thread only touches a shard on behalf of a call that uses its heap.
    pub(crate) lock: Lock,
    shards: Link<Shard>,
    pub(crate) random: AtomicU64,
    /// On Windows: when it may again wait for memory that it was refused.
    #[cfg(windows)]
    pub(crate) waits_from: AtomicU64,
    /// A sweep ends an epoch if that has lasted for `purge_holes_min_interval`.
    pub(crate) next_epoch_at: AtomicU64,
    /// Since an epoch last ended with the thread idle.
    pub(crate) allocated_buffers: AtomicBool,
    /// The last sweep asked for another because of recent orphans.
    pub(crate) looks_again: AtomicBool,
    /// In how many recent epochs the thread allocated large buffers, and how many ended since.
    pub(crate) buffer_epochs: AtomicU8,
    pub(crate) epochs_without_buffers: AtomicU8,
    /// Its share of `purge_holes_large_floor`.
    pub(crate) bytes_kept: AtomicUsize,
    links: PoolLinks<Thread>,
    pub(crate) bitmaps: Stash,
    pub(crate) inbox: Inbox,
}

impl Record for Thread {}
impl Pooled for Thread {
    fn links(&self) -> &PoolLinks<Thread> {
        &self.links
    }

    fn init(&self, number: u32) {
        self.record_number.set(number);
    }
}

pub(crate) static THREADS: Pool<Thread> = Pool::ZERO;
/// Stands in for a thread that has not allocated yet, so that the fast paths need not ask. Never written.
pub(crate) static NOT_STARTED: Thread = Thread::ZERO;
/// The same for a thread that is running its last destructors.
static ENDED: Thread = Thread::ZERO;

static INIT_LOCK: Lock = Lock::new();

pub(crate) fn init_process() {
    static IS_DONE: AtomicBool = AtomicBool::new(false);
    static CAN_ALLOCATE: AtomicBool = AtomicBool::new(false);
    if IS_DONE.load(Acquire) {
        return;
    }
    let guard = INIT_LOCK.lock();
    if CAN_ALLOCATE.get() {
        return;
    }
    os::init();
    stats::STARTED_AT.set(os::now());
    options::read_environment();
    MAIN.is_alive.set(true);
    sample::init();
    if cfg!(bun_hardened) {
        slab::ORDER_KEY.set(os::random() | 1);
    }
    map::init();
    arena::reserve_at_start();
    CAN_ALLOCATE.set(true);
    // A preloaded library may allocate for this.
    #[cfg(unix)]
    os::create_exit_key();
    IS_DONE.store(true, Release);
    drop(guard);
    // The C library may allocate for this.
    #[cfg(unix)]
    os::at_fork(fork::prepare, fork::parent, fork::child);
}

impl Thread {
    #[inline(always)]
    pub(crate) fn is_started(&self) -> bool {
        self.number.get() != 0
    }

    #[inline(always)]
    pub(crate) fn current() -> Option<&'static Thread> {
        Some(os::tls::get())
            .filter(|it| it.is_started())
            .or_else(|| Thread::start(true))
    }

    /// Freeing can do without a record, and nothing may be left to end a second one.
    #[inline]
    pub(crate) fn current_for_free() -> Option<&'static Thread> {
        Some(os::tls::get())
            .filter(|it| it.is_started())
            .or_else(Thread::start_for_free)
    }

    /// glibc frees a few blocks after a thread's last destructor, with a lock held that `pthread_create` needs.
    #[cold]
    fn start_for_free() -> Option<&'static Thread> {
        #[cfg(all(target_os = "linux", target_env = "gnu"))]
        {
            #[thread_local]
            static FREES: core::cell::Cell<u8> = core::cell::Cell::new(0);
            if let Some(count) = FREES.get().checked_add(1) {
                FREES.set(count);
                return None;
            }
        }
        (!core::ptr::eq(os::tls::get(), &raw const ENDED)).then(|| Thread::start(false))?
    }

    #[cold]
    fn start(may_spawn: bool) -> Option<&'static Thread> {
        init_process();
        if os::tls::get().is_started() {
            os::call_at_thread_exit(os::tls::get());
            return Some(os::tls::get());
        }
        let thread = THREADS.take()?;
        thread.number.set(orphans::new_thread_number());
        thread.attach(&thread.main, &MAIN);
        #[cfg(windows)]
        thread.waits_from.set(0);
        os::tls::set(thread);
        os::call_at_thread_exit(thread);
        stats::THREADS.add(1);
        if may_spawn && stats::THREADS.current() > 1 {
            scavenger::start();
        }
        Some(thread)
    }

    pub(crate) fn end(&'static self) {
        scavenger::unpark(self);
        while let Some((shard, heap)) = self.any_shard() {
            heap.abandon(shard, self);
        }
        if let Some(heap) = self.spare_heap.take() {
            HEAPS.put(heap);
        }
        self.spares.release_all();
        self.homes.iter().for_each(arena::Home::leave);
        sweep::forget(self);
        stats::THREADS.sub(1);
        os::tls::set(&ENDED);
        THREADS.put(self);
    }

    fn any_shard(&self) -> Option<(&'static Shard, &'static Heap)> {
        let _guard = self.lock.lock();
        let shard = self.shards.get()?;
        Some((shard, shard.heap.get()?))
    }

    /// The caller has the lock.
    pub(crate) fn shards(&self) -> impl Iterator<Item = &'static Shard> {
        core::iter::successors(self.shards.get(), |shard| shard.next_of_thread.get())
    }

    pub(crate) fn attach(
        &'static self,
        shard: &'static Shard,
        heap: &'static Heap,
    ) -> &'static Shard {
        let _guard = self.lock.lock();
        shard.heap.set(Some(heap));
        shard.thread.set(Some(self));
        shard.previous_of_thread.set(None);
        shard.next_of_thread.set(self.shards.get());
        if let Some(next) = self.shards.get() {
            next.previous_of_thread.set(Some(shard));
        }
        self.shards.set(Some(shard));
        shard
    }

    /// `dispose` gets hold of each page.
    pub(crate) fn detach(&self, shard: &Shard, dispose: &dyn Fn(&'static Page)) {
        let _guard = self.lock.lock();
        let pages = shard.current_pages().chain(shard.listed_pages());
        pages.for_each(|page| dispose(shard.remove(page)));
        let (previous, next) = (shard.previous_of_thread.get(), shard.next_of_thread.get());
        previous
            .map_or(&self.shards, |it| &it.next_of_thread)
            .set(next);
        if let Some(next) = next {
            next.previous_of_thread.set(previous);
        }
        shard.thread.set(None);
        shard.heap.set(None);
    }

    /// Files the pages that other threads freed in. Returns whether there were any.
    #[inline(always)]
    pub(crate) fn read_inbox(&'static self) -> bool {
        #[cold]
        fn lock_and_read(thread: &'static Thread) {
            let _guard = thread.lock.lock();
            thread.read_inbox_with_lock();
        }
        (!self.inbox.is_empty())
            .then(|| lock_and_read(self))
            .is_some()
    }

    pub(crate) fn read_inbox_with_lock(&'static self) {
        let file = |shard: &Shard, page: &'static Page| {
            page.is_in_inbox.store(false, SeqCst);
            if page.has_remote.load(SeqCst) && page.list() != List::CURRENT {
                shard.file(page);
            }
        };
        let Some(pages) = self.inbox.take() else {
            for shard in self.shards() {
                let pages = shard.current_pages().chain(shard.listed_pages());
                pages
                    .filter(|it| it.is_in_inbox.get())
                    .for_each(|page| file(shard, page));
            }
            return;
        };
        for page in pages.filter(|page| page.thread.is(self)) {
            let quickly = page.heap().find_shard_quickly(self);
            let shard = quickly.or_else(|| self.shards().find(|it| it.heap.is(page.heap())));
            shard.inspect(|shard| file(shard, page));
        }
    }

    /// Only a thread that goes idle and then needs large buffers again keeps free ones.
    pub(crate) fn buffers_to_keep(&self) -> usize {
        match self.buffer_epochs.get() {
            0 | 1 => 0,
            _ => Opt::PurgeHolesLargeFloor.amount(),
        }
    }
}

/// If so, the handler of a signal must not wait for a thread that allocates.
#[cfg(unix)]
pub fn is_thread_holding_lock() -> bool {
    fork::all().any(Lock::is_held_by_this_thread)
}

/// The child must not inherit a lock that another thread has.
#[cfg(unix)]
mod fork {
    use super::*;
    use crate::shard::SHARDS;
    use crate::{bitmap, heap, meta, profile};

    /// Once these are held, no record is added.
    static OUTER: [&Lock; 4] = [&INIT_LOCK, &THREADS.lock, &HEAPS.lock, &SHARDS.lock];

    /// In the order in which they nest.
    fn inner() -> impl Iterator<Item = &'static Lock> {
        (heap::all().map(|it| &it.lock))
            .chain(THREADS.all().map(|it| &it.lock))
            .chain(THREADS.all().map(|it| &it.inbox.lock))
            .chain(heap::all().map(|it| &it.orphans.lock))
            .chain(orphans::OF_MAIN_HEAP.iter().map(|it| &it.lock))
            .chain([&profile::LOCK, &arena::GROW_LOCK, &arena::PURGE_LOCK])
            .chain([&arena::MAP_LOCK])
            .chain([&map::LOCK, &bitmap::LOCK, &meta::LOCK])
    }

    pub(super) fn all() -> impl Iterator<Item = &'static Lock> {
        inner().chain(OUTER)
    }

    /// Only whoever has the allocator's locks uses this.
    #[cfg(target_env = "gnu")]
    static HAS_STREAM_LIST: AtomicBool = AtomicBool::new(false);

    pub(super) extern "C" fn prepare() {
        // Another library's handler may allocate next, and only a thread with a record can enter its own locks.
        _ = Thread::current();
        // `fork` takes it next, and whoever has it may be waiting for a stream whose holder allocates.
        // Otherwise it stays free, since a later handler may wait for a thread that opens a stream.
        #[cfg(target_env = "gnu")]
        let has_stream_list = os::does_c_library_allocate_here();
        #[cfg(target_env = "gnu")]
        if has_stream_list {
            os::_IO_list_lock();
        }
        OUTER.into_iter().for_each(Lock::hold);
        inner().for_each(Lock::hold);
        #[cfg(target_env = "gnu")]
        HAS_STREAM_LIST.set(has_stream_list);
    }

    pub(super) extern "C" fn parent() {
        #[cfg(target_env = "gnu")]
        if HAS_STREAM_LIST.get() {
            os::_IO_list_unlock();
        }
        all().for_each(Lock::unlock);
    }

    pub(super) extern "C" fn child() {
        scavenger::did_fork();
        all().for_each(Lock::unlock);
        // Not an unlock: glibc has reset it already if there were other threads.
        #[cfg(target_env = "gnu")]
        if HAS_STREAM_LIST.get() {
            os::_IO_list_resetlock();
        }
    }
}

#[cfg(all(test, not(miri)))]
mod tests {
    extern crate std;

    use super::*;

    #[test]
    #[cfg(unix)]
    fn a_thread_knows_whether_it_holds_a_lock() {
        let guard = crate::profile::LOCK.lock();
        assert!(is_thread_holding_lock());
        let by_another = std::thread::scope(|it| it.spawn(is_thread_holding_lock).join());
        drop(guard);
        assert!(!by_another.unwrap() && !is_thread_holding_lock());
    }

    #[test]
    fn a_free_does_not_start_an_ended_thread_again() {
        let body = || {
            Thread::current().unwrap().end();
            let is_ended = (0..1000).all(|_| Thread::current_for_free().is_none());
            assert!(Thread::current().is_some() && is_ended);
        };
        std::thread::scope(|scope| scope.spawn(body).join().unwrap());
    }

    #[test]
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    fn only_many_frees_start_a_thread() {
        let body = || {
            let frees = (0..1000).take_while(|_| Thread::current_for_free().is_none());
            assert!((100..1000).contains(&frees.count()));
        };
        std::thread::scope(|scope| scope.spawn(body).join().unwrap());
    }

    #[test]
    #[cfg(unix)]
    fn a_later_fork_handler_can_make_a_threads_first_allocation() {
        init_process();
        let body = || {
            fork::prepare();
            let block = crate::mi_malloc(8);
            fork::parent();
            assert!(!block.is_null());
        };
        std::thread::scope(|scope| scope.spawn(body).join().unwrap());
    }
}
