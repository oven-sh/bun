//! Blocks of up to 16 KiB: a slice of equal blocks, with a bit for each that is set while it is live.

use core::sync::atomic::{AtomicU8, AtomicU16, AtomicU32, AtomicU64, AtomicUsize};

use crate::arena::LIGHT_UNITS;
use crate::cell::{Link, Plain};
use crate::class::{self, SLICE, Slab, UNIT};
use crate::list::List;
use crate::page::Page;
use crate::shard::Shard;
use crate::{bits, cpu, os};

const ALL_UNITS: u64 = bits::below(SLICE / UNIT);
// `next_page` opens the units of the first block, and a light slice has to have them.
const _: () = assert!(bits::below(class::MAX_SLAB_BLOCK / UNIT) <= LIGHT_UNITS);

pub(crate) static ORDER_KEY: AtomicU64 = AtomicU64::new(0);

/// Where a shard allocates the blocks of one class.
#[repr(C, align(64))]
pub(crate) struct Cursor {
    /// The blocks of `word` that are handed out next.
    free: AtomicU64,
    word: Link<AtomicU64>,
    /// The address of the first block of `word`.
    base: AtomicUsize,
    pub(crate) page: Link<Page>,
    /// The blocks of `word` that lie in open units.
    usable: AtomicU64,
    /// How many blocks were ever in `free`.
    pub(crate) offered: AtomicU64,
    size: AtomicU32,
    /// The units of the page that are allocated from. Fewer units touched is less memory resident.
    open: AtomicU16,
    /// The blocks before the first unit that is not open.
    before_closed: AtomicU16,
    /// The blocks from this index on hold zeros.
    untouched: AtomicU16,
    /// The blocks of `free` from this bit on hold zeros.
    zeroed: AtomicU8,
    next_word: AtomicU8,
    /// New pages since the cursor last had none.
    pub(crate) pages_added: AtomicU8,
}
const _: () = assert!(size_of::<Cursor>() == 64);

#[inline(always)]
pub(crate) fn index_of(slab: Slab, address: usize) -> Option<u16> {
    class::divide(address as u16, slab.reciprocal)
}

/// How many of `blocks` have to be free to be worth looking for.
#[inline(always)]
pub(crate) fn worthwhile(blocks: usize) -> usize {
    (blocks / 64).max(1)
}

/// The blocks that overlap the units `start..end`.
#[inline]
fn blocks_touching(slab: Slab, start: usize, end: usize) -> core::ops::Range<usize> {
    slab.block_at(start * UNIT)..(slab.block_at(end * UNIT - 1) + 1).min(slab.count())
}

/// `None` for an empty page. Otherwise its list, and the frees until that can change.
#[inline]
pub(crate) fn destination(page: &Page, slab: Slab) -> Option<(List, usize)> {
    let used = page.count_used(slab.words());
    match (used + worthwhile(slab.count())).saturating_sub(slab.count()) {
        _ if used == 0 => None,
        0 => Some((List::of_slabs(page.class()), used)),
        missing => Some((List::FULL, missing)),
    }
}

/// The units of resident system pages that have no live block.
pub(crate) fn idle_units(page: &Page, slab: Slab) -> u64 {
    let is_idle = |&unit: &usize| {
        let blocks = blocks_touching(slab, unit, unit + 1);
        (blocks.start / 64..blocks.end.div_ceil(64)).all(|word| {
            let own = bits::range(
                blocks.start.saturating_sub(word * 64),
                blocks.end - word * 64,
            );
            page.used(word) & own == 0
        })
    };
    let per_page = os::page_size() / UNIT;
    let resident = bits::ones(bits::touched_groups(page.resident().get(), per_page));
    resident.filter(is_idle).map(|unit| 1 << unit).sum()
}

