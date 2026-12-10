//! Blocks of 16 to 512 KiB: runs of units in a page of up to 64. Blocks of different sizes share a page.

use core::sync::atomic::AtomicU64;

use crate::arena::Contents;
use crate::cell::Plain;
use crate::class::{self, SLAB_CLASSES, SLICE_SHIFT, unit_shift};
use crate::list::List;
use crate::page::{Found, Page};
use crate::shard::{Block, Shard};
use crate::{bits, map, os};

/// The words of the bitmap, a bit for each unit.
const STARTS: usize = 1;
const CONTINUES: usize = 2;
const RESIDENT: usize = 3;
const NONZERO: usize = 4;
const EXISTS: usize = 5;

/// Pages are listed by their longest free run. The last bin has the empty pages that are kept.
pub(crate) const BINS: usize = bin_of(LONGEST) + 2;
pub(crate) const EMPTY_BIN: usize = BINS - 1;
/// A shorter block is in a smaller class, unless it is here for its alignment.
const SHORTEST: usize = 5;
const LONGEST: usize = 16;

/// `continues` without the units of the blocks that begin at `starts`.
#[inline(always)]
fn without(continues: u64, starts: u64) -> u64 {
    continues & continues.wrapping_add((starts << 1) & continues)
}

/// Where blocks of a fixed length may start, so that none ever overlaps two that were there before.
#[inline(always)]
fn fixed_starts(length: usize) -> u64 {
    (0..64 / length).map(|it| 1 << (it * length)).sum()
}

/// One for each length from `SHORTEST`: only the first page of a bin is tried, and one that did not fit would hide the rest.
#[inline(always)]
const fn bin_of(length: usize) -> usize {
    (length + 1).saturating_sub(SHORTEST)
}

/// A page of runs.
#[derive(Clone, Copy)]
pub(crate) struct Runs {
    page: &'static Page,
    class: u8,
}

impl Runs {
    #[inline(always)]
    pub(crate) fn of(page: &'static Page, class: usize) -> Runs {
        Runs {
            page,
            class: class as u8,
        }
    }

    #[inline(always)]
    fn words(self) -> &'static [AtomicU64] {
        &self.page.words()[..8]
    }

    #[inline(always)]
    fn shift(self) -> usize {
        unit_shift(self.class.into())
    }

    pub(crate) fn unit_size(self) -> usize {
        1 << self.shift()
    }

    #[inline(always)]
    fn occupied(self) -> u64 {
        let (words, used) = (self.words(), self.page.used(STARTS));
        used | without(words[CONTINUES].get(), words[STARTS].get() & !used)
    }

    #[inline(always)]
    fn size_at(self, unit: usize) -> usize {
        let continues = self.words()[CONTINUES].get() >> (unit % 64) >> 1;
        (1 + continues.trailing_ones() as usize) << self.shift()
    }

    #[inline(always)]
    pub(crate) fn block_at(self, address: usize) -> Option<(u16, usize)> {
        let unit = (address - self.page.start()).rotate_right(self.shift() as u32);
        (unit < 64).then(|| ((STARTS * 64 + unit) as u16, self.size_at(unit)))
    }

    /// The start of the last block that begins at `offset` or before.
    pub(crate) fn start_of_block(self, offset: usize) -> Option<usize> {
        let up_to = u64::MAX >> (63 - (offset >> self.shift()).min(63));
        let unit = (self.page.used(STARTS) & up_to).checked_ilog2()?;
        Some(self.page.start() + ((unit as usize) << self.shift()))
    }

    pub(crate) fn blocks(self) -> impl Iterator<Item = (usize, usize)> {
        let block = move |unit| {
            (
                self.page.start() + (unit << self.shift()),
                self.size_at(unit),
            )
        };
        bits::ones(self.page.used(STARTS)).map(block)
    }

    /// `None` for an empty page.
    #[inline]
    pub(crate) fn destination(self) -> Option<List> {
        let occupied = Some(self.occupied()).filter(|&it| it != 0)?;
        let free = self.words()[EXISTS].get() & !occupied;
        if let Some(length) = class::fixed_length(self.class.into()) {
            return Some(match free & fixed_starts(length) {
                0 => List::FULL,
                _ => List::of_runs(self.class.into(), 0),
            });
        }
        Some(match bits::runs(free).map(|it| it.len()).max() {
            None => List::FULL,
            Some(length) => List::of_runs(self.class.into(), bin_of(length.min(LONGEST))),
        })
    }

    #[inline(always)]
    pub(crate) fn free(self, starts: u64) {
        let words = self.words();
        words[CONTINUES].set(without(words[CONTINUES].get(), starts));
        words[STARTS].set(words[STARTS].get() & !starts);
    }

    #[inline(always)]
    fn carve(self, length: usize) -> Option<Block> {
        self.page.merge_all();
        let words = self.words();
        let (starts, continues, resident) = (
            words[STARTS].get(),
            words[CONTINUES].get(),
            words[RESIDENT].get(),
        );
        let free = words[EXISTS].get() & !(starts | continues);
        let mut unit = bits::first(free)?;
        if class::fixed_length(self.class.into()).is_some() {
            let cells = free & fixed_starts(length);
            unit = bits::first(cells & resident).or_else(|| bits::first(cells))?;
        } else if (((free & resident) >> unit).trailing_ones() as usize) < length {
            let fits = Some(bits::run_starts(free, length)).filter(|&it| it != 0)?;
            unit = bits::first(bits::run_starts(free & resident, length))
                .or_else(|| bits::first(fits))?;
        }
        let first = 1u64 << unit;
        let (mask, offset) = (
            first.wrapping_shl(length as u32).wrapping_sub(first),
            unit << self.shift(),
        );
        let address = self.page.start() + offset;
        let nonzero = words[NONZERO].get();
        words[STARTS].set(starts | first);
        words[CONTINUES].set(continues | (mask ^ first));
        if mask & !(resident & nonzero) == 0 {
            return Block::new(address, usize::MAX);
        }
        words[RESIDENT].set(resident | mask);
        words[NONZERO].set(nonzero | mask);
        Block::new(
            address,
            bits::width((nonzero & mask) >> unit) << self.shift(),
        )
    }

    /// Changes the length of a block in a page of `shard`. Returns its new size.
    pub(crate) fn resize(self, shard: &Shard, found: Found, size: usize) -> Option<usize> {
        let (page, shift) = (self.page, self.shift());
        let (unit, length) = (found.index as usize % 64, size.div_ceil(1 << shift));
        let is_fixed = class::fixed_length(self.class.into()).is_some();
        if is_fixed
            || !page.thread.is(shard.thread.get()?)
            || !(SHORTEST..=64 - unit).contains(&length)
        {
            return None;
        }
        page.merge_all();
        let words = self.words();
        let old = bits::range(unit + 1, unit + (found.size >> shift));
        let new = bits::range(unit + 1, unit + length);
        let fits =
            new & !old & (!words[EXISTS].get() | words[STARTS].get() | words[CONTINUES].get()) == 0;
        if fits {
            words[CONTINUES].set((words[CONTINUES].get() & !old) | new);
            words[RESIDENT].set(words[RESIDENT].get() | new);
            words[NONZERO].set(words[NONZERO].get() | new);
            page.age.set(0);
            shard.did_allocate_large(
                self.class.into(),
                (length << shift).saturating_sub(found.size),
            );
        }
        if page.list() != List::CURRENT {
            shard.file(page);
        }
        fits.then_some(length << shift)
    }

    /// The units of resident system pages that have no live block.
    pub(crate) fn idle_units(self) -> u64 {
        let per_page = os::page_size().div_ceil(self.unit_size());
        bits::touched_groups(self.words()[RESIDENT].get(), per_page) & !self.occupied()
    }

    pub(crate) fn did_discard(self, units: u64, is_zero: bool) {
        let words = self.words();
        words[RESIDENT].set(words[RESIDENT].get() & !units);
        if is_zero {
            words[NONZERO].set(words[NONZERO].get() & !units);
        }
    }

    pub(crate) fn contents(self) -> Contents {
        let shift = SLICE_SHIFT - self.shift();
        let slices = |word: usize| {
            let runs = bits::runs(self.words()[word].get());
            runs.fold(0, |all, it| {
                all | bits::range(it.start >> shift, ((it.end - 1) >> shift) + 1)
            })
        };
        Contents {
            resident: slices(RESIDENT),
            nonzero: slices(NONZERO),
            is_light: false,
        }
    }
}

