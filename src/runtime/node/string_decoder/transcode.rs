//! Writes both parts of a split into one flat string. A rope would be copied once more by whatever reads it.

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_core::string::wtf::append_mapped;
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, WTFString, strings};
use bun_jsc::bindgen::JsHeap;
use bun_simdutf_sys::simdutf::convert::utf8::to as utf8_to;
use bun_simdutf_sys::simdutf::{self, base64};

use super::splitter::Tail;
use super::{Encoding, Incomplete, Text};

type Result<T> = core::result::Result<T, AllocError>;

const MAX_HEAD: usize = 4;
/// Up to about here a loop is faster than a call of simdutf. Below `ASCII_RUN` it is compiled without that arm.
const MAX_SHORT: usize = ASCII_RUN - 1;
/// Up to here `first_non_ascii` takes a byte at a time, and `is_all_ascii` a word.
const MAX_SHORT_ASCII: usize = 32;
/// The kernels of Highway take a byte at a time of what is shorter than their widest vector.
const VECTOR: usize = 64;
const BLOCK: usize = 1024;
/// Up to here well-formed text is measurably slower with the second allocation of a string that adopts a `Vec`.
const MAX_DIRECT: usize = 16 * 1024;
const ASCII_RUN: usize = size_of::<u128>();

#[inline(always)]
pub(super) fn to_js<'a>(
    heap: &JsHeap<'a>,
    encoding: Encoding,
    head: &[u8],
    body: &[u8],
    incomplete: Incomplete,
) -> Result<Text<'a>> {
    let string = match (encoding, head, body) {
        (_, [], []) => return Ok(heap.empty_string()),
        (Encoding::Utf8 | Encoding::Ascii, [], &[byte @ ..0x80])
        | (Encoding::Latin1, [], &[byte]) => {
            return Ok(heap.create_latin1_string(&[byte]));
        }
        (Encoding::Utf8, ..) => utf8(head, body, incomplete),
        (Encoding::Utf16le, ..) => utf16le(head, body),
        (Encoding::Base64, ..) => base64(head, body, Alphabet::Standard),
        (Encoding::Base64url, ..) => base64(head, body, Alphabet::UrlSafe),
        (Encoding::Latin1, ..) => WTFString::try_from_latin1(body),
        (Encoding::Ascii, ..) => ascii(body),
        (Encoding::Hex, ..) => hex(body),
    };
    Ok(heap.did_decode_string(heap.adopt_string(string?)))
}

#[inline(never)]
fn ascii(body: &[u8]) -> Result<WTFString> {
    WTFString::try_latin1_with(body.len(), |to| append_mapped(to, body, |byte| byte & 0x7F))
}

#[inline(never)]
fn hex(body: &[u8]) -> Result<WTFString> {
    let (vectors, rest) = body.as_chunks::<VECTOR>();
    WTFString::try_latin1_with(body.len() * 2, |mut to| {
        bun_highway::encode_hex_lower(vectors.as_flattened(), to.reborrow());
        let (words, rest) = rest.as_chunks();
        for &word in words {
            to.append(&hex_of_word(word));
        }
        for &byte in rest {
            to.append(&bun_core::fmt::hex_byte_lower(byte));
        }
    })
}

#[inline(always)]
fn hex_of_word(bytes: [u8; 4]) -> [u8; 8] {
    let each = |byte: u8| u64::from_le_bytes([byte; 8]);
    let spread = u64::from(u32::from_le_bytes(bytes));
    let spread = (spread | (spread << 16)) & 0x0000_FFFF_0000_FFFF;
    let spread = (spread | (spread << 8)) & 0x00FF_00FF_00FF_00FF;
    let nibbles = ((spread >> 4) | (spread << 8)) & each(0x0F);
    let is_letter = ((nibbles + each(16 - 10)) >> 4) & each(1);
    (nibbles + each(b'0') + is_letter * u64::from(b'a' - b'0' - 10)).to_le_bytes()
}

#[inline(never)]
fn utf16le(head: &[u8], body: &[u8]) -> Result<WTFString> {
    let ((head, _), (body, _)) = (head.as_chunks(), body.as_chunks());
    WTFString::try_utf16_with(head.len() + body.len(), |mut to| {
        for &unit in head {
            to.append(&[u16::from_le_bytes(unit)]);
        }
        append_mapped(to, body, u16::from_le_bytes);
    })
}

#[inline(never)]
fn base64(head: &[u8], body: &[u8], alphabet: Alphabet) -> Result<WTFString> {
    WTFString::try_latin1_with(
        base64::encode_len(head.len() + body.len(), alphabet),
        |mut to| {
            for part in [head, body] {
                if !part.is_empty() {
                    base64::encode(part, to.reborrow(), alphabet);
                }
            }
        },
    )
}

#[inline(always)]
fn utf8(head: &[u8], body: &[u8], incomplete: Incomplete) -> Result<WTFString> {
    if body.len() <= MAX_SHORT_ASCII && head.is_empty() && strings::is_all_ascii(body) {
        return WTFString::try_from_latin1(body);
    }
    if body.len() > MAX_SHORT {
        return long_utf8(head, body, incomplete);
    }
    short_utf8(head, body)
}

