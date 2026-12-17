//! String or buffer arguments: Node's `getArrayBufferOrView()` and `ByteSource`.

#![forbid(unsafe_code)]

use core::fmt::Display;
use core::mem::MaybeUninit;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_core::strings::{self, CodeUnits};
use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes, secure_zero_uninit};
use bun_crypto::decode_base64;
use bun_jsc::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Result, StringOrJsBytes};
use bun_jsc::js_array_buffer::BorrowedBytes;
use bun_jsc::{JSArrayBufferView, JSString, JSStringView};
use bun_simdutf_sys::simdutf::{self, WithUtf8Len};

use super::util::{
    EXPECTED_STRING_OR_BUFFER, EXPECTED_STRING_OR_VIEW, Text, check_size_int32, encoding_by_name,
    parse_input_encoding,
};
use crate::node::Encoding;

const MAX_UTF8_BYTES_PER_LATIN1_UNIT: usize = 2;
const MAX_UTF8_BYTES_PER_UTF16_UNIT: usize = 3;

/// Node's `_transform()` and `_flush()` call the handle directly, skipping the checks of `update()` and `digest()`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Caller {
    Method,
    Stream,
}

impl Caller {
    #[inline]
    pub(super) fn new(is_from_stream: bool) -> Self {
        if is_from_stream {
            Self::Stream
        } else {
            Self::Method
        }
    }
}

/// JavaScript can detach or resize a buffer, so read the bytes only after it has run.
#[derive(Clone, Copy)]
pub(super) struct ByteSource<'a> {
    /// A buffer or a string. Two scalars are passed in registers, and an enum is not.
    value: JsLocal<'a>,
    encoding: Encoding,
}

enum Kind<'a> {
    Buffer(JsLocal<'a, BufferSource>),
    Text(Text<'a>),
}

impl<'a> From<JsLocal<'a, BufferSource>> for ByteSource<'a> {
    #[inline]
    fn from(buffer: JsLocal<'a, BufferSource>) -> Self {
        let (value, encoding) = (buffer.as_value(), Encoding::Buffer);
        Self { value, encoding }
    }
}

impl<'a> ByteSource<'a> {
    #[inline]
    pub(super) fn from_string(text: Text<'a>, encoding: Encoding) -> Self {
        let value = text.as_value();
        Self { value, encoding }
    }

