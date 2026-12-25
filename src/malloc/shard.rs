//! The pages that one thread has of one heap. Only that thread touches them, so nothing here locks.

use core::num::NonZeroUsize;
use core::sync::atomic::Ordering::SeqCst;
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize};

use crate::arena::{self, Contents, Span};
use crate::cell::{Link, Plain};
use crate::class::{self, CLASSES, HUGE, PADDED_CLASSES, SLAB_CLASSES, SLABS};
use crate::heap::{Heap, MAIN};
use crate::list::{List, Ring};
use crate::meta::{Pool, PoolLinks, Pooled, Record};
use crate::page::Page;
use crate::slab::Cursor;
use crate::thread::Thread;
use crate::{bitmap, bits, cpu, domain, huge, orphans, os, run, slab};

const CACHE_LINE: usize = cfg_select! {
    all(target_vendor = "apple", target_arch = "aarch64") => 128,
    _ => 64,
};

#[derive(Clone, Copy)]
pub(crate) struct Block {
    pub(crate) address: NonZeroUsize,
    /// The bytes after this many are zero.
    pub(crate) nonzero: usize,
}

impl Block {
    #[inline(always)]
    pub(crate) fn new(address: usize, nonzero: usize) -> Option<Block> {
        let address = NonZeroUsize::new(address)?;
        Some(Block { address, nonzero })
    }
}

#[repr(C)]
pub(crate) struct Shard {
    cursors: [Cursor; PADDED_CLASSES],
    pub(crate) thread: Link<Thread>,
    pub(crate) heap: Link<Heap>,
    pub(crate) next_of_heap: Link<Shard>,
    pub(crate) next_of_thread: Link<Shard>,
    pub(crate) previous_of_thread: Link<Shard>,
    links: PoolLinks<Shard>,
    /// The classes whose next refill is a sampled block.
    pub(crate) sample_due: AtomicU64,
    /// The classes that have a current page.
    active: AtomicU64,
    /// The current page was on a list of this shard.
    is_reusing: [AtomicBool; CLASSES],
    /// Since the thread last saw a free in a page that is not current.
    pub(crate) slices_filled: AtomicU32,
    rings: [Ring; List::IN_SHARD],
    /// The last orphan of each class that the thread freed in. The record may be another page's by now.
    pub(crate) last_foreign: [Link<Page>; CLASSES],
    /// How many frees in a row followed the first in each of those.
    pub(crate) streaks: [AtomicU8; CLASSES],
    /// Slices that were not resident, since `will_grow` last went through the slabs.
    growth: AtomicUsize,
    pub(crate) pages_created: [AtomicU32; HUGE + 1],
    pub(crate) large_bytes_allocated: [AtomicU64; HUGE - SLAB_CLASSES + 1],
}

impl Record for Shard {}
impl Pooled for Shard {
    fn links(&self) -> &PoolLinks<Shard> {
        &self.links
    }
}

pub(crate) static SHARDS: Pool<Shard> = Pool::ZERO;

impl Shard {
    #[inline(always)]
    pub(crate) fn cursor(&self, class: usize) -> &Cursor {
        cpu::in_register(&self.cursors[class])
    }