impl Cursor {
    /// The address of a block, and whether it holds zeros.
    #[inline(always)]
    pub(crate) fn pop<const ZERO: bool>(&self) -> Option<(usize, bool)> {
        let free = self.free.get();
        let mut index = bits::first(free)?;
        let word = self.word.get_relaxed()?;
        let base = self.base.get();
        let mut rest = free & (free - 1);
        if cfg!(bun_hardened) {
            let turn = ((free ^ base as u64).wrapping_mul(ORDER_KEY.get()) >> 58) as u32;
            index = ((free.rotate_right(turn).trailing_zeros() + turn) % 64) as usize;
            rest = free ^ (1 << index);
        }
        // The store between them keeps the load and the store of `word` two instructions: see `cpu::in_register`.
        let live = word.get();
        self.free.set(rest);
        word.set(live | (1 << index));
        let is_zero = ZERO && index >= self.zeroed.get().into();
        let address = base.wrapping_add(index.wrapping_mul(self.size.get() as usize));
        cpu::will_write(address);
        Some((address, is_zero))
    }

    #[inline(always)]
    pub(crate) fn remaining(&self) -> usize {
        bits::count(self.free.get())
    }

    #[inline]
    pub(crate) fn is_heavy(&self) -> bool {
        u64::from(self.open.get()) > LIGHT_UNITS
    }

    /// Leaves at most `count` blocks to hand out before the next refill.
    #[inline(always)]
    pub(crate) fn limit(&self, count: usize) {
        let withdrawn = (0..count).fold(self.free.get(), |it, _| it & it.wrapping_sub(1));
        self.free.set(self.free.get() ^ withdrawn);
        (self.offered).set(self.offered.get() - u64::from(withdrawn.count_ones()));
    }

    #[inline(always)]
    fn offer(&self, free: u64) {
        self.free.set(free);
        self.zeroed.set(u8::MAX);
        (self.offered).set(self.offered.get() + u64::from(free.count_ones()));
    }

    #[inline(always)]
    fn set_open(&self, slab: Slab, units: u16) {
        self.open.set(units);
        (self.before_closed).set(slab.block_at(units.trailing_ones() as usize * UNIT) as u16);
    }

    /// The common refills: the same word if half of it is free again, or else a later one before any closed unit.
    #[inline(always)]
    pub(crate) fn refill_quickly(&self) -> bool {
        let (Some(page), Some(word)) = (self.page.get_relaxed(), self.word.get_relaxed()) else {
            return false;
        };
        if page.has_remote.get() {
            return false;
        }
        let usable = self.usable.get();
        let free = usable & !word.get();
        if 2 * free.count_ones() >= usable.count_ones() {
            self.offer(free);
            return true;
        }
        let Some((_, words)) = page.countdown_and_words() else {
            return false;
        };
        let (mut index, end) = (self.next_word.get(), self.before_closed.get() as usize);
        while let left @ 1.. = end.saturating_sub(index as usize * 64) {
            if self.take_word(
                page,
                &words[index as usize],
                index.into(),
                bits::below(left),
            ) {
                return true;
            }
            index += 1;
        }
        false
    }

    #[inline(always)]
    fn take_word(&self, page: &Page, word: &'static AtomicU64, index: usize, usable: u64) -> bool {
        let (free, first) = (usable & !word.get(), index * 64);
        if free == 0 {
            return false;
        }
        let untouched = self.untouched.get() as usize;
        self.offer(free);
        if untouched < first + 64 {
            self.zeroed.set(untouched.saturating_sub(first) as u8);
            (self.untouched).set(untouched.max(first + bits::width(free)) as u16);
        }
        self.usable.set(usable);
        self.word.set_relaxed(Some(word));
        (self.base).set(page.start() + first * self.size.get() as usize);
        self.next_word.set(index as u8 + 1);
        true
    }

    /// Moves to the next word of the page that has free blocks.
    #[inline(always)]
    fn advance(&self, page: &'static Page, slab: Slab, has_other_page: bool) -> bool {
        if has_other_page && self.next_word.get() as usize * 64 >= slab.count() {
            return false;
        }
        let open = self.open.get();
        match open & open.wrapping_add(1) {
            0 => self.search::<false>(page, slab, has_other_page),
            _ => self.search_between_holes(page, slab, has_other_page),
        }
    }

    #[inline(never)]
    fn search_between_holes(&self, page: &'static Page, slab: Slab, has_other_page: bool) -> bool {
        self.search::<true>(page, slab, has_other_page)
    }