    #[inline]
    fn kind(self) -> Kind<'a> {
        match self.value.as_buffer_source() {
            Some(buffer) => Kind::Buffer(buffer),
            None => Kind::Text(self.value.as_string().unwrap()),
        }
    }

    #[inline]
    pub(super) fn from_js(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Option<Self>> {
        Ok(match (value.as_string(), encoding.as_string()) {
            (Some(text), Some(name)) => {
                Some(Self::from_string(text, parse_input_encoding(heap, name)?))
            }
            (Some(text), None) => Some(Self::from_string(text, Encoding::Utf8)),
            (None, _) => value.as_buffer_source().map(Self::from),
        })
    }

    /// `getArrayBufferOrView()`
    #[inline]
    pub(super) fn validate(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Self::from_js(&cx.heap, value, encoding)?
            .ok_or_else(|| cx.invalid_arg_type(name, EXPECTED_STRING_OR_BUFFER, value))
    }

    /// Throws for a detached buffer instead of treating it as empty.
    #[inline]
    pub(super) fn validate_attached(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Self::validate(cx, value, name, encoding)?.require_attached(&cx.heap)
    }

    #[inline]
    pub(super) fn is_detached(self) -> bool {
        self.value
            .as_buffer_source()
            .is_some_and(JsLocal::<BufferSource>::is_detached)
    }

    #[inline]
    pub(super) fn require_attached(self, heap: &JsHeap<'a>) -> Result<'a, Self> {
        if self.is_detached() {
            return Err(heap.type_error(format_args!("Buffer is detached")));
        }
        Ok(self)
    }

    /// An unknown encoding is UTF-8.
    #[inline]
    pub(super) fn from_update_args(
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        caller: Caller,
    ) -> Result<'a, Self> {
        if let Some(view) = data.downcast::<JSArrayBufferView>() {
            return Ok(view.upcast::<BufferSource>().into());
        }
        match (data.as_string(), encoding.as_string()) {
            (Some(text), None) => Ok(Self::from_string(text, Encoding::Utf8)),
            (Some(text), Some(name)) => {
                let encoding = parse_update_encoding(cx, text, name, caller)?;
                Ok(Self::from_string(text, encoding))
            }
            (None, _) => Err(cx.invalid_arg_type(&"data", EXPECTED_STRING_OR_VIEW, data)),
        }
    }

    #[inline]
    pub(super) fn read<'h>(self, heap: &'h JsHeap<'a>) -> Result<'a, Bytes<'h, 'a>> {
        match self.kind() {
            Kind::Buffer(buffer) => Ok(Bytes::Buffer(buffer.borrow_bytes(heap))),
            Kind::Text(text) => Ok(Bytes::from_text(text.view(heap)?, self.encoding)?),
        }
    }

    pub(super) fn read_or_empty<'h>(
        this: Option<Self>,
        heap: &'h JsHeap<'a>,
    ) -> Result<'a, Bytes<'h, 'a>> {
        this.map_or(Ok(Bytes::Borrowed(&[])), |it| it.read(heap))
    }

    /// As [`read`](Self::read), with [`Bytes::from_text_bounded`].
    pub(super) fn read_utf8_bounded<'h>(self, heap: &'h JsHeap<'a>) -> Result<'a, Bytes<'h, 'a>> {
        match self.kind() {
            Kind::Buffer(buffer) => Ok(Bytes::Buffer(buffer.borrow_bytes(heap))),
            Kind::Text(text) => Ok(Bytes::from_text_bounded(text.view(heap)?)?),
        }
    }

    #[inline]
    pub(super) fn with_racy_bytes<R>(
        self,
        heap: &JsHeap<'a>,
        f: impl FnOnce(RacyBytes<'_>) -> R,
    ) -> Result<'a, R> {
        let (borrowed, converted);
        let bytes = match self.kind() {
            Kind::Buffer(buffer) => {
                borrowed = buffer.borrow_bytes(heap);
                borrowed.as_racy_bytes()
            }
            Kind::Text(text) => match latin1_fast_path(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii.into(),
                _ => {
                    converted = self.read(heap)?;
                    converted.as_racy_bytes()
                }
            },
        };
        let result = f(bytes);
        self.value.keep_alive();
        Ok(result)
    }

    pub(super) fn copy_checked(
        self,
        heap: &JsHeap<'a>,
        size_error: &str,
    ) -> Result<'a, SensitiveBytes> {
        let copy = |bytes: RacyBytes<'_>| {
            check_size_int32(heap, bytes.len(), size_error)?;
            Ok(SensitiveBytes::try_copy(bytes)?)
        };
        let text = match self.kind() {
            Kind::Buffer(buffer) => return buffer.with_racy_bytes(heap, copy),
            Kind::Text(text) => text.view(heap)?,
        };
        let units = text.to_encoded_slice();
        if is_encoded_as(units, self.encoding) {
            return copy(units.byte_slice().into());
        }
        let bytes = decode(units, self.encoding)?;
        check_size_int32(heap, bytes.len(), size_error)?;
        Ok(bytes)
    }

    /// Nothing fails once `update` has been called.
    #[inline]
    pub(super) fn for_each_chunk(
        self,
        heap: &JsHeap<'a>,
        mut update: impl FnMut(&[u8]),
    ) -> Result<'a, ()> {
        let borrowed;
        let bytes = match self.kind() {
            Kind::Buffer(buffer) => {
                borrowed = buffer.borrow_bytes(heap);
                borrowed.as_slice()
            }
            Kind::Text(text) => match latin1_fast_path(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii,
                Some(latin1) => {
                    latin1_to_utf8_chunks(latin1, &mut update);
                    text.keep_alive();
                    return Ok(());
                }
                None => return for_each_text_chunk(heap, text, self.encoding, &mut update),
            },
        };
        update(bytes);
        self.value.keep_alive();
        Ok(())
    }
}

#[inline(never)]
fn parse_update_encoding<'a>(
    cx: &mut JsScope<'a>,
    text: Text<'a>,
    name: Text<'a>,
    caller: Caller,
) -> Result<'a, Encoding> {
    let encoding = encoding_by_name(&cx.heap, name)?.unwrap_or(Encoding::Utf8);
    if encoding == Encoding::Hex && caller == Caller::Method {
        let len = text.view(&cx.heap)?.length();
        if len % 2 != 0 {
            let reason = format_args!("is invalid for data of length {len}");
            return Err(cx.invalid_arg_value_with_reason(&"encoding", name.as_value(), &reason));
        }
    }
    Ok(encoding)
}

/// The common case, which needs no view of the string.
#[inline]
fn latin1_fast_path(text: Text<'_>, encoding: Encoding) -> Option<&[u8]> {
    (encoding == Encoding::Utf8).then_some(text.flat_latin1()?.characters())
}

