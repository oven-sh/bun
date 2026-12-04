//! What stands in for some kernels, with the same results.
#![allow(clippy::trivially_copy_pass_by_ref)] // C has no arrays by value.

use core::array::from_fn;

pub fn symbol_costs(
    counts: &[f32; 8],
    priors: &[f32; 8],
    factors: &[f32; 2],
    log2_totals: &[i32; 4],
    extra: &[i32; 2],
    costs: &mut [i32; 8],
) {
    const ONE: i32 = 1 << 23;
    *costs = from_fn(|i| {
        let bits = (counts[i] + priors[i] * factors[i / 4]).to_bits() as i32;
        let quarter = (bits & (ONE - 1)) >> 2;
        let bulge = (quarter + ONE / 100).min(ONE / 4 - quarter);
        let bits = (log2_totals[i % 4].wrapping_sub(bits)).wrapping_sub(bulge.min(ONE * 2 / 25));
        ((bits.wrapping_add(1 << 18) >> 19).clamp(16, 13 * 16) << 11).wrapping_add(extra[i / 4])
    });
}

pub fn copy_costs(
    low: &[i32; 8],
    middle: &[i32; 8],
    high: &[i32; 8],
    extra: &[i32; 2],
    by_code: &mut [i32; 24],
    by_length: &mut [i32; 128],
) {
    const EXTRA_BITS: [i32; 24] = [
        0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24,
    ];
    let symbols = [*low, *middle, high.map(|it| it.wrapping_add(extra[1]))];
    let (mut before, mut lengths) = (i32::MAX / 2, by_length[2..].iter_mut());
    for ((cost, &symbol), bits) in by_code
        .iter_mut()
        .zip(symbols.as_flattened())
        .zip(EXTRA_BITS)
    {
        *cost = symbol.min(before.wrapping_add(3 << 15));
        *cost = cost.wrapping_add(extra[0]).wrapping_add(bits << 15);
        lengths.by_ref().take(1 << bits).for_each(|it| *it = *cost);
        before = symbol;
    }
}

pub fn sum_of_counts(counts: &[u16; 256]) -> u32 {
    counts.iter().map(|&it| u32::from(it)).sum()
}

pub fn literal_priors(
    counts: &mut [u16; 256],
    ahead: &[u32; 256],
    floor: u32,
    shift: u32,
    scale: u16,
    faded: u16,
    priors: &mut [u16; 256],
) {
    for ((count, ahead), prior) in counts.iter_mut().zip(ahead).zip(priors) {
        let all = (ahead.wrapping_add((*count).into()) << 1).wrapping_add(floor);
        *prior = (((all.wrapping_shl(shift) >> 16) * u32::from(scale)) >> 16) as u16;
        *count -= count.saturating_add(3) >> 2 & faded;
    }
}

fn rough_log2(value: u32) -> i32 {
    ((value as i32 as f32).to_bits() >> 19) as i32 - 127 * 16
}

pub fn log2_totals(totals: &[u32; 64], more: u32, bias: i32, logs: &mut [u32; 64]) {
    *logs = totals.map(|it| (rough_log2(it.wrapping_add(more)).wrapping_add(bias) as u32) << 24);
}

pub fn literal_costs(costs: &mut [i32; 8], sums: &mut [i32; 8]) {
    for (cost, sum) in costs.iter_mut().zip(sums) {
        let bits = (*cost >> 24 & 255) + 9 * 16 - rough_log2(*cost as u32 % (1 << 24));
        *cost = bits.clamp(16, 12 * 16) << 11;
        *sum = sum.wrapping_add(*cost);
    }
}

pub fn text_length(bytes: &[u8; 51]) -> u32 {
    let length = |four: &[u8; 4]| match four {
        [9..=13 | 0x20..=0x7F, ..] => 1,
        [0xE0, ..0xA0, ..] | [0xF0, ..0x90, ..] | [0xF4, 0x90..=0xFF, ..] => 0,
        [0xC2..=0xDF, 0x80..0xC0, ..] => 2,
        [0xE0..=0xEF, 0x80..0xC0, 0x80..0xC0, _] => 3,
        [0xF0..=0xF4, 0x80..0xC0, 0x80..0xC0, 0x80..0xC0] => 4,
        _ => 0,
    };
    bytes.array_windows().map(length).sum()
}
