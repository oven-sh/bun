use bun_core::strings::{self, CodeUnits, u16_is_lead, u16_is_trail};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_text_diff::tokens::{Unit, is_same};

use super::matcher::{EXPECTED, This, Verdict, fail};
use super::{Expect, JSValueTestExt as _};

// The string matchers answer as `String.prototype` does, on UTF-16 code units. UTF-8 cannot:
// it writes every lone surrogate as U+FFFD, and a surrogate pair as one sequence that has no halves.

/// `$body` for `$a` and `$b` as the slices that they are.
macro_rules! in_their_widths {
    ($a:ident, $b:ident => $body:expr) => {
        match ($a, $b) {
            (CodeUnits::U8($a), CodeUnits::U8($b)) => $body,
            (CodeUnits::U8($a), CodeUnits::U16($b)) => $body,
            (CodeUnits::U16($a), CodeUnits::U8($b)) => $body,
            (CodeUnits::U16($a), CodeUnits::U16($b)) => $body,
        }
    };
}

/// `$found` for `$text` and `$needle` as slices of one width, which is what the search kernels take.
/// Only the needle is ever copied. `$absent` if `$text` is 8-bit and a unit of the needle is not.
macro_rules! in_the_width_of_the_text {
    ($text:ident, $needle:ident => $found:expr, else $absent:expr) => {
        match ($text, $needle) {
            (CodeUnits::U8($text), CodeUnits::U8($needle)) => $found,
            (CodeUnits::U16($text), CodeUnits::U16($needle)) => $found,
            (CodeUnits::U16($text), CodeUnits::U8($needle)) => {
                let $needle: Vec<u16> = $needle.iter().map(|&unit| u16::from(unit)).collect();
                let $needle = $needle.as_slice();
                $found
            }
            (CodeUnits::U8($text), CodeUnits::U16($needle)) => {
                if $needle.iter().any(|&unit| unit > 0xFF) {
                    $absent
                } else {
                    let $needle: Vec<u8> = $needle.iter().map(|&unit| unit as u8).collect();
                    let $needle = $needle.as_slice();
                    $found
                }
            }
        }
    };
}

/// The search kernels of one width. The needle is not empty.
trait Searched: Unit {
    fn has(text: &[Self], needle: &[Self]) -> bool;
    /// Without overlap.
    fn count(text: &[Self], needle: &[Self]) -> usize;
}

impl Searched for u8 {
    fn has(text: &[u8], needle: &[u8]) -> bool {
        strings::contains(text, needle)
    }
    fn count(text: &[u8], needle: &[u8]) -> usize {
        strings::count(text, needle)
    }
}

impl Searched for u16 {
    fn has(text: &[u16], needle: &[u16]) -> bool {
        bun_highway::memmem16(text, needle).is_some()
    }
    fn count(text: &[u16], needle: &[u16]) -> usize {
        // One pass, as `strings::count` has for one byte.
        if let &[unit] = needle {
            return text.iter().filter(|&&it| it == unit).count();
        }
        let (mut total, mut rest) = (0, text);
        while let Some(at) = bun_highway::memmem16(rest, needle) {
            total += 1;
            rest = &rest[at + needle.len()..];
        }
        total
    }
}

fn is_empty(units: CodeUnits<'_>) -> bool {
    matches!(units, CodeUnits::U8([]) | CodeUnits::U16([]))
}

pub(super) fn starts_with(text: CodeUnits<'_>, prefix: CodeUnits<'_>) -> bool {
    in_their_widths!(text, prefix => text.get(..prefix.len()).is_some_and(|start| is_same(start, prefix)))
}

pub(super) fn ends_with(text: CodeUnits<'_>, suffix: CodeUnits<'_>) -> bool {
    in_their_widths!(text, suffix => {
        text.len().checked_sub(suffix.len()).is_some_and(|from| is_same(&text[from..], suffix))
    })
}

pub(super) fn includes(text: CodeUnits<'_>, needle: CodeUnits<'_>) -> bool {
    is_empty(needle) || in_the_width_of_the_text!(text, needle => Searched::has(text, needle), else false)
}

/// How many times `needle` is in `text` without overlap. An empty needle is in it 0 times.
fn occurrences(text: CodeUnits<'_>, needle: CodeUnits<'_>) -> usize {
    if is_empty(needle) {
        return 0;
    }
    in_the_width_of_the_text!(text, needle => Searched::count(text, needle), else 0)
}

/// Unlike `u8::is_ascii_whitespace`, a vertical tab is whitespace.
fn without_whitespace<T: Unit>(text: &[T]) -> impl Iterator<Item = u32> {
    text.iter().map(|&unit| unit.into()).filter(|unit| !matches!(unit, 0x20 | 0x09..=0x0D))
}

/// Whether `[...text]` has `code_point` as an element. Half of a surrogate pair is not one.
pub(super) fn is_code_point_of(text: CodeUnits<'_>, code_point: CodeUnits<'_>) -> bool {
    let latin1;
    let units: &[u16] = match code_point {
        CodeUnits::U16(units) => units,
        CodeUnits::U8(&[unit]) => {
            latin1 = [u16::from(unit)];
            &latin1
        }
        CodeUnits::U8(_) => return false,
    };
    match (units, text) {
        (&[lead], CodeUnits::U16(text)) if u16_is_lead(lead) => {
            (0..text.len()).any(|at| text[at] == lead && !text.get(at + 1).is_some_and(|&next| u16_is_trail(next)))
        }
        (&[trail], CodeUnits::U16(text)) if u16_is_trail(trail) => {
            (0..text.len()).any(|at| text[at] == trail && !(at > 0 && u16_is_lead(text[at - 1])))
        }
        (&[_], _) => includes(text, code_point),
        (&[lead, trail], _) => u16_is_lead(lead) && u16_is_trail(trail) && includes(text, code_point),
        _ => false,
    }
}

