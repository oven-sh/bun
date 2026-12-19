//! Arguments that are keys: `prepareSecretKey()` and `prepareAsymmetricKey()` of Node's lib/internal/crypto/keys.js.

#![forbid(unsafe_code)]

use bun_boringssl_sys::OwnedEvpPkey;
use bun_core::{RacyBytes, SensitiveBytes};
use bun_crypto::key::{self, KeyInputFormat, KeyObjectData, KeyType, ParseKeyError, SecretKey};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::webcore::{CryptoDeprecation, CryptoKey, GlobalScope};
use bun_jsc::{BuiltinName, ErrorCode};
use bun_ptr::RefPtr;

use super::byte_source::{ByteSource, StringOrBufferSource};
use super::key_encoding::{KeyFormatName, parse_input_key_encoding};
use super::key_import::{import_jwk, import_raw};
use super::key_object::KeyObject;
use super::util::{
    EXPECTED_BUFFER_SOURCE, EXPECTED_STRING_OR_BUFFER_SOURCE, Text, check_size_int32,
};

pub(super) const KEY_TOO_BIG: &str = "key is too big";
pub(super) const KEY_DATA_TOO_BIG: &str = "keyData is too big";
const EXPECTED_STRING_BUFFER_SOURCE_OR_KEY: &str = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey";

#[cold]
pub(super) fn invalid_key_object_type<'a>(
    heap: &JsHeap<'a>,
    key_type: KeyType,
    expected: &str,
) -> Error<'a> {
    let key_type = key_type.name();
    let message = format_args!("Invalid key object type {key_type}, expected {expected}.");
    heap.error_with_code(ErrorCode::CRYPTO_INVALID_KEY_OBJECT_TYPE, message)
}

fn data_of_key_object_or_crypto_key<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
) -> Result<'a, Option<KeyObjectData>> {
    if let Some(key_object) = value.as_class_ref::<KeyObject>() {
        return Ok(Some(key_object.data().clone()));
    }
    let Some(crypto_key) = value.as_class_ref::<CryptoKey>() else {
        return Ok(None);
    };
    GlobalScope::emit_crypto_deprecation_warning(cx, CryptoDeprecation::CryptoKeyInNodeCrypto)?;
    Ok(Some(crypto_key.handle().clone()))
}

pub(super) enum PreparedSecretKey<'a> {
    Key(RefPtr<SecretKey>),
    StringOrBuffer(StringOrBufferSource<'a>),
}

impl<'a> PreparedSecretKey<'a> {
    pub(super) fn from_key_object_data(heap: &JsHeap<'a>, data: KeyObjectData) -> Result<'a, Self> {
        match data {
            KeyObjectData::Secret(secret) => Ok(Self::Key(secret)),
            data => Err(invalid_key_object_type(heap, data.key_type(), "secret")),
        }
    }

    /// `prepareSecretKey()`
    #[inline]
    pub(super) fn from_js(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        encoding_name: Option<Text<'a>>,
    ) -> Result<'a, Self> {
        match StringOrBufferSource::from_js(&cx.heap, value, encoding_name)? {
            Some(input) => Ok(Self::StringOrBuffer(input)),
            None => Self::from_key_object_or_crypto_key(cx, value),
        }
    }

    fn from_key_object_or_crypto_key(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Self> {
        match data_of_key_object_or_crypto_key(cx, value)? {
            Some(data) => Self::from_key_object_data(&cx.heap, data),
            None => Err(cx.invalid_arg_type(&"key", EXPECTED_STRING_BUFFER_SOURCE_OR_KEY, value)),
        }
    }

    pub(super) fn to_byte_source<'h>(
        &'h self,
        heap: &'h JsHeap<'a>,
    ) -> Result<'a, ByteSource<'h, 'a>> {
        let bytes = match self {
            Self::Key(secret) => ByteSource::Slice(secret),
            Self::StringOrBuffer(input) => input.to_byte_source(heap)?,
        };
        check_size_int32(heap, bytes.len(), KEY_TOO_BIG)?;
        Ok(bytes)
    }

    #[inline]
    pub(super) fn with_racy_bytes<R>(
        &self,
        heap: &JsHeap<'a>,
        f: impl FnOnce(RacyBytes<'_>) -> Result<'a, R>,
    ) -> Result<'a, R> {
        let f = |key: RacyBytes<'_>| {
            check_size_int32(heap, key.len(), KEY_TOO_BIG)?;
            f(key)
        };
        match self {
            Self::Key(secret) => f(secret[..].into()),
            Self::StringOrBuffer(input) => input.with_racy_bytes(heap, f)?,
        }
    }

    pub(super) fn into_secret_key(self, heap: &JsHeap<'a>) -> Result<'a, RefPtr<SecretKey>> {
        match self {
            Self::Key(secret) => Ok(secret),
            Self::StringOrBuffer(input) => Ok(SecretKey::new(
                input.check_size_int32_and_copy(heap, KEY_TOO_BIG)?,
            )),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) enum KeyInputContext {
    ConsumePublic,
    ConsumePrivate,
    CreatePublic,
    CreatePrivate,
}

impl KeyInputContext {
    pub(super) fn is_private_key_input(self) -> bool {
        matches!(self, Self::ConsumePrivate | Self::CreatePrivate)
    }

    fn expected_arg_types(self) -> &'static str {
        match self {
            Self::CreatePrivate => EXPECTED_STRING_OR_BUFFER_SOURCE,
            _ => EXPECTED_STRING_BUFFER_SOURCE_OR_KEY,
        }
    }
}

/// `data` is that of `value`.
fn validate_asymmetric_key_type<'a>(
    cx: &mut JsScope<'a>,
    data: KeyObjectData,
    value: JsLocal<'a>,
    context: KeyInputContext,
) -> Result<'a, OwnedEvpPkey> {
    match (data, context) {
        (_, KeyInputContext::CreatePrivate) => {
            Err(cx.invalid_arg_type(&"key", EXPECTED_STRING_OR_BUFFER_SOURCE, value))
        }
        (KeyObjectData::Private(key), _)
        | (KeyObjectData::Public(key), KeyInputContext::ConsumePublic) => Ok(key),
        (data, KeyInputContext::ConsumePublic) => Err(invalid_key_object_type(
            &cx.heap,
            data.key_type(),
            "private or public",
        )),
        (data, _) => Err(invalid_key_object_type(
            &cx.heap,
            data.key_type(),
            "private",
        )),
    }
}

