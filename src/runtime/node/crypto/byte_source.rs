//! Arguments that are a string or a buffer, and their bytes.

#![forbid(unsafe_code)]

use core::fmt::Display;

use bun_alloc::AllocError;
use bun_boringssl_sys::{ClearErrorOnReturn, OwnedBignum};
use bun_core::{RacyBytes, SensitiveBytes, StringView, strings};
use bun_jsc::bindgen::{BufferSource, Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::js_array_buffer::BufferBytesGuard;
use bun_jsc::{JSArrayBufferView, JSString, JSStringView};

use super::string_bytes::{
    MAX_UTF8_BYTES_PER_UTF16_UNIT, encoding_by_name, for_each_string_chunk, is_stored_as,
    latin1_to_utf8_chunks, parse_input_encoding, string_to_bytes, string_to_utf8,
};
use super::util::{
    EXPECTED_STRING_OR_ARRAY_BUFFER_VIEW, EXPECTED_STRING_OR_BUFFER_SOURCE, Text, check_size_int32,
};
use crate::node::Encoding;

/// Node's `_transform()` and `_flush()` call the handle directly, skipping the checks of `update()` and `digest()`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum CalledFrom {
    PublicMethod,
    Stream,
}

impl CalledFrom {
    #[inline]
    pub(super) fn new(is_from_stream: bool) -> Self {
        if is_from_stream {
            Self::Stream
        } else {
            Self::PublicMethod
        }
    }

    /// `_transform()` makes its own error of `false`.
    #[cold]
    pub(super) fn fail_update<'a>(
        self,
        heap: &JsHeap<'a>,
        error: fn(&JsHeap<'a>) -> Error<'a>,
    ) -> Result<'a, bool> {
        match self {
            Self::PublicMethod => Err(error(heap)),
            Self::Stream => Ok(false),
        }
    }
}

/// An argument whose bytes have not been read: JavaScript that runs first can detach or resize a buffer.
#[derive(Clone, Copy)]
pub(super) struct StringOrBufferSource<'a> {
    /// A buffer or a string. Two scalars are passed in registers, and an enum is not.
    value: JsLocal<'a>,
    encoding: Encoding,
}

enum BufferOrString<'a> {
    Buffer(JsLocal<'a, BufferSource>),
    String(Text<'a>),
}

impl<'a> From<JsLocal<'a, BufferSource>> for StringOrBufferSource<'a> {
    #[inline]
    fn from(buffer: JsLocal<'a, BufferSource>) -> Self {
        Self {
            value: buffer.as_value(),
            encoding: Encoding::Buffer,
        }
    }
}

impl<'a> StringOrBufferSource<'a> {
    #[inline]
    pub(super) fn from_string(text: Text<'a>, encoding: Encoding) -> Self {
        Self {
            value: text.as_value(),
            encoding,
        }
    }

