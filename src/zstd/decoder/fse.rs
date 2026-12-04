//! Finite State Entropy: table descriptions, and the decoding tables that follow from them.

use core::hint::select_unpredictable;

use crate::array::At;
use crate::bits::load_from;
use crate::bounded::Bounded;
use crate::error::{Error, Result};
use crate::format::{FSE_TABLE_LOG_MIN, fse_table_step};

const DESCRIBED_TABLE_LOG_MAX: u32 = 15;

/// What a table description says besides the counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TableDescription {
    /// In bytes.
    pub len: usize,
    pub max_symbol: usize,
    pub table_log: u32,
}

/// Reads the description at the start of `src` into `counts`, which has room for all symbols that are allowed.
pub fn read_normalized_counts(src: &[u8], counts: &mut [i16]) -> Result<TableDescription> {
    counts.fill(0);
    let allowed = counts.len().min(256);
    let counts = counts.get_mut(..allowed).ok_or(Error::Internal)?;
    read_counts::<{ 1024 + 8 }>(src, DESCRIBED_TABLE_LOG_MAX, counts)
}

/// The same for the tables that the decoder builds, and `counts` that are all 0.
#[inline(always)]
pub(crate) fn read_few_counts(
    src: &[u8],
    table_log_max: u32,
    counts: &mut [i16],
) -> Result<TableDescription> {
    read_counts::<{ 128 + 8 }>(src, table_log_max, counts)
}

/// No description for as many is longer than `PADDED - 16`.
#[inline(always)]
fn read_counts<const PADDED: usize>(
    src: &[u8],
    table_log_max: u32,
    counts: &mut [i16],
) -> Result<TableDescription> {
    const FLAGS_IN_LOAD: u32 = 28;
    debug_assert!(4 + counts.len() * (table_log_max as usize + 3) <= 8 * (PADDED - 16));

    let mut padded;
    let bytes: &[u8; PADDED] = match src.first_chunk() {
        Some(bytes) => bytes,
        None => {
            padded = [0; _];
            (padded.get_mut(..src.len()).ok_or(Error::Internal)?).copy_from_slice(src);
            &padded
        }
    };
    let bits_from =
        |position: usize| load_from(bytes, position / 8 % (PADDED - 8)) >> (position % 8);
    let first = bits_from(0);
    let table_log = (first & 15) as u32 + FSE_TABLE_LOG_MIN;
    if table_log > table_log_max {
        return Err(Error::CorruptionDetected);
    }
    let (mut position, mut symbol, mut bits) = (4usize, 0usize, (first >> 4) as u32);
    let mut remaining = (1u32 << table_log) + 1;
    while remaining > 1 {
        // For the next count, which does not have to wait for it.
        let loaded = bits_from(position);
        let long_mask = u32::MAX >> remaining.leading_zeros();
        let (short, long_complement) = (bits & long_mask >> 1, !bits & long_mask);
        let width = remaining.bit_width() - u32::from(short < long_mask ^ remaining);
        let is_high = long_complement < remaining - (long_mask >> 1);
        let before = remaining;
        remaining = select_unpredictable(short == 0, before - 1, before.plus(1).minus(short));
        remaining = select_unpredictable(is_high, long_complement.plus(1), remaining);
        let count = select_unpredictable(is_high, before.minus(remaining), short.wrapping_sub(1));
        *counts.get_mut(symbol).ok_or(Error::CorruptionDetected)? = count as i16;
        let rest = (loaded >> width) as u32;
        let (zeros, flag_width);
        (zeros, flag_width, bits) =
            select_unpredictable(remaining == before, (rest & 3, 2, rest >> 2), (0, 0, rest));
        symbol = symbol.plus(1 + zeros as usize);
        position = position.plus((width + flag_width) as usize);
        if zeros != 3 {
            continue;
        }
        while symbol < counts.len() {
            let flags = bits_from(position);
            let threes = (!flags | 1 << (2 * FLAGS_IN_LOAD)).trailing_zeros() / 2;
            symbol += 3 * threes as usize;
            position += 2 * threes as usize;
            if threes < FLAGS_IN_LOAD {
                symbol += (flags >> (2 * threes) & 3) as usize;
                position += 2;
                break;
            }
        }
        bits = bits_from(position) as u32;
    }
    let len = position.div_ceil(8);
    if len > src.len() {
        return Err(Error::CorruptionDetected);
    }
    Ok(TableDescription {
        len,
        max_symbol: symbol - 1,
        table_log,
    })
}

/// How many symbols are written at once.
pub(crate) const FILL: usize = 64;
/// No table that is decoded has rows for more symbols.
const USED_MAX: usize = 64;

/// The symbols of the rows of a decoding table. `PADDED` is [`FILL`] more than there can be.
pub(crate) struct Spread<const PADDED: usize> {
    /// Row `i` has that at `i * stride`, modulo the size of the table.
    pub(crate) symbols: [u8; PADDED],
    pub(crate) stride: usize,
}

