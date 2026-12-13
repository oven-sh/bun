//! Arguments that stand for bytes: Node's `getArrayBufferOrView()` and `ByteSource`.

#![forbid(unsafe_code)]

use core::fmt::Display;
use core::mem::MaybeUninit;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_core::vec::BorrowedBuf;
use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes, strings};
use bun_crypto::decode_base64;
use bun_jsc::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::js_array_buffer::BorrowedBytes;
use bun_jsc::{JSArrayBufferView, JSString, JSStringView};
use bun_simdutf_sys::simdutf::{self, WithUtf8Len};

use super::arguments::{
    EXPECTED_STRING_OR_BUFFER, EXPECTED_STRING_OR_VIEW, Text, check_not_too_big, encoding_by_name,
    parse_input_encoding,
};
use crate::node::Encoding;

const MAX_UTF8_BYTES_PER_LATIN1_UNIT: usize = 2;
const MAX_UTF8_BYTES_PER_UTF16_UNIT: usize = 3;

/// Node's `_transform()` and `_flush()` go to the handle, past the checks of `update()` and `digest()`.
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

/// JavaScript can detach or resize a buffer, so the bytes are read once it has run.
#[derive(Clone, Copy)]
pub(super) struct ByteSource<'a> {
    /// A buffer or a string. Two scalars are passed in registers, and an enum is not.
    value: JsLocal<'a>,
    encoding: Encoding,
}

