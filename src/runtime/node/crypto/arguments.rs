//! What the functions of `node:crypto` make of their arguments and results.

#![forbid(unsafe_code)]

use core::fmt::Display;

use bun_base64::Alphabet;
use bun_boringssl_sys::{
    BIGNUM, ClearErrorOnReturn, EVP_CIPHER, EVP_MAX_MD_SIZE, EVP_MD, OwnedBignum, error_string,
};
use bun_core::{SensitiveBytes, strings};
use bun_crypto::{ErrorQueue, cipher, digest, ec};
use bun_jsc::bindgen::{BufferSource, Callable, Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSArray, JSBigInt, JSObject, JSString};
use bun_simdutf_sys::simdutf;

use super::byte_source::ByteSource;
use crate::node::Encoding;
use crate::webcore::encoding::to_bun_string;

pub(super) type Buffer<'a> = JsLocal<'a, BufferSource>;
pub(super) type Text<'a> = JsLocal<'a, JSString>;

pub(super) const EXPECTED_BUFFER: &str =
    "an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
pub(super) const EXPECTED_STRING_OR_BUFFER: &str =
    "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
pub(super) const EXPECTED_VIEW: &str = "an instance of Buffer, TypedArray, or DataView";
pub(super) const EXPECTED_STRING_OR_VIEW: &str =
    "of type string or an instance of Buffer, TypedArray, or DataView";

#[cold]
pub(super) fn error_with_code<'a>(heap: &JsHeap<'a>, code: ErrorCode, message: &str) -> Error<'a> {
    heap.error_with_code(code, format_args!("{message}"))
}

#[cold]
pub(super) fn operation_failed<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    error_with_code(heap, ErrorCode::CRYPTO_OPERATION_FAILED, message)
}

#[cold]
pub(super) fn invalid_key_length<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    error_with_code(heap, ErrorCode::CRYPTO_INVALID_KEYLEN, "Invalid key length")
}

#[cold]
pub(super) fn incompatible_option_pair<'a>(heap: &JsHeap<'a>, a: &str, b: &str) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::INCOMPATIBLE_OPTION_PAIR,
        format_args!("Option \"{a}\" cannot be used in combination with option \"{b}\""),
    )
}

#[cold]
pub(super) fn take_crypto_error_or<'a>(cx: &mut JsScope<'a>, fallback: &str) -> Error<'a> {
    cx.crypto_error(&ErrorQueue::take(), fallback)
}

/// What Node's `ThrowCryptoError` says if it has neither an error nor a message.
#[cold]
pub(super) fn no_error_string() -> String {
    bstr::BStr::new(error_string(0, &mut [0; ErrorQueue::MESSAGE_BUFFER_SIZE])).to_string()
}

#[cold]
pub(super) fn take_crypto_error<'a>(cx: &mut JsScope<'a>) -> Error<'a> {
    take_crypto_error_or(cx, &no_error_string())
}

#[cold]
pub(super) fn crypto_error_or_operation_failed<'a>(
    cx: &mut JsScope<'a>,
    queue: &ErrorQueue,
    message: &str,
) -> Error<'a> {
    if queue.is_empty() {
        return operation_failed(&cx.heap, message);
    }
    cx.crypto_error(queue, message)
}

#[cold]
fn too_large_error<'a>(heap: &JsHeap<'a>, name: &str, adjective: &str) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::OUT_OF_RANGE,
        format_args!("{name} is too {adjective}"),
    )
}

/// Lengths are an `int` to much of BoringSSL. Node has three words for the same error.
#[inline]
fn check_size_int32<'a>(
    heap: &JsHeap<'a>,
    len: usize,
    name: &str,
    adjective: &str,
) -> Result<'a, ()> {
    if i32::try_from(len).is_ok() {
        return Ok(());
    }
    Err(too_large_error(heap, name, adjective))
}

#[inline]
pub(super) fn check_not_too_big<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    check_size_int32(heap, len, name, "big")
}

#[inline]
pub(super) fn check_not_too_long<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    check_size_int32(heap, len, name, "long")
}

#[inline]
pub(super) fn check_not_too_large<'a>(heap: &JsHeap<'a>, len: usize, name: &str) -> Result<'a, ()> {
    check_size_int32(heap, len, name, "large")
}

pub(super) fn create_name_list<'a>(
    heap: &JsHeap<'a>,
    ascii_names: impl IntoIterator<Item = impl AsRef<[u8]>>,
) -> Result<'a, JsLocal<'a, JSArray>> {
    heap.create_array(ascii_names, |heap, name| {
        Ok(heap.create_latin1_string(name.as_ref()).as_value())
    })
}

/// What goes with the keyword that `value` is.
pub(super) fn lookup_keyword<'a, T: Copy>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    keywords: &[(&str, T)],
) -> Result<'a, Option<T>> {
    let Some(text) = value.as_string() else {
        return Ok(None);
    };
    text.lookup(heap, |text| {
        let found = keywords.iter().find(|it| it.0.as_bytes() == text);
        found.map(|it| it.1)
    })
}

