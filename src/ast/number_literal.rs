use bun_core::fmt::{buf_print, digit_count};

/// Room for the smallest number with all of its zeros, and then for its exponent.
pub const BUFFER_LEN: usize = "0.".len() + 324 + "e-324".len();

fn hex_len(int: u64) -> usize {
    "0x".len() + (int | 1).ilog2() as usize / 4 + 1
}

/// A safe integer that is not shorter in hexadecimal.
#[inline]
pub fn as_decimal_integer(value: f64) -> Option<u64> {
    let int = value as i64 as u64 % (1 << f64::MANTISSA_DIGITS);
    let is_decimal = u32::try_from(int).is_ok() || digit_count(int) <= hex_len(int);
    (int as f64 == value && is_decimal).then_some(int)
}

/// The shortest literal for a finite number that is not negative.
pub fn shortest_literal(buf: &mut [u8; BUFFER_LEN], value: f64) -> Option<&[u8]> {
    let len = buf_print(buf, format_args!("{value}")).ok()?.len();

    // The value is digits * 10 ** exponent
    let is_zero = |digit: &&u8| **digit == b'0';
    let (plain, digits, exponent) = match buf.get(..len)? {
        // Fast path: "0.5" => ".5" and "0.05" => ".05".
        // With at most one zero after the dot, an exponent ("5e-2") is always longer.
        [b'0', b'.', b'1'..=b'9', ..] | [b'0', b'.', b'0', b'1'..=b'9', ..] => {
            return buf.get(1..len);
        }
        // With more zeros it can be shorter: "0.0005" => "5e-4".
        [b'0', b'.', fraction @ ..] => {
            let zeros = fraction.iter().take_while(is_zero).count();
            (1..len, 2 + zeros..len, -(fraction.len() as i32))
        }
        text => {
            let zeros = text.iter().rev().take_while(is_zero).count();
            (0..len, 0..len - zeros, zeros as i32)
        }
    };
    let len_with_exponent = digits.len() + 1 + digit_count(exponent);

    let int = value as u64;
    if (1..u64::MAX).contains(&int)
        && int as f64 == value
        && hex_len(int) < plain.len().min(len_with_exponent)
    {
        buf_print(buf, format_args!("{int:#x}")).ok()
    } else if len_with_exponent < plain.len() {
        let suffix = buf_print(buf.get_mut(digits.end..)?, format_args!("e{exponent}")).ok()?;
        let end = digits.end + suffix.len();
        buf.get(digits.start..end)
    } else {
        buf.get(plain)
    }
}
