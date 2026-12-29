//! The five scanline filters, whose loops are in src/jsc/bindings/highway_png.cpp. Above the image (or pass) are zeros.
//!
//! A line is a row behind the byte that says which filter it has, its filter type.

use crate::error::{Error, Result};

const NONE: u8 = 0;
const SUB: u8 = 1;
const UP: u8 = 2;
const AVERAGE: u8 = 3;
const PAETH: u8 = 4;

/// What is above the first row.
pub(crate) fn zeros(len: usize) -> Result<Vec<u8>> {
    let mut zeros = Vec::new();
    zeros.try_reserve_exact(len)?;
    zeros.resize(len, 0);
    Ok(zeros)
}

/// Turns the filtered `row` back into pixels of `bytes_per_pixel`. `above` is the row before it, turned back already.
pub(crate) fn unfilter(
    filter_type: u8,
    bytes_per_pixel: usize,
    row: &mut [u8],
    above: &[u8],
) -> Result<()> {
    if filter_type > PAETH {
        return Err(Error::InvalidFilterType);
    }
    // 3 is not among them: see `push_rgb_as_rgba()`.
    if !matches!(bytes_per_pixel, 1 | 2 | 4 | 6 | 8) || row.len() != above.len() {
        return Err(Error::Internal);
    }
    if filter_type != NONE {
        bun_highway::png_unfilter(filter_type, bytes_per_pixel, row, above);
    }
    Ok(())
}

/// As `unfilter()` for 4-byte pixels, but the filtered row is at `from` in `rows`, and goes to the start.
pub(crate) fn unfilter_from(
    filter_type: u8,
    rows: &mut [u8],
    from: usize,
    above: &[u8],
) -> Result<()> {
    if filter_type > PAETH {
        return Err(Error::InvalidFilterType);
    }
    if from > rows.len() || above.len() > rows.len() - from {
        return Err(Error::Internal);
    }
    bun_highway::png_unfilter_from(filter_type, 4, rows, from, above);
    Ok(())
}

/// Appends the filtered row `rgb` as one of 4-byte pixels. The fourth byte is what the filter would have made of an alpha
/// of 255, so `unfilter()` leaves the row opaque if the one above is. `is_first` is for one with zeros above it.
pub(crate) fn push_rgb_as_rgba(
    filter_type: u8,
    is_first: bool,
    rgb: &[u8],
    rgba: &mut Vec<u8>,
) -> Result<()> {
    // Of the first pixel, which has zeros to its left, and of the others.
    let alphas = match (filter_type, is_first) {
        (NONE, _) | (UP, true) => [255, 255],
        (SUB, _) | (PAETH, true) => [255, 0],
        (AVERAGE, true) => [255, 128],
        (AVERAGE, false) => [128, 0],
        // Another type is an error in `unfilter()`.
        _ => [0, 0],
    };
    Ok(bun_highway::png_push_rgb_as_rgba(rgb, rgba, alphas)?)
}

/// A line for each filter type, to pick one from.
pub(crate) struct CandidateLines {
    lines: [Vec<u8>; 5],
}

impl CandidateLines {
    /// Unless `adaptive`, there is only `unfiltered`.
    pub(crate) fn new(row_bytes: usize, adaptive: bool) -> Result<Self> {
        let mut lines: [Vec<u8>; 5] = Default::default();
        let used = if adaptive { lines.len() } else { 1 };
        for (filter_type, line) in (NONE..).zip(&mut lines).take(used) {
            line.try_reserve_exact(row_bytes.saturating_add(1))?;
            line.push(filter_type);
            line.resize(row_bytes.saturating_add(1), 0);
        }
        Ok(Self { lines })
    }

    /// `row` behind filter type 0.
    pub(crate) fn unfiltered(&mut self, row: &[u8]) -> &[u8] {
        let [none, ..] = &mut self.lines;
        none.truncate(1);
        none.extend_from_slice(row);
        none
    }

    /// `row`, of 4-byte pixels, behind the filter type that brings its bytes nearest to zero, filtered.
    // https://github.com/randy408/libspng/blob/fb768002d4288590083a476af628e51c3f1d47cd/spng/spng.c#L1666
    pub(crate) fn best(&mut self, row: &[u8], above: &[u8]) -> &[u8] {
        self.unfiltered(row);
        let [_, filtered @ ..] = &mut self.lines;
        let filtered = filtered
            .each_mut()
            .map(|line| line.get_mut(1..).unwrap_or_default());
        let sums = bun_highway::png_filter_rgba(row, above, filtered);
        // The first of equals.
        let best = self.lines.iter().zip(sums).min_by_key(|&(_, sum)| sum);
        best.map(|(line, _)| line.as_slice()).unwrap_or_default()
    }
}
