//! A set of blocks that can be freed at once. Any thread can allocate in it, each in a shard of its own.

use core::ptr;
use core::sync::atomic::Ordering::Relaxed;
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize};

use crate::arena::{Arena, Source};
use crate::cell::{Link, Plain};
use crate::domain::{self, Binding, Cells};
use crate::lock::Lock;
use crate::meta::{Pool, PoolLinks, Pooled, Record};
use crate::orphans::{self, Orphans};
use crate::page::Page;
use crate::report::{Misuse, misuse};
use crate::shard::{SHARDS, Shard};
use crate::thread::{THREADS, Thread};
use crate::{map, os};

#[repr(C)]
pub struct Heap {
    /// For the first thread that allocates. The main heap has its shards in the threads' records instead.
    first: Shard,
    /// Guards `others`, and which thread a shard is for.
    pub(crate) lock: Lock,
    pub(crate) is_alive: AtomicBool,
    others: Link<Shard>,
    /// The only one to allocate from, if any.
    pub(crate) arena: Link<Arena>,
    pub(crate) domain: AtomicU8,
    /// Set if an address may not change its block size.
    pub(crate) typed: Link<Binding>,
    /// The place in `Thread::recent` that no other heap has, or 0.
    slot: AtomicUsize,
    pub(crate) sequence: AtomicUsize,
    links: PoolLinks<Heap>,
    pub(crate) orphans: Orphans,
}

impl Record for Heap {}
impl Pooled for Heap {
    fn links(&self) -> &PoolLinks<Heap> {
        &self.links
    }
}

/// The places in `Thread::recent`: those that heaps share, and then one for each permanent heap.
pub(crate) const PASSING: usize = 16;
pub(crate) const RECENT: usize = PASSING + if domain::ENABLED { 48 } else { 0 };

pub(crate) static MAIN: Heap = Heap::ZERO;
pub(crate) static HEAPS: Pool<Heap> = Pool::ZERO;
pub(crate) static CREATED: AtomicUsize = AtomicUsize::new(1);

/// Alive or not.
pub(crate) fn all() -> impl Iterator<Item = &'static Heap> {
    core::iter::once(&MAIN).chain(HEAPS.all())
}

/// In use or not.
pub(crate) fn all_shards() -> impl Iterator<Item = &'static Shard> {
    let of_threads = THREADS.all().map(|thread| &thread.main);
    HEAPS
        .all()
        .map(|it| &it.first)
        .chain(of_threads)
        .chain(SHARDS.all())
}

impl Heap {
    pub(crate) fn new(arena: Option<&'static Arena>) -> Option<&'static Heap> {
        let spare = Thread::current()?.spare_heap.take();
        let heap = spare.or_else(|| HEAPS.take())?;
        heap.arena.set(arena);
        heap.domain.set(0);
        heap.typed.set(None);
        heap.sequence.set(CREATED.fetch_add(1, Relaxed));
        heap.is_alive.set(true);
        Some(heap)
    }

    #[inline(always)]
    pub(crate) fn is_main(&self) -> bool {
        ptr::eq(self, &raw const MAIN)
    }

    /// Whether it does not share its slices with the main heap.
    #[inline]
    pub(crate) fn is_confined(&self) -> bool {
        self.arena.get().is_some() || (domain::ENABLED && self.domain.get() != 0)
    }

    /// Where pages of the class and of so many slices come from.
    #[inline]
    pub(crate) fn source(&self, class: usize, slices: usize) -> Option<Source> {
        if let Some(arena) = self.arena.get() {
            return Some(Source::Arena(arena));
        }
        Some(match (self.domain.get(), self.typed.get()) {
            (1.., Some(binding)) if domain::ENABLED => {
                Source::Cells(Cells::of(binding, class, slices)?)
            }
            (domain @ 1.., None) if domain::ENABLED => Source::Domain(domain.into()),
            _ => Source::Shared,
        })
    }

    /// For a heap that is never destroyed: each thread that uses it remembers its shard. Returns false if too many are.
    pub(crate) fn make_permanent(&self) -> bool {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        if self.is_main() {
            return false;
        }
        if self.slot.get() == 0 {
            let slot = PASSING + COUNT.fetch_add(1, Relaxed);
            self.slot.set(slot);
        }
        self.slot.get() < RECENT
    }

    fn is_permanent(&self) -> bool {
        self.slot.get() != 0 || self.typed.get().is_some()
    }

    /// The caller has the lock.
    fn shards(&'static self) -> impl Iterator<Item = &'static Shard> {
        let first = Some(&self.first).filter(|it| it.heap.is(self));
        let others = core::iter::successors(self.others.get(), |it| it.next_of_heap.get());
        first.into_iter().chain(others)
    }

    #[inline(always)]
    fn recent_shard<'a>(&self, me: &'a Thread) -> &'a Link<Shard> {
        match self.slot.get() {
            slot @ 1..RECENT if domain::ENABLED => &me.recent[slot],
            _ => &me.recent[self.sequence.get() % PASSING],
        }
    }

