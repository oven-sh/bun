//! What the functions of `node:crypto` make of their arguments and results.

#![forbid(unsafe_code)]

use core::fmt::Display;
use core::mem::MaybeUninit;
use core::sync::atomic::{AtomicBool, Ordering};

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl_sys::{EVP_MAX_MD_SIZE, EVP_MD, error_string};
use bun_core::vec::BorrowedBuf;
use bun_core::{EncodedSlice, RacyBytes, SensitiveBytes, strings};
use bun_crypto::decode_base64;
use bun_crypto::error::Errors;
use bun_jsc::bindgen::{BufferSource, Callable, Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::js_array_buffer::BorrowedBytes;
use bun_jsc::{
    ErrorCode, JSArrayBuffer, JSArrayBufferView, JSObject, JSString, JSStringView, JsCell,
};
use bun_simdutf_sys::simdutf::{self, WithUtf8Len};

use crate::node::Encoding;
use crate::webcore::encoding::to_bun_string;

pub(super) type Text<'a> = JsLocal<'a, JSString>;

pub(super) const STRING_OR_BUFFER: &str =
    "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
const STRING_OR_VIEW: &str = "of type string or an instance of Buffer, TypedArray, or DataView";

#[cold]
pub(super) fn error<'a>(heap: &JsHeap<'a>, code: ErrorCode, message: &str) -> Error<'a> {
    heap.error_with_code(code, format_args!("{message}"))
}

#[cold]
pub(super) fn operation_failed<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    error(heap, ErrorCode::CRYPTO_OPERATION_FAILED, message)
}

/// `name` can be as long as a string gets.
#[cold]
pub(super) fn error_naming<'a>(
    heap: &JsHeap<'a>,
    code: ErrorCode,
    before: &str,
    name: Text<'a>,
    after: &str,
) -> Error<'a> {
    let [before, after] = [before, after].map(|it| EncodedSlice::latin1(it.as_bytes()));
    match name.view(heap) {
        Ok(name) => heap.error_with_code_of_parts(code, [before, name.to_encoded_slice(), after]),
        Err(error) => error,
    }
}

/// Empties the error queue.
#[cold]
pub(super) fn library_error<'a>(cx: &mut JsScope<'a>, fallback: &str) -> Error<'a> {
    cx.crypto_error(&Errors::take(), fallback)
}

/// What BoringSSL says about no error.
#[cold]
pub(super) fn unexplained() -> String {
    bstr::BStr::new(error_string(0, &mut [0; 128])).to_string()
}

/// For a failure that BoringSSL is expected to explain.
#[cold]
pub(super) fn explained_error<'a>(cx: &mut JsScope<'a>) -> Error<'a> {
    library_error(cx, &unexplained())
}

#[cold]
fn detached<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.type_error(format_args!("Buffer is detached"))
}

#[cold]
fn is_too<'a>(heap: &JsHeap<'a>, name: &str, what: &str) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::OUT_OF_RANGE,
        format_args!("{name} is too {what}"),
    )
}

/// Lengths are an `int` to much of BoringSSL.
#[inline]
pub(super) fn check_size<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    if i32::try_from(len).is_ok() {
        return Ok(());
    }
    Err(is_too(heap, name, "big"))
}

/// As [`check_size`], where Node has another word for it.
#[inline]
pub(super) fn check_length<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    if i32::try_from(len).is_ok() {
        return Ok(());
    }
    Err(is_too(heap, name, "long"))
}

/// What goes with the keyword that `value` is.
pub(super) fn keyword<'a, T: Copy>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    keywords: &[(&str, T)],
) -> Result<'a, Option<T>> {
    let Some(text) = value.as_string() else {
        return Ok(None);
    };
    text.look_up(heap, |text| {
        let found = keywords.iter().find(|it| it.0.as_bytes() == text);
        found.map(|it| it.1)
    })
}

pub(super) fn is_keyword<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    word: &str,
) -> Result<'a, bool> {
    Ok(keyword(heap, value, &[(word, ())])?.is_some())
}

pub(super) fn digest_named<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, &'static EVP_MD> {
    name.look_up(heap, bun_crypto::digest::by_name)?
        .ok_or_else(|| {
            let code = ErrorCode::CRYPTO_INVALID_DIGEST;
            error_naming(heap, code, "Invalid digest: ", name, "")
        })
}

