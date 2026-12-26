//! The record of a page: a slab of equal blocks, runs of units, or one huge block.

use core::sync::atomic::Ordering::{Acquire, Release, SeqCst};
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64};

use crate::arena::{self, Contents, Span};
use crate::bitmap::{self, Bitmap, REMOTE, Words};
use crate::cell::{Link, Plain};
use crate::class::{HUGE, SLABS, SLICE, Slab};
use crate::heap::{Heap, MAIN};
use crate::list::{List, Ring};
use crate::report::{Misuse, misuse};
use crate::run::Runs;
use crate::thread::Thread;
use crate::{bits, huge, map, os, slab};

/// Allocating and freeing do not write here, since the records next to it may be other threads'.
#[repr(C, align(64))]
pub(crate) struct Page {
    /// Has the page in a shard, and frees in it with plain stores. None for an orphan.
    pub(crate) thread: Link<Thread>,
    /// Stays with the record until its slice is purged, its words all zeros between pages.
    bitmap: Link<Bitmap>,
    slice: AtomicU32,
    /// 0 unless this is a slab, which keeps `free` off its fast path.
    pub(crate) reciprocal: AtomicU32,
    list: AtomicU8,
    class: AtomicU8,
    /// Not a page: how many slices back the page of runs that covers this slice may start.
    pub(crate) slices: AtomicU8,
    /// How many of its thread's epochs ended since a block was allocated here.
    pub(crate) age: AtomicU8,
    /// Set after a bit of a remote word is.
    pub(crate) has_remote: AtomicBool,
    pub(crate) is_in_inbox: AtomicBool,
    pub(crate) is_borrowed: AtomicBool,
    /// Nothing was allocated or locally freed since the last sweep.
    pub(crate) is_swept: AtomicBool,
    heap: Link<Heap>,
    pub(crate) next: Link<Page>,
    pub(crate) previous: Link<Page>,
    /// Only changes to or from a ring under that ring's lock.
    pub(crate) orphan_ring: Link<Ring>,
}
const _: () = assert!(size_of::<Page>() == 64);

#[derive(Clone, Copy)]
pub(crate) enum Kind {
    Slab(Slab),
    Runs(Runs),
    Huge,
}

/// A live block.
#[derive(Clone, Copy)]
pub(crate) struct Found {
    pub(crate) page: &'static Page,
    pub(crate) kind: Kind,
    /// Of its bit in the bitmap.
    pub(crate) index: u16,
    pub(crate) size: usize,
}

impl Found {
    #[inline(always)]
    fn is_live(&self) -> bool {
        self.page.used(self.index as usize / 64) & (1 << (self.index % 64)) != 0
    }
}

impl Page {
    /// Takes over `span`, also if it fails. The caller holds the page.
    #[inline]
    #[expect(unsafe_code)]
    pub(crate) fn create(heap: &'static Heap, class: usize, span: Span) -> Option<&'static Page> {
        let slab = SLABS.get(class);
        let order = bitmap::order_for(class);
        let last = span.start + if class == HUGE { 0 } else { span.size() - 1 };
        let may_get_slabs = class != HUGE || arena::containing(span.start).is_some();
        let wants_direct = may_get_slabs && heap.arena.get().is_none();
        let record = |address| map::find_or_add(address, wants_direct);
        let page =
            (last < arena::ADDRESS_LIMIT && record(last).is_some()).then(|| record(span.start));
        let Some(page) = page.flatten().filter(|page| page.get_bitmap(order)) else {
            // SAFETY: the caller claimed the span, and no block of it is live.
            unsafe { arena::release(span, Contents::WRITTEN) };
            return None;
        };
        page.slice.set((span.start / SLICE) as u32);
        page.slices
            .set(if class == HUGE { 1 } else { span.slices as u8 });
        page.class.set(class as u8);
        page.reciprocal.set(slab.map_or(0, |it| it.reciprocal));
        page.heap.set(Some(heap));
        page.list.store(List::HELD.0, Release);
        Some(page)
    }

    #[inline]
    fn get_bitmap(&self, order: u8) -> bool {
        let old = self.bitmap.get();
        if old.is_none() || self.bitmap_order() != order {
            let stash = &os::tls::get().bitmaps;
            let Some(new) = stash.take(order) else {
                return false;
            };
            old.inspect(|old| stash.put(old, self.bitmap_order()));
            self.bitmap.set(Some(new));
        }
        true
    }

    /// For the record of a slice that the caller took and that has no page. Returns whether it has none now.
    pub(crate) fn give_back_bitmap(&self) -> bool {
        let bitmap = self.bitmap.get_relaxed();
        if bitmap.is_some_and(|it| bitmap::give_back(it, self.bitmap_order())) {
            self.bitmap.set_relaxed(None);
        }
        self.bitmap.get_relaxed().is_none()
    }

    /// The record of a page that ended may have lost its own.
    #[inline(always)]
    fn bitmap(&self) -> &'static Bitmap {
        self.bitmap.get().unwrap_or(&bitmap::EMPTY)
    }