enum Source<'a> {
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
    fn source(self) -> Source<'a> {
        match self.value.as_buffer_source() {
            Some(buffer) => Source::Buffer(buffer),
            None => Source::Text(self.value.as_string().unwrap()),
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
    pub(super) fn from_js_required(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Self::from_js(&cx.heap, value, encoding)?
            .ok_or_else(|| cx.invalid_arg_type(name, EXPECTED_STRING_OR_BUFFER, value))
    }

    /// As [`from_js_required`](Self::from_js_required), for a function that does not take a detached buffer for an empty one.
    #[inline]
    pub(super) fn from_js_attached(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Self::from_js_required(cx, value, name, encoding)?.require_attached(&cx.heap)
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

    /// What an `update()` method takes. An encoding that is not known is UTF-8.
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
        match self.source() {
            Source::Buffer(buffer) => Ok(Bytes::Buffer(buffer.borrow_racy_bytes(heap))),
            Source::Text(text) => Ok(Bytes::from_text(text.view(heap)?, self.encoding)?),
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
        match self.source() {
            Source::Buffer(buffer) => Ok(Bytes::Buffer(buffer.borrow_racy_bytes(heap))),
            Source::Text(text) => Ok(Bytes::from_text_bounded(text.view(heap)?)?),
        }
    }

    /// As [`read`](Self::read), for what takes the bytes and is done with them.
    #[inline]
    pub(super) fn with_racy_bytes<R>(
        self,
        heap: &JsHeap<'a>,
        f: impl FnOnce(RacyBytes<'_>) -> R,
    ) -> Result<'a, R> {
        let (borrowed, read);
        let bytes = match self.source() {
            Source::Buffer(buffer) => {
                borrowed = buffer.borrow_racy_bytes(heap);
                borrowed.racy()
            }
            Source::Text(text) => match flat_latin1_if_utf8(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii.into(),
                _ => {
                    read = self.read(heap)?;
                    read.racy()
                }
            },
        };
        let result = f(bytes);
        self.value.keep_alive();
        Ok(result)
    }

    pub(super) fn copy_checked(self, heap: &JsHeap<'a>, name: &str) -> Result<'a, SensitiveBytes> {
        let copy = |bytes: RacyBytes<'_>| {
            check_not_too_big(heap, bytes.len(), name)?;
            Ok(SensitiveBytes::try_copy(bytes)?)
        };
        let text = match self.source() {
            Source::Buffer(buffer) => return buffer.with_racy_bytes(heap, copy),
            Source::Text(text) => text.view(heap)?,
        };
        let units = text.to_encoded_slice();
        if is_encoded_as(units, self.encoding) {
            return copy(units.byte_slice().into());
        }
        let bytes = decode(units, self.encoding)?;
        check_not_too_big(heap, bytes.len(), name)?;
        Ok(bytes)
    }

    /// All of the bytes, in pieces. Nothing fails once `update` has been called.
    #[inline]
    pub(super) fn for_each_chunk(
        self,
        heap: &JsHeap<'a>,
        mut update: impl FnMut(RacyBytes<'_>),
    ) -> Result<'a, ()> {
        let borrowed;
        let bytes = match self.source() {
            Source::Buffer(buffer) => {
                borrowed = buffer.borrow_racy_bytes(heap);
                borrowed.racy()
            }
            Source::Text(text) => match flat_latin1_if_utf8(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii.into(),
                Some(latin1) => {
                    latin1_to_utf8_chunks(latin1, &mut |it| update(it.into()));
                    text.keep_alive();
                    return Ok(());
                }
                None => {
                    return for_each_text_chunk(heap, text, self.encoding, &mut |it| {
                        update(it.into())
                    });
                }
            },
        };
        update(bytes);
        self.value.keep_alive();
        Ok(())
    }

    /// As [`for_each_chunk`](Self::for_each_chunk), with copies of what is in a buffer.
    pub(super) fn for_each_stable_chunk(
        self,
        heap: &JsHeap<'a>,
        mut update: impl FnMut(&[u8]),
    ) -> Result<'a, ()> {
        match self.source() {
            Source::Buffer(buffer) => {
                buffer.with_racy_bytes(heap, |it| for_each_copied_chunk(it, update))
            }
            Source::Text(text) => for_each_text_chunk(heap, text, self.encoding, &mut update)?,
        }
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
fn flat_latin1_if_utf8(text: Text<'_>, encoding: Encoding) -> Option<&[u8]> {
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
    if encoding == Encoding::Utf8 && units.is_16bit() {
        utf16_to_utf8_chunks(units.utf16_slice(), update);
    } else if is_encoded_as(units, encoding) {
        update(units.byte_slice());
    } else if encoding == Encoding::Utf8 {
        latin1_to_utf8_chunks(units.slice(), update);
    } else {
        update(&decode(units, encoding)?);
    }
    text.keep_alive();
    Ok(())
}

#[inline]
fn is_encoded_as(text: EncodedSlice<'_>, encoding: Encoding) -> bool {
    match encoding {
        Encoding::Utf8 => !text.is_16bit() && strings::is_all_ascii(text.slice()),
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
    match encoding {
        Encoding::Utf8 => return to_utf8(text),
        Encoding::Base64 => return decode_base64(text, Alphabet::Standard),
        Encoding::Base64url => return decode_base64(text, Alphabet::UrlSafe),
        Encoding::Hex => {
            bytes = SensitiveBytes::try_zeroed(text.len / 2)?;
            let len = if text.is_16bit() {
                strings::decode_hex_to_bytes_truncate(&mut bytes, text.utf16_slice())
            } else {
                strings::decode_hex_to_bytes_truncate(&mut bytes, text.slice())
            };
            bytes.truncate(len);
        }
        _ if is_encoded_as(text, encoding) => return SensitiveBytes::try_copy(text.byte_slice()),
        Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer => {
            bytes = SensitiveBytes::try_zeroed(text.len)?;
            strings::copy_u16_into_u8(&mut bytes, text.utf16_slice());
        }
        Encoding::Ucs2 | Encoding::Utf16le => {
            bytes = SensitiveBytes::try_zeroed(text.len * size_of::<u16>())?;
            let units = bytes.as_chunks_mut().0.iter_mut().zip(text.slice());
            units.for_each(|(unit, &byte)| *unit = u16::from(byte).to_le_bytes());
        }
    }
    Ok(bytes)
}

pub(super) fn to_utf8(text: EncodedSlice<'_>) -> core::result::Result<SensitiveBytes, AllocError> {
    let mut utf8;
    if text.is_16bit() {
        let text = WithUtf8Len::utf16_with_replacement(text.utf16_slice());
        utf8 = SensitiveBytes::try_with_capacity(text.utf8_len())?;
        utf8.append_with(text.utf8_len(), |to| strings::write_utf16_as_utf8(to, text));
    } else {
        let text = WithUtf8Len::latin1(text.slice());
        utf8 = SensitiveBytes::try_with_capacity(text.utf8_len())?;
        utf8.append_with(text.utf8_len(), |to| {
            simdutf::convert::latin1::to::utf8(text, to);
        });
    }
    Ok(utf8)
}

const CHUNK_UNITS: usize = 4096;

/// For what reads a byte twice, and counts on it to be the same.
#[inline(never)] // Keeps the 8 KB out of the stack frames of its callers.
pub(super) fn for_each_copied_chunk(mut bytes: RacyBytes<'_>, mut update: impl FnMut(&[u8])) {
    const CHUNK_SIZE: usize = 8192;
    let mut buf = [MaybeUninit::uninit(); CHUNK_SIZE];
    let used = bytes.len().min(buf.len());
    while !bytes.is_empty() {
        let mut chunk = BorrowedBuf::from(&mut buf[..]);
        bytes.copy_to_buf(chunk.unfilled());
        update(chunk.filled());
        bytes = bytes.split_at(chunk.len()).unwrap().1;
    }
    bun_core::secure_zero_uninit(&mut buf[..used]);
}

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
        let chunk;
        (chunk, text) = strings::split_utf16_at_char_boundary(text, CHUNK_UNITS);
        let mut utf8 = BorrowedBuf::from(&mut buf[..]);
        let chunk = WithUtf8Len::utf16_worst_case(chunk, utf8.capacity());
        strings::write_utf16_as_utf8(utf8.unfilled(), chunk.unwrap());
        update(utf8.filled());
    }
}

pub(super) enum Bytes<'h, 'a> {
    Buffer(BorrowedBytes<'h, 'a>),
    Text(JSStringView<'a>),
    Borrowed(&'h [u8]),
    Owned(SensitiveBytes),
}

impl<'a> Bytes<'_, 'a> {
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

    /// It fails before it allocates more bytes than a string can have characters, for what has no use for that many.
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
    pub(super) fn racy(&self) -> RacyBytes<'_> {
        match self {
            Self::Buffer(buffer) => buffer.racy(),
            Self::Text(text) => text.byte_slice().into(),
            Self::Borrowed(bytes) => (*bytes).into(),
            Self::Owned(bytes) => bytes[..].into(),
        }
    }

    #[inline]
    pub(super) fn len(&self) -> usize {
        self.racy().len()
    }

    #[inline]
    pub(super) fn is_empty(&self) -> bool {
        self.racy().is_empty()
    }

    /// Replaces the bytes of a buffer by a copy, for what reads a byte twice.
    pub(super) fn make_stable(&mut self) -> core::result::Result<&[u8], AllocError> {
        self.make_stable_prefix(usize::MAX)
    }

    /// The same, for what refuses more than `max_len` bytes, so one more is enough to copy.
    pub(super) fn make_stable_prefix(
        &mut self,
        max_len: usize,
    ) -> core::result::Result<&[u8], AllocError> {
        if let Self::Buffer(buffer) = self {
            let all = buffer.racy();
            let prefix = all.split_at(max_len.saturating_add(1));
            *self = Self::Owned(SensitiveBytes::try_copy(prefix.map_or(all, |it| it.0))?);
        }
        Ok(match self {
            Self::Buffer(_) => unreachable!(),
            Self::Text(text) => text.byte_slice(),
            Self::Borrowed(bytes) => bytes,
            Self::Owned(bytes) => bytes,
        })
    }

    pub(super) fn into_owned(self) -> core::result::Result<SensitiveBytes, AllocError> {
        match self {
            Self::Owned(bytes) => Ok(bytes),
            _ => SensitiveBytes::try_copy(self.racy()),
        }
    }
}