pub(super) fn atom<'a>(heap: &JsHeap<'a>, text: &[u8]) -> Text<'a> {
    heap.create_atom_string(EncodedSlice::latin1(text)).upcast()
}

/// `options && options[key]`
fn option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    match options.to_boolean() {
        true => Ok(options.to_object(&cx.heap)?.get_named(cx, key)?),
        false => Ok(JsLocal::UNDEFINED),
    }
}

/// `undefined` or a string.
#[inline]
pub(super) fn string_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    match options.is_undefined() {
        true => Ok(options),
        false => read_string_option(cx, options, key),
    }
}

fn read_string_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    let value = option(cx, options, key)?;
    if value.is_undefined_or_null() {
        return Ok(JsLocal::UNDEFINED);
    }
    cx.validate_string(value, &format_args!("options.{key}"))?;
    Ok(value)
}

#[inline]
pub(super) fn uint_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<u32>> {
    match options.is_undefined() {
        true => Ok(None),
        false => read_uint_option(cx, options, key),
    }
}

fn read_uint_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<u32>> {
    let value = option(cx, options, key)?;
    if value.is_undefined_or_null() {
        return Ok(None);
    }
    match value.to_js().get_number() {
        Some(number) if f64::from(number as u32) == number => Ok(Some(number as u32)),
        _ => Err(cx.invalid_arg_value(&format_args!("options.{key}"), value)),
    }
}

pub(super) fn int_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    key: &'static str,
) -> Result<'a, Option<i32>> {
    let value = options.get_named(cx, key)?;
    if value.is_undefined() {
        return Ok(None);
    }
    match value.to_js().get_number() {
        Some(number) if f64::from(number as i32) == number => Ok(Some(number as i32)),
        _ => Err(cx.invalid_arg_value(&format_args!("options.{key}"), value)),
    }
}

/// `f(a, callback)` is `f(a, undefined, callback)`.
pub(super) fn take_callback<'a>(
    cx: &mut JsScope<'a>,
    options: &mut JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, JsLocal<'a, Callable>> {
    let Some(callback) = options.as_callable() else {
        return cx.validate_function(callback, &"callback");
    };
    *options = JsLocal::UNDEFINED;
    Ok(callback)
}

/// `None` for `undefined`.
pub(super) fn optional_callback<'a>(
    cx: &mut JsScope<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, Option<JsLocal<'a, Callable>>> {
    match callback.is_undefined() {
        true => Ok(None),
        false => cx.validate_function(callback, &"callback").map(Some),
    }
}

/// `None` for `undefined`.
pub(super) fn optional_object<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
) -> Result<'a, Option<JsLocal<'a, JSObject>>> {
    match options.is_undefined() {
        true => Ok(None),
        false => cx.validate_object(options, &"options").map(Some),
    }
}

/// `options?.[key]`
pub(super) fn member<'a>(
    cx: &mut JsScope<'a>,
    options: Option<JsLocal<'a, JSObject>>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    match options {
        Some(options) => Ok(options.get_named(cx, key)?),
        None => Ok(JsLocal::UNDEFINED),
    }
}

/// One that `Buffer.isEncoding()` takes.
#[inline]
pub(super) fn encoding_named<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
) -> Result<'a, Option<Encoding>> {
    name.look_up(heap, |name| match Encoding::from(name)? {
        Encoding::Buffer => None,
        Encoding::Utf16le if name.eq_ignore_ascii_case(b"utf16-le") => None,
        encoding => Some(encoding),
    })
}

const UNKNOWN_ENCODING: &str = "Unknown encoding: ";

/// As `buffer.toString()` takes it, if it is not about the buffer itself.
pub(super) fn output_encoding<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
) -> Result<'a, Encoding> {
    if !value.to_boolean() {
        return Ok(Encoding::Buffer);
    }
    let name = value.to_string(cx)?;
    match encoding_named(&cx.heap, name)? {
        Some(encoding) => Ok(encoding),
        None if name.view(&cx.heap)?.eq_ascii(b"buffer") => Ok(Encoding::Buffer),
        None => Err(cx.error_ending_in(ErrorCode::UNKNOWN_ENCODING, UNKNOWN_ENCODING, value)),
    }
}