impl<const PADDED: usize> Spread<PADDED> {
    const MAX: usize = PADDED - FILL;
    pub(crate) const EMPTY: Self = Self {
        symbols: [0; _],
        stride: 0,
    };

    /// `counts` add up to `1 << table_log`, and the last is not 0.
    #[inline(always)]
    pub(crate) fn fill(&mut self, counts: &[i16], table_log: u32) {
        let size = 1 << table_log;
        // Row `i * step` is the `i`th to get a symbol, so row `i` is the `i / step`th, modulo the size.
        let step = fse_table_step(size);
        let inverse = step.wrapping_mul(2usize.wrapping_sub(step * step));
        self.stride = inverse.wrapping_mul(2usize.wrapping_sub(step.wrapping_mul(inverse)));
        let (mut rare, mut rare_len, mut start) = ([0; USED_MAX], 0usize, 0usize);
        for (symbol, &count) in counts.iter().enumerate() {
            *rare.at_mut(rare_len % USED_MAX) = symbol as u8;
            rare_len = rare_len.plus((count < 0).into());
            let end = start.plus(count.max(0) as usize);
            self.set(start, end, symbol as u8);
            start = end;
        }
        if let Some(rare @ [_, ..]) = rare.get(..rare_len) {
            self.add_rare(counts, rare, size);
        }
    }

    /// And some more.
    #[inline(always)]
    fn set(&mut self, mut start: usize, end: usize, symbol: u8) {
        loop {
            let (_, rest) = self.symbols.split_at_mut(start.min(Self::MAX));
            if let Some(symbols) = rest.first_chunk_mut() {
                *symbols = [symbol; FILL];
            }
            start = start.plus(FILL);
            if start >= end {
                break;
            }
        }
    }

    /// They get the last rows, which the others skip.
    #[inline(always)]
    fn add_rare(&mut self, counts: &[i16], rare: &[u8], size: usize) {
        let stride = self.stride;
        let places = (0..rare.len()).map(|index| (!index).wrapping_mul(stride) & (size - 1));
        let (mut skipped, mut sum) = ([0u64; 8], 0);
        for place in places.clone() {
            *skipped.at_mut(place / 64) |= 1 << (place % 64);
        }
        let up_to = skipped.map(|it| {
            sum = sum.plus(it.count_ones());
            sum
        });
        let mut skips_by_symbol = [0u8; 128];
        for place in places.clone() {
            let from_here = (skipped.at(place / 64) >> (place % 64)).count_ones();
            let without = place.minus(up_to.at(place / 64).minus(from_here) as usize);
            let skips = skips_by_symbol.at_mut((*self.symbols.at(without % Self::MAX)).into());
            *skips = skips.plus(1);
        }
        let mut start = 0usize;
        for (symbol, (&count, skips)) in counts.iter().zip(skips_by_symbol).enumerate() {
            let end = start.plus(count.max(0) as usize).plus(skips.into());
            self.set(start, end, symbol as u8);
            start = end;
        }
        for (place, &symbol) in places.zip(rare) {
            *self.symbols.at_mut(place % Self::MAX) = symbol;
        }
    }
}

#[test]
#[expect(clippy::indexing_slicing, reason = "a test")]
fn symbols_are_spread_as_in_the_rfc() {
    let mut seed = 1u32;
    let mut below = |limit: usize| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 8) as usize % limit
    };
    for round in 0..if cfg!(miri) { 50 } else { 20_000 } {
        let log = 5 + round % 5;
        let (size, rare_in_8, unit) = (1 << log, below(9), 1 << below(7));
        let (mut counts, mut left) = (vec![], size);
        while left != 0 {
            let count = match (counts.len(), below(8) < rare_in_8) {
                (52, _) => left as i16,
                (_, true) => -1,
                _ => (unit * below(4)).min(left) as i16,
            };
            left -= usize::from(count.unsigned_abs());
            counts.push(count);
        }
        let (mut expected, mut common, mut row) = (vec![0; size], size, 0);
        for (symbol, _) in (0..).zip(&counts).filter(|(_, it)| **it < 0) {
            common -= 1;
            expected[common] = symbol;
        }
        for (symbol, &count) in (0..).zip(&counts) {
            for _ in 0..count {
                expected[row] = symbol;
                row = (row + fse_table_step(size)) % size;
                while row >= common {
                    row = (row + fse_table_step(size)) % size;
                }
            }
        }
        let mut spread = Spread::<{ 512 + FILL }>::EMPTY;
        spread.fill(&counts, log);
        let rows = (0..size).map(|it| spread.symbols[it.wrapping_mul(spread.stride) % size]);
        assert_eq!(rows.collect::<Vec<_>>(), expected, "{counts:?}");
    }
}
