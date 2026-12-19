//! Errors and option parsing shared by `node:crypto`.

#![forbid(unsafe_code)]

use core::ffi::c_int;
use core::fmt::Display;

use bun_boringssl_sys::{BIGNUM, EVP_CIPHER, EVP_MD, PointConversionForm};
use bun_crypto::{CryptoErrorStore, cipher, digest, ec};
use bun_jsc::bindgen::{Callable, Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{ErrorCode, JSObject, JSString};

pub(super) type Text<'a> = JsLocal<'a, JSString>;

pub(super) const EXPECTED_BUFFER_SOURCE: &str =
    "an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
pub(super) const EXPECTED_STRING_OR_BUFFER_SOURCE: &str =
    "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
pub(super) const EXPECTED_ARRAY_BUFFER_VIEW: &str =
    "an instance of Buffer, TypedArray, or DataView";
pub(super) const EXPECTED_STRING_OR_ARRAY_BUFFER_VIEW: &str =
    "of type string or an instance of Buffer, TypedArray, or DataView";

#[cold]
pub(super) fn operation_failed<'a>(heap: &JsHeap<'a>, message: &str) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::CRYPTO_OPERATION_FAILED,
        format_args!("{message}"),
    )
}

#[cold]
pub(super) fn invalid_key_length<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::CRYPTO_INVALID_KEYLEN,
        format_args!("Invalid key length"),
    )
}

#[cold]
pub(super) fn incompatible_option_pair<'a>(heap: &JsHeap<'a>, a: &str, b: &str) -> Error<'a> {
    heap.error_with_code(
        ErrorCode::INCOMPATIBLE_OPTION_PAIR,
        format_args!("Option \"{a}\" cannot be used in combination with option \"{b}\""),
    )
}

#[cold]
pub(super) fn take_crypto_error_or<'a>(cx: &mut JsScope<'a>, default_message: &str) -> Error<'a> {
    cx.crypto_error(&CryptoErrorStore::capture(), default_message)
}

#[cold]
pub(super) fn take_crypto_error<'a>(cx: &mut JsScope<'a>) -> Error<'a> {
    take_crypto_error_or(cx, &CryptoErrorStore::empty_queue_message())
}

#[cold]
pub(super) fn crypto_error_or_operation_failed<'a>(
    cx: &mut JsScope<'a>,
    errors: &CryptoErrorStore,
    message: &str,
) -> Error<'a> {
    if errors.is_empty() {
        return operation_failed(&cx.heap, message);
    }
    cx.crypto_error(errors, message)
}

/// Much of BoringSSL takes lengths as `int`. Node says "big", "long" or "large", depending on the function.
#[inline]
pub(super) fn check_size_int32<'a>(heap: &JsHeap<'a>, len: usize, message: &str) -> Result<'a, ()> {
    if i32::try_from(len).is_ok() {
        return Ok(());
    }
    Err(heap.error_with_code(ErrorCode::OUT_OF_RANGE, format_args!("{message}")))
}

pub(super) const POINT_FORMS: [(&str, PointConversionForm); 3] = [
    ("compressed", PointConversionForm::Compressed),
    ("uncompressed", PointConversionForm::Uncompressed),
    ("hybrid", PointConversionForm::Hybrid),
];

/// `None` for anything but one of the strings.
pub(super) fn find_one_of<'a, T: Copy>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    one_of: &[(&str, T)],
) -> Result<'a, Option<T>> {
    let Some(text) = value.as_string() else {
        return Ok(None);
    };
    text.with_first_characters(heap, |text| {
        let found = one_of.iter().find(|it| it.0.as_bytes() == text);
        found.map(|it| it.1)
    })
}

#[cold]
pub(super) fn not_one_of<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    name: &dyn Display,
    one_of: &[&str],
) -> Error<'a> {
    let quoted: Vec<_> = one_of.iter().map(|it| format!("'{it}'")).collect();
    let reason = format_args!("must be one of: {}", quoted.join(", "));
    cx.invalid_arg_value_with_reason(name, value, &reason)
}

pub(super) fn digest_by_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, &'static EVP_MD> {
    name.with_first_characters(heap, digest::by_name)?
        .ok_or_else(|| {
            let code = ErrorCode::CRYPTO_INVALID_DIGEST;
            heap.error_with_code_around(code, "Invalid digest: ", name, "")
        })
}

#[inline]
pub(super) fn cipher_by_name<'a>(
    heap: &JsHeap<'a>,
    name: Text<'a>,
) -> Result<'a, &'static EVP_CIPHER> {
    name.with_first_characters(heap, cipher::by_name)?
        .ok_or_else(|| {
            heap.error_with_code(
                ErrorCode::CRYPTO_UNKNOWN_CIPHER,
                format_args!("Unknown cipher"),
            )
        })
}

#[cold]
pub(super) fn invalid_curve<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("Invalid EC curve name");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_CURVE, message)
}

pub(super) fn curve_nid_by_name<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, c_int> {
    (name.with_first_characters(heap, ec::curve_nid_from_name)?).ok_or_else(|| invalid_curve(heap))
}

/// `options && options[key]`
pub(super) fn get_named_if_truthy<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    if !options.to_boolean() {
        return Ok(JsLocal::UNDEFINED);
    }
    Ok(options.to_object(&cx.heap)?.get_named(cx, key)?)
}

#[inline]
pub(super) fn get_string_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<Text<'a>>> {
    if options.is_undefined() {
        return Ok(None);
    }
    get_string_option_slow(cx, options, key)
}

fn get_string_option_slow<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key: &'static str,
) -> Result<'a, Option<Text<'a>>> {
    let value = get_named_if_truthy(cx, options, key)?;
    if value.is_undefined_or_null() {
        return Ok(None);
    }
    cx.validate_string(value, &format_args!("options.{key}"))
        .map(Some)
}

/// `f(a, callback)` is `f(a, undefined, callback)`.
pub(super) fn normalize_options_and_callback<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    callback: JsLocal<'a>,
) -> Result<'a, (JsLocal<'a>, JsLocal<'a, Callable>)> {
    match options.as_callable() {
        Some(callback) => Ok((JsLocal::UNDEFINED, callback)),
        None => Ok((options, cx.validate_function(callback, &"callback")?)),
    }
}

/// `options?.[key]`
pub(super) fn get_named_or_undefined<'a>(
    cx: &mut JsScope<'a>,
    options: Option<JsLocal<'a, JSObject>>,
    key: &'static str,
) -> Result<'a, JsLocal<'a>> {
    match options {
        Some(options) => Ok(options.get_named(cx, key)?),
        None => Ok(JsLocal::UNDEFINED),
    }
}

pub(super) fn bignum_to_big_int<'a>(heap: &JsHeap<'a>, number: &BIGNUM) -> Option<JsLocal<'a>> {
    let len = number.num_bytes().next_multiple_of(size_of::<u64>());
    let digits = number.to_le_bytes_padded(len)?;
    let is_negative = false;
    (heap.try_create_big_int(is_negative, digits[..].into())).map(JsLocal::as_value)
}
