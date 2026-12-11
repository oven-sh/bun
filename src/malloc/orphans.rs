//! The pages of a heap that belong to no thread. Whoever frees the last block of one releases it.

use core::sync::atomic::Ordering::SeqCst;
use core::sync::atomic::{AtomicBool, AtomicU32};

use crate::cell::Plain;
use crate::class::{SLABS, Slab};
use crate::heap::Heap;
use crate::list::{List, Ring};
use crate::lock::Lock;
use crate::meta::Record;
use crate::page::Page;
use crate::thread::Thread;

/// The orphans of one list, by `Page::is_swept`. Every thread's sweep goes through those that are not.
type Rings = [Ring; 2];

/// The rings are last, so that an unused heap does not touch their memory. The lock has no line in common with `Heap`.
#[repr(C, align(64))]
pub(crate) struct Orphans {
    pub(crate) lock: Lock,
    /// Spares a small heap from looking at the rings.
    pub(crate) were_any: AtomicBool,
    pub(crate) rings: [Rings; List::IN_SHARD],
}

#[repr(align(64))]
pub(crate) struct LockedRing {
    pub(crate) lock: Lock,
    rings: Rings,
}

impl Record for LockedRing {}

/// All threads use the main heap, so in place of `Orphans` it has a lock for each list.
pub(crate) static OF_MAIN_HEAP: [LockedRing; List::IN_SHARD] = [LockedRing::ZERO; _];

#[inline]
fn place(heap: &'static Heap, index: usize) -> (&'static Lock, &'static Rings) {
    match heap.is_main() {
        true => (&OF_MAIN_HEAP[index].lock, &OF_MAIN_HEAP[index].rings),
        false => (&heap.orphans.lock, &heap.orphans.rings[index]),
    }
}

/// Adopting takes a lock that all threads share, so it has to bring several blocks, or an eighth of the slab.
#[inline]
pub(crate) fn blocks_worth_adopting(slab: Slab) -> usize {
    (slab.count() / 8).clamp(1, 3)
}

/// From what `Page::destination` returns.
#[inline]
fn list_for(page: &Page, (list, used): (List, usize)) -> List {
    let is_worth_adopting = list != List::FULL
        && SLABS
            .get(page.class())
            .is_none_or(|&it| used + blocks_worth_adopting(it) <= it.count());
    match is_worth_adopting {
        true => list.for_orphans(),
        false if page.heap().is_main() => List::LOOSE,
        false => List::FULL.for_orphans(),
    }
}

/// Whether frees have made an orphan on `list` empty, or one for another list.
#[inline]
pub(crate) fn has_outgrown(page: &'static Page, list: List) -> bool {
    page.destination()
        .is_none_or(|it| list_for(page, it) != list)
}

/// Makes an orphan of a page that the caller holds.
pub(crate) fn abandon(page: &'static Page) {
    abandon_for_now(page, 0);
}

/// In place of a thread's number.
const FOR_GOOD: u32 = u32::MAX;

/// Neither 0 nor `FOR_GOOD`.
pub(crate) fn new_thread_number() -> u32 {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    COUNT.fetch_add(1, SeqCst) % (FOR_GOOD - 1) + 1
}

/// For a page of a thread that ends, or one that was only borrowed.
pub(crate) fn abandon_for_good(page: &'static Page) {
    abandon_for_now(page, FOR_GOOD);
}

/// For an orphan that the caller got hold of. Who left it stays the same.
pub(crate) fn put_back(page: &'static Page) {
    abandon_for_now(page, page.countdown().get() as u32);
}

/// The thread with that number takes the page back if it frees in it.
pub(crate) fn abandon_for_now(page: &'static Page, thread_number: u32) {
    let heap = page.heap();
    page.thread.set_relaxed(None);
    page.countdown().set(thread_number.into());
    loop {
        if page.merge_all() {
            page.is_swept.set(false);
        }
        let Some(list) = page.release_if_empty().map(|it| list_for(page, it)) else {
            return;
        };
        let is_swept = page.is_swept.get();
        let guard = list.index_in_orphans().map(|index| {
            let (lock, rings) = place(heap, index);
            let ring = &rings[usize::from(is_swept)];
            let guard = lock.lock();
            ring.push(page);
            page.orphan_ring.set_relaxed(Some(ring));
            if !heap.orphans.were_any.get() {
                heap.orphans.were_any.set(true);
            }
            guard
        });
        page.publish_list(list);
        drop(guard);
        let must_move = page.has_remote.load(SeqCst) && (is_swept || has_outgrown(page, list));
        if !(must_move && hold(page, heap)) {
            return;
        }
    }
}

#[inline]
pub(crate) fn was_left_by(page: &Page, thread: &Thread) -> bool {
    page.countdown().get() == thread.number.get().into()
}

#[inline]
pub(crate) fn was_left_for_good(page: &Page) -> bool {
    page.countdown().get() == FOR_GOOD.into()
}

/// Gets hold of the page if it is an orphan of `heap`. It need not be the page that the caller last saw there.
#[inline]
pub(crate) fn hold(page: &'static Page, heap: &'static Heap) -> bool {
    if heap.is_main() && page.hold_if_loose() {
        return true;
    }
    let Some(index) = page.published_list().index_in_orphans() else {
        return false;
    };
    let (lock, rings) = place(heap, index);
    let _guard = lock.lock();
    let Some(ring) = rings.iter().find(|ring| page.orphan_ring.is(ring)) else {
        return false;
    };
    take(ring, page);
    true
}

/// The caller has the ring's lock.
#[inline]
fn take(ring: &Ring, page: &'static Page) -> &'static Page {
    ring.remove(page);
    page.orphan_ring.set_relaxed(None);
    page.set_list(List::HELD);
    page
}

/// Gets hold of the first orphan that a shard would have on one of `lists`, if it `fits`.
#[inline]
pub(crate) fn hold_first(
    heap: &'static Heap,
    mut lists: impl Iterator<Item = List>,
    fits: impl Fn(&'static Page) -> bool,
) -> Option<&'static Page> {
    if !heap.orphans.were_any.get() {
        return None;
    }
    lists.find_map(|list| {
        let (lock, rings) = place(heap, list.index_in_shard()?);
        let _guard = (rings[0].len() | rings[1].len() != 0).then(|| lock.lock())?;
        (rings.iter()).find_map(|ring| Some(take(ring, ring.first().filter(|&page| fits(page))?)))
    })
}

/// Holds each orphan with free blocks that is not swept and `is_wanted` for a call of `work`.
pub(crate) fn for_each(
    heap: &'static Heap,
    should_stop: &dyn Fn() -> bool,
    mut is_wanted: impl FnMut(&Page) -> bool,
    work: fn(&'static Page),
) {
    for index in (1..List::IN_SHARD).take_while(|_| heap.orphans.were_any.get()) {
        let (lock, [ring, _]) = place(heap, index);
        for _ in (0..ring.len()).take_while(|_| !should_stop()) {
            let guard = lock.lock();
            if let Some(page) = ring.rotate().filter(|page| is_wanted(page)) {
                take(ring, page);
                drop(guard);
                page.merge_all();
                work(page);
                put_back(page);
            }
        }
    }
}