    /// A hole is a closed unit before an open one. Only a sweep makes them.
    #[inline(always)]
    fn search<const HOLES: bool>(
        &self,
        page: &'static Page,
        slab: Slab,
        has_other_page: bool,
    ) -> bool {
        let (mut from, words) = (self.next_word.get() as usize, page.words());
        loop {
            let open = u64::from(self.open.get());
            let (end, closed) = match HOLES {
                true => (
                    slab.block_at(bits::width(open) * UNIT),
                    open ^ bits::below(bits::width(open)),
                ),
                false => (self.before_closed.get() as usize, 0),
            };
            let holes = || bits::runs(closed).map(|it| blocks_touching(slab, it.start, it.end));
            for index in from..end.div_ceil(64) {
                if page.has_remote.get() {
                    page.merge(index);
                }
                let first = index * 64;
                let usable = holes().fold(bits::below(end - first), |usable, it| {
                    usable
                        & !bits::range(it.start.saturating_sub(first), it.end.saturating_sub(first))
                });
                if self.take_word(page, &words[index], index, usable) {
                    return true;
                }
            }
            page.merge_all();
            if has_other_page && self.next_word.get() > 0 {
                return false;
            }
            let (mut capacity, mut counted) = (end, 0);
            for blocks in holes() {
                capacity -= (blocks.start.max(counted)..blocks.end.min(end)).len();
                counted = blocks.end;
            }
            let block = self.before_closed.get() as usize;
            let enough = match block < slab.count() {
                true => (capacity / 8).max(1),
                false => worthwhile(capacity),
            };
            if capacity >= page.count_used(end.div_ceil(64)) + enough {
                from = 0;
                continue;
            }
            if block == slab.count() {
                return false;
            }
            let start = block * slab.size();
            let units = bits::range(start / UNIT, (start + slab.size()).div_ceil(UNIT));
            self.set_open(slab, (open | units) as u16);
            page.resident().set(page.resident().get() | units);
            from = block / 64;
        }
    }
}

/// After this, the cursor of the class has a block.
#[inline]
pub(crate) fn refill(shard: &Shard, class: usize, slab: Slab, is_touched: bool) -> Option<()> {
    let cursor = shard.cursor(class);
    let has_other_page = || shard.ring(List::of_slabs(class)).len() > 0;
    while !(cursor.page.get_relaxed())
        .is_some_and(|page| cursor.advance(page, slab, has_other_page()))
    {
        next_page(shard, class, slab, is_touched)?;
    }
    Some(())
}

/// Whether all of the next page is about to be touched, so that one system call can stand for its page faults.
fn will_be_filled(slab: Slab, pages_filled: u8) -> bool {
    match slab.size() {
        ..=UNIT => pages_filled >= 4,
        // The garbage collector's blocks, while its heap grows.
        class::MAX_SLAB_BLOCK => pages_filled >= 64,
        _ => false,
    }
}

#[inline(never)]
fn next_page(shard: &Shard, class: usize, slab: Slab, is_touched: bool) -> Option<()> {
    let cursor = shard.cursor(class);
    cursor.size.set(slab.size() as u32);
    cursor.next_word.set(0);
    cursor.untouched.set(u16::MAX);
    if let Some(page) = shard.switch_page(class, [List::of_slabs(class)].into_iter(), |_| true) {
        cursor.set_open(slab, page.resident().get() as u16);
        return Some(());
    }
    let filled = cursor.pages_added.get();
    let (page, contents) = shard.add_page(class, 1, 1)?;
    let is_all_open = filled >= 4 || (filled > 0 && contents.resident != 0 && !contents.is_light);
    let first_block = bits::below(slab.size().div_ceil(UNIT));
    cursor.set_open(slab, if is_all_open { !0 } else { first_block as u16 });
    page.resident().set(match contents {
        _ if is_all_open => ALL_UNITS,
        _ if contents.resident == 0 => first_block,
        _ if contents.is_light => LIGHT_UNITS,
        _ => ALL_UNITS,
    });
    if contents.nonzero == 0 {
        cursor.untouched.set(0);
    }
    if is_touched && (contents.resident == 0 || contents.is_light) && will_be_filled(slab, filled) {
        os::populate(page.start(), SLICE);
    }
    Some(())
}