    #[inline(always)]
    pub(crate) fn heap(&self) -> &'static Heap {
        self.heap.get_relaxed().unwrap_or(&MAIN)
    }

    #[inline(always)]
    pub(crate) fn ring(&self, list: List) -> &Ring {
        &self.rings[(list.0 - List::FULL.0) as usize]
    }

    /// Without the current ones. The caller may move the page that it was just given.
    pub(crate) fn listed_pages(&self) -> impl Iterator<Item = &'static Page> {
        self.rings.iter().flat_map(Ring::iter)
    }

    /// Like `listed_pages`, but goes on where the last one was given up.
    pub(crate) fn pages_to_sweep(&self) -> impl Iterator<Item = &'static Page> {
        let rings = self.rings.iter().rev();
        rings.flat_map(|ring| (0..ring.len()).map_while(|_| ring.rotate()))
    }

    pub(crate) fn current_pages(&self) -> impl Iterator<Item = &'static Page> {
        bits::ones(self.active.get()).filter_map(|class| self.cursor(class).page.get_relaxed())
    }

    #[inline]
    pub(crate) fn did_allocate_large(&self, class: usize, bytes: usize) {
        let total = &self.large_bytes_allocated[class - SLAB_CLASSES];
        total.set(total.get().wrapping_add(bytes as u64));
    }

    #[inline(always)]
    pub(crate) fn allocate(&self, size: usize, align: usize, zero: bool) -> Option<Block> {
        let class = match self.heap().typed.get_relaxed() {
            Some(_) if domain::ENABLED => class::of_typed(size, align),
            _ => class::of(size, align),
        };
        // A block of less than a unit would waste most of its gap.
        let in_gap = || (size >= class::UNIT).then(|| run::allocate_in_gap(self, size, align))?;
        match SLABS.get(class) {
            Some(&slab) => {
                let cursor = self.cursor(class);
                if cursor.remaining() == 0 {
                    // Zeros may never be touched, nor the end of a buffer. The garbage collector's blocks are aligned.
                    let is_touched =
                        !zero && (size <= class::UNIT || align == class::MAX_SLAB_BLOCK);
                    if slab::refill(self, class, slab, is_touched).is_none() {
                        return match slab::CAN_BE_SHARED {
                            true => self.allocate_in_shared_slab(class, zero).or_else(in_gap),
                            false => in_gap(),
                        };
                    }
                }
                let (address, is_zero) = cursor.pop::<true>()?;
                Block::new(address, if is_zero { 0 } else { slab.size() })
            }
            None if class == HUGE => huge::allocate(self, size, align, zero, false),
            None => run::allocate(self, class, size).or_else(in_gap),
        }
    }

    /// See `mi_thread_share_slabs`.
    pub(crate) fn share_slabs(&self) {
        const BLOCKS_PER_CLASS: u8 = 128;
        // A larger block has system pages of its own, which may never be touched.
        const LARGEST_BLOCK: usize = 10 << 10;
        for cursor in &self.cursors[..=class::of(LARGEST_BLOCK, 1)] {
            self.abandon_page_of(cursor);
            cursor.shared_left.set(BLOCKS_PER_CLASS);
        }
    }

    pub(crate) fn stop_sharing_slabs(&self) {
        if slab::CAN_BE_SHARED {
            (self.cursors[..SLAB_CLASSES].iter()).for_each(|it| it.shared_left.set(0));
        }
    }

    fn abandon_page_of(&self, cursor: &Cursor) {
        if let Some(page) = cursor.page.get_relaxed() {
            orphans::abandon(self.remove(page));
        }
    }

    /// Adopts an orphan for just one block, which is whole cache lines because its neighbors are other threads'.
    #[cold]
    #[inline(never)]
    fn allocate_in_shared_slab(&self, class: usize, zero: bool) -> Option<Block> {
        let left = &self.cursor(class).shared_left;
        left.set(left.get().checked_sub(1)?);
        let size = SLABS[class].size();
        let cursor = self.cursor(class::of(size, CACHE_LINE));
        let left = cursor.shared_left.get();
        cursor.shared_left.set(0);
        let block = self.allocate(size, CACHE_LINE, zero);
        cursor.shared_left.set(left);
        if left != 0 {
            self.abandon_page_of(cursor);
        }
        block
    }

    /// Replaces the current page with the first on one of `lists` that `fits`, or with such an orphan.
    #[inline(always)]
    pub(crate) fn switch_page(
        &self,
        class: usize,
        mut lists: impl Iterator<Item = List> + Clone,
        fits: impl Fn(&'static Page) -> bool + Copy,
    ) -> Option<&'static Page> {
        if let Some(page) = self.take_current(class) {
            // Another thread may free all of a page that was filled in one go, while this one sleeps.
            let is_filled = |(list, _)| class >= SLAB_CLASSES || list == List::FULL;
            let filled = (self.slices_filled.get()).saturating_add(page.slices.get().into());
            self.slices_filled.set(filled);
            let in_one_go = !self.is_reusing[class].get() || filled > 256;
            match in_one_go && page.destination().is_some_and(is_filled) {
                true => orphans::abandon_for_now(page, os::tls::get().number.get()),
                false => self.file(page),
            }
        }
        let first = |list| self.ring(list).first().filter(|&page| fits(page));
        let pick = || lists.clone().find_map(first);
        let own = pick().or_else(|| os::tls::get().read_inbox().then(pick)?);
        self.is_reusing[class].set(own.is_some());
        let page = match own {
            Some(page) => self.remove(page),
            None => self.adopt(lists.find_map(|it| orphans::hold_first(self.heap(), it, fits))?),
        };
        Some(self.make_current(page, class))
    }

    /// A countdown leaves out what other threads freed since it was set, so a slab can empty without anyone noticing.
    #[inline(never)]
    fn will_grow(&self, slices: usize) {
        const LEAST_SLICES: usize = 16;
        const SLABS_PER_SLICE: usize = 32;
        let rings = (0..SLAB_CLASSES).map(|class| self.ring(List::of_slabs(class)));
        let growth = self.growth.get() + slices;
        self.growth.set(growth);
        if growth >= LEAST_SLICES && growth * SLABS_PER_SLICE >= rings.clone().map(Ring::len).sum()
        {
            self.growth.set(0);
            let shared = rings.flat_map(Ring::iter).filter(|it| it.has_remote.get());
            shared.for_each(|page| self.file(page));
        }
    }

    /// The caller holds the page.
    #[inline]
    pub(crate) fn create_page(
        &self,
        class: usize,
        span: Span,
        contents: Contents,
    ) -> Option<&'static Page> {
        if contents.resident == 0 {
            self.will_grow(span.slices);
        }
        let created = &self.pages_created[class];
        created.set(created.get().wrapping_add(1));
        Page::create(self.heap(), class, span)
    }

    /// Makes a new page of `least` to `most` slices the current one.
    #[inline]
    pub(crate) fn add_page(
        &self,
        class: usize,
        least: usize,
        most: usize,
    ) -> Option<(&'static Page, Contents)> {
        let (me, is_confined) = (os::tls::get(), self.heap().is_confined());
        let order = bitmap::order_for(class);
        let is_first = class < SLAB_CLASSES && self.cursor(class).pages_added.get() == 0;
        let is_light = is_first && me.heavy_classes.get() & (1 << class) == 0;
        // Other heaps come and go too fast to fault in new memory for each.
        let may_stay_empty = is_light && self.heap().is_main();
        let spare =
            (most == 1 && !is_confined).then(|| me.spares.take(order, is_light, !may_stay_empty));
        let (span, contents) = match spare.flatten() {
            Some(spare) => spare,
            None => {
                let has_last_resort = class < SLAB_CLASSES && !is_confined;
                let source = self.heap().source(class, least)?;
                let claim = arena::claim(source, least, most, may_stay_empty)
                    .or_else(|| has_last_resort.then(arena::claim_as_last_resort)?)?;
                (claim.span, claim.contents)
            }
        };
        if contents.resident == 0 && most > 1 {
            me.spares.release_all();
            // Single slices start again from the lowest addresses, where they split the fewest runs.
            me.homes[0].leave();
        }
        let page = self.adopt(self.create_page(class, span, contents)?);
        let added = &self.cursor(class).pages_added;
        added.set(added.get().saturating_add(1));
        Some((self.make_current(page, class), contents))
    }

    /// For a page that the caller holds.
    #[inline]
    pub(crate) fn adopt(&self, page: &'static Page) -> &'static Page {
        page.is_in_inbox.set(false);
        page.thread.set(self.thread.get_relaxed());
        page
    }

    #[inline]
    fn make_current(&self, page: &'static Page, class: usize) -> &'static Page {
        page.merge_all();
        page.set_list(List::CURRENT);
        page.countdown().set(u64::MAX);
        page.age.set(0);
        page.is_swept.set(false);
        self.cursor(class).page.set_relaxed(Some(page));
        self.active.set(self.active.get() | (1 << class));
        page
    }

    #[inline]
    fn take_current(&self, class: usize) -> Option<&'static Page> {
        let cursor = self.cursor(class);
        let page = cursor.page.take()?;
        cursor.limit(0);
        page.set_list(List::HELD);
        self.active.set(self.active.get() & !(1 << class));
        Some(page)
    }

    #[inline]
    fn unlink(&self, page: &Page) {
        if let Some(index) = page.list().index_in_shard() {
            self.rings[index].remove(page);
        }
    }

    /// After this, the caller holds the page.
    #[inline]
    pub(crate) fn remove(&self, page: &'static Page) -> &'static Page {
        if page.list() == List::CURRENT {
            let (class, cursor) = (page.class(), self.cursor(page.class()));
            self.take_current(class);
            if let Some(Thread { heavy_classes, .. }) = self.thread.get_relaxed() {
                heavy_classes.set(heavy_classes.get() | (u64::from(cursor.is_heavy()) << class));
            }
            cursor.pages_added.set(0);
            // The sample was to come after the blocks that the cursor had left.
            self.sample_due.set(self.sample_due.get() & !(1 << class));
        }
        self.unlink(page);
        page.set_list(List::HELD);
        page.is_borrowed.set(false);
        page
    }

    /// Pages that were only taken over to free in them go back to whoever allocates, except one that may yet empty.
    #[inline]
    pub(crate) fn return_borrowed(&self, last: &'static Page) {
        const KEPT: usize = 1;
        // In this order: this thread's page in another heap can be destroyed, and its record reused, at any time.
        let is_own = self.heap.is(last.heap())
            && (self.thread.get_relaxed()).is_some_and(|it| last.thread.is(it));
        if !(is_own && last.is_borrowed.get()) {
            return;
        }
        let ring = self.ring(last.list());
        let surplus = match last.list() {
            List::FULL => Some(last),
            _ if ring.len() <= KEPT => None,
            _ => ring
                .first()
                .filter(|it| it.is_borrowed.get())
                .or(Some(last)),
        };
        surplus.inspect(|page| orphans::abandon_for_good(self.remove(page)));
    }

    #[inline(always)]
    fn put(&self, page: &'static Page, list: List, countdown: usize) {
        page.countdown().set(countdown as u64);
        page.is_swept.set(false);
        if list != page.list() {
            self.unlink(page);
            self.ring(list).push(page);
            page.set_list(list);
        }
    }

    /// Like `file`, but a full slab whose countdown ended need not be counted.
    #[inline(always)]
    pub(crate) fn refile(&self, page: &'static Page) {
        self.slices_filled.set(0);
        match SLABS.get(page.class()) {
            Some(slab) if page.list() == List::FULL && !page.has_remote.get() => {
                let used = slab.count() - slab::worthwhile(slab.count());
                self.put(page, List::of_slabs(page.class()), used);
            }
            _ => self.file(page),
        }
    }

    /// Puts a page that is not current where it belongs now.
    pub(crate) fn file(&self, page: &'static Page) {
        loop {
            if page.merge_all() {
                self.slices_filled.set(0);
            }
            let Some((list, countdown)) = page.destination().or_else(|| self.keep_empty(page))
            else {
                self.remove(page).release_if_empty();
                return;
            };
            self.put(page, list, countdown);
            page.publish_list(list);
            if !page.has_remote.load(SeqCst) || page.destination().is_some_and(|it| it.0 == list) {
                return;
            }
        }
    }

    #[inline]
    fn keep_empty(&self, page: &Page) -> Option<(List, usize)> {
        let class = Some(page.class()).filter(|&it| it > SLAB_CLASSES)?;
        if class::fixed_index(class).is_some() {
            return None;
        }
        let list = List::of_runs(class, run::EMPTY_BIN);
        let size = (self.ring(list).len() + 1) * page.span().size();
        (size <= self.thread.get()?.buffers_to_keep()).then_some((list, 1))
    }

    /// Takes every cursor off its page.
    pub(crate) fn retire_cursors(&self) {
        self.current_pages()
            .for_each(|page| self.file(self.remove(page)));
    }

    /// Releases the current pages that are empty, and with `force` the kept ones.
    pub(crate) fn collect(&self, force: bool) {
        let listed = force.then(|| self.listed_pages()).into_iter().flatten();
        let may_be_empty =
            listed.filter(|page| page.class() > SLAB_CLASSES || page.has_remote.get());
        for page in self.current_pages().chain(may_be_empty) {
            if page.destination().is_none() {
                self.remove(page);
                match force {
                    true => _ = page.release_if_empty(),
                    false => self.file(page),
                }
            }
        }
    }
}
