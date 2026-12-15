/// Of the low 32 bits. Zero for zero.
#[inline(always)]
pub(super) fn log2_floor(value: usize) -> u32 {
    (value as u32 | 1).ilog2()
}

/// Plus 127, with 23 bits after the point. Off by up to 0.012. Many multiplications in a row make some CPUs lower their clock.
#[inline(always)]
pub(super) fn fixed_point_log2(value: f32) -> i32 {
    const ONE: i32 = 1 << (f32::MANTISSA_DIGITS - 1);
    let bits = value.to_bits() as i32;
    let quarter = (bits & (ONE - 1)) >> 2;
    bits + (quarter + ONE / 100)
        .min(ONE / 4 - quarter)
        .min(ONE * 2 / 25)
}

#[cfg(test)]
mod tests {
    #[test]
    fn fixed_point_log2_is_close() {
        for value in (1..5000).map(|i| i as f32 * 0.37) {
            let found = f64::from(super::fixed_point_log2(value)) / f64::from(1 << 23) - 127.0;
            assert!((found - f64::from(value).log2()).abs() < 0.012, "{value}");
        }
    }
}