fn for_each_text_chunk<'a>(
    heap: &JsHeap<'a>,
    text: Text<'a>,
    encoding: Encoding,
    update: &mut dyn FnMut(&[u8]),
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
        (Encoding::Utf8, CodeUnits::U16(utf16)) => utf16_to_utf8_chunks(utf16, update),
        _ if is_encoded_as(units, encoding) => update(units.byte_slice()),
        (Encoding::Utf8, CodeUnits::U8(latin1)) => latin1_to_utf8_chunks(latin1, update),
        _ => update(&decode(units, encoding)?),
    }
    text.keep_alive();
    Ok(())
}

#[inline]
fn is_encoded_as(text: EncodedSlice<'_>, encoding: Encoding) -> bool {
    match encoding {
        Encoding::Utf8 => !text.is_16bit() && text.is_ascii(),
        Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer => !text.is_16bit(),
        Encoding::Ucs2 | Encoding::Utf16le => text.is_16bit(),
        Encoding::Hex | Encoding::Base64 | Encoding::Base64url => false,
    }
}

fn decode(
    text: EncodedSlice<'_>,
    encoding: Encoding,
) -> core::result::Result<SensitiveBytes, AllocError> {
    let mut bytes;
    match (encoding, text.code_units()) {
        (Encoding::Utf8, _) => return to_utf8(text),
        (Encoding::Base64, _) => return decode_base64(text, Alphabet::Standard),
        (Encoding::Base64url, _) => return decode_base64(text, Alphabet::UrlSafe),
        (Encoding::Hex, digits) => {
            bytes = SensitiveBytes::try_zeroed(text.len / 2)?;
            let len = match digits {
                CodeUnits::U8(it) => strings::decode_hex_to_bytes_truncate(&mut bytes, it),
                CodeUnits::U16(it) => strings::decode_hex_to_bytes_truncate(&mut bytes, it),
            };
            bytes.truncate(len);
        }
        (Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer, CodeUnits::U16(utf16)) => {
            bytes = SensitiveBytes::try_zeroed(utf16.len())?;
            strings::copy_u16_into_u8(&mut bytes, utf16);
        }
        (Encoding::Ucs2 | Encoding::Utf16le, CodeUnits::U8(latin1)) => {
            bytes = SensitiveBytes::try_zeroed(latin1.len() * size_of::<u16>())?;
            let units = bytes.as_chunks_mut().0.iter_mut().zip(latin1);
            units.for_each(|(unit, &byte)| *unit = u16::from(byte).to_le_bytes());
        }
        (Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer, CodeUnits::U8(_))
        | (Encoding::Ucs2 | Encoding::Utf16le, CodeUnits::U16(_)) => {
            return SensitiveBytes::try_copy(text.byte_slice());
        }
    }
    Ok(bytes)
}

fn to_utf8(text: EncodedSlice<'_>) -> core::result::Result<SensitiveBytes, AllocError> {
    let mut utf8;
    match text.code_units() {
        CodeUnits::U16(utf16) => {
            let text = WithUtf8Len::utf16_with_replacement(utf16);
            utf8 = SensitiveBytes::try_with_capacity(text.utf8_len())?;
            utf8.append_with(text.utf8_len(), |to| utf16_to_utf8(text, to));
        }
        CodeUnits::U8(latin1) => {
            let text = WithUtf8Len::latin1(latin1);
            utf8 = SensitiveBytes::try_with_capacity(text.utf8_len())?;
            utf8.append_with(text.utf8_len(), |to| {
                simdutf::convert::latin1::to::utf8(text, to);
            });
        }
    }
    Ok(utf8)
}

const CHUNK_UNITS: usize = 4096;

#[inline(never)]
fn latin1_to_utf8_chunks(text: &[u8], update: &mut dyn FnMut(&[u8])) {
    let mut buf = [MaybeUninit::uninit(); MAX_UTF8_BYTES_PER_LATIN1_UNIT * CHUNK_UNITS];
    for chunk in text.chunks(CHUNK_UNITS) {
        let mut utf8 = BorrowedBuf::from(&mut buf[..]);
        let chunk = WithUtf8Len::latin1_worst_case(chunk, utf8.capacity());
        simdutf::convert::latin1::to::utf8(chunk.unwrap(), utf8.unfilled());
        update(utf8.filled());
    }
}

fn utf16_to_utf8_chunks(mut text: &[u16], update: &mut dyn FnMut(&[u8])) {
    let mut buf = [MaybeUninit::uninit(); MAX_UTF8_BYTES_PER_UTF16_UNIT * CHUNK_UNITS];
    while !text.is_empty() {
        let chunk = take_utf16_chunk(&mut text);
        let mut utf8 = BorrowedBuf::from(&mut buf[..]);
        let chunk = WithUtf8Len::utf16_worst_case(chunk, utf8.capacity());
        utf16_to_utf8(chunk.unwrap(), utf8.unfilled());
        update(utf8.filled());
    }
}