pub(super) enum PreparedAsymmetricKey<'a> {
    Key(OwnedEvpPkey),
    Encoded {
        data: StringOrBufferSource<'a>,
        format: KeyInputFormat,
        passphrase: Option<SensitiveBytes>,
        context: KeyInputContext,
    },
}

impl<'a> PreparedAsymmetricKey<'a> {
    /// `prepareAsymmetricKey()`
    pub(super) fn from_js(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        context: KeyInputContext,
        name: &str,
    ) -> Result<'a, Self> {
        if let Some(key_data) = data_of_key_object_or_crypto_key(cx, value)? {
            return validate_asymmetric_key_type(cx, key_data, value, context).map(Self::Key);
        }
        if let Some(data) = StringOrBufferSource::from_js(&cx.heap, value, None)? {
            return Ok(Self::Encoded {
                data,
                format: KeyInputFormat::Pem,
                passphrase: None,
                context,
            });
        }
        let Some(options) = value.as_non_callable_object() else {
            return Err(cx.invalid_arg_type(&name, context.expected_arg_types(), value));
        };
        let data = options.get_named(cx, "key")?;
        let encoding = options.get(cx, BuiltinName::encoding)?.as_string();
        let format = options.get_named(cx, "format")?;
        if let Some(key_data) = data_of_key_object_or_crypto_key(cx, data)? {
            return validate_asymmetric_key_type(cx, key_data, data, context).map(Self::Key);
        }
        let data_name = format_args!("{name}.key");
        match KeyFormatName::from_js(&cx.heap, format)? {
            Some(KeyFormatName::Jwk) => {
                let jwk = cx.validate_object(data, &data_name)?;
                import_jwk(cx, jwk, context).map(Self::Key)
            }
            Some(KeyFormatName::RawPublic) if context.is_private_key_input() => {
                Err(cx.invalid_arg_value(&format_args!("{name}.format"), format))
            }
            Some(
                raw @ (KeyFormatName::RawPublic
                | KeyFormatName::RawPrivate
                | KeyFormatName::RawSeed),
            ) => {
                let Some(data) = data.as_buffer_source() else {
                    return Err(cx.invalid_arg_type(&data_name, EXPECTED_BUFFER_SOURCE, data));
                };
                import_raw(cx, options, data.into(), raw, name).map(Self::Key)
            }
            Some(KeyFormatName::Pem | KeyFormatName::Der) | None => {
                let Some(data) = StringOrBufferSource::from_js(&cx.heap, data, encoding)? else {
                    return Err(cx.invalid_arg_type(
                        &data_name,
                        context.expected_arg_types(),
                        data,
                    ));
                };
                let key_type = context.is_private_key_input().then_some(KeyType::Private);
                let (format, passphrase) = parse_input_key_encoding(cx, value, key_type, name)?;
                Ok(Self::Encoded {
                    data,
                    format,
                    passphrase,
                    context,
                })
            }
        }
    }

    pub(super) fn into_asymmetric_key(self, cx: &mut JsScope<'a>) -> Result<'a, OwnedEvpPkey> {
        let (data, format, passphrase, context) = match self {
            Self::Key(key) => return Ok(key),
            Self::Encoded {
                data,
                format,
                passphrase,
                context,
            } => (data, format, passphrase, context),
        };
        let parse = if context.is_private_key_input() {
            key::parse_private
        } else {
            key::parse_public_or_private
        };
        let parsed = {
            let data = data.to_byte_source(&cx.heap)?;
            check_size_int32(&cx.heap, data.len(), KEY_DATA_TOO_BIG)?;
            parse(data.as_slice(), format, passphrase.as_deref())
        };
        parsed.map_err(|error| match error {
            ParseKeyError::NeedsPassphrase => {
                (cx.heap).error_with_code(ErrorCode::MISSING_PASSPHRASE, format_args!("{error}"))
            }
            ParseKeyError::Openssl(error) => cx.openssl_error(&error),
        })
    }
}

pub(super) fn parse_asymmetric_key<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    context: KeyInputContext,
    name: &str,
) -> Result<'a, OwnedEvpPkey> {
    PreparedAsymmetricKey::from_js(cx, value, context, name)?.into_asymmetric_key(cx)
}