#[inline(never)]
fn short_utf8(head: &[u8], body: &[u8]) -> Result<WTFString> {
    let mut units = [0; MAX_HEAD + MAX_SHORT];
    let mut len = decode_replacing(head, &mut units);
    len += decode_replacing(body, &mut units[len..]);
    join(&[], &[], &units[..len])
}

#[inline(never)]
fn long_utf8(head: &[u8], body: &[u8], incomplete: Incomplete) -> Result<WTFString> {
    let ascii_len = match body.first() {
        Some(0x80..) => 0,
        _ => strings::first_non_ascii(body).map_or(body.len(), |at| at as usize),
    };
    let (ascii, rest) = body.split_at(ascii_len);
    if head.is_empty() && rest.is_empty() {
        return WTFString::try_from_latin1(ascii);
    }
    let mut units = [0; MAX_HEAD];
    let len = decode_replacing(head, &mut units);
    let head = &units[..len];
    if rest.len() <= MAX_SHORT {
        let mut units = [0; MAX_SHORT];
        let len = decode_replacing(rest, &mut units);
        return join(head, ascii, &units[..len]);
    }
    measured_utf8(head, ascii, rest, incomplete)
}

/// Converts into a string of the length that `rest` has if it is well-formed. `rest` does not begin with ASCII.
#[inline(always)]
fn measured_utf8(
    head: &[u16],
    ascii: &[u8],
    rest: &[u8],
    incomplete: Incomplete,
) -> Result<WTFString> {
    let start_over = || ill_formed_utf8(head, ascii, rest);
    let [lead @ 0xC2..=0xF4, 0x80..=0xBF, ..] = *rest else {
        return start_over();
    };
    if incomplete == Incomplete::Flush && tail_len(rest) > 0 {
        return growing_utf8(head, ascii, rest);
    }
    let fits_latin1 =
        matches!(lead, 0xC2 | 0xC3) && is_latin1(head) && strings::utf8_fits_latin1(rest);
    if !fits_latin1 && ascii.len() + rest.len() > MAX_DIRECT {
        return growing_utf8(head, ascii, rest);
    }
    // Stray continuation bytes add nothing to it, so the string can be full before they are read.
    let length = head.len() + ascii.len() + simdutf::length::utf16::from::utf8(rest);
    let mut unread = rest;
    let mut resumed = None;
    let string = if fits_latin1 {
        WTFString::try_latin1_if_filled(length, |mut to| {
            begin_latin1(to.reborrow(), head, ascii);
            unread = utf8_to::latin1(rest, to);
        })?
    } else {
        WTFString::try_utf16_if_filled(length, |mut to| {
            to.with_unfilled_buf(|units| {
                begin_utf16(units.unfilled(), head, ascii);
                unread = utf8_to::utf16le(rest, units.unfilled());
                if !unread.is_empty() && unread.len() < rest.len() {
                    resumed = Some(ill_formed_utf8(units.filled(), &[], unread));
                }
            })
        })?
    };
    match string.filter(|_| unread.is_empty()) {
        Some(string) => Ok(string),
        None => resumed.unwrap_or_else(start_over),
    }
}

/// As [`measured_utf8`], into a `Vec`, which can go on from where simdutf stops.
#[inline(never)]
fn growing_utf8(head: &[u16], ascii: &[u8], rest: &[u8]) -> Result<WTFString> {
    // With the tail, simdutf would refuse the characters before it too.
    let (whole, tail) = rest.split_at(rest.len() - tail_len(rest));
    let room = simdutf::length::utf16::from::utf8(whole) + tail.len();
    let mut units = begin_units(head, ascii, room)?;
    let unread = bun_core::vec::append_with(&mut units, room, |to| utf8_to::utf16le(whole, to));
    finish_units(units, &rest[whole.len() - unread.len()..])
}

#[inline(never)]
fn ill_formed_utf8(head: &[u16], ascii: &[u8], rest: &[u8]) -> Result<WTFString> {
    finish_units(begin_units(head, ascii, rest.len())?, rest)
}

#[inline(always)]
fn begin_units(head: &[u16], ascii: &[u8], room: usize) -> Result<Vec<u16>> {
    let before = head.len() + ascii.len();
    let mut units = Vec::new();
    units
        .try_reserve_exact(before + room)
        .map_err(|_| AllocError)?;
    bun_core::vec::append_with(&mut units, before, |to| begin_utf16(to, head, ascii));
    Ok(units)
}

#[inline(always)]
fn finish_units(mut units: Vec<u16>, rest: &[u8]) -> Result<WTFString> {
    units
        .try_reserve_exact(rest.len())
        .map_err(|_| AllocError)?;
    append_in_blocks(&mut units, rest);
    WTFString::try_from_string(bun_core::String::create_external_globally_allocated_utf16(
        units,
    ))
}

#[inline(always)]
fn tail_len(utf8: &[u8]) -> usize {
    Tail::of(Encoding::Utf8, utf8).map_or(0, |tail| tail.len)
}

