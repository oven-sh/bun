//! JSON that is read where it lies. A parser would leave copies of its strings in freed memory.

use bun_core::AllocError;
use bun_core::fmt::{FormatDouble, hex_digit_value, parse_f64};
use bun_core::strings::{contains_char, index_of_any, is_all_ascii};
use bun_core::text_for_json_parse::is_taken_by_json_parse;

use crate::Secret;

/// A valid value in UTF-8, without whitespace around it.
#[derive(Clone, Copy)]
pub struct Json<'j>(&'j [u8]);

/// What is between the quotes of a string.
pub struct JsonString(Secret);

pub enum ToStringError {
    /// An object has a member `toString`.
    NoPrimitive,
    OutOfMemory,
}

/// Of the string that `text` starts with, with its quotes.
fn string_len(text: &[u8]) -> Option<usize> {
    let mut at = 1;
    loop {
        at += index_of_any(text.get(at..)?, b"\"\\")?;
        if text[at] == b'"' {
            return Some(at + 1);
        }
        at += 2;
    }
}

/// Takes the value that `text` starts with.
fn take_value<'j>(text: &mut &'j [u8]) -> Option<Json<'j>> {
    let (mut at, mut depth) = (0, 0usize);
    while let Some(byte) = text.get(at) {
        match byte {
            b',' | b':' | b']' | b'}' if depth == 0 => break,
            b'[' | b'{' => depth += 1,
            b']' | b'}' => depth -= 1,
            b'"' => at += string_len(&text[at..])? - 1,
            _ => {}
        }
        at += 1;
    }
    let value = text.split_off(..at)?.trim_ascii();
    (!value.is_empty()).then_some(Json(value))
}

fn unescape(escaped: &[u8]) -> impl Iterator<Item = u16> {
    let mut units = (escaped.utf8_chunks()).flat_map(|it| it.valid().encode_utf16());
    core::iter::from_fn(move || {
        let unit = units.next()?;
        if unit != u16::from(b'\\') {
            return Some(unit);
        }
        let mut ascii = units.by_ref().map(|unit| unit as u8);
        Some(match ascii.next()? {
            b'b' => 0x08,
            b't' => 0x09,
            b'n' => 0x0a,
            b'f' => 0x0c,
            b'r' => 0x0d,
            b'u' => ascii.take(4).try_fold(0, |unit, digit| {
                Some(unit << 4 | u16::from(hex_digit_value(digit)?))
            })?,
            byte => byte.into(),
        })
    })
}

impl JsonString {
    pub fn code_units(&self) -> impl Iterator<Item = u16> {
        unescape(&self.0)
    }

    /// `None` if it has an escape, or is not ASCII.
    pub fn ascii(&self) -> Option<&[u8]> {
        (is_all_ascii(&self.0) && !contains_char(&self.0, b'\\')).then_some(&self.0)
    }
}

impl<'j> Json<'j> {
    pub fn new(valid_utf8: &'j [u8]) -> Result<Option<Self>, AllocError> {
        Ok(is_taken_by_json_parse(valid_utf8)?.then(|| Self(valid_utf8.trim_ascii())))
    }

    pub fn is_null(self) -> bool {
        self.0 == b"null"
    }

    pub fn is_array(self) -> bool {
        self.0.starts_with(b"[")
    }

    pub fn is_object(self) -> bool {
        self.0.starts_with(b"{")
    }

    pub fn is_string(self, ascii: &str) -> bool {
        let [b'"', it @ .., b'"'] = self.0 else {
            return false;
        };
        // `unescape` reads all of it before it yields anything.
        (ascii.len()..=ascii.len() * br"\u0000".len()).contains(&it.len())
            && unescape(it).eq(ascii.bytes().map(u16::from))
    }

    fn children(self, bracket: u8) -> impl Iterator<Item = Self> {
        let mut rest = self.0.strip_prefix(&[bracket]).unwrap_or_default();
        core::iter::from_fn(move || {
            let child = take_value(&mut rest)?;
            rest.split_off_first().map(|_separator| child)
        })
    }

    /// None unless it is an array.
    pub fn elements(self) -> impl Iterator<Item = Self> {
        self.children(b'[')
    }

    /// Names and values. None unless it is an object.
    pub fn members(self) -> impl Iterator<Item = (Self, Self)> {
        let mut children = self.children(b'{');
        core::iter::from_fn(move || children.next().zip(children.next()))
    }

    fn number(self) -> Option<f64> {
        match self.0 {
            [b'-' | b'0'..=b'9', ..] => parse_f64(self.0),
            _ => None,
        }
    }

    /// `ToBoolean`.
    pub fn to_boolean(self) -> bool {
        !matches!(self.0, b"false" | b"null" | b"\"\"") && self.number() != Some(0.0)
    }

    /// `ToString`, in a realm that no script has changed.
    pub fn try_to_string(self) -> Result<JsonString, ToStringError> {
        let mut len = 0;
        self.write_string(&mut |part| len += part.len())?;
        let mut string = Secret::try_zeroed(len).ok_or(ToStringError::OutOfMemory)?;
        let mut at = 0;
        self.write_string(&mut |part| {
            string[at..][..part.len()].copy_from_slice(part);
            at += part.len();
        })?;
        Ok(JsonString(string))
    }

    fn write_string(self, write: &mut dyn FnMut(&[u8])) -> Result<(), ToStringError> {
        match self.0 {
            [b'"', escaped @ .., b'"'] => write(escaped),
            [b'{', ..] if self.members().any(|(name, _)| name.is_string("toString")) => {
                return Err(ToStringError::NoPrimitive);
            }
            [b'{', ..] => write(b"[object Object]"),
            // To join arrays of any depth is to leave out their brackets.
            mut rest @ [b'[', ..] => {
                while let [first, after @ ..] = rest.trim_ascii_start() {
                    match first {
                        b'[' | b']' => rest = after,
                        b',' => {
                            write(b",");
                            rest = after;
                        }
                        _ => match take_value(&mut rest) {
                            Some(it) if it.is_null() => {}
                            Some(it) => it.write_string(write)?,
                            None => break,
                        },
                    }
                }
            }
            literal => match self.number() {
                Some(number) => write(FormatDouble::dtoa(&mut [0; 124], number)),
                None => write(literal),
            },
        }
        Ok(())
    }
}
