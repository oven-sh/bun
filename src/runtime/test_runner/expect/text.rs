use std::borrow::Cow;

use bun_core::strings;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult};

use super::matcher::{EXPECTED, This, Verdict, fail};
use super::{Expect, JSValueTestExt as _};

/// The code units of a string, which `includes()`, `startsWith()`, `endsWith()` and `===` compare. Its UTF-8 would turn
/// every lone surrogate into U+FFFD.
#[derive(Copy, Clone)]
pub(super) enum Units<'a> {
    Latin1(&'a [u8]),
    Utf16(&'a [u16]),
}

impl<'a> Units<'a> {
    /// `BunString__fromJS` makes a `WTFStringImpl` or `Empty`, never UTF-8, so an 8-bit string is Latin-1.
    pub(super) fn of(string: &'a bun_core::String) -> Self {
        debug_assert!(!string.is_utf8());
        if string.is_utf16() { Units::Utf16(string.utf16()) } else { Units::Latin1(string.latin1()) }
    }

    pub(super) fn to_utf16(self) -> Cow<'a, [u16]> {
        match self {
            Units::Latin1(units) => Cow::Owned(units.iter().map(|&unit| u16::from(unit)).collect()),
            Units::Utf16(units) => Cow::Borrowed(units),
        }
    }

    /// `latin1` when both are 8-bit, else `utf16`, widening only an 8-bit side.
    pub(super) fn compare<R>(
        self,
        other: Units<'_>,
        latin1: fn(&[u8], &[u8]) -> R,
        utf16: fn(&[u16], &[u16]) -> R,
    ) -> R {
        match (self, other) {
            (Units::Latin1(a), Units::Latin1(b)) => latin1(a, b),
            (Units::Utf16(a), Units::Utf16(b)) => utf16(a, b),
            (a, b) => utf16(&a.to_utf16(), &b.to_utf16()),
        }
    }
}

/// Both converted to strings, compared by `latin1` or `utf16`.
pub(super) fn compare_strings<R>(
    global: &JSGlobalObject,
    text: JSValue,
    other: JSValue,
    latin1: fn(&[u8], &[u8]) -> R,
    utf16: fn(&[u16], &[u16]) -> R,
) -> JsResult<R> {
    let (text, other) = (text.to_bun_string(global)?, other.to_bun_string(global)?);
    Ok(Units::of(&text).compare(Units::of(&other), latin1, utf16))
}

pub(super) fn contains_latin1(text: &[u8], substring: &[u8]) -> bool {
    substring.is_empty() || strings::contains(text, substring)
}

pub(super) fn contains_utf16(text: &[u16], substring: &[u16]) -> bool {
    strings::index_of_utf16(text, substring).is_some()
}

/// `text.includes(substring)`, with both converted to strings.
pub(super) fn includes(global: &JSGlobalObject, text: JSValue, substring: JSValue) -> JsResult<bool> {
    compare_strings(global, text, substring, contains_latin1, contains_utf16)
}

/// How often `needle` occurs in `text` without overlapping.
fn occurrences_utf16(text: &[u16], needle: &[u16]) -> usize {
    if needle.is_empty() {
        return 0;
    }
    let (mut total, mut rest) = (0, text);
    while let Some(at) = strings::index_of_utf16(rest, needle) {
        total += 1;
        rest = &rest[at + needle.len()..];
    }
    total
}

/// ASCII whitespace, vertical tab included.
fn is_whitespace(unit: u16) -> bool {
    matches!(unit, 0x20 | 0x09..=0x0D)
}

fn equal_ignoring_whitespace<T: Copy + Into<u16> + PartialEq>(a: &[T], b: &[T]) -> bool {
    fn without<T: Copy + Into<u16>>(text: &[T]) -> impl Iterator<Item = &T> {
        text.iter().filter(|&&unit| !is_whitespace(unit.into()))
    }
    without(a).eq(without(b))
}

impl Expect {
    pub(crate) fn to_start_with(&self, this: This<'_>, cx: &mut JsScope<'_>, expected: JsLocal<'_>) -> Verdict {
        Self::to_have_substring(this, cx, expected, "toStartWith", "start with", |global, text, prefix| {
            compare_strings(global, text, prefix, <[u8]>::starts_with, <[u16]>::starts_with)
        })
    }

    pub(crate) fn to_end_with(&self, this: This<'_>, cx: &mut JsScope<'_>, expected: JsLocal<'_>) -> Verdict {
        Self::to_have_substring(this, cx, expected, "toEndWith", "end with", |global, text, suffix| {
            compare_strings(global, text, suffix, <[u8]>::ends_with, <[u16]>::ends_with)
        })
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
        has: fn(&JSGlobalObject, JSValue, JSValue) -> JsResult<bool>,
    ) -> Verdict {
        let expected = expected.to_js();
        if !expected.is_string() {
            return Err(cx.global().throw(format_args!("{name}() requires the first argument to be a string")));
        }
        let (m, received) = this.start(cx, name, EXPECTED)?;
        let matched = received.is_string() && has(m.global, received, expected)?;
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
        let found = Units::of(&text).compare(Units::of(&needle), strings::count, occurrences_utf16);
        if m.passes(found == times as usize) {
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
        let matched = received.is_string()
            && compare_strings(
                m.global,
                received,
                expected,
                equal_ignoring_whitespace::<u8>,
                equal_ignoring_whitespace::<u16>,
            )?;
        if m.passes(matched) { m.pass() } else { m.fail_expected(expected, received) }
    }
}
