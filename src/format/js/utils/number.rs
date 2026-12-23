//! Prettier's `printNumber`.

use crate::prelude::*;
use bun_core::strings::contains_char;
use smallvec::SmallVec;
use std::borrow::Cow;

/// - Lowercase everything: `0XAB` becomes `0xab`, `1E5` becomes `1e5`.
/// - No `+` and no leading zeros in the exponent: `1e+05` becomes `1e5`. A zero exponent is dropped.
/// - A digit before the dot: `.5` becomes `0.5`.
/// - No trailing zeros after the dot, except for one if there's nothing else: `1.50` becomes `1.5`, `1.00` becomes
///   `1.0`.
/// - No trailing dot: `1.` becomes `1`.
///
/// Prettier does this with regular expressions that don't handle `_`, so a separator in the wrong place keeps a rule
/// from applying: `1_0.50` becomes `1_0.5`, `1.5_0` stays.
pub(crate) fn format_trimmed_number(text: &[u8]) -> Cow<'_, [u8]> {
    if text.len() == 1 || text.iter().all(u8::is_ascii_digit) {
        return Cow::Borrowed(text);
    }
    let mut out: SmallVec<[u8; 32]> = text.iter().map(u8::to_ascii_lowercase).collect();

    let mantissa_len = out
        .iter()
        .take_while(|b| b.is_ascii_digit() || **b == b'.')
        .count();
    if mantissa_len > 0 && out.get(mantissa_len) == Some(&b'e') {
        // `^([\d.]+e)(?:\+|(-))?0*(?=\d)` becomes `$1$2`
        let sign = mantissa_len + 1;
        let digits = sign + usize::from(matches!(out.get(sign), Some(b'+' | b'-')));
        let zeros = out.iter().skip(digits).take_while(|b| **b == b'0').count();
        let removed_zeros = match out.get(digits + zeros) {
            Some(next) if next.is_ascii_digit() => zeros,
            _ => zeros.saturating_sub(1),
        };
        if out
            .get(digits + removed_zeros)
            .is_some_and(u8::is_ascii_digit)
        {
            out.drain(digits..digits + removed_zeros);
            if out.get(sign) == Some(&b'+') {
                out.remove(sign);
            }
        }
        // `^([\d.]+)e[+-]?0+$` becomes `$1`
        let digits = sign + usize::from(matches!(out.get(sign), Some(b'+' | b'-')));
        if digits < out.len() && out.iter().skip(digits).all(|b| *b == b'0') {
            out.truncate(mantissa_len);
        }
    }

    // `^\.` becomes `0.`
    if out.first() == Some(&b'.') {
        out.insert(0, b'0');
    }

    // Angular accepts a number with more than one dot. Each of the next two rules applies at the first dot where it
    // matches.
    let next_dot = |out: &[u8], from: usize| {
        out.get(from..)
            .and_then(|rest| bun_core::strings::index_of_char_usize(rest, b'.'))
            .map(|at| from + at)
    };
    // `(\.\d+?)0+(?=e|$)` becomes `$1`
    let mut from = 0;
    while let Some(dot) = next_dot(&out, from) {
        let fraction = dot + 1;
        let fraction_end = fraction
            + out
                .iter()
                .skip(fraction)
                .take_while(|b| b.is_ascii_digit())
                .count();
        if matches!(out.get(fraction_end), None | Some(b'e')) {
            let digits = out.get(fraction..fraction_end).unwrap_or_default();
            let zeros = digits.iter().rev().take_while(|b| **b == b'0').count();
            let kept_end = (fraction_end - zeros).max(fraction + 1);
            if kept_end < fraction_end {
                out.drain(kept_end..fraction_end);
                break;
            }
        }
        from = fraction;
    }
    // `\.(?=e|$)` is removed
    let mut from = 0;
    while let Some(dot) = next_dot(&out, from) {
        if matches!(out.get(dot + 1), None | Some(b'e')) {
            out.remove(dot);
            break;
        }
        from = dot + 1;
    }

    match out[..] == *text {
        true => Cow::Borrowed(text),
        false => Cow::Owned(out.to_vec()),
    }
}

/// The same for a number in the file that `f` formats.
pub(crate) fn format_number<'t>(text: &'t [u8], f: &Formatter<'_>) -> Cow<'t, [u8]> {
    let printed = format_trimmed_number(text);
    // `flow-parser` has `09.e1`, but no `09e1`.
    let needs_dot = matches!(text, [b'0', b'0'..=b'9', ..])
        && f.file().is_flow()
        && !f.context().has_babel_tree()
        && contains_char(text, b'.')
        && !contains_char(&printed, b'.')
        && contains_char(&printed, b'e');
    match needs_dot {
        true => Cow::Borrowed(text),
        false => printed,
    }
}

/// A numeric literal's source text.
pub(crate) fn format_number_token(text: &[u8]) -> CleanedNumberLiteralText<'_> {
    CleanedNumberLiteralText { text }
}

pub(crate) struct CleanedNumberLiteralText<'t> {
    text: &'t [u8],
}

impl<'a> Format<'a> for CleanedNumberLiteralText<'_> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        text_without_whitespace(&format_number(self.text, f)).fmt(f);
    }
}
