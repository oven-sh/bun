//! Blocks of up to 16 KiB: a slice of equal blocks, with a bit for each that is set while it is live.

use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU16, AtomicU64, AtomicUsize};

use crate::arena::LIGHT_UNITS;
use crate::cell::{Link, Plain};
use crate::class::{self, PADDED_CLASSES, SLICE, Slab, UNIT};
use crate::list::List;
use crate::page::Page;
use crate::shard::Shard;
use crate::{bits, os};

const ALL_UNITS: u64 = bits::below(SLICE / UNIT);

pub(crate) static ORDER_KEY: AtomicU64 = AtomicU64::new(0);

/// Where a shard allocates the blocks of each class. The fast path's fields are arrays, which the class indexes as is.
#[repr(C, align(64))]
pub(crate) struct Cursors {
    /// The blocks of `word` that are handed out next.
    free: [AtomicU64; PADDED_CLASSES],
    word: [Link<AtomicU64>; PADDED_CLASSES],
    /// The address of the first block of `word`.
    base: [AtomicUsize; PADDED_CLASSES],
    positions: [Position; PADDED_CLASSES],
}

pub(crate) struct Position {
    pub(crate) page: Link<Page>,
    /// The blocks of `word` that lie in open units.
    usable: AtomicU64,
    /// The blocks of `free` that hold zeros.
    zeroed: AtomicU64,
    /// How many blocks were ever in `free`.
    pub(crate) offered: AtomicU64,
    /// The units of the page that are allocated from. Fewer units touched is less memory resident.
    open: AtomicU16,
    /// The blocks from this index on hold zeros.
    untouched: AtomicU16,
    next_word: AtomicU8,
    /// New pages since the cursor last had none.
    pub(crate) pages_added: AtomicU8,
    /// The page was on a list of this shard.
    pub(crate) is_reusing: AtomicBool,
}

#[derive(Clone, Copy)]
pub(crate) struct Cursor<'a> {
    free: &'a AtomicU64,
    word: &'a Link<AtomicU64>,
    base: &'a AtomicUsize,
    size: usize,
    position: &'a Position,
}

impl core::ops::Deref for Cursor<'_> {
    type Target = Position;
    #[inline(always)]
    fn deref(&self) -> &Position {
        self.position
    }
}

impl Cursors {
    #[inline(always)]
    pub(crate) fn of(&self, class: usize) -> Cursor<'_> {
        Cursor {
            free: &self.free[class],
            word: &self.word[class],
            base: &self.base[class],
            size: class::BLOCK_SIZES[class],
            position: &self.positions[class],
        }
    }
}

#[inline(always)]
pub(crate) fn index_of(slab: Slab, address: usize) -> Option<u16> {
    class::divide(address as u16, slab.reciprocal)
}

/// How many of `blocks` have to be free to be worth looking for.
#[inline(always)]
pub(crate) fn worthwhile(blocks: usize) -> usize {
    (blocks / 32).max(1)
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

/// The resident units without a live block.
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
    let resident = bits::ones(page.resident().get());
    resident.filter(is_idle).map(|unit| 1 << unit).sum()
}

