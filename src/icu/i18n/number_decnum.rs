//! Decimal numbers of any length, with exponents of up to nine digits. ICU4C: number_utils.cpp, decNumber.cpp

use crate::common::memory::{defer_oom, try_collect, try_filled, try_to_vec};
use crate::common::slice_ext::{SliceExt, SoftUnwrap};
use crate::common::utypes::*;
use crate::i18n::double_conversion::digits_to_double;
use std::ops::{Deref, DerefMut};

/// Maximum absolute power of ten of the most significant digit.
const MAX_MAGNITUDE: i32 = 999_999_999;
/// The minimum precision of a parsed number. A longer text raises it to its own length.
const DEFAULT_DIGITS: usize = 34;

const INLINE_DIGITS: usize = 40;

/// Storage for one digit per byte. It may be longer than the number.
pub(crate) enum DigitBytes {
    Inline([u8; INLINE_DIGITS]),
    Heap(Vec<u8>),
}

impl Default for DigitBytes {
    fn default() -> Self {
        Self::Heap(Vec::new())
    }
}

impl Deref for DigitBytes {
    type Target = [u8];

    fn deref(&self) -> &[u8] {
        match self {
            Self::Inline(digits) => digits,
            Self::Heap(digits) => digits,
        }
    }
}

impl DerefMut for DigitBytes {
    fn deref_mut(&mut self) -> &mut [u8] {
        match self {
            Self::Inline(digits) => digits,
            Self::Heap(digits) => digits,
        }
    }
}

impl DigitBytes {
    /// Returns at least `count` zeros.
    #[inline]
    pub(crate) fn zeros(count: usize) -> Result<Self, UErrorCode> {
        if count <= INLINE_DIGITS {
            Ok(Self::Inline([0; _]))
        } else {
            try_filled(0, count).map(Self::Heap)
        }
    }

    pub(crate) fn copy_of(digits: &[u8]) -> Result<Self, UErrorCode> {
        if digits.len() > INLINE_DIGITS {
            return try_to_vec(digits).map(Self::Heap);
        }
        let mut array = [0; _];
        array.copy_at(0, digits);
        Ok(Self::Inline(array))
    }
}

#[derive(Default)]
pub(crate) struct DecNum {
    is_infinite: bool,
    is_negative: bool,
    /// Power of ten of the least significant digit.
    exponent: i32,
    /// Least significant first. Only the first `count` bytes are valid.
    bytes: DigitBytes,
    /// Number of digits: 0 for zero and infinity.
    count: usize,
}

fn without_leading_zeros(digits: &[u8]) -> &[u8] {
    digits.slice(digits.iter().take_while(|&&c| c == b'0').count()..)
}

fn without_trailing_zeros(digits: &[u8]) -> &[u8] {
    digits.slice(..digits.len() - digits.iter().rev().take_while(|&&c| c == b'0').count())
}

/// The parts of a text such as "12.5e-3".
struct DecimalLiteral<'a> {
    integer: &'a [u8],
    fraction: &'a [u8],
    /// Clamped to ±`u32::MAX`.
    exponent: i64,
}

fn split_sign(text: &[u8]) -> (bool, &[u8]) {
    match text {
        [b'-', rest @ ..] => (true, rest),
        [b'+', rest @ ..] => (false, rest),
        _ => (false, text),
    }
}

fn split_digits(text: &[u8]) -> (&[u8], &[u8]) {
    text.split_while(u8::is_ascii_digit)
}

impl<'a> DecimalLiteral<'a> {
    fn parse(text: &'a [u8]) -> Option<Self> {
        let (integer, rest) = split_digits(text);
        let (fraction, rest) = if let [b'.', rest @ ..] = rest {
            split_digits(rest)
        } else {
            (&[][..], rest)
        };
        if integer.is_empty() && fraction.is_empty() {
            return None;
        }
        let exponent = match rest {
            [] => 0,
            [b'e' | b'E', rest @ ..] => {
                let (is_negative, rest) = split_sign(rest);
                let (digits @ [_, ..], []) = split_digits(rest) else {
                    return None;
                };
                let value = digits.iter().fold(0, |sum, &c| {
                    (sum * 10 + i64::from(c - b'0')).min(u32::MAX.into())
                });
                if is_negative { -value } else { value }
            }
            _ => return None,
        };
        Some(Self {
            integer,
            fraction,
            exponent,
        })
    }
}