/// As `Buffer.from()` takes it, or `"buffer"`.
#[inline(never)]
fn input_encoding<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, Encoding> {
    match encoding_named(heap, name)? {
        Some(encoding) => Ok(encoding),
        None if name.is_empty() || name.view(heap)?.eq_ascii(b"buffer") => Ok(Encoding::Utf8),
        None => Err(error_naming(
            heap,
            ErrorCode::UNKNOWN_ENCODING,
            UNKNOWN_ENCODING,
            name,
            "",
        )),
    }
}

pub(super) fn encode<'a>(
    heap: &JsHeap<'a>,
    bytes: &[u8],
    encoding: Encoding,
) -> Result<'a, JsLocal<'a>> {
    const SHORT: usize = EVP_MAX_MD_SIZE as usize;
    let text = match encoding {
        Encoding::Buffer => return Ok(heap.create_buffer_for_secret(bytes)?.as_value()),
        Encoding::Hex if bytes.len() <= SHORT => {
            // Whole vectors take less time than a few bytes.
            let (mut padded, mut hex) = ([0; SHORT], [0; 2 * SHORT]);
            padded[..bytes.len()].copy_from_slice(bytes);
            strings::encode_bytes_to_hex(&mut hex, &padded);
            heap.create_latin1_string(&hex[..2 * bytes.len()])
        }
        Encoding::Base64 | Encoding::Base64url if bytes.len() <= SHORT => {
            let alphabet = match encoding {
                Encoding::Base64url => Alphabet::UrlSafe,
                _ => Alphabet::Standard,
            };
            let len = simdutf::base64::encode_len(bytes.len(), alphabet);
            heap.try_create_latin1_string_with(len, |to| {
                simdutf::base64::encode(bytes, to, alphabet);
            })?
        }
        Encoding::Latin1 if bytes.len() <= SHORT => heap.create_latin1_string(bytes),
        _ => heap.create_string(to_bun_string(bytes, encoding))?,
    };
    Ok(text.as_value())
}

#[inline]
pub(super) fn as_buffer(value: JsLocal<'_>) -> Option<JsLocal<'_, BufferSource>> {
    (value.downcast::<JSArrayBufferView>().map(JsLocal::upcast))
        .or_else(|| value.downcast::<JSArrayBuffer>().map(JsLocal::upcast))
}

/// An argument that stands for bytes. JavaScript can detach or resize a buffer, so they are read when it has run.
#[derive(Clone, Copy)]
pub(super) struct Input<'a> {
    /// A buffer or a string. Two scalars are passed in registers, and an enum is not.
    value: JsLocal<'a>,
    encoding: Encoding,
}

enum Source<'a> {
    Buffer(JsLocal<'a, BufferSource>),
    Text(Text<'a>),
}

impl<'a> From<JsLocal<'a, BufferSource>> for Input<'a> {
    #[inline]
    fn from(buffer: JsLocal<'a, BufferSource>) -> Self {
        let (value, encoding) = (buffer.as_value(), Encoding::Buffer);
        Self { value, encoding }
    }
}

impl<'a> Input<'a> {
    #[inline]
    pub(super) fn text(text: Text<'a>, encoding: Encoding) -> Self {
        let value = text.as_value();
        Self { value, encoding }
    }