pub(super) fn is_keyword<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    word: &str,
) -> Result<'a, bool> {
    Ok(lookup_keyword(heap, value, &[(word, ())])?.is_some())
}

#[cold]
fn invalid_keyword<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &dyn Display,
    words: &mut dyn Iterator<Item = &str>,
) -> Error<'a> {
    let quoted: Vec<_> = words.map(|it| format!("'{it}'")).collect();
    let reason = format_args!("must be one of: {}", quoted.join(", "));
    cx.invalid_arg_value_with_reason(name, value, &reason)
}

/// `None` for `undefined`.
#[inline]
pub(super) fn validate_optional_one_of<'a, T: Copy>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &dyn Display,
    keywords: &[(&str, T)],
) -> Result<'a, Option<T>> {
    if value.is_undefined() {
        return Ok(None);
    }
    let found = lookup_keyword(&cx.heap, value, keywords)?;
    let mut words = keywords.iter().map(|it| it.0);
    (found.map(Some)).ok_or_else(|| invalid_keyword(cx, value, name, &mut words))
}

pub(super) fn digest_by_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, &'static EVP_MD> {
    name.lookup(heap, digest::by_name)?.ok_or_else(|| {
        let code = ErrorCode::CRYPTO_INVALID_DIGEST;
        heap.error_with_name(code, "Invalid digest: ", name, "")
    })
}

#[inline]
pub(super) fn cipher_by_name<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
) -> Result<'a, &'static EVP_CIPHER> {
    name.lookup(heap, cipher::by_name)?
        .ok_or_else(|| error_with_code(heap, ErrorCode::CRYPTO_UNKNOWN_CIPHER, "Unknown cipher"))
}

#[cold]
fn invalid_curve<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = "Invalid EC curve name";
    error_with_code(heap, ErrorCode::CRYPTO_INVALID_CURVE, message)
}

pub(super) fn curve_by_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, i32> {
    (name.lookup(heap, ec::nid_by_name)?).ok_or_else(|| invalid_curve(heap))
}

pub(super) fn curve_by_short_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, i32> {
    (name.lookup(heap, ec::nid_by_short_name)?).ok_or_else(|| invalid_curve(heap))
}

/// `options && options[key]`
fn get_option_loose<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    if !options.to_boolean() {
        return Ok(JsLocal::UNDEFINED);
    }
    Ok(options.to_object(&cx.heap)?.get_named(cx, key)?)
}

/// `undefined` or a string.
#[inline]
pub(super) fn get_string_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    if options.is_undefined() {
        return Ok(options);
    }
    get_string_option_slow(cx, options, key)
}

fn get_string_option_slow<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    let value = get_option_loose(cx, options, key)?;
    if value.is_undefined_or_null() {
        return Ok(JsLocal::UNDEFINED);
    }
    cx.validate_string(value, &format_args!("options.{key}"))?;
    Ok(value)
}

#[inline]
pub(super) fn get_uint_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<u32>> {
    if options.is_undefined() {
        return Ok(None);
    }
    get_uint_option_slow(cx, options, key)
}

fn get_uint_option_slow<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<u32>> {
    let value = get_option_loose(cx, options, key)?;
    if value.is_undefined_or_null() {
        return Ok(None);
    }
    match value.to_js().get_number() {
        Some(number) if f64::from(number as u32) == number => Ok(Some(number as u32)),
        _ => Err(cx.invalid_arg_value(&format_args!("options.{key}"), value)),
    }
}

pub(super) fn get_int_option<'a>(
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
pub(super) fn validate_optional_callback<'a>(
    cx: &mut JsScope<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, Option<JsLocal<'a, Callable>>> {
    if callback.is_undefined() {
        return Ok(None);
    }
    cx.validate_function(callback, &"callback").map(Some)
}

/// `None` for `undefined`.
pub(super) fn validate_optional_object<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
) -> Result<'a, Option<JsLocal<'a, JSObject>>> {
    if options.is_undefined() {
        return Ok(None);
    }
    cx.validate_object(options, &"options").map(Some)
}

/// `None` for `undefined`.
pub(super) fn validate_optional_string<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &str,
) -> Result<'a, Option<Text<'a>>> {
    if value.is_undefined() {
        return Ok(None);
    }
    cx.validate_string(value, &name).map(Some)
}

/// `options?.[key]`
pub(super) fn get_option<'a>(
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
pub(super) fn encoding_by_name<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
) -> Result<'a, Option<Encoding>> {
    name.lookup(heap, |name| match Encoding::from(name)? {
        Encoding::Buffer => None,
        // Only Bun has this spelling.
        Encoding::Utf16le if name.eq_ignore_ascii_case(b"utf16-le") => None,
        encoding => Some(encoding),
    })
}

const UNKNOWN_ENCODING: &str = "Unknown encoding: ";