    #[inline]
    pub(crate) fn bitmap_order(&self) -> u8 {
        bitmap::order_for(self.class())
    }

    /// Ends a page that the caller holds if no block of it is live. Otherwise returns what `destination` does.
    #[inline]
    #[expect(unsafe_code)]
    pub(crate) fn release_if_empty(&'static self) -> Option<(List, usize)> {
        let destination = self.destination();
        if destination.is_none() {
            // SAFETY: the page has no block.
            unsafe { self.release() };
        }
        destination
    }

    /// # Safety
    /// The caller must hold the page, and none of its blocks may be used again.
    #[expect(unsafe_code)]
    pub(crate) unsafe fn release(&'static self) {
        assert!(self.list() == List::HELD);
        self.merge_all();
        let span = self.span();
        let (contents, words) = match self.kind() {
            Kind::Slab(slab) => (Some(self.contents_of_slice()), slab.words()),
            Kind::Runs(runs) => (Some(runs.contents()), 8),
            Kind::Huge => (huge::will_release(self), 8),
        };
        self.thread.set_relaxed(None);
        self.set_list(List::NONE);
        self.words()[..words].iter().for_each(|word| word.set(0));
        // SAFETY: caller contract.
        unsafe {
            match contents {
                Some(_) if span.slices == 1 && os::tls::get().spares.keep(self) => {}
                Some(contents) => arena::release(span, contents),
                None => arena::quarantine(span),
            }
        }
    }

    /// For a page of one slice, also after it ended.
    #[inline]
    pub(crate) fn contents_of_slice(&self) -> Contents {
        let is_light = self.class() < SLABS.len() && self.resident().get() <= arena::LIGHT_UNITS;
        Contents {
            is_light,
            ..Contents::WRITTEN
        }
    }

    #[inline(always)]
    pub(crate) fn is_record_of(&self, address: usize) -> bool {
        self.slice.get() as usize == address / SLICE
    }

    #[inline(always)]
    pub(crate) fn is_page(&self) -> bool {
        self.list.load(Acquire) != List::NONE.0
    }