    #[inline]
    fn buffer_or_string(self) -> BufferOrString<'a> {
        match self.value.as_buffer_source() {
            Some(buffer) => BufferOrString::Buffer(buffer),
            None => BufferOrString::String(self.value.as_string().unwrap()),
        }
    }

    #[inline]
    pub(super) fn from_js(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
        encoding_name: Option<Text<'a>>,
    ) -> Result<'a, Option<Self>> {
        Ok(match (value.as_string(), encoding_name) {
            (Some(text), Some(encoding_name)) => Some(Self::from_string(
                text,
                parse_input_encoding(heap, encoding_name)?,
            )),
            (Some(text), None) => Some(Self::from_string(text, Encoding::Utf8)),
            (None, _) => value.as_buffer_source().map(Self::from),
        })
    }

    #[inline]
    pub(super) fn is_detached(self) -> bool {
        self.value
            .as_buffer_source()
            .is_some_and(JsLocal::<BufferSource>::is_detached)
    }

    #[inline]
    pub(super) fn throw_if_detached(self, heap: &JsHeap<'a>) -> Result<'a, Self> {
        if self.is_detached() {
            return Err(heap.type_error(format_args!("Buffer is detached")));
        }
        Ok(self)
    }

    #[inline]
    pub(super) fn from_update_args(
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        caller: CalledFrom,
    ) -> Result<'a, Self> {
        if let Some(view) = data.downcast::<JSArrayBufferView>() {
            return Ok(view.upcast::<BufferSource>().into());
        }
        match (data.as_string(), encoding.as_string()) {
            (Some(text), None) => Ok(Self::from_string(text, Encoding::Utf8)),
            (Some(text), Some(encoding_name)) => {
                let encoding = validate_encoding(cx, text, encoding_name, caller)?;
                Ok(Self::from_string(text, encoding))
            }
            (None, _) => {
                Err(cx.invalid_arg_type(&"data", EXPECTED_STRING_OR_ARRAY_BUFFER_VIEW, data))
            }
        }
    }

    #[inline]
    pub(super) fn to_byte_source<'h>(self, heap: &'h JsHeap<'a>) -> Result<'a, ByteSource<'h, 'a>> {
        match self.buffer_or_string() {
            BufferOrString::Buffer(buffer) => Ok(ByteSource::Buffer(buffer.bytes_guard(heap))),
            BufferOrString::String(text) => Ok(ByteSource::from_js_string_view(
                text.view(heap)?,
                self.encoding,
            )?),
        }
    }

    pub(super) fn to_byte_source_or_empty<'h>(
        source: Option<Self>,
        heap: &'h JsHeap<'a>,
    ) -> Result<'a, ByteSource<'h, 'a>> {
        source.map_or(Ok(ByteSource::EMPTY), |it| it.to_byte_source(heap))
    }

    /// Ignores the encoding, and fails instead of allocating more than `JSString::MAX_LENGTH` bytes.
    pub(super) fn to_utf8_within_max_string_length<'h>(
        self,
        heap: &'h JsHeap<'a>,
    ) -> Result<'a, ByteSource<'h, 'a>> {
        let text = match self.buffer_or_string() {
            BufferOrString::Buffer(buffer) => {
                return Ok(ByteSource::Buffer(buffer.bytes_guard(heap)));
            }
            BufferOrString::String(text) => text.view(heap)?,
        };
        let units = text.to_encoded_slice();
        if units.len > JSString::MAX_LENGTH / MAX_UTF8_BYTES_PER_UTF16_UNIT
            && units.utf8_byte_length() > JSString::MAX_LENGTH
        {
            return Err(AllocError.into());
        }
        Ok(ByteSource::from_js_string_view(text, Encoding::Utf8)?)
    }

    #[inline]
    pub(super) fn with_racy_bytes<R>(
        self,
        heap: &JsHeap<'a>,
        f: impl FnOnce(RacyBytes<'_>) -> R,
    ) -> Result<'a, R> {
        let (borrowed, converted);
        let bytes = match self.buffer_or_string() {
            BufferOrString::Buffer(buffer) => {
                borrowed = buffer.bytes_guard(heap);
                borrowed.as_racy_bytes()
            }
            BufferOrString::String(text) => match flat_latin1_if_utf8(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii.into(),
                _ => {
                    converted = self.to_byte_source(heap)?;
                    converted.as_racy_bytes()
                }
            },
        };
        let result = f(bytes);
        self.value.keep_alive();
        Ok(result)
    }

    pub(super) fn check_size_int32_and_copy(
        self,
        heap: &JsHeap<'a>,
        too_big_message: &str,
    ) -> Result<'a, SensitiveBytes> {
        let copy = |bytes: RacyBytes<'_>| {
            check_size_int32(heap, bytes.len(), too_big_message)?;
            Ok(SensitiveBytes::try_copy(bytes)?)
        };
        let text = match self.buffer_or_string() {
            BufferOrString::Buffer(buffer) => return buffer.with_racy_bytes(heap, copy),
            BufferOrString::String(text) => text.view(heap)?,
        };
        let units = text.to_encoded_slice();
        if is_stored_as(units, self.encoding) {
            return copy(units.byte_slice().into());
        }
        let bytes = string_to_bytes(units, self.encoding)?;
        check_size_int32(heap, bytes.len(), too_big_message)?;
        Ok(bytes)
    }

    /// `None` if BoringSSL refuses that many bytes.
    pub(super) fn to_bignum(
        self,
        heap: &JsHeap<'a>,
        too_big_message: &str,
    ) -> Result<'a, Option<OwnedBignum>> {
        self.with_racy_bytes(heap, |bytes| {
            check_size_int32(heap, bytes.len(), too_big_message)?;
            let _clear = ClearErrorOnReturn::new();
            Ok(OwnedBignum::from_be_bytes(bytes))
        })?
    }

    /// A UTF-8 string is converted piece by piece on the stack. Nothing fails after the first call of `f`.
    #[inline]
    pub(super) fn for_each_chunk(
        self,
        heap: &JsHeap<'a>,
        mut f: impl FnMut(&[u8]),
    ) -> Result<'a, ()> {
        let borrowed;
        let bytes = match self.buffer_or_string() {
            BufferOrString::Buffer(buffer) => {
                borrowed = buffer.bytes_guard(heap);
                borrowed.as_slice()
            }
            BufferOrString::String(text) => match flat_latin1_if_utf8(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii,
                Some(latin1) => {
                    latin1_to_utf8_chunks(latin1, &mut f);
                    text.keep_alive();
                    return Ok(());
                }
                None => return for_each_string_chunk(heap, text, self.encoding, &mut f),
            },
        };
        f(bytes);
        self.value.keep_alive();
        Ok(())
    }
}