    #[inline]
    fn source(self) -> Source<'a> {
        match as_buffer(self.value) {
            Some(buffer) => Source::Buffer(buffer),
            None => Source::Text(self.value.as_string().unwrap()),
        }
    }

    #[inline]
    pub(super) fn of(
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Option<Self>> {
        Ok(match (value.as_string(), encoding.as_string()) {
            (Some(text), Some(name)) => Some(Self::text(text, input_encoding(heap, name)?)),
            (Some(text), None) => Some(Self::text(text, Encoding::Utf8)),
            (None, _) => as_buffer(value).map(Self::from),
        })
    }

    /// `getArrayBufferOrView()`
    #[inline]
    pub(super) fn new(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Self::of(&cx.heap, value, encoding)?
            .ok_or_else(|| cx.invalid_arg_type(name, STRING_OR_BUFFER, value))
    }

    /// As [`new`](Self::new), for a function that does not take a detached buffer for an empty one.
    #[inline]
    pub(super) fn attached(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        name: &dyn Display,
        encoding: JsLocal<'a>,
    ) -> Result<'a, Self> {
        Self::new(cx, value, name, encoding)?.unless_detached(&cx.heap)
    }

    #[inline]
    pub(super) fn is_detached(self) -> bool {
        as_buffer(self.value).is_some_and(JsLocal::<BufferSource>::is_detached)
    }

    #[inline]
    pub(super) fn unless_detached(self, heap: &JsHeap<'a>) -> Result<'a, Self> {
        match self.is_detached() {
            true => Err(detached(heap)),
            false => Ok(self),
        }
    }

    /// What an `update()` method takes. An encoding that is not known is UTF-8.
    #[inline]
    pub(super) fn chunk(
        cx: &mut JsScope<'a>,
        data: JsLocal<'a>,
        encoding: JsLocal<'a>,
        is_from_stream: bool,
    ) -> Result<'a, Self> {
        if let Some(view) = data.downcast::<JSArrayBufferView>() {
            return Ok(view.upcast::<BufferSource>().into());
        }
        match (data.as_string(), encoding.as_string()) {
            (Some(text), None) => Ok(Self::text(text, Encoding::Utf8)),
            (Some(text), Some(name)) => {
                let encoding = encoding_of_chunk(cx, text, name, is_from_stream)?;
                Ok(Self::text(text, encoding))
            }
            (None, _) => Err(cx.invalid_arg_type(&"data", STRING_OR_VIEW, data)),
        }
    }

    #[inline]
    pub(super) fn read<'h>(self, heap: &'h JsHeap<'a>) -> Result<'a, Bytes<'h, 'a>> {
        match self.source() {
            Source::Buffer(buffer) => Ok(Bytes::Buffer(buffer.borrow_bytes(heap))),
            Source::Text(text) => Ok(Bytes::of_text(text.view(heap)?, self.encoding)?),
        }
    }

    /// As [`read`](Self::read), with [`Bytes::of_text_within_string_limit`].
    pub(super) fn read_within_string_limit<'h>(
        self,
        heap: &'h JsHeap<'a>,
    ) -> Result<'a, Bytes<'h, 'a>> {
        match self.source() {
            Source::Buffer(buffer) => Ok(Bytes::Buffer(buffer.borrow_bytes(heap))),
            Source::Text(text) => Ok(Bytes::of_text_within_string_limit(text.view(heap)?)?),
        }
    }

    /// As [`read`](Self::read), for what takes the bytes and is done with them.
    #[inline]
    pub(super) fn with<R>(
        self,
        heap: &JsHeap<'a>,
        take: impl FnOnce(RacyBytes<'_>) -> R,
    ) -> Result<'a, R> {
        let (borrowed, read);
        let bytes = match self.source() {
            Source::Buffer(buffer) => {
                borrowed = buffer.borrow_bytes(heap);
                borrowed.racy()
            }
            Source::Text(text) => match latin1_to_be_utf8(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii.into(),
                _ => {
                    read = self.read(heap)?;
                    read.racy()
                }
            },
        };
        let result = take(bytes);
        self.value.keep_alive();
        Ok(result)
    }

    pub(super) fn copy(self, heap: &JsHeap<'a>, name: &str) -> Result<'a, SensitiveBytes> {
        let copy = |bytes: RacyBytes<'_>| {
            check_size(heap, bytes.len(), name)?;
            Ok(SensitiveBytes::try_copy(bytes)?)
        };
        let text = match self.source() {
            Source::Buffer(buffer) => return buffer.with_racy_bytes(heap, copy),
            Source::Text(text) => text.view(heap)?,
        };
        let units = text.to_encoded_slice();
        if is_stored_as(units, self.encoding) {
            return copy(units.byte_slice().into());
        }
        let bytes = decode(units, self.encoding)?;
        check_size(heap, bytes.len(), name)?;
        Ok(bytes)
    }

    /// All of the bytes, in pieces. Nothing fails once `update` has been called.
    #[inline]
    pub(super) fn feed(
        self,
        heap: &JsHeap<'a>,
        mut update: impl FnMut(RacyBytes<'_>),
    ) -> Result<'a, ()> {
        let borrowed;
        let bytes = match self.source() {
            Source::Buffer(buffer) => {
                borrowed = buffer.borrow_bytes(heap);
                borrowed.racy()
            }
            Source::Text(text) => match latin1_to_be_utf8(text, self.encoding) {
                Some(ascii) if strings::is_all_ascii(ascii) => ascii.into(),
                Some(latin1) => {
                    feed_latin1_as_utf8(latin1, &mut |it| update(it.into()));
                    text.keep_alive();
                    return Ok(());
                }
                None => return feed_text(heap, text, self.encoding, &mut |it| update(it.into())),
            },
        };
        update(bytes);
        self.value.keep_alive();
        Ok(())
    }

    /// As [`feed`](Self::feed), with copies of what is in a buffer.
    pub(super) fn feed_stable(
        self,
        heap: &JsHeap<'a>,
        update: &mut dyn FnMut(&[u8]),
    ) -> Result<'a, ()> {
        match self.source() {
            Source::Buffer(buffer) => buffer.with_racy_bytes(heap, |it| feed_copies(it, update)),
            Source::Text(text) => feed_text(heap, text, self.encoding, update)?,
        }
        Ok(())
    }
}