/// Does not end between the halves of a surrogate pair.
fn take_utf16_chunk<'a>(text: &mut &'a [u16]) -> &'a [u16] {
    let len = match text.split_at_checked(CHUNK_UNITS) {
        Some(([.., last], [_, ..])) if strings::u16_is_lead(*last) => CHUNK_UNITS - 1,
        _ => text.len().min(CHUNK_UNITS),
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
    let mut buf = [MaybeUninit::uninit(); CHUNK_UNITS];
    let used = text.len().min(CHUNK_UNITS);
    while !text.is_empty() {
        let chunk = take_utf16_chunk(&mut text);
        let mut well_formed = BorrowedBuf::from(&mut buf[..]);
        simdutf::convert::utf16::to::well_formed_le(chunk, well_formed.unfilled());
        let chunk = WithUtf8Len::utf16_worst_case(well_formed.filled(), utf8.capacity())
            .unwrap_or_else(|| WithUtf8Len::utf16(well_formed.filled()));
        simdutf::convert::utf16::to::utf8::with_errors::le(chunk, utf8.reborrow());
    }
    // The text can be a secret.
    secure_zero_uninit(&mut buf[..used]);
}

pub(super) enum Bytes<'h, 'a> {
    Buffer(BorrowedBytes<'h, 'a>),
    Text(JSStringView<'a>),
    Ascii(bun_core::String),
    Borrowed(&'h [u8]),
    Owned(SensitiveBytes),
}

impl<'h, 'a> Bytes<'h, 'a> {
    pub(super) fn from_argument(
        heap: &'h JsHeap<'a>,
        input: StringOrJsBytes<'a>,
    ) -> core::result::Result<Self, AllocError> {
        let text = match input {
            StringOrJsBytes::String(text) => text,
            StringOrJsBytes::Bytes(bytes) => return Ok(Self::Borrowed(bytes.get(heap))),
        };
        let units = text.to_encoded_slice();
        if is_encoded_as(units, Encoding::Utf8) {
            return Ok(Self::Ascii(text));
        }
        to_utf8(units).map(Self::Owned)
    }

    #[inline]
    fn from_text(
        text: JSStringView<'a>,
        encoding: Encoding,
    ) -> core::result::Result<Self, AllocError> {
        let units = text.to_encoded_slice();
        if is_encoded_as(units, encoding) {
            return Ok(Self::Text(text));
        }
        decode(units, encoding).map(Self::Owned)
    }

    /// Fails instead of allocating more than `JSString::MAX_LENGTH` bytes.
    pub(super) fn from_text_bounded(
        text: JSStringView<'a>,
    ) -> core::result::Result<Self, AllocError> {
        let units = text.to_encoded_slice();
        if units.len > JSString::MAX_LENGTH / MAX_UTF8_BYTES_PER_UTF16_UNIT
            && units.utf8_byte_length() > JSString::MAX_LENGTH
        {
            return Err(AllocError);
        }
        Self::from_text(text, Encoding::Utf8)
    }

    #[inline]
    pub(super) fn as_racy_bytes(&self) -> RacyBytes<'_> {
        match self {
            Self::Buffer(buffer) => buffer.as_racy_bytes(),
            _ => self.as_slice().into(),
        }
    }

    #[inline]
    pub(super) fn as_slice(&self) -> &[u8] {
        match self {
            Self::Buffer(buffer) => buffer.as_slice(),
            Self::Text(text) => text.byte_slice(),
            Self::Ascii(text) => text.latin1(),
            Self::Borrowed(bytes) => bytes,
            Self::Owned(bytes) => bytes,
        }
    }

    #[inline]
    pub(super) fn len(&self) -> usize {
        self.as_racy_bytes().len()
    }

    #[inline]
    pub(super) fn is_empty(&self) -> bool {
        self.as_racy_bytes().is_empty()
    }

    /// Copies the bytes of a buffer, for consumers that read a byte twice.
    pub(super) fn make_stable(&mut self) -> core::result::Result<&[u8], AllocError> {
        if let Self::Buffer(buffer) = self {
            *self = Self::Owned(SensitiveBytes::try_copy(buffer.as_racy_bytes())?);
        }
        Ok(self.as_slice())
    }

    pub(super) fn into_owned(self) -> core::result::Result<SensitiveBytes, AllocError> {
        match self {
            Self::Owned(bytes) => Ok(bytes),
            _ => SensitiveBytes::try_copy(self.as_racy_bytes()),
        }
    }
}
