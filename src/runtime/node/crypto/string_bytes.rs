//! Strings to bytes and back, in an encoding: Node's `StringBytes`.

#![forbid(unsafe_code)]

use core::mem::MaybeUninit;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl_sys::{EVP_MAX_MD_SIZE, Secret};
use bun_core::fmt::bytes_to_hex_lower;
use bun_core::strings::{self, CodeUnits};
use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_core::{EncodedSlice, secure_zero_uninit};
use bun_crypto::base64;
use bun_jsc::ErrorCode;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope, Result};
use bun_simdutf_sys::simdutf::{self, WithUtf8Len};

use super::util::Text;
use crate::node::Encoding;
use crate::webcore::encoding::{to_bun_string, write_u8};

const MAX_UTF8_BYTES_PER_LATIN1_UNIT: usize = 2;
pub(super) const MAX_UTF8_BYTES_PER_UTF16_UNIT: usize = 3;
const CODE_UNITS_PER_CHUNK: usize = 4096;

/// Like `Buffer.isEncoding()`.
#[inline]
pub(super) fn encoding_by_name<'a>(
    heap: &JsHeap<'a>,
    encoding_name: Text<'a>,
) -> Result<'a, Option<Encoding>> {
    encoding_name.with_first_characters(heap, |name| match Encoding::from(name)? {
        Encoding::Buffer => None,
        // Only Bun has this spelling.
        Encoding::Utf16le if name.eq_ignore_ascii_case(b"utf16-le") => None,
        encoding => Some(encoding),
    })
}

const UNKNOWN_ENCODING_PREFIX: &str = "Unknown encoding: ";

/// Like `buffer.toString()`. A falsy value or `"buffer"` means no encoding.
fn parse_output_encoding<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    if !value.to_boolean() {
        return Ok(Encoding::Buffer);
    }
    let encoding_name = value.to_string(cx)?;
    match encoding_by_name(&cx.heap, encoding_name)? {
        Some(encoding) => Ok(encoding),
        None if encoding_name.view(&cx.heap)?.eq_ascii(b"buffer") => Ok(Encoding::Buffer),
        None => Err(cx.error_with_code_appending(
            ErrorCode::UNKNOWN_ENCODING,
            UNKNOWN_ENCODING_PREFIX,
            value,
        )),
    }
}

/// Like `Buffer.from()`. `"buffer"` is UTF-8.
#[inline(never)]
pub(super) fn parse_input_encoding<'a>(
    heap: &JsHeap<'a>,
    encoding_name: Text<'a>,
) -> Result<'a, Encoding> {
    match encoding_by_name(heap, encoding_name)? {
        Some(encoding) => Ok(encoding),
        None if encoding_name.is_empty() || encoding_name.view(heap)?.eq_ascii(b"buffer") => {
            Ok(Encoding::Utf8)
        }
        None => Err(heap.error_with_code_around(
            ErrorCode::UNKNOWN_ENCODING,
            UNKNOWN_ENCODING_PREFIX,
            encoding_name,
            "",
        )),
    }
}

/// As `Encoding::encode_with_max_size`, but `fill(0)` on a `Buffer` clears the only copy.
pub(super) fn encode<'a>(
    heap: &JsHeap<'a>,
    bytes: &[u8],
    encoding: Encoding,
) -> Result<'a, JsLocal<'a>> {
    const MAX_DIGEST_LENGTH: usize = EVP_MAX_MD_SIZE as usize;
    let text = match encoding {
        Encoding::Buffer => return Ok(heap.create_non_moving_buffer(bytes)?.as_value()),
        Encoding::Hex if bytes.len() <= MAX_DIGEST_LENGTH => {
            // Not SIMD: AVX-512 lowers the clock of Skylake servers, which costs the next hash 13%.
            let mut hex = [0; 2 * MAX_DIGEST_LENGTH];
            let len = bytes_to_hex_lower(bytes, &mut hex);
            heap.create_latin1_string(&hex[..len])
        }
        Encoding::Base64 | Encoding::Base64url if bytes.len() <= MAX_DIGEST_LENGTH => {
            let alphabet = match encoding {
                Encoding::Base64url => Alphabet::UrlSafe,
                _ => Alphabet::Standard,
            };
            let len = simdutf::base64::encode_len(bytes.len(), alphabet);
            heap.try_create_latin1_string_with(len, |out| {
                simdutf::base64::encode(bytes, out, alphabet);
            })?
        }
        Encoding::Latin1 if bytes.len() <= MAX_DIGEST_LENGTH => heap.create_latin1_string(bytes),
        _ => heap.create_string(to_bun_string(bytes, encoding))?,
    };
    Ok(text.as_value())
}