#[inline]
pub(super) fn get_array_buffer_or_view<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &dyn Display,
    encoding_name: Option<Text<'a>>,
) -> Result<'a, StringOrBufferSource<'a>> {
    StringOrBufferSource::from_js(&cx.heap, value, encoding_name)?
        .ok_or_else(|| cx.invalid_arg_type(name, EXPECTED_STRING_OR_BUFFER_SOURCE, value))
}

/// An unknown encoding is UTF-8.
#[inline(never)]
fn validate_encoding<'a>(
    cx: &mut JsScope<'a>,
    text: Text<'a>,
    encoding_name: Text<'a>,
    caller: CalledFrom,
) -> Result<'a, Encoding> {
    let encoding = encoding_by_name(&cx.heap, encoding_name)?.unwrap_or(Encoding::Utf8);
    if encoding == Encoding::Hex && caller == CalledFrom::PublicMethod {
        let len = text.view(&cx.heap)?.length();
        if len % 2 != 0 {
            let reason = format_args!("is invalid for data of length {len}");
            return Err(cx.invalid_arg_value_with_reason(
                &"encoding",
                encoding_name.as_value(),
                &reason,
            ));
        }
    }
    Ok(encoding)
}

#[inline]
fn flat_latin1_if_utf8(text: Text<'_>, encoding: Encoding) -> Option<&[u8]> {
    (encoding == Encoding::Utf8).then_some(text.flat_latin1()?.characters())
}

/// Borrowed where the bytes are there already. A conversion is zeroed on drop.
pub(super) enum ByteSource<'h, 'a> {
    Buffer(BufferBytesGuard<'h, 'a>),
    JsStringView(JSStringView<'a>),
    StringView(StringView<'a>),
    Slice(&'h [u8]),
    Owned(SensitiveBytes),
}

impl<'a> ByteSource<'_, 'a> {
    pub(super) const EMPTY: Self = Self::Slice(&[]);

    pub(super) fn from_string_view(text: StringView<'a>) -> core::result::Result<Self, AllocError> {
        let units = text.to_encoded_slice();
        if is_stored_as(units, Encoding::Utf8) {
            return Ok(Self::StringView(text));
        }
        string_to_utf8(units).map(Self::Owned)
    }

    #[inline]
    fn from_js_string_view(
        text: JSStringView<'a>,
        encoding: Encoding,
    ) -> core::result::Result<Self, AllocError> {
        let units = text.to_encoded_slice();
        if is_stored_as(units, encoding) {
            return Ok(Self::JsStringView(text));
        }
        string_to_bytes(units, encoding).map(Self::Owned)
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
            Self::JsStringView(text) => text.byte_slice(),
            Self::StringView(text) => text.latin1(),
            Self::Slice(bytes) => bytes,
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
    pub(super) fn copy_if_buffer(&mut self) -> core::result::Result<&[u8], AllocError> {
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
