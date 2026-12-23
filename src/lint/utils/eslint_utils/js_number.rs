//! ECMAScript's conversions between numbers and strings.
//!
//! | JavaScript | here |
//! | --- | --- |
//! | `Number(text)`, `+text` | [`bun_core::fmt::js_string_to_number`] |
//! | `parseInt(text, radix)`, `parseFloat(text)` | [`parse_int`], [`parse_float`] |
//! | `n.toFixed(digits)`, `n.toExponential(digits)`, `n.toPrecision(precision)` | [`bun_core::fmt::FormatDouble`]: `to_fixed`, `to_exponential`, `to_precision` |
//! | `n.toString(radix)` | [`to_radix_string`] |
//! | `n \| 0`, `n >>> 0` | [`to_int32`], [`to_uint32`] |
//! | `a + b`, `a << b`, `a & b`, .. | [`binary_operation`] |
//! | `String(n)` | [`number_to_string`](crate::utils::text::number_to_string) |

use crate::ast::BinOp;
use crate::utils::text::number_to_string;
use bun_ast::math::libm_pow;

/// `n | 0`: `ToInt32`.
pub fn to_int32(n: f64) -> i32 {
    to_uint32(n) as i32
}

/// `n >>> 0`: `ToUint32`.
pub fn to_uint32(n: f64) -> u32 {
    if !n.is_finite() {
        return 0;
    }
    n.trunc().rem_euclid(4_294_967_296.0) as u32
}

/// `a op b` for the arithmetic, shift and bitwise operators. `None` for any other operator.
pub fn binary_operation(op: BinOp, a: f64, b: f64) -> Option<f64> {
    let shift = to_uint32(b) & 31;
    Some(match op {
        BinOp::Add => a + b,
        BinOp::Sub => a - b,
        BinOp::Mul => a * b,
        BinOp::Div => a / b,
        BinOp::Rem => a % b,
        BinOp::Pow => libm_pow(a, b),
        BinOp::Shl => f64::from(to_int32(a).wrapping_shl(shift)),
        BinOp::Shr => f64::from(to_int32(a) >> shift),
        BinOp::UShr => f64::from(to_uint32(a) >> shift),
        BinOp::BitAnd => f64::from(to_int32(a) & to_int32(b)),
        BinOp::BitOr => f64::from(to_int32(a) | to_int32(b)),
        BinOp::BitXor => f64::from(to_int32(a) ^ to_int32(b)),
        _ => return None,
    })
}

/// The value of ASCII text that `js_decimal_literal_len` accepts.
fn decimal_value(text: &[u8]) -> f64 {
    std::str::from_utf8(text)
        .ok()
        .and_then(|text| text.parse().ok())
        .unwrap_or(f64::NAN)
}

/// The value of `digits` in `radix`. `None` if it isn't a number, or if it has more digits than this can round
/// correctly.
fn integer_value(digits: &[u8], radix: u32) -> Option<f64> {
    if radix == 10 {
        return Some(decimal_value(digits));
    }
    if radix.is_power_of_two() {
        return bun_core::fmt::parse_digits_of_bits(digits, radix.trailing_zeros());
    }
    let mut value: u128 = 0;
    for &digit in digits {
        let digit = char::from(digit).to_digit(radix)?;
        value = value
            .checked_mul(u128::from(radix))?
            .checked_add(u128::from(digit))?;
    }
    Some(value as f64)
}

fn split_sign(text: &[u8]) -> (f64, &[u8]) {
    match text {
        [b'-', rest @ ..] => (-1.0, rest),
        [b'+', rest @ ..] => (1.0, rest),
        _ => (1.0, text),
    }
}

/// `parseFloat(text)`
pub fn parse_float(text: &[u8]) -> f64 {
    let (sign, unsigned) = split_sign(bun_core::strings::trim_js_whitespace_start(text));
    if unsigned.starts_with(b"Infinity") {
        return sign * f64::INFINITY;
    }
    match bun_core::fmt::js_decimal_literal_len(unsigned) {
        0 => f64::NAN,
        len => sign * decimal_value(&unsigned[..len]),
    }
}

/// `parseInt(text, radix)`, where `radix` has already gone through `ToInt32`. `None` if this can't compute the result.
pub fn parse_int(text: &[u8], radix: i32) -> Option<f64> {
    let (sign, mut digits) = split_sign(bun_core::strings::trim_js_whitespace_start(text));
    let mut radix = radix;
    if radix != 0 && !(2..=36).contains(&radix) {
        return Some(f64::NAN);
    }
    if matches!(radix, 0 | 16)
        && let [b'0', b'x' | b'X', rest @ ..] = digits
    {
        digits = rest;
        radix = 16;
    }
    let radix = if radix == 0 { 10 } else { radix as u32 };
    let len = digits
        .iter()
        .take_while(|&&c| char::from(c).is_digit(radix))
        .count();
    if len == 0 {
        return Some(f64::NAN);
    }
    Some(sign * integer_value(&digits[..len], radix)?)
}

/// `n.toString(radix)` for `radix` in `2..=36`, otherwise in base 10. The specification doesn't fix the digits for a
/// radix other than 10. This is the algorithm of V8, which ESLint runs on. JavaScriptCore prints different digits for
/// one number in four.
pub fn to_radix_string(n: f64, radix: u32) -> Vec<u8> {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if radix == 10 || !(2..=36).contains(&radix) || !n.is_finite() {
        return number_to_string(n);
    }
    let base = f64::from(radix);
    let value = n.abs();
    let mut integer = value.floor();
    let mut fraction = value - integer;
    // Half the distance to the next number. Digits beyond it carry no information.
    let mut delta = (0.5 * (value.next_up() - value)).max(5e-324);
    let mut fraction_digits: Vec<u8> = Vec::new();
    if fraction >= delta {
        loop {
            fraction *= base;
            delta *= base;
            let digit = fraction as u8;
            fraction_digits.push(digit);
            fraction -= f64::from(digit);
            if (fraction > 0.5 || (fraction == 0.5 && digit & 1 == 1)) && fraction + delta > 1.0 {
                // Round up and propagate the carry.
                loop {
                    match fraction_digits.pop() {
                        None => {
                            integer += 1.0;
                            break;
                        }
                        Some(digit) if u32::from(digit) + 1 < radix => {
                            fraction_digits.push(digit + 1);
                            break;
                        }
                        Some(_) => {}
                    }
                }
                break;
            }
            if fraction < delta {
                break;
            }
        }
    }
    // Least significant digit first.
    let mut digits: Vec<u8> = Vec::new();
    while integer / base >= 9_007_199_254_740_992.0 {
        integer /= base;
        digits.push(b'0');
    }
    loop {
        let remainder = integer % base;
        digits.push(DIGITS[remainder as usize % 36]);
        integer = (integer - remainder) / base;
        if integer <= 0.0 {
            break;
        }
    }
    if n < 0.0 {
        digits.push(b'-');
    }
    digits.reverse();
    if !fraction_digits.is_empty() {
        digits.push(b'.');
        digits.extend(
            fraction_digits
                .iter()
                .map(|&digit| DIGITS[usize::from(digit) % 36]),
        );
    }
    digits
}