pub(super) fn encode_with_encoding_value<'a>(
    cx: &mut JsScope<'a>,
    bytes: &[u8],
    encoding: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let encoding = parse_output_encoding(cx, encoding)?;
    encode(&cx.heap, bytes, encoding)
}

pub(super) fn for_each_string_chunk<'a>(
    heap: &JsHeap<'a>,
    text: Text<'a>,
    encoding: Encoding,
    f: &mut dyn FnMut(&[u8]),
) -> Result<'a, ()> {
    let view;
    let units = match text.latin1() {
        Some(latin1) => EncodedSlice::latin1(latin1.characters()),
        None => {
            view = text.view(heap)?;
            view.to_encoded_slice()
        }
    };
    match (encoding, units.code_units()) {
        (Encoding::Utf8, CodeUnits::U16(utf16)) => utf16_to_utf8_chunks(utf16, f),
        _ if is_stored_as(units, encoding) => f(units.byte_slice()),
        (Encoding::Utf8, CodeUnits::U8(latin1)) => latin1_to_utf8_chunks(latin1, f),
        _ => f(&string_to_bytes(units, encoding)?),
    }
    text.keep_alive();
    Ok(())
}

#[inline]
pub(super) fn is_stored_as(text: EncodedSlice<'_>, encoding: Encoding) -> bool {
    match encoding {
        Encoding::Utf8 => !text.is_16bit() && text.is_ascii(),
        Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer => !text.is_16bit(),
        Encoding::Ucs2 | Encoding::Utf16le => text.is_16bit(),
        Encoding::Hex | Encoding::Base64 | Encoding::Base64url => false,
    }
}

/// As `encode_with_allocator`, but it can fail, and leaves no copy of a secret behind.
pub(super) fn string_to_bytes(
    text: EncodedSlice<'_>,
    encoding: Encoding,
) -> core::result::Result<Secret, AllocError> {
    let mut bytes;
    match (encoding, text.code_units()) {
        (Encoding::Utf8, _) => return string_to_utf8(text),
        (Encoding::Base64, _) => return base64::decode_lenient(text, Alphabet::Standard),
        (Encoding::Base64url, _) => return base64::decode_lenient(text, Alphabet::UrlSafe),
        (Encoding::Hex, digits) => {
            bytes = Secret::try_zeroed(text.len / 2).ok_or(AllocError)?;
            let len = match digits {
                CodeUnits::U8(it) => strings::decode_hex_to_bytes_truncate(&mut bytes, it),
                CodeUnits::U16(it) => strings::decode_hex_to_bytes_truncate(&mut bytes, it),
            };
            bytes = bytes.truncated(len);
        }
        (Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer, CodeUnits::U16(utf16)) => {
            bytes = Secret::try_zeroed(utf16.len()).ok_or(AllocError)?;
            strings::copy_u16_into_u8(&mut bytes, utf16);
        }
        (Encoding::Ucs2 | Encoding::Utf16le, CodeUnits::U8(latin1)) => {
            bytes = Secret::try_zeroed(latin1.len() * size_of::<u16>()).ok_or(AllocError)?;
            write_u8::<{ Encoding::Utf16le as u8 }, false>(latin1, &mut bytes);
        }
        (Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer, CodeUnits::U8(_))
        | (Encoding::Ucs2 | Encoding::Utf16le, CodeUnits::U16(_)) => {
            return Secret::try_copy(text.byte_slice()).ok_or(AllocError);
        }
    }
    Ok(bytes)
}