impl Expect {
    pub(crate) fn to_start_with(&self, this: This<'_>, cx: &mut JsScope<'_>, expected: JsLocal<'_>) -> Verdict {
        Self::to_have_substring(this, cx, expected, "toStartWith", "start with", starts_with)
    }

    pub(crate) fn to_end_with(&self, this: This<'_>, cx: &mut JsScope<'_>, expected: JsLocal<'_>) -> Verdict {
        Self::to_have_substring(this, cx, expected, "toEndWith", "end with", ends_with)
    }

    pub(crate) fn to_include(&self, this: This<'_>, cx: &mut JsScope<'_>, expected: JsLocal<'_>) -> Verdict {
        Self::to_have_substring(this, cx, expected, "toInclude", "include", includes)
    }

    #[optimize(size)]
    fn to_have_substring(
        this: This<'_>,
        cx: &mut JsScope<'_>,
        expected: JsLocal<'_>,
        name: &'static str,
        verb: &'static str,
        has: fn(CodeUnits<'_>, CodeUnits<'_>) -> bool,
    ) -> Verdict {
        let expected = expected.to_js();
        if !expected.is_string() {
            return Err(cx.global().throw(format_args!("{name}() requires the first argument to be a string")));
        }
        let (m, received) = this.start(cx, name, EXPECTED)?;
        let matched = received.is_string() && {
            let (text, substring) = (received.to_bun_string(m.global)?, expected.to_bun_string(m.global)?);
            has(text.code_units(), substring.code_units())
        };
        if m.passes(matched) { m.pass() } else { m.fail_expected_to(verb, expected, received) }
    }

    #[optimize(size)]
    pub(crate) fn to_include_repeated(
        &self,
        this: This<'_>,
        cx: &mut JsScope<'_>,
        substring: JsLocal<'_>,
        count: JsLocal<'_>,
    ) -> Verdict {
        let m = this.begin(cx, "toIncludeRepeated", EXPECTED).count();
        let (substring, count) = (substring.to_js(), count.to_js());
        if !substring.is_string() {
            return Err(m.global.throw(format_args!("toIncludeRepeated() requires the first argument to be a string")));
        }
        if !count.is_any_int() {
            return Err(m
                .global
                .throw(format_args!("toIncludeRepeated() requires the second argument to be a number")));
        }
        let received = m.received()?;
        if !received.is_string() {
            return Err(m.global.throw(format_args!("toIncludeRepeated() requires the expect(value) to be a string")));
        }
        let (text, needle) = (received.to_bun_string(m.global)?, substring.to_bun_string(m.global)?);
        if needle.is_empty() {
            return Err(m
                .global
                .throw(format_args!("toIncludeRepeated() requires the first argument to be a non-empty string")));
        }

        let times = count.to_u32();
        if m.passes(occurrences(text.code_units(), needle.code_units()) == times as usize) {
            return m.pass();
        }
        let verb = match (m.not(), times) {
            (false, 0) => "to not include",
            (true, 1..) => "not to include",
            _ => "to include",
        };
        if times > 1 {
            return fail!(
                m,
                "Expected {}: <green>{}<r> <green>{}<r> times \nReceived: <red>{}<r>\n",
                verb,
                m.show(substring),
                m.show(count),
                m.show(received),
            );
        }
        let space = if m.not() { " " } else { "" };
        fail!(
            m,
            "Expected {}: <green>{}<r>{}\nReceived: <red>{}<r>\n",
            verb,
            m.show(substring),
            space,
            m.show(received)
        )
    }

    pub(crate) fn to_match(&self, this: This<'_>, cx: &mut JsScope<'_>, expected: JsLocal<'_>) -> Verdict {
        let (m, received) = this.start(cx, "toMatch", EXPECTED)?;
        let expected = expected.to_js();
        if !expected.is_string() && !expected.is_reg_exp() {
            return Err(m
                .global
                .throw(format_args!("Expected value must be a string or regular expression: {}", m.show(expected))));
        }
        if !received.is_string() {
            return Err(m.global.throw(format_args!("Received value must be a string: {}", m.show(received))));
        }
        let matched = if expected.is_string() {
            received.string_includes(m.global, expected)?
        } else {
            expected.to_match(m.global, received)?
        };
        if m.passes(matched) {
            return m.pass();
        }
        fail!(
            m,
            "Expected substring or pattern: {}<green>{}<r>\nReceived: <red>{}<r>\n",
            m.not_word(),
            m.show(expected),
            m.show(received)
        )
    }

    #[optimize(size)]
    pub(crate) fn to_equal_ignoring_whitespace(
        &self,
        this: This<'_>,
        cx: &mut JsScope<'_>,
        expected: JsLocal<'_>,
    ) -> Verdict {
        let (m, received) = this.start(cx, "toEqualIgnoringWhitespace", EXPECTED)?;
        let expected = expected.to_js();
        if !expected.is_string() {
            return Err(m.global.throw(format_args!("toEqualIgnoringWhitespace() requires argument to be a string")));
        }
        let matched = received.is_string() && {
            let (received, expected) = (received.to_bun_string(m.global)?, expected.to_bun_string(m.global)?);
            let (received, expected) = (received.code_units(), expected.code_units());
            in_their_widths!(received, expected => without_whitespace(received).eq(without_whitespace(expected)))
        };
        if m.passes(matched) { m.pass() } else { m.fail_expected(expected, received) }
    }
}