#[inline(never)]
fn encoding_of_chunk<'a>(
    cx: &mut JsScope<'a>,
    text: Text<'a>,
    name: Text<'a>,
    is_from_stream: bool,
) -> Result<'a, Encoding> {
    let encoding = encoding_named(&cx.heap, name)?.unwrap_or(Encoding::Utf8);
    if encoding == Encoding::Hex && !is_from_stream {
        let len = text.view(&cx.heap)?.length();
        if len % 2 != 0 {
            let reason = format_args!("is invalid for data of length {len}");
            return Err(cx.invalid_arg_value_because(&"encoding", name.as_value(), &reason));
        }
    }
    Ok(encoding)
}

/// What most strings are.
#[inline]
fn latin1_to_be_utf8(text: Text<'_>, encoding: Encoding) -> Option<&[u8]> {
    (encoding == Encoding::Utf8).then_some(text.flat_latin1()?.characters())
}

fn feed_text<'a>(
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
        feed_utf16_as_utf8(units.utf16_slice(), update);
    } else if is_stored_as(units, encoding) {
        update(units.byte_slice());
    } else if encoding == Encoding::Utf8 {
        feed_latin1_as_utf8(units.slice(), update);
    } else {
        update(&decode(units, encoding)?);
    }
    text.keep_alive();
    Ok(())
}

#[inline]
fn is_stored_as(text: EncodedSlice<'_>, encoding: Encoding) -> bool {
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
    let zeroed = |len| bun_core::vec::try_zeroed(len).map(SensitiveBytes::from);
    let mut bytes;
    match encoding {
        Encoding::Utf8 => return utf8_of(text),
        Encoding::Base64 => return decode_base64(text, Alphabet::Standard),
        Encoding::Base64url => return decode_base64(text, Alphabet::UrlSafe),
        Encoding::Hex => {
            bytes = zeroed(text.len / 2)?;
            let len = match text.is_16bit() {
                true => strings::decode_hex_to_bytes_truncate(&mut bytes, text.utf16_slice()),
                false => strings::decode_hex_to_bytes_truncate(&mut bytes, text.slice()),
            };
            bytes.truncate(len);
        }
        _ if is_stored_as(text, encoding) => return SensitiveBytes::try_copy(text.byte_slice()),
        Encoding::Latin1 | Encoding::Ascii | Encoding::Buffer => {
            bytes = zeroed(text.len)?;
            strings::copy_u16_into_u8(&mut bytes, text.utf16_slice());
        }
        Encoding::Ucs2 | Encoding::Utf16le => {
            bytes = zeroed(text.len * 2)?;
            let units = bytes.as_chunks_mut().0.iter_mut().zip(text.slice());
            units.for_each(|(unit, &byte)| *unit = u16::from(byte).to_le_bytes());
        }
    }
    Ok(bytes)
}