#[inline(always)]
pub(crate) fn allocate(shard: &Shard, class: usize, size: usize) -> Option<Block> {
    let (cursor, shift) = (shard.cursor(class), unit_shift(class));
    let length = match class::fixed_length(class) {
        Some(length) => length,
        None => (size.saturating_sub(1) >> shift) + 1,
    };
    let block = loop {
        let current = cursor.page.get_relaxed();
        match current.and_then(|page| Runs::of(page, class).carve(length)) {
            Some(block) => break block,
            None => next_page(shard, class, length)?,
        }
    };
    cursor.offered.set(cursor.offered.get() + 1);
    shard.did_allocate_large(class, length << shift);
    Some(block)
}

#[inline(never)]
fn next_page(shard: &Shard, class: usize, length: usize) -> Option<()> {
    if class > SLAB_CLASSES {
        os::tls::get().allocated_buffers.set(true);
    }
    let fits = |page: &'static Page| {
        let free = page.word(EXISTS).get() & !Runs::of(page, class).occupied();
        match class::fixed_length(class) {
            Some(length) => free & fixed_starts(length) != 0,
            None => bits::run_starts(free, length) != 0,
        }
    };
    let bins = match class::fixed_length(class) {
        Some(_) => 0..1,
        None => bin_of(length)..BINS,
    };
    let lists = bins.map(|bin| List::of_runs(class, bin));
    if shard.switch_page(class, lists, fits).is_some() {
        return Some(());
    }
    let per_slice = 1 << (SLICE_SHIFT - unit_shift(class));
    let least = match class::fixed_length(class) {
        Some(_) => 64 / per_slice,
        None => length.div_ceil(per_slice),
    };
    let growth = shard.cursor(class).pages_added.get().min(4);
    let (page, contents) = shard.add_page(class, least, (least << growth).min(64 / per_slice))?;
    let records = map::records(page.start(), page.slices.get().into());
    for (back, record) in records.enumerate().skip(1) {
        record.slices.set(back as u8);
    }
    let spread = |slices| -> u64 {
        let runs = bits::runs(slices & bits::below(page.slices.get().into()));
        runs.map(|it| bits::range(it.start * per_slice, it.end * per_slice))
            .sum()
    };
    page.word(EXISTS).set(spread(!0));
    page.word(RESIDENT).set(spread(contents.resident));
    page.word(NONZERO).set(spread(contents.nonzero));
    Some(())
}