/// As `buffer.toString()` takes it. What is falsy, and `"buffer"`, ask for the buffer itself.
fn parse_output_encoding<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Encoding> {
    if !value.to_boolean() {
        return Ok(Encoding::Buffer);
    }
    let name = value.to_string(cx)?;
    match encoding_by_name(&cx.heap, name)? {
        Some(encoding) => Ok(encoding),
        None if name.view(&cx.heap)?.eq_ascii(b"buffer") => Ok(Encoding::Buffer),
        None => Err(cx.error_with_value(ErrorCode::UNKNOWN_ENCODING, UNKNOWN_ENCODING, value)),
    }
}

/// As `Buffer.from()` takes it, or `"buffer"`.
#[inline(never)]
pub(super) fn parse_input_encoding<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, Encoding> {
    match encoding_by_name(heap, name)? {
        Some(encoding) => Ok(encoding),
        None if name.is_empty() || name.view(heap)?.eq_ascii(b"buffer") => Ok(Encoding::Utf8),
        None => Err(heap.error_with_name(ErrorCode::UNKNOWN_ENCODING, UNKNOWN_ENCODING, name, "")),
    }
}

pub(super) fn encode<'a>(
    heap: &JsHeap<'a>,
    bytes: &[u8],
    encoding: Encoding,
) -> Result<'a, JsLocal<'a>> {
    const FAST_PATH_MAX_LENGTH: usize = EVP_MAX_MD_SIZE as usize;
    let text = match encoding {
        Encoding::Buffer => return Ok(heap.create_sensitive_buffer(bytes)?.as_value()),
        Encoding::Hex if bytes.len() <= FAST_PATH_MAX_LENGTH => {
            // Padded to the 64 bytes from which `encode_bytes_to_hex` uses SIMD.
            let (mut padded, mut hex) = ([0; FAST_PATH_MAX_LENGTH], [0; 2 * FAST_PATH_MAX_LENGTH]);
            padded[..bytes.len()].copy_from_slice(bytes);
            strings::encode_bytes_to_hex(&mut hex, &padded);
            heap.create_latin1_string(&hex[..2 * bytes.len()])
        }
        Encoding::Base64 | Encoding::Base64url if bytes.len() <= FAST_PATH_MAX_LENGTH => {
            let alphabet = match encoding {
                Encoding::Base64url => Alphabet::UrlSafe,
                _ => Alphabet::Standard,
            };
            let len = simdutf::base64::encode_len(bytes.len(), alphabet);
            heap.try_create_latin1_string_with(len, |to| {
                simdutf::base64::encode(bytes, to, alphabet);
            })?
        }
        Encoding::Latin1 if bytes.len() <= FAST_PATH_MAX_LENGTH => heap.create_latin1_string(bytes),
        _ => heap.create_string(to_bun_string(bytes, encoding))?,
    };
    Ok(text.as_value())
}

pub(super) fn encode_as<'a>(
    cx: &mut JsScope<'a>,
    bytes: &[u8],
    encoding: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let encoding = parse_output_encoding(cx, encoding)?;
    encode(&cx.heap, bytes, encoding)
}

/// `None` if BoringSSL refuses that many bytes.
pub(super) fn read_bignum<'a>(
    heap: &JsHeap<'a>,
    source: ByteSource<'a>,
    name: &str,
) -> Result<'a, Option<OwnedBignum>> {
    source.with_racy_bytes(heap, |bytes| {
        check_not_too_big(heap, bytes.len(), name)?;
        let _clear = ClearErrorOnReturn::enter();
        Ok(OwnedBignum::from_be_bytes(bytes))
    })?
}

/// Of a BigInt or a buffer. `None` if BoringSSL refuses that many bytes, which the error queue says.
pub(super) fn bignum_from_js<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &str,
) -> Result<'a, Option<OwnedBignum>> {
    if let Some(buffer) = value.as_buffer_source() {
        return Ok(buffer.with_racy_bytes(&cx.heap, OwnedBignum::from_be_bytes));
    }
    let Some(big_int) = value.downcast::<JSBigInt>() else {
        let expected =
            "of type bigint or an instance of ArrayBuffer, TypedArray, Buffer, or DataView";
        return Err(cx.invalid_arg_type(&name, expected, value));
    };
    if big_int.is_negative() {
        return Err(cx.out_of_range(&name, &">= 0", value));
    }
    let len = big_int.digits().len() * size_of::<u64>();
    let mut bytes = SensitiveBytes::try_with_capacity(len)?;
    bytes.append_with(len, |mut to| {
        big_int.digits().for_each(|it| to.append(&it.to_le_bytes()));
    });
    bytes.reverse();
    Ok(OwnedBignum::from_be_bytes(bytes[..].into()))
}

pub(super) fn bignum_to_big_int<'a>(heap: &JsHeap<'a>, number: &BIGNUM) -> Option<JsLocal<'a>> {
    let len = number.num_bytes().next_multiple_of(size_of::<u64>());
    let mut digits = number.to_be_bytes_padded(len)?;
    digits.reverse();
    let is_negative = false;
    (heap.try_create_big_int(is_negative, digits[..].into())).map(JsLocal::as_value)
}