pub(super) fn string_to_utf8(text: EncodedSlice<'_>) -> core::result::Result<Secret, AllocError> {
    let mut utf8;
    match text.code_units() {
        CodeUnits::U16(utf16) => {
            let text = WithUtf8Len::utf16_with_replacement(utf16);
            utf8 = Secret::try_with_capacity(text.utf8_len()).ok_or(AllocError)?;
            utf8.append_with(text.utf8_len(), |out| utf16_to_utf8(text, out));
        }
        CodeUnits::U8(latin1) => {
            let text = WithUtf8Len::latin1(latin1);
            utf8 = Secret::try_with_capacity(text.utf8_len()).ok_or(AllocError)?;
            utf8.append_with(text.utf8_len(), |out| {
                simdutf::convert::latin1::to::utf8(text, out);
            });
        }
    }
    Ok(utf8)
}

#[inline(never)]
pub(super) fn latin1_to_utf8_chunks(text: &[u8], f: &mut dyn FnMut(&[u8])) {
    let mut buf = [MaybeUninit::uninit(); MAX_UTF8_BYTES_PER_LATIN1_UNIT * CODE_UNITS_PER_CHUNK];
    for chunk in text.chunks(CODE_UNITS_PER_CHUNK) {
        let mut utf8 = BorrowedBuf::from(&mut buf[..]);
        let chunk = WithUtf8Len::latin1_worst_case(chunk, utf8.capacity());
        simdutf::convert::latin1::to::utf8(chunk.unwrap(), utf8.unfilled());
        f(utf8.filled());
    }
}

fn utf16_to_utf8_chunks(mut text: &[u16], f: &mut dyn FnMut(&[u8])) {
    let mut buf = [MaybeUninit::uninit(); MAX_UTF8_BYTES_PER_UTF16_UNIT * CODE_UNITS_PER_CHUNK];
    while !text.is_empty() {
        let chunk = take_utf16_chunk(&mut text);
        let mut utf8 = BorrowedBuf::from(&mut buf[..]);
        let chunk = WithUtf8Len::utf16_worst_case(chunk, utf8.capacity());
        utf16_to_utf8(chunk.unwrap(), utf8.unfilled());
        f(utf8.filled());
    }
}

/// Does not end between the halves of a surrogate pair.
fn take_utf16_chunk<'a>(text: &mut &'a [u16]) -> &'a [u16] {
    let len = match text.split_at_checked(CODE_UNITS_PER_CHUNK) {
        Some(([.., last], [_, ..])) if strings::u16_is_lead(*last) => CODE_UNITS_PER_CHUNK - 1,
        _ => text.len().min(CODE_UNITS_PER_CHUNK),
    };
    let chunk;
    (chunk, *text) = text.split_at(len);
    chunk
}

/// `strings::write_utf16_as_utf8` is slower at unpaired surrogates in text that is not short.
fn utf16_to_utf8(text: WithUtf8Len<'_, u16>, mut utf8: BorrowedCursor<'_, u8>) {
    if !simdutf::convert::utf16::to::utf8::with_errors::le(text, utf8.reborrow()).is_successful() {
        ill_formed_utf16_to_utf8(text.slice(), utf8);
    }
}

#[cold]
fn ill_formed_utf16_to_utf8(mut text: &[u16], mut utf8: BorrowedCursor<'_, u8>) {
    let mut buf = [MaybeUninit::uninit(); CODE_UNITS_PER_CHUNK];
    let dirty_len = text.len().min(CODE_UNITS_PER_CHUNK);
    while !text.is_empty() {
        let chunk = take_utf16_chunk(&mut text);
        let mut well_formed = BorrowedBuf::from(&mut buf[..]);
        simdutf::convert::utf16::to::well_formed_le(chunk, well_formed.unfilled());
        let chunk = WithUtf8Len::utf16_worst_case(well_formed.filled(), utf8.capacity())
            .unwrap_or_else(|| WithUtf8Len::utf16(well_formed.filled()));
        simdutf::convert::utf16::to::utf8::with_errors::le(chunk, utf8.reborrow());
    }
    // The text can be a secret.
    secure_zero_uninit(&mut buf[..dirty_len]);
}
