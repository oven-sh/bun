//! Internationalized domain names: <https://www.unicode.org/reports/tr46/>
#![forbid(unsafe_code)]

use std::borrow::Cow;

use crate::string::immutable::icu_idna::{Form, Outcome, convert_name, is_mapped_for_idna};
use crate::strings::{self, CodeUnits, PathByte};
use crate::{BoundedArray, EncodedSlice, String, WTFString, WTFStringImplExt as _};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Error {
    OutOfMemory,
    Invalid,
}

impl From<bun_alloc::AllocError> for Error {
    fn from(_: bun_alloc::AllocError) -> Self {
        Self::OutOfMemory
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Default,
    /// An invalid label is no failure.
    Lenient,
}

/// The `UIDNA_ERROR_*` bits that `CheckHyphens` and `VerifyDnsLength` stand for. Both are false.
const IGNORED_ERRORS: u32 = 0x3f;

/// The name, and its `UIDNA_ERROR_*` bits.
fn convert(form: Form, name: EncodedSlice<'_>) -> Result<(WTFString, u32), Error> {
    let name = match name.code_units() {
        CodeUnits::U16(utf16) => Cow::Borrowed(utf16),
        CodeUnits::U8(latin1) => {
            let mut utf16 = crate::vec::try_zeroed(latin1.len())?;
            strings::copy_u8_into_u16(&mut utf16, latin1);
            Cow::Owned(utf16)
        }
    };
    let (mut stack, mut heap) = ([0; 256], None);
    let mut out = &mut stack[..];
    let mut outcome = convert_name(form, &name, out);
    if let Outcome::NeedsRoomFor(length) = outcome {
        if length > String::max_length() / size_of::<u16>() {
            return Err(Error::OutOfMemory);
        }
        out = heap.insert(crate::vec::try_zeroed(length)?);
        outcome = convert_name(form, &name, out);
    }
    match outcome {
        Outcome::Written { length, errors } => {
            let converted = EncodedSlice::utf16(out.get(..length).ok_or(Error::Invalid)?);
            Ok((WTFString::try_copy(converted)?, errors))
        }
        Outcome::OutOfMemory => Err(Error::OutOfMemory),
        Outcome::NeedsRoomFor(_) | Outcome::Failed => Err(Error::Invalid),
    }
}

/// Whether `xn--` is anywhere in `text`, in either case.
#[inline]
fn has_punycode_prefix(text: EncodedSlice<'_>) -> bool {
    text.len >= 4 && text.contains_ascii(b'-') && text.contains_ignore_ascii_case(b"xn--")
}

/// As https://github.com/nodejs/node/blob/9f5000e0f2a2^/src/node_i18n.cc
pub fn to_ascii(mut name: WTFString, mode: Mode) -> Result<WTFString, Error> {
    if name.to_encoded_slice().is_ascii() {
        name = name.try_into_ascii_lowercase()?;
        if !has_punycode_prefix(name.to_encoded_slice()) {
            return Ok(name);
        }
    }
    let (ascii, errors) = convert(Form::Ascii, name.to_encoded_slice())?;
    if mode == Mode::Default && errors & !IGNORED_ERRORS != 0 {
        return Err(Error::Invalid);
    }
    Ok(ascii)
}

/// `None` if `name` does not convert.
pub fn utf8_to_ascii(name: &[u8]) -> Option<Vec<u8>> {
    let ascii = to_ascii(WTFString::try_from_utf8(name).ok()?, Mode::Default).ok()?;
    Some(String::from_wtf(ascii).to_owned_slice())
}

/// An invalid label is no failure.
pub fn to_unicode(name: EncodedSlice<'_>) -> Result<WTFString, Error> {
    Ok(convert(Form::Unicode, name)?.0)
}

/// <https://url.spec.whatwg.org/#concept-domain-to-unicode>. A host with an invalid label stays as it is.
/// Node decodes its other labels.
pub fn host_to_unicode(host: EncodedSlice<'_>) -> Result<WTFString, Error> {
    match has_valid_punycode(host) {
        true => to_unicode(host),
        false => Ok(WTFString::try_copy(host)?),
    }
}

/// Whether the `xn--` labels of `host` are valid. The URL parser does not decode those of an ASCII host.
fn has_valid_punycode(host: EncodedSlice<'_>) -> bool {
    if !has_punycode_prefix(host) {
        return true;
    }
    let verdict = match host.code_units() {
        _ if !host.is_ascii() => Verdict::Unknown,
        CodeUnits::U8(host) => check_host(host),
        CodeUnits::U16(host) => check_host(host),
    };
    match verdict {
        Verdict::Valid => true,
        Verdict::Invalid => false,
        Verdict::Unknown => {
            convert(Form::Ascii, host).is_ok_and(|(_, errors)| errors & !IGNORED_ERRORS == 0)
        }
    }
}

/// What ICU would say of an ASCII name, as `icu::UTS46::processLabel` finds it.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Verdict {
    Valid,
    Invalid,
    Unknown,
}