pub(super) fn utf8_of(text: EncodedSlice<'_>) -> core::result::Result<SensitiveBytes, AllocError> {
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

const UNITS_FED_AT_ONCE: usize = 4096;

pub(super) fn feed_copies(mut bytes: RacyBytes<'_>, update: &mut dyn FnMut(&[u8])) {
    let mut room = [MaybeUninit::uninit(); 2 * UNITS_FED_AT_ONCE];
    let used = bytes.len().min(room.len());
    while !bytes.is_empty() {
        let mut piece = BorrowedBuf::from(&mut room[..]);
        bytes.append_to(piece.unfilled());
        update(piece.filled());
        bytes = bytes.split_at(piece.len()).unwrap().1;
    }
    bun_core::secure_zero_uninit(&mut room[..used]);
}

#[inline(never)]
fn feed_latin1_as_utf8(text: &[u8], update: &mut dyn FnMut(&[u8])) {
    let mut room = [MaybeUninit::uninit(); 2 * UNITS_FED_AT_ONCE];
    for piece in text.chunks(UNITS_FED_AT_ONCE) {
        let mut utf8 = BorrowedBuf::from(&mut room[..]);
        simdutf::convert::latin1::to::utf8(WithUtf8Len::latin1_worst_case(piece), utf8.unfilled());
        update(utf8.filled());
    }
}

fn feed_utf16_as_utf8(mut text: &[u16], update: &mut dyn FnMut(&[u8])) {
    let mut room = [MaybeUninit::uninit(); 3 * UNITS_FED_AT_ONCE];
    while !text.is_empty() {
        let mut units = text.len().min(UNITS_FED_AT_ONCE);
        if units < text.len() && strings::u16_is_lead(text[units - 1]) {
            units -= 1;
        }
        let (piece, rest) = text.split_at(units);
        let mut utf8 = BorrowedBuf::from(&mut room[..]);
        let piece = WithUtf8Len::utf16_worst_case(piece, utf8.capacity());
        strings::write_utf16_as_utf8(utf8.unfilled(), piece.unwrap());
        update(utf8.filled());
        text = rest;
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
    pub(super) fn of_text(
        text: JSStringView<'a>,
        encoding: Encoding,
    ) -> core::result::Result<Self, AllocError> {
        let units = text.to_encoded_slice();
        match is_stored_as(units, encoding) {
            true => Ok(Self::Text(text)),
            false => decode(units, encoding).map(Self::Owned),
        }
    }

    /// In UTF-8, unless that has more bytes than a string can have characters.
    pub(super) fn of_text_within_string_limit(
        text: JSStringView<'a>,
    ) -> core::result::Result<Self, AllocError> {
        let units = text.to_encoded_slice();
        if units.len > JSString::MAX_LENGTH / 3 && units.utf8_byte_length() > JSString::MAX_LENGTH {
            return Err(AllocError);
        }
        Self::of_text(text, Encoding::Utf8)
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

    /// For what reads a byte again and counts on what it was: a copy of what is in a buffer.
    pub(super) fn stable(&mut self) -> core::result::Result<&[u8], AllocError> {
        self.stable_within(usize::MAX)
    }

    /// The same, for what refuses more than `longest` bytes: one more is as wrong as all of them.
    pub(super) fn stable_within(
        &mut self,
        longest: usize,
    ) -> core::result::Result<&[u8], AllocError> {
        if let Self::Buffer(buffer) = self {
            let all = buffer.racy();
            let enough = all.split_at(longest.saturating_add(1));
            *self = Self::Owned(SensitiveBytes::try_copy(enough.map_or(all, |it| it.0))?);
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

/// No JavaScript runs while it is borrowed.
pub(super) struct State<T>(JsCell<T>);

impl<T> State<T> {
    #[inline]
    pub(super) fn new(state: T) -> Self {
        Self(JsCell::new(state))
    }

    #[inline]
    pub(super) fn get<'h>(&'h self, _: &'h JsHeap<'_>) -> &'h T {
        self.0.get()
    }

    #[inline]
    pub(super) fn with<R>(&self, _: &JsHeap<'_>, f: impl FnOnce(&mut T) -> R) -> R {
        self.0.with_mut(f)
    }

    #[inline]
    pub(super) fn replace(&self, state: T) -> T {
        self.0.replace(state)
    }
}

/// What an object lets go of once it has given its result.
pub(super) struct Context<T> {
    context: State<Option<T>>,
    /// For the collector's threads.
    is_held: AtomicBool,
}

impl<T> Context<T> {
    #[inline]
    pub(super) fn new(context: T) -> Self {
        Self {
            context: State::new(Some(context)),
            is_held: AtomicBool::new(true),
        }
    }

    #[inline]
    pub(super) fn is_held(&self) -> bool {
        self.is_held.load(Ordering::Relaxed)
    }

    #[inline]
    pub(super) fn get<'h>(&'h self, heap: &'h JsHeap<'_>) -> Option<&'h T> {
        self.context.get(heap).as_ref()
    }

    #[inline]
    pub(super) fn with<R>(&self, heap: &JsHeap<'_>, f: impl FnOnce(&mut T) -> R) -> Option<R> {
        self.context.with(heap, |context| context.as_mut().map(f))
    }

    #[inline]
    pub(super) fn take(&self) -> Option<T> {
        self.is_held.store(false, Ordering::Relaxed);
        self.context.replace(None)
    }
}
