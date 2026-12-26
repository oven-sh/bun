//! A block that has a page to itself: more than 512 KiB, aligned to more than a slice, or sampled.

use crate::arena::{self, Claim, Contents, Source, Span};
use crate::cell::Plain;
use crate::class::{self, HUGE, MAX_RUN_BLOCK, SLICE, UNIT};
use crate::page::Page;
use crate::shard::{Block, Shard};
use crate::{orphans, os, profile};

/// The words of the bitmap. The block's bit is the first of `LIVE`.
const LIVE: usize = 1;
const OFFSET: usize = 2;
const SIZE: usize = 3;
const SLICES: usize = 4;
/// 0, `GUARDED`, or what the profiler says of the block.
const SAMPLE: usize = 5;
const GUARDED: u64 = 1;

const MAX_SIZE: usize = arena::ADDRESS_LIMIT / 2;
const COLOR: usize = 1024;

pub(crate) fn address(page: &Page) -> usize {
    page.start() + page.word(OFFSET).get() as u16 as usize
}

pub(crate) fn size(page: &Page) -> usize {
    page.word(SIZE).get() as usize
}

pub(crate) fn slices(page: &Page) -> usize {
    page.word(SLICES).get() as usize
}

pub(crate) fn block_at(page: &Page, at: usize) -> Option<(u16, usize)> {
    (at == address(page)).then(|| (LIVE as u16 * 64, size(page)))
}

fn create(shard: &Shard, claim: &Claim, offset: usize, size: usize, sample: u64) -> Option<Block> {
    let page = shard.create_page(HUGE, claim.span, claim.contents)?;
    os::asan::poison(claim.span.start, offset);
    page.word(LIVE).set(1);
    page.word(OFFSET).set(offset as u64);
    page.word(SIZE).set(size as u64);
    page.word(SLICES).set(claim.span.slices as u64);
    page.word(SAMPLE).set(sample);
    orphans::abandon(page);
    shard.did_allocate_large(HUGE, size);
    Block::new(
        address(page),
        (claim.nonzero_slices * SLICE).saturating_sub(offset),
    )
}

#[inline(never)]
pub(crate) fn allocate(
    shard: &Shard,
    size: usize,
    align: usize,
    zero: bool,
    is_profiled: bool,
) -> Option<Block> {
    if size > MAX_SIZE || align > MAX_SIZE {
        return None;
    }
    let size = class::good_size(size);
    let slices = size.div_ceil(SLICE);
    let source = shard.heap().source(HUGE, slices)?;
    let slices = match source {
        Source::Cells(cells) => cells.slices,
        _ => slices,
    };
    os::tls::get().read_inbox();
    let claim = match align {
        ..=SLICE => arena::claim(source, slices, slices, size <= UNIT)?,
        _ => arena::claim_aligned(source, slices, align)?,
    };
    let is_ordinary = matches!(source, Source::Shared | Source::Domain(_));
    // The block begins less than a unit into the claim.
    let claim = match zero && is_ordinary && slices > 1 && !cfg!(bun_asan) {
        true => arena::zeroed(claim, size + UNIT, align)?,
        false => claim,
    };
    // Buffers that all start on a system page compete for the same cache sets.
    let colors = match source {
        Source::Cells(_) => 1,
        _ => ((claim.span.size() - size) / COLOR + 1).min(UNIT / COLOR),
    };
    let offset = (shard.pages_created[HUGE].get() as usize % colors * COLOR) & !(align - 1);
    let usable = match size {
        ..=MAX_RUN_BLOCK => size,
        _ => claim.span.size() - offset,
    };
    let sample = is_profiled.then(|| profile::did_allocate(size));
    create(shard, &claim, offset, usable, sample.unwrap_or(0))
}

/// A block for `arena::move_bytes` from the huge block at `address`.
pub(crate) fn allocate_to_move(shard: &Shard, size: usize, address: usize) -> Option<Block> {
    let offset = address % SLICE;
    let slices = (size <= MAX_SIZE).then(|| (offset + size).div_ceil(SLICE))?;
    let Source::Shared = shard.heap().source(HUGE, slices)? else {
        return None;
    };
    os::tls::get().read_inbox();
    let claim = arena::claim_to_move(address, slices)?;
    create(shard, &claim, offset, claim.span.size() - offset, 0)
}

/// A block that ends where memory that faults begins. `align` is at most a system page.
pub(crate) fn allocate_guarded(shard: &Shard, size: usize, align: usize) -> Option<Block> {
    let size = (size <= MAX_SIZE).then(|| size.max(1).next_multiple_of(align.max(16)))?;
    let accessible = size.next_multiple_of(os::page_size());
    create(
        shard,
        &arena::map_guarded(accessible)?,
        accessible - size,
        size,
        GUARDED,
    )
}

pub(crate) fn is_live(page: &Page) -> bool {
    page.used(LIVE) != 0
}

/// `None` for a guarded block.
pub(crate) fn will_release(page: &Page) -> Option<Contents> {
    match page.word(SAMPLE).get() {
        0 => {}
        GUARDED => return None,
        sample => profile::did_free(sample),
    }
    Some(Contents::WRITTEN)
}

/// Grows into the slices after the block, or shrinks. Returns the new size and the slices cut off.
pub(crate) fn resize(shard: &Shard, page: &Page, wanted: usize) -> Option<(usize, Span)> {
    if page.word(SAMPLE).get() != 0 || !(MAX_RUN_BLOCK + 1..=MAX_SIZE).contains(&wanted) {
        return None;
    }
    let (span, offset) = (page.span(), page.word(OFFSET).get() as usize);
    let slices = (offset + wanted).div_ceil(SLICE);
    let is_possible = match slices.saturating_sub(span.slices) {
        0 => arena::containing(span.start).is_some(),
        more => arena::extend(span, more),
    };
    if !is_possible {
        return None;
    }
    let usable = slices * SLICE - offset;
    shard.did_allocate_large(HUGE, usable.saturating_sub(size(page)));
    page.word(SLICES).set(slices as u64);
    page.word(SIZE).set(usable as u64);
    Some((usable, span.split(slices.min(span.slices)).1))
}