fn check_host<T: PathByte + Into<u32>>(host: &[T]) -> Verdict {
    let mut verdict = Verdict::Valid;
    for label in host.split(|&unit| unit == T::from_u8(b'.')) {
        match check_label(label) {
            Verdict::Valid => {}
            Verdict::Invalid => return Verdict::Invalid,
            Verdict::Unknown => verdict = Verdict::Unknown,
        }
    }
    verdict
}

/// A label of the DNS has 63 bytes at most.
const MAX_CODE_POINTS: usize = 256;

fn check_label<T: PathByte + Into<u32>>(label: &[T]) -> Verdict {
    let hyphen = T::from_u8(b'-');
    let Some((&[x, n, third, fourth], encoded)) = label.split_first_chunk() else {
        return Verdict::Valid;
    };
    if [x.into() | 0x20, n.into() | 0x20] != b"xn".map(u32::from) || [third, fourth] != [hyphen; 2]
    {
        return Verdict::Valid;
    }
    // Other ways to write an ASCII label.
    if encoded.is_empty() || (encoded.len() > 1 && encoded.last() == Some(&hyphen)) {
        return Verdict::Invalid;
    }
    if encoded.len() > MAX_CODE_POINTS {
        return Verdict::Unknown;
    }
    let mut decoded = BoundedArray::new();
    if decode_punycode(encoded, &mut decoded).is_none()
        || decoded.as_slice().starts_with(&['x', 'n', '-', '-'])
    {
        return Verdict::Invalid;
    }
    let Some(&first) = decoded.as_slice().first() else {
        return Verdict::Unknown;
    };

    let mut utf16 = BoundedArray::<u16, { MAX_CODE_POINTS * 2 }>::new();
    let mut depends_on_context = false;
    for &c in decoded.as_slice() {
        if c == char::REPLACEMENT_CHARACTER {
            return Verdict::Invalid;
        }
        depends_on_context |= matches!(c, '\u{200c}' | '\u{200d}')
            || (!c.is_ascii() && strings::is_right_to_left_or_arabic_number(c.into()));
        for &mut unit in c.encode_utf16(&mut [0; 2]) {
            utf16.append_assume_capacity(unit);
        }
    }
    match is_mapped_for_idna(utf16.as_slice()) {
        None => Verdict::Unknown,
        Some(false) => Verdict::Invalid,
        Some(true) if strings::is_mark(first.into()) => Verdict::Invalid,
        Some(true) if depends_on_context => Verdict::Unknown,
        Some(true) => Verdict::Valid,
    }
}

const BASE: u32 = 36;
const T_MIN: u32 = 1;
const T_MAX: u32 = 26;

fn adapt_bias(delta: u32, length: u32, is_first: bool) -> u32 {
    let mut delta = if is_first { delta / 700 } else { delta / 2 };
    delta += delta / length;
    let mut count = 0;
    while delta > (BASE - T_MIN) * T_MAX / 2 {
        delta /= BASE - T_MIN;
        count += BASE;
    }
    count + (BASE - T_MIN + 1) * delta / (delta + 38)
}

fn digit_value(unit: u32) -> Option<u32> {
    match u8::try_from(unit).ok()? {
        letter @ b'a'..=b'z' => Some((letter - b'a').into()),
        letter @ b'A'..=b'Z' => Some((letter - b'A').into()),
        digit @ b'0'..=b'9' => Some(u32::from(digit - b'0') + 26),
        _ => None,
    }
}

/// RFC 3492. It fails where `u_strFromPunycode` does. Each code point takes a unit of `encoded`, at least.
fn decode_punycode<T: PathByte + Into<u32>>(
    encoded: &[T],
    decoded: &mut BoundedArray<char, MAX_CODE_POINTS>,
) -> Option<()> {
    const MAX: u32 = i32::MAX as u32;
    let (basic, digits) = match strings::last_index_of_char_t(encoded, T::from_u8(b'-')) {
        None | Some(0) => (&encoded[..0], encoded),
        Some(delimiter) => (&encoded[..delimiter], &encoded[delimiter + 1..]),
    };
    for &unit in basic {
        decoded.append_assume_capacity(char::from_u32(unit.into())?.to_ascii_lowercase());
    }

    let (mut n, mut i, mut bias) = (0x80, 0, 72);
    let mut digits = digits.iter().peekable();
    while digits.peek().is_some() {
        let (old_i, mut weight) = (i, 1);
        for k in (BASE..).step_by(BASE as usize) {
            let digit = digit_value((*digits.next()?).into())?;
            if digit > (MAX - i) / weight {
                return None;
            }
            i += digit * weight;
            let threshold = k.saturating_sub(bias).clamp(T_MIN, T_MAX);
            if digit < threshold {
                break;
            }
            if weight > MAX / (BASE - threshold) {
                return None;
            }
            weight *= BASE - threshold;
        }
        let count = decoded.len() as u32 + 1;
        bias = adapt_bias(i - old_i, count, old_i == 0);
        n = u32::checked_add(n, i / count)?;
        i %= count;
        let mut moved = char::from_u32(n)?;
        for c in &mut decoded.slice()[i as usize..] {
            core::mem::swap(c, &mut moved);
        }
        decoded.append_assume_capacity(moved);
        i += 1;
    }
    Some(())
}