    #[inline(always)]
    pub(crate) fn find_shard_quickly(&'static self, me: &'static Thread) -> Option<&'static Shard> {
        if self.first.thread.is(me) {
            return Some(&self.first);
        }
        if self.is_main() {
            return Some(&me.main);
        }
        let shard = self.recent_shard(me).get_relaxed()?;
        (ptr::eq(shard.heap.get()?, self) && shard.thread.is(me)).then_some(shard)
    }

    pub(crate) fn find_shard(&'static self, me: &'static Thread) -> Option<&'static Shard> {
        self.find_shard_quickly(me).or_else(|| {
            self.others.get()?;
            let _guard = self.lock.lock();
            let shard = self.shards().find(|it| it.thread.is(me))?;
            self.recent_shard(me).set(Some(shard));
            Some(shard)
        })
    }

    #[inline(always)]
    pub(crate) fn shard(&'static self, me: &'static Thread) -> Option<&'static Shard> {
        self.find_shard_quickly(me).or_else(|| self.add_shard(me))
    }

    #[inline(never)]
    fn add_shard(&'static self, me: &'static Thread) -> Option<&'static Shard> {
        self.check_alive();
        if let Some(shard) = self.find_shard(me) {
            return Some(shard);
        }
        {
            let _guard = self.lock.lock();
            if !self.first.heap.is(self) {
                return Some(me.attach(&self.first, self));
            }
        }
        let shard = SHARDS.take()?;
        let _guard = self.lock.lock();
        shard.next_of_heap.set(self.others.get());
        self.others.set(Some(shard));
        self.recent_shard(me).set(Some(shard));
        Some(me.attach(shard, self))
    }

    fn check_alive(&self) {
        if !self.is_alive.get() {
            misuse(Misuse::DeadHeap, ptr::from_ref(self).addr());
        }
    }

    /// Releases this thread's empty pages.
    pub(crate) fn collect(&'static self, force: bool) {
        let me = os::tls::get();
        if me.is_started() {
            me.read_inbox();
            self.find_shard(me).inspect(|shard| shard.collect(force));
            me.spares.release_all();
        }
    }

    /// Makes orphans of the pages of an ending thread, unless the heap ended first.
    pub(crate) fn abandon(&'static self, shard: &'static Shard, thread: &'static Thread) {
        let guard = self.lock.lock();
        if !(shard.heap.is(self) && shard.thread.is(thread)) {
            return;
        }
        thread.detach(shard, &orphans::abandon_for_good);
        let mut link = &self.others;
        while let Some(other) = link.get() {
            if ptr::eq(other, shard) {
                link.set(shard.next_of_heap.get());
                drop(guard);
                return SHARDS.put(shard);
            }
            link = &other.next_of_heap;
        }
    }

    fn orphan_pages(&self) -> impl Iterator<Item = &'static Page> {
        let rings = (self.orphans.rings.iter()).take_while(|_| self.orphans.were_any.get());
        rings.flatten().flat_map(|ring| ring.iter())
    }

    /// Frees every block. The main heap is never destroyed.
    ///
    /// # Safety
    /// No thread may use the heap or one of its blocks meanwhile or afterwards.
    #[expect(unsafe_code)]
    pub(crate) unsafe fn destroy(&'static self) {
        if self.is_main() || (domain::ENABLED && self.is_permanent()) {
            return;
        }
        self.check_alive();
        let release = |page: &'static Page| {
            os::asan::poison(page.start(), page.span().size());
            // SAFETY: caller contract.
            unsafe { page.release() }
        };
        let guard = self.lock.lock();
        self.is_alive.set(false);
        for shard in self.shards() {
            shard
                .thread
                .get()
                .inspect(|thread| thread.detach(shard, &release));
        }
        let held = self.orphan_pages().filter(|page| orphans::hold(page, self));
        held.for_each(release);
        self.orphans.were_any.set(false);
        let mut next = self.others.take();
        drop(guard);
        while let Some(shard) = next {
            next = shard.next_of_heap.get();
            SHARDS.put(shard);
        }
        let me = os::tls::get();
        if me.is_started() && me.spare_heap.get().is_none() {
            me.spare_heap.set(Some(self));
        } else {
            HEAPS.put(self);
        }
    }

    /// Inexact while other threads use the heap. `each` must not allocate.
    pub(crate) fn for_each_page(&'static self, each: &mut dyn FnMut(&'static Page)) {
        if self.is_main() {
            return map::pages()
                .filter(|page| page.heap().is_main())
                .for_each(each);
        }
        let _guard = self.lock.lock();
        let of_shards = self
            .shards()
            .flat_map(|it| it.current_pages().chain(it.listed_pages()));
        let pages = of_shards.chain(self.orphan_pages());
        pages.filter(|page| page.is_page()).for_each(each);
    }
}