impl Cursor<'_> {
    /// The address of a block, and whether it holds zeros.
    #[inline(always)]
    pub(crate) fn pop<const ZERO: bool>(self) -> Option<(usize, bool)> {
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
        self.free.set(rest);
        word.set(word.get() | (free ^ rest));
        let is_zero = ZERO && self.zeroed.get() & (free ^ rest) != 0;
        let offset = index.wrapping_mul(self.size);
        Some((base.wrapping_add(offset), is_zero))
    }

    #[inline(always)]
    pub(crate) fn remaining(self) -> usize {
        bits::count(self.free.get())
    }

    #[inline]
    pub(crate) fn is_heavy(self) -> bool {
        u64::from(self.open.get()) > LIGHT_UNITS
    }

    /// Leaves at most `count` blocks to hand out before the next refill.
    #[inline(always)]
    pub(crate) fn limit(self, count: usize) {
        let withdrawn = (0..count).fold(self.free.get(), |it, _| it & it.wrapping_sub(1));
        self.free.set(self.free.get() ^ withdrawn);
        (self.offered).set(self.offered.get() - u64::from(withdrawn.count_ones()));
    }

    #[inline(always)]
    fn offer(&self, free: u64, zeroed: u64) {
        self.free.set(free);
        self.zeroed.set(zeroed);
        (self.offered).set(self.offered.get() + u64::from(free.count_ones()));
    }

    /// The common refills: the same word if half of it is free again, or else a later one before any closed unit.
    #[inline(always)]
    pub(crate) fn refill_quickly(self, slab: Slab) -> bool {
        let (Some(page), Some(word)) = (self.page.get_relaxed(), self.word.get_relaxed()) else {
            return false;
        };
        if page.has_remote.get() {
            return false;
        }
        let usable = self.usable.get();
        let free = usable & !word.get();
        if 2 * free.count_ones() >= usable.count_ones() {
            self.offer(free, 0);
            return true;
        }
        let Some((_, words)) = page.countdown_and_words() else {
            return false;
        };
        let before_closed = slab.block_at(self.open.get().trailing_ones() as usize * UNIT);
        (self.next_word.get() as usize..before_closed.div_ceil(64)).any(|index| {
            let usable = bits::below(before_closed - index * 64);
            self.take_word(page, &words[index], index, usable)
        })
    }

    #[inline(always)]
    fn try_word(self, page: &'static Page, slab: Slab, index: usize) -> bool {
        if page.has_remote.get() {
            page.merge(index);
        }
        let word = page.word(index);
        let first = index * 64;
        let mut usable = bits::below(slab.count() - first);
        if usable & !word.get() == 0 {
            return false;
        }
        for closed in bits::runs((!self.open.get()).into()) {
            let blocks = blocks_touching(slab, closed.start, closed.end);
            usable &= !bits::range(
                blocks.start.saturating_sub(first),
                blocks.end.saturating_sub(first),
            );
        }
        self.take_word(page, word, index, usable)
    }

    #[inline(always)]
    fn take_word(self, page: &Page, word: &'static AtomicU64, index: usize, usable: u64) -> bool {
        let (free, first) = (usable & !word.get(), index * 64);
        if free == 0 {
            return false;
        }
        self.offer(free, 0);
        let untouched = self.untouched.get() as usize;
        if untouched < first + 64 {
            self.zeroed
                .set(free & !bits::below(untouched.saturating_sub(first)));
            (self.untouched).set(untouched.max(first + bits::width(free)) as u16);
        }
        self.usable.set(usable);
        self.word.set_relaxed(Some(word));
        self.base.set(page.start() + first * self.size);
        self.next_word.set(index as u8 + 1);
        true
    }

    /// Moves to the next word of the page that has free blocks.
    #[inline(always)]
    fn advance(self, page: &'static Page, slab: Slab, has_other_page: bool) -> bool {
        let mut from = self.next_word.get() as usize;
        loop {
            let open = u64::from(self.open.get());
            let words = slab.block_at(bits::width(open) * UNIT).div_ceil(64);
            if (from..words).any(|index| self.try_word(page, slab, index)) {
                return true;
            }
            page.merge_all();
            if has_other_page && self.next_word.get() > 0 {
                return false;
            }
            let closed =
                || bits::runs(open ^ ALL_UNITS).map(|it| blocks_touching(slab, it.start, it.end));
            let (mut capacity, mut counted) = (slab.count(), 0);
            for blocks in closed() {
                capacity -= (blocks.start.max(counted)..blocks.end).len();
                counted = blocks.end;
            }
            let next_closed = closed().next().and_then(|mut blocks| blocks.next());
            let enough =
                next_closed.map_or_else(|| worthwhile(capacity), |_| (capacity / 8).max(1));
            if capacity >= page.count_used(words) + enough {
                from = 0;
                continue;
            }
            let Some(block) = next_closed else {
                return false;
            };
            let start = block * slab.size();
            let units = bits::range(start / UNIT, (start + slab.size()).div_ceil(UNIT)) as u16;
            self.open.set(self.open.get() | units);
            page.resident()
                .set(page.resident().get() | u64::from(units));
            from = block / 64;
        }
    }
}

/// After this, the cursor of the class has a block.
#[inline]
pub(crate) fn refill(shard: &Shard, class: usize, slab: Slab) -> Option<()> {
    let cursor = shard.cursor(class);
    let has_other_page = || shard.ring(List::of_slabs(class)).len() > 0;
    while !(cursor.page.get_relaxed())
        .is_some_and(|page| cursor.advance(page, slab, has_other_page()))
    {
        next_page(shard, class, slab)?;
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
fn next_page(shard: &Shard, class: usize, slab: Slab) -> Option<()> {
    let cursor = shard.cursor(class);
    cursor.next_word.set(0);
    cursor.untouched.set(u16::MAX);
    if let Some(page) = shard.switch_page(class, [List::of_slabs(class)].into_iter(), |_| true) {
        cursor.open.set(page.resident().get() as u16);
        return Some(());
    }
    let filled = cursor.pages_added.get();
    let (page, contents) = shard.add_page(class, 1, 1)?;
    let is_all_open = filled >= 4 || (filled > 0 && contents.resident != 0 && !contents.is_light);
    cursor.open.set(if is_all_open { !0 } else { 0 });
    page.resident().set(match contents {
        _ if is_all_open => ALL_UNITS,
        _ if contents.resident == 0 => 0,
        _ if contents.is_light => LIGHT_UNITS,
        _ => ALL_UNITS,
    });
    if contents.nonzero == 0 {
        cursor.untouched.set(0);
    }
    if (contents.resident == 0 || contents.is_light) && will_be_filled(slab, filled) {
        os::populate(page.start(), SLICE);
    }
    Some(())
}