/// Returns the double nearest to `text`, or `None` unless all of `text` is a number. The empty text is 0.
pub(crate) fn string_to_double(text: &[u8]) -> Option<f64> {
    if text.is_empty() {
        return Some(0.0);
    }
    let (is_negative, text) = split_sign(text);
    let literal = DecimalLiteral::parse(text)?;
    let digits = literal.integer.iter().chain(literal.fraction);
    let zeros = digits.clone().take_while(|&&c| c == b'0').count();
    let point = literal.integer.len() as i64 - zeros as i64 + literal.exponent;
    let mut digits = defer_oom(try_collect(digits.rev().map(|c| c - b'0')))?;
    digits.truncate(digits.len() - zeros);
    let magnitude = digits_to_double(&digits, point);
    Some(if is_negative { -magnitude } else { magnitude })
}

impl DecNum {
    /// Parses "-12.5e3" or "-infinity" and drops trailing zeros.
    pub(crate) fn parse(text: &[u8]) -> Result<Self, UErrorCode> {
        if text.len() >= i32::MAX as usize {
            return Err(U_ILLEGAL_ARGUMENT_ERROR);
        }
        let precision = text.len().max(DEFAULT_DIGITS) as i32;
        let (is_negative, text) = split_sign(text);
        if text == b"infinity" {
            return Ok(Self::infinity(is_negative));
        }
        let DecimalLiteral {
            integer,
            fraction,
            exponent,
        } = DecimalLiteral::parse(text).ok_or(U_DECIMAL_NUMBER_SYNTAX_ERROR)?;
        let exponent =
            i32::try_from(exponent - fraction.len() as i64).map_err(|_| U_UNSUPPORTED_ERROR)?;

        let integer = without_leading_zeros(integer);
        let fraction = if integer.is_empty() {
            without_leading_zeros(fraction)
        } else {
            fraction
        };
        let length = (integer.len() + fraction.len()) as i32;
        // Zero counts as one digit and has a lower minimum exponent. The lower bounds wrap for more than 10^9 digits.
        let is_too_low = exponent < (-MAX_MAGNITUDE).wrapping_sub(length.max(1) - 1)
            && (length != 0 || exponent < (-MAX_MAGNITUDE).wrapping_sub(precision - 1));
        if is_too_low || exponent > MAX_MAGNITUDE - (length.max(1) - 1) {
            return Err(U_UNSUPPORTED_ERROR);
        }

        let fraction = without_trailing_zeros(fraction);
        let integer = if fraction.is_empty() {
            without_trailing_zeros(integer)
        } else {
            integer
        };
        let count = integer.len() + fraction.len();
        let exponent = exponent + (length - count as i32);
        let mut number = Self {
            is_infinite: false,
            is_negative,
            exponent,
            bytes: DigitBytes::zeros(count)?,
            count,
        };
        let (low, high) = number
            .bytes
            .split_at_mut_checked(fraction.len())
            .soft_unwrap();
        low.iter_mut()
            .zip(fraction.iter().rev())
            .for_each(|(digit, c)| *digit = c - b'0');
        high.iter_mut()
            .zip(integer.iter().rev())
            .for_each(|(digit, c)| *digit = c - b'0');
        Ok(number)
    }

    fn infinity(is_negative: bool) -> Self {
        Self {
            is_infinite: true,
            is_negative,
            ..Self::default()
        }
    }

    pub(crate) fn is_negative(&self) -> bool {
        self.is_negative
    }

    pub(crate) fn is_infinite(&self) -> bool {
        self.is_infinite
    }

    pub(crate) fn digits(&self) -> &[u8] {
        self.bytes.slice(..self.count)
    }

    pub(crate) fn exponent(&self) -> i32 {
        self.exponent
    }
}
