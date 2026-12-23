//! ECMAScript's operations on a `bigint` that is an `i128`.
//!
//! | JavaScript | here |
//! | --- | --- |
//! | the digits of `0x1fn` | [`parse_digits`], [`parse_digits_saturating`] |
//! | `BigInt(text)`, `1n == text`, `1n < text` | [`from_string`], [`from_string_saturating`] |
//! | `1n == number`, `1n < number` | [`compare_with_number`] |
//! | `a + b`, `a << b`, `a & b`, .. | [`binary_operation`] |

use crate::ast::BinOp;
use bun_core::strings;
use std::cmp::Ordering;
use std::convert::Infallible;

/// The value doesn't fit in an `i128`.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct TooLarge;

/// `add(value, radix, digit)` is `value * radix + digit`.
fn digits_value<E>(
    text: &[u8],
    add: impl Fn(i128, i128, i128) -> Result<i128, E>,
) -> Result<Option<i128>, E> {
    let (radix, digits) = match text {
        [b'0', b'x' | b'X', digits @ ..] => (16, digits),
        [b'0', b'o' | b'O', digits @ ..] => (8, digits),
        [b'0', b'b' | b'B', digits @ ..] => (2, digits),
        _ => (10, text),
    };
    if digits.is_empty() {
        return Ok(None);
    }
    let mut value: i128 = 0;
    for &digit in digits {
        let Some(digit) = char::from(digit).to_digit(radix) else {
            return Ok(None);
        };
        value = add(value, i128::from(radix), i128::from(digit))?;
    }
    Ok(Some(value))
}

fn saturating(value: i128, radix: i128, digit: i128) -> Result<i128, Infallible> {
    Ok(value.saturating_mul(radix).saturating_add(digit))
}

fn checked(value: i128, radix: i128, digit: i128) -> Result<i128, TooLarge> {
    (value.checked_mul(radix))
        .and_then(|value| value.checked_add(digit))
        .ok_or(TooLarge)
}

/// The value of the digits of a `bigint` literal, without the `n` and the `_`, or of the text of a `bigint` without
/// its sign. `Ok(None)` if they aren't digits. `Err` as soon as the value doesn't fit, whatever follows.
pub fn parse_digits(text: &[u8]) -> Result<Option<i128>, TooLarge> {
    digits_value(text, checked)
}

/// [`parse_digits`], where a value that doesn't fit is the largest that does.
pub fn parse_digits_saturating(text: &[u8]) -> Option<i128> {
    match digits_value(text, saturating) {
        Ok(value) => value,
        Err(never) => match never {},
    }
}

/// `0x..`, `0o..`, `0b..`, which can't have a sign.
fn is_prefixed(digits: &[u8]) -> bool {
    matches!(digits, [b'0', b'x' | b'X' | b'o' | b'O' | b'b' | b'B', ..])
}

fn string_value<E>(
    text: &[u8],
    parse: impl Fn(&[u8]) -> Result<Option<i128>, E>,
) -> Result<Option<i128>, E> {
    match strings::trim_js_whitespace(text) {
        [] => Ok(Some(0)),
        [b'-', digits @ ..]
            if digits.first().is_some_and(u8::is_ascii_digit) && !is_prefixed(digits) =>
        {
            Ok(parse(digits)?.map(|value| -value))
        }
        [b'+', digits @ ..] if !is_prefixed(digits) => parse(digits),
        digits => parse(digits),
    }
}

/// `StringToBigInt`. `Ok(None)` is its `undefined`. `Err` if the value doesn't fit.
pub fn from_string(text: &[u8]) -> Result<Option<i128>, TooLarge> {
    string_value(text, parse_digits)
}

/// [`from_string`], where a value that doesn't fit is the largest of its sign that does.
pub fn from_string_saturating(text: &[u8]) -> Option<i128> {
    match string_value(text, |digits| {
        Ok::<_, Infallible>(parse_digits_saturating(digits))
    }) {
        Ok(value) => value,
        Err(never) => match never {},
    }
}

/// How the mathematical values of `a` and `b` compare. `None` if `b` is `NaN`.
pub fn compare_with_number(a: i128, b: f64) -> Option<Ordering> {
    if b.is_nan() {
        return None;
    }
    // Every `i128` is between these bounds.
    if b >= 1.8e38 {
        return Some(Ordering::Less);
    }
    if b <= -1.8e38 {
        return Some(Ordering::Greater);
    }
    let floor = b.floor();
    Some(a.cmp(&(floor as i128)).then(if b > floor {
        Ordering::Less
    } else {
        Ordering::Equal
    }))
}

/// `a op b` for the arithmetic, shift and bitwise operators. `None` if it throws, if the result doesn't fit, and for
/// any other operator.
pub fn binary_operation(op: BinOp, a: i128, b: i128) -> Option<i128> {
    // `a << b` for `b >= 0`
    let shift_left = |a: i128, b: i128| {
        let shifted = a.checked_shl(u32::try_from(b).ok()?)?;
        ((shifted >> b) == a).then_some(shifted)
    };
    let shift_right = |a: i128, b: i128| Some(a >> b.min(127));
    match op {
        BinOp::Add => a.checked_add(b),
        BinOp::Sub => a.checked_sub(b),
        BinOp::Mul => a.checked_mul(b),
        BinOp::Div => a.checked_div(b),
        BinOp::Rem => a.checked_rem(b),
        BinOp::Pow => a.checked_pow(u32::try_from(b).ok()?),
        BinOp::Shl if b >= 0 => shift_left(a, b),
        BinOp::Shl => shift_right(a, b.checked_neg()?),
        BinOp::Shr if b >= 0 => shift_right(a, b),
        BinOp::Shr => shift_left(a, b.checked_neg()?),
        BinOp::BitAnd => Some(a & b),
        BinOp::BitOr => Some(a | b),
        BinOp::BitXor => Some(a ^ b),
        _ => None,
    }
}
