use core::ops::Range;

/// The lowest `count` bits. All of them from 64 up.
#[inline(always)]
pub(crate) const fn below(count: usize) -> u64 {
    if count >= 64 { !0 } else { (1 << count) - 1 }
}

#[inline(always)]
pub(crate) const fn range(start: usize, end: usize) -> u64 {
    below(end) & !below(start)
}

/// The bits at which `length` set bits in a row begin.
#[inline]
pub(crate) fn run_starts(mut bits: u64, length: usize) -> u64 {
    if length == 1 {
        return bits;
    }
    let mut covered = 1;
    for _ in 0..if length <= 16 { 4 } else { 6 } {
        let step = covered.min(length - covered);
        bits &= bits >> step;
        covered += step;
    }
    if covered == length { bits } else { 0 }
}

/// Keeps the aligned groups of `size` bits that are set as a whole. `size` is a power of two.
pub(crate) fn whole_groups(bits: u64, size: usize) -> u64 {
    let group = below(size);
    (run_starts(bits, size) & (u64::MAX / group)) * group
}

/// Sets the whole of each such group that has any bit set.
pub(crate) fn touched_groups(bits: u64, size: usize) -> u64 {
    !whole_groups(!bits, size)
}

#[inline]
pub(crate) fn ones(mut bits: u64) -> impl Iterator<Item = usize> {
    core::iter::from_fn(move || {
        let index = first(bits)?;
        bits &= bits - 1;
        Some(index)
    })
}

#[inline]
pub(crate) fn runs(mut bits: u64) -> impl Iterator<Item = Range<usize>> {
    core::iter::from_fn(move || {
        let start = first(bits)?;
        let end = start + (bits >> start).trailing_ones() as usize;
        bits &= !below(end);
        Some(start..end)
    })
}

#[inline(always)]
pub(crate) fn first(bits: u64) -> Option<usize> {
    (bits != 0).then(|| bits.trailing_zeros() as usize)
}

/// One more than the index of the highest set bit.
#[inline(always)]
pub(crate) fn width(bits: u64) -> usize {
    64 - bits.leading_zeros() as usize
}

#[inline(always)]
pub(crate) fn count(bits: u64) -> usize {
    bits.count_ones() as usize
}

/// The finalizer of SplitMix64.
pub(crate) fn mix(mut x: u64) -> u64 {
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}