    #[inline(always)]
    pub(crate) fn containing(address: usize) -> Option<&'static Page> {
        let record = map::find(address)?;
        if record.is_page() {
            return Some(record);
        }
        let back = record.slices.get();
        let page = map::find(address.checked_sub(back as usize * SLICE)?)?;
        (page.is_page() && back < page.slices.get()).then_some(page)
    }

    /// Ends the process unless a live block starts at `address`.
    #[inline(always)]
    pub(crate) fn find_block(address: usize) -> Found {
        let Some(found) = Page::find(address) else {
            misuse(Misuse::NotABlock, address)
        };
        if !found.is_live() {
            misuse(Misuse::NotLive, address)
        }
        found
    }

    /// `None` unless a live block starts at `address`.
    pub(crate) fn try_find_block(address: usize) -> Option<Found> {
        Page::find(address).filter(Found::is_live)
    }

    #[inline(always)]
    fn find(address: usize) -> Option<Found> {
        Page::containing(address).and_then(|page| {
            let kind = page.kind();
            let (index, size) = match kind {
                Kind::Slab(slab) => (slab::index_of(slab, address)?, slab.size()),
                Kind::Runs(runs) => runs.block_at(address)?,
                Kind::Huge => huge::block_at(page, address)?,
            };
            Some(Found {
                page,
                kind,
                index,
                size,
            })
        })
    }

    /// The start of the block that has the address, whether or not it is live.
    pub(crate) fn start_of_block(&'static self, address: usize) -> Option<usize> {
        let offset = address - self.start();
        let start = match self.kind() {
            Kind::Slab(slab) if offset < SLICE => {
                self.start() + slab.block_at(offset) * slab.size()
            }
            Kind::Slab(_) => return None,
            Kind::Runs(runs) => runs.start_of_block(offset)?,
            Kind::Huge => huge::address(self),
        };
        (start <= address).then_some(start)
    }

    #[inline(always)]
    pub(crate) fn class(&self) -> usize {
        self.class.get() as usize
    }

    #[inline(always)]
    pub(crate) fn kind(&'static self) -> Kind {
        let class = self.class();
        match SLABS.get(class) {
            Some(&slab) => Kind::Slab(slab),
            None if class == HUGE => Kind::Huge,
            None => Kind::Runs(Runs::of(self, class)),
        }
    }

    /// `None` for an empty page. Otherwise its list in a shard, and the frees until that can change.
    #[inline]
    pub(crate) fn destination(&'static self) -> Option<(List, usize)> {
        match self.kind() {
            Kind::Slab(slab) => slab::destination(self, slab),
            Kind::Runs(runs) => Some((runs.destination()?, 1)),
            Kind::Huge => huge::is_live(self).then_some((List::FULL, 1)),
        }
    }

    #[inline(always)]
    pub(crate) fn heap(&self) -> &'static Heap {
        self.heap.get().unwrap_or(&MAIN)
    }

    #[inline(always)]
    pub(crate) fn start(&self) -> usize {
        self.slice.get() as usize * SLICE
    }

    #[inline]
    pub(crate) fn span(&self) -> Span {
        let slices = match self.class() {
            HUGE => huge::slices(self),
            _ => self.slices.get() as usize,
        };
        Span {
            start: self.start(),
            slices,
        }
    }

    #[inline(always)]
    pub(crate) fn list(&self) -> List {
        List(self.list.get())
    }

    #[inline(always)]
    pub(crate) fn set_list(&self, list: List) {
        self.list.set(list.0);
    }

    /// A remote free either sees this in `published_list`, or is seen by whoever reads `has_remote` after this.
    #[inline(always)]
    pub(crate) fn publish_list(&self, list: List) {
        self.list.store(list.0, SeqCst);
    }

    #[inline(always)]
    pub(crate) fn published_list(&self) -> List {
        List(self.list.load(SeqCst))
    }

    #[inline]
    pub(crate) fn hold_if_loose(&self) -> bool {
        (self
            .list
            .compare_exchange(List::LOOSE.0, List::HELD.0, SeqCst, SeqCst))
        .is_ok()
    }

    #[inline(always)]
    pub(crate) fn countdown_and_words(&self) -> Option<(&'static AtomicU64, &'static Words)> {
        let [countdown, _, words @ ..] = self.bitmap.get_relaxed()?;
        Some((countdown, words))
    }

    #[inline(always)]
    pub(crate) fn words(&self) -> &'static Words {
        let [_, _, words @ ..] = self.bitmap();
        words
    }

    /// Frees by `thread` until the page may belong on another list. For an orphan, see `abandon_for_now`.
    #[inline(always)]
    pub(crate) fn countdown(&self) -> &'static AtomicU64 {
        &self.bitmap()[0]
    }

    /// The units of a slab that may be resident.
    #[inline(always)]
    pub(crate) fn resident(&self) -> &'static AtomicU64 {
        &self.bitmap()[1]
    }

    #[inline(always)]
    pub(crate) fn word(&self, index: usize) -> &'static AtomicU64 {
        &self.words()[index]
    }

    /// The blocks of a word that no thread has freed.
    #[inline(always)]
    pub(crate) fn used(&self, word: usize) -> u64 {
        let bitmap = self.words();
        match self.has_remote.get() {
            true => bitmap[word].get() & !bitmap[REMOTE + word].load(SeqCst),
            false => bitmap[word].get(),
        }
    }

    #[inline]
    pub(crate) fn count_used(&self, words: usize) -> usize {
        let bitmap = self.words();
        let live = bitmap[..words].iter().map(|word| word.get());
        if !self.has_remote.get() {
            return live.map(bits::count).sum();
        }
        let both = live.zip(&bitmap[REMOTE..]);
        both.map(|(live, remote)| bits::count(live & !remote.load(SeqCst)))
            .sum()
    }

    /// Frees the blocks of a word that other threads freed. Only for the page's thread, or one that holds it.
    #[inline]
    pub(crate) fn merge(&'static self, word: usize) {
        let (live, remote) = (self.word(word), self.word(REMOTE + word));
        if remote.load(SeqCst) == 0 {
            return;
        }
        let freed = remote.swap(0, SeqCst);
        if freed & !live.get() != 0 {
            misuse(Misuse::NotLive, self.start());
        }
        match self.kind() {
            Kind::Runs(runs) => runs.free(freed),
            _ => live.set(live.get() & !freed),
        }
    }

    /// Returns whether other threads had freed anything.
    #[inline(always)]
    pub(crate) fn merge_all(&'static self) -> bool {
        #[inline(never)]
        fn merge(page: &'static Page) {
            page.has_remote.swap(false, SeqCst);
            let words = SLABS.get(page.class()).map_or(2, |slab| slab.words());
            (0..words).for_each(|word| page.merge(word));
        }
        self.has_remote.get().then(|| merge(self)).is_some()
    }

    /// Gives the system the free units of the page.
    ///
    /// # Safety
    /// No other thread may allocate in the page or release it meanwhile.
    #[expect(unsafe_code)]
    pub(crate) unsafe fn punch_holes(&'static self) {
        // There discarded memory still counts against the commit limit. What is decommitted needs no discard.
        if cfg!(windows)
            && let Kind::Runs(runs) = self.kind()
        {
            for (span, units) in runs.committed_free_slices() {
                // SAFETY: the slices hold no block, and `runs` is told.
                if unsafe { arena::decommit(span) } {
                    runs.did_decommit(units);
                }
            }
        }
        let (idle, unit_size) = match self.kind() {
            Kind::Slab(slab) => (slab::idle_units(self, slab), crate::class::UNIT),
            Kind::Runs(runs) => (runs.idle_units(), runs.unit_size()),
            Kind::Huge => return,
        };
        for run in bits::runs(bits::whole_groups(
            idle,
            os::page_size().div_ceil(unit_size),
        )) {
            // SAFETY: the units are whole system pages without a live block, and the caller keeps it that way.
            let (cleared, is_zero) = unsafe {
                let start = self.start() + run.start * unit_size;
                let cleared = match self.kind() {
                    Kind::Runs(_) => arena::clear_before_purge(start, run.len(), unit_size),
                    _ => 0,
                };
                (
                    cleared << run.start,
                    arena::discard(start, run.len() * unit_size),
                )
            };
            let units = bits::range(run.start, run.end);
            match self.kind() {
                Kind::Runs(runs) => runs.did_discard(units, if is_zero { units } else { cleared }),
                _ => self.resident().set(self.resident().get() & !units),
            }
        }
    }

    /// A slab is one area. Any other block is an area by itself.
    pub(crate) fn for_each_area(&'static self, each: &mut dyn FnMut(Area)) {
        let mut area = |start, block_size, capacity, used| {
            each(Area {
                page: self,
                start,
                block_size,
                capacity,
                used,
            });
        };
        match self.kind() {
            Kind::Slab(it) => area(
                self.start(),
                it.size(),
                it.count(),
                self.count_used(it.words()),
            ),
            Kind::Runs(runs) => runs
                .blocks()
                .for_each(|(start, size)| area(start, size, 1, 1)),
            Kind::Huge => {
                let (start, size) = (huge::address(self), huge::size(self));
                // If the page ended meanwhile, those words may be the bits of a slab.
                if self.published_list().is_of_orphans() && self.class() == HUGE && size != 0 {
                    area(start, size, 1, 1);
                }
            }
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Area {
    pub(crate) page: &'static Page,
    pub(crate) start: usize,
    pub(crate) block_size: usize,
    pub(crate) capacity: usize,
    pub(crate) used: usize,
}

impl Area {
    pub(crate) fn blocks(self) -> impl Iterator<Item = usize> {
        (0..self.capacity.div_ceil(64)).flat_map(move |word| {
            let used = match self.capacity {
                1 => 1,
                _ => self.page.used(word),
            };
            bits::ones(used).map(move |bit| self.start + (word * 64 + bit) * self.block_size)
        })
    }
}
