use bun_core::fmt::{buf_print, digit_count};

/// False for the integers that are shortest as plain digits.
#[inline]
pub fn may_have_shorter_literal(value: f64) -> bool {
    let int = value as u32;
    f64::from(int) != value || (int != 0 && int.is_multiple_of(1000))
}

/// The shortest literal for a finite number that is not negative.
pub fn shortest_literal(buf: &mut [u8; 32], value: f64) -> Option<&[u8]> {
    // "1.25e2"
    let scientific = core::str::from_utf8(buf_print(buf, format_args!("{value:e}")).ok()?).ok()?;
    let mut bytes = scientific.bytes();
    let digits = (bytes.by_ref().take_while(|&byte| byte != b'e'))
        .filter(u8::is_ascii_digit)
        .fold(0u64, |digits, byte| digits * 10 + u64::from(byte - b'0'));
    let magnitude: i32 = scientific
        .get(scientific.len() - bytes.len()..)?
        .parse()
        .ok()?;

    // The value is digits * 10 ** exponent
    let count = digit_count(digits) as i32;
    let exponent = magnitude + 1 - count;
    let len_with_exponent = count + 1 + digit_count(exponent) as i32;
    let plain_len = match exponent {
        0.. => count + exponent,
        _ => 1 + count.max(-exponent),
    };

    let int = value as u64;
    let text = if int < u64::MAX
        && int as f64 == value
        && int
            .checked_ilog(16)
            .is_some_and(|log| (log as i32) + 3 < plain_len.min(len_with_exponent))
    {
        buf_print(buf, format_args!("{int:#x}"))
    } else if len_with_exponent < plain_len {
        buf_print(buf, format_args!("{digits}e{exponent}"))
    } else {
        buf_print(buf, format_args!("{value}"))
    };

    Some(match text.ok()? {
        [b'0', fraction @ ..] if fraction.starts_with(b".") => fraction,
        text => text,
    })
}