/// An invalid byte only keeps its own block from simdutf. `units` has room for a unit per byte.
fn append_in_blocks(units: &mut Vec<u16>, mut rest: &[u8]) {
    let mut tries_simdutf = rest.len() > BLOCK;
    while !rest.is_empty() {
        let len = match rest.get(..BLOCK) {
            Some(block) => BLOCK - tail_len(block),
            None => rest.len(),
        };
        let mut block;
        (block, rest) = rest.split_at(len);
        if tries_simdutf {
            block = bun_core::vec::append_with(units, len, |to| utf8_to::utf16le(block, to));
        }
        if !block.is_empty() {
            let start = units.len();
            // `Vec::resize` checks each element for overlap in hardened builds.
            units.resize_with(start + block.len(), || 0);
            let written = decode_replacing(block, &mut units[start..]);
            units.truncate(start + written);
            // Text in an encoding of single bytes would fail in the next block too.
            tries_simdutf = written < block.len();
        }
    }
}

/// What is ill-formed becomes U+FFFD. `to` has a unit for each byte. Returns how many are the result.
#[inline(always)]
fn decode_replacing(mut utf8: &[u8], to: &mut [u16]) -> usize {
    let bits = |continuation: u8| u16::from(continuation & 0x3F);
    let mut written = 0;
    loop {
        let (unit, len) = match *utf8 {
            [] => return written,
            [..0x80, ..0x80, ..] if utf8.len() >= ASCII_RUN => {
                let len = widen_ascii_runs(utf8, &mut to[written..]);
                written += len;
                utf8 = &utf8[len..];
                continue;
            }
            [a @ ..0x80, ..] => (u16::from(a), 1),
            [a @ 0xC2..=0xDF, b @ 0x80..=0xBF, ..] => ((u16::from(a & 0x1F) << 6) | bits(b), 2),
            [
                a @ (0xE1..=0xEC | 0xEE..=0xEF),
                b @ 0x80..=0xBF,
                c @ 0x80..=0xBF,
                ..,
            ] => ((u16::from(a) << 12) | (bits(b) << 6) | bits(c), 3),
            [0xE0..=0xF4, 0x80..=0xBF, ..] => {
                let decoded = strings::utf8_codepoint_with_fffd(utf8);
                let unit = u16::try_from(decoded.code_point).unwrap_or_else(|_| {
                    to[written] = strings::u16_lead(decoded.code_point);
                    written += 1;
                    strings::u16_trail(decoded.code_point)
                });
                (unit, usize::from(decoded.len))
            }
            _ => (char::REPLACEMENT_CHARACTER as u16, 1),
        };
        to[written] = unit;
        written += 1;
        utf8 = &utf8[len..];
    }
}

/// Writes whole runs, up to the first with a byte that is not ASCII. Returns how many bytes were ASCII.
#[inline(always)]
fn widen_ascii_runs(utf8: &[u8], to: &mut [u16]) -> usize {
    let mut len = 0;
    for (run, to) in utf8
        .as_chunks::<ASCII_RUN>()
        .0
        .iter()
        .zip(to.as_chunks_mut::<ASCII_RUN>().0)
    {
        // Not `run.map(..)`, which is not vectorized here.
        strings::copy_u8_into_u16(to, run);
        let non_ascii = u128::from_le_bytes(*run) & u128::from_le_bytes([0x80; ASCII_RUN]);
        if non_ascii != 0 {
            return len + non_ascii.trailing_zeros() as usize / 8;
        }
        len += ASCII_RUN;
    }
    len
}

#[inline(always)]
fn join(head: &[u16], ascii: &[u8], rest: &[u16]) -> Result<WTFString> {
    if !(is_latin1(head) && is_latin1(rest)) {
        return join_utf16(head, ascii, rest);
    }
    WTFString::try_latin1_with(head.len() + ascii.len() + rest.len(), |mut to| {
        begin_latin1(to.reborrow(), head, ascii);
        append_mapped(to, rest, |unit| unit as u8);
    })
}

#[inline(always)]
fn join_utf16(head: &[u16], ascii: &[u8], rest: &[u16]) -> Result<WTFString> {
    WTFString::try_utf16_with(head.len() + ascii.len() + rest.len(), |mut to| {
        begin_utf16(to.reborrow(), head, ascii);
        to.append(rest);
    })
}

#[inline(always)]
fn begin_latin1(mut to: BorrowedCursor<'_, u8>, head: &[u16], ascii: &[u8]) {
    append_mapped(to.reborrow(), head, |unit| unit as u8);
    to.append(ascii);
}

#[inline(always)]
fn begin_utf16(mut to: BorrowedCursor<'_, u16>, head: &[u16], ascii: &[u8]) {
    match *head {
        [] => {}
        [unit] => to.append(&[unit]),
        _ => to.append(head),
    }
    append_mapped(to, ascii, u16::from);
}

#[inline(always)]
fn is_latin1(units: &[u16]) -> bool {
    EncodedSlice::utf16(units).is_latin1()
}
