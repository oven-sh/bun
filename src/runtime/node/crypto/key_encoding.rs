//! `parseKeyEncoding()` of Node's lib/internal/crypto/keys.js.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{DerOrPem, KeyEncryption, PointConversionForm};
use bun_core::SensitiveBytes;
use bun_crypto::key::{AsymmetricKeyType, ExportRawError, KeyInputFormat, KeyType, PkEncodingType};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{BuiltinName, ErrorCode, JSObject};

use super::byte_source::StringOrBufferSource;
use super::util::{POINT_FORMS, Text, cipher_by_name, find_one_of};

const NO_ENCRYPTION: &str = "does not support encryption";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum KeyFormatName {
    Pem,
    Der,
    Jwk,
    RawPublic,
    RawPrivate,
    RawSeed,
}

impl KeyFormatName {
    pub(super) fn from_js<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, Option<Self>> {
        const FORMATS: [(&str, KeyFormatName); 6] = [
            ("pem", KeyFormatName::Pem),
            ("der", KeyFormatName::Der),
            ("jwk", KeyFormatName::Jwk),
            ("raw-public", KeyFormatName::RawPublic),
            ("raw-private", KeyFormatName::RawPrivate),
            ("raw-seed", KeyFormatName::RawSeed),
        ];
        find_one_of(heap, value, &FORMATS)
    }
}

/// Without `"hybrid"`.
pub(super) const RAW_PUBLIC_POINT_FORMS: [(&str, PointConversionForm); 2] =
    [POINT_FORMS[0], POINT_FORMS[1]];

#[derive(Clone, Copy)]
pub(super) enum KeyEncoding {
    DerOrPem(DerOrPem, PkEncodingType),
    /// Input only: the PEM label gives the type.
    UntypedPem,
    Jwk,
    RawPublic(PointConversionForm),
    RawPrivate,
    RawSeed,
}

pub(super) struct PrivateKeyEncodingConfig {
    pub(super) encoding: KeyEncoding,
    pub(super) encryption: Option<KeyEncryption>,
}

impl From<KeyEncoding> for PrivateKeyEncodingConfig {
    fn from(encoding: KeyEncoding) -> Self {
        Self {
            encoding,
            encryption: None,
        }
    }
}

#[derive(Clone, Copy)]
enum KeyEncodingContext {
    Input,
    /// `None` for a key type that BoringSSL lacks.
    Output(Option<AsymmetricKeyType>),
}

#[cold]
fn incompatible_key_options<'a>(heap: &JsHeap<'a>, encoding: &str, reason: &str) -> Error<'a> {
    let message = format_args!("The selected key encoding {encoding} {reason}.");
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

#[cold]
pub(super) fn encoding_incompatible_with_key_type<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("{}", ExportRawError::UnsupportedKeyType);
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

/// `key_type` is `None` if the key can be either.
fn parse_key_format_and_type<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    context: KeyEncodingContext,
    key_type: Option<KeyType>,
    prefix: &str,
) -> Result<'a, KeyEncoding> {
    const ENCODING_TYPES: [(&str, PkEncodingType); 4] = [
        ("pkcs1", PkEncodingType::Pkcs1),
        ("spki", PkEncodingType::Spki),
        ("pkcs8", PkEncodingType::Pkcs8),
        ("sec1", PkEncodingType::Sec1),
    ];
    let format = options.get_named(cx, "format")?;
    let r#type = options.get(cx, BuiltinName::type_)?;
    let is_input = matches!(context, KeyEncodingContext::Input);
    let is_public = key_type == Some(KeyType::Public);
    let is_private = key_type == Some(KeyType::Private);
    let key_format = match KeyFormatName::from_js(&cx.heap, format)? {
        None if format.is_undefined() && is_input => Some(KeyFormatName::Pem),
        Some(KeyFormatName::RawPublic) if is_private => None,
        Some(KeyFormatName::RawPrivate | KeyFormatName::RawSeed) if is_public => None,
        key_format => key_format,
    };
    let Some(key_format) = key_format else {
        return Err(cx.invalid_arg_value(&format_args!("{prefix}.format"), format));
    };
    let heap = &cx.heap;
    let has_type = !r#type.is_undefined();
    let encoding = match key_format {
        KeyFormatName::RawPublic if has_type => {
            find_one_of(heap, r#type, &RAW_PUBLIC_POINT_FORMS)?.map(KeyEncoding::RawPublic)
        }
        KeyFormatName::RawPublic => Some(KeyEncoding::RawPublic(PointConversionForm::Uncompressed)),
        KeyFormatName::RawPrivate => (!has_type).then_some(KeyEncoding::RawPrivate),
        KeyFormatName::RawSeed => (!has_type).then_some(KeyEncoding::RawSeed),
        KeyFormatName::Jwk if !has_type => Some(KeyEncoding::Jwk),
        KeyFormatName::Pem if !has_type && is_input => Some(KeyEncoding::UntypedPem),
        KeyFormatName::Pem | KeyFormatName::Der | KeyFormatName::Jwk => {
            let key_matches = |required| match context {
                KeyEncodingContext::Input => true,
                KeyEncodingContext::Output(actual) => actual == Some(required),
            };
            let encoding_type = match find_one_of(heap, r#type, &ENCODING_TYPES)? {
                Some(PkEncodingType::Pkcs1) if !key_matches(AsymmetricKeyType::Rsa) => {
                    return Err(incompatible_key_options(
                        heap,
                        "pkcs1",
                        "can only be used for RSA keys",
                    ));
                }
                Some(PkEncodingType::Spki) if is_private => None,
                Some(PkEncodingType::Pkcs8 | PkEncodingType::Sec1) if is_public => None,
                Some(PkEncodingType::Sec1) if !key_matches(AsymmetricKeyType::Ec) => {
                    return Err(incompatible_key_options(
                        heap,
                        "sec1",
                        "can only be used for EC keys",
                    ));
                }
                encoding_type => encoding_type,
            };
            encoding_type.map(|encoding_type| match key_format {
                KeyFormatName::Pem => KeyEncoding::DerOrPem(DerOrPem::Pem, encoding_type),
                KeyFormatName::Der => KeyEncoding::DerOrPem(DerOrPem::Der, encoding_type),
                // The type of a JWK is validated, then ignored.
                _ => KeyEncoding::Jwk,
            })
        }
    };
    encoding.ok_or_else(|| cx.invalid_arg_value(&format_args!("{prefix}.type"), r#type))
}

struct EncryptionOptions<'a> {
    cipher: JsLocal<'a>,
    passphrase: JsLocal<'a>,
    passphrase_encoding: Option<Text<'a>>,
}

impl<'a> EncryptionOptions<'a> {
    fn from_js(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a, JSObject>,
        key_encoding: KeyEncoding,
    ) -> Result<'a, Self> {
        let this = Self {
            cipher: options.get_named(cx, "cipher")?,
            passphrase: options.get_named(cx, "passphrase")?,
            passphrase_encoding: options.get(cx, BuiltinName::encoding)?.as_string(),
        };
        if matches!(key_encoding, KeyEncoding::RawPrivate | KeyEncoding::RawSeed)
            && !(this.cipher.is_undefined_or_null() && this.passphrase.is_undefined())
        {
            return Err(incompatible_key_options(
                &cx.heap,
                "raw format",
                NO_ENCRYPTION,
            ));
        }
        Ok(this)
    }

    fn parse_passphrase(&self, cx: &mut JsScope<'a>, prefix: &str) -> Result<'a, SensitiveBytes> {
        let Some(passphrase) =
            StringOrBufferSource::from_js(&cx.heap, self.passphrase, self.passphrase_encoding)?
        else {
            let name = format_args!("{prefix}.passphrase");
            return Err(cx.invalid_arg_value(&name, self.passphrase));
        };
        (passphrase.throw_if_detached(&cx.heap)?)
            .check_size_int32_and_copy(&cx.heap, "passphrase is too big")
    }
}

pub(super) fn parse_input_key_encoding<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key_type: Option<KeyType>,
    prefix: &str,
) -> Result<'a, (KeyInputFormat, Option<SensitiveBytes>)> {
    let options = cx.validate_object(options, &"options")?;
    let encoding =
        parse_key_format_and_type(cx, options, KeyEncodingContext::Input, key_type, prefix)?;
    let encryption_options = EncryptionOptions::from_js(cx, options, encoding)?;
    let passphrase = if encryption_options.passphrase.is_undefined() {
        None
    } else {
        Some(encryption_options.parse_passphrase(cx, prefix)?)
    };
    match encoding {
        KeyEncoding::DerOrPem(DerOrPem::Pem, _) | KeyEncoding::UntypedPem => {
            Ok((KeyInputFormat::Pem, passphrase))
        }
        KeyEncoding::DerOrPem(DerOrPem::Der, encoding_type) => {
            Ok((KeyInputFormat::Der(encoding_type), passphrase))
        }
        // Only reachable if a `format` getter changed its value since the caller read it.
        _ => Err(encoding_incompatible_with_key_type(&cx.heap)),
    }
}

pub(super) fn parse_public_key_encoding<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    asymmetric_key_type: Option<AsymmetricKeyType>,
    prefix: &str,
) -> Result<'a, KeyEncoding> {
    let options = cx.validate_object(options, &"options")?;
    let context = KeyEncodingContext::Output(asymmetric_key_type);
    parse_key_format_and_type(cx, options, context, Some(KeyType::Public), prefix)
}

pub(super) fn parse_private_key_encoding<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    asymmetric_key_type: Option<AsymmetricKeyType>,
    prefix: &str,
) -> Result<'a, PrivateKeyEncodingConfig> {
    let options = cx.validate_object(options, &"options")?;
    let context = KeyEncodingContext::Output(asymmetric_key_type);
    let encoding = parse_key_format_and_type(cx, options, context, Some(KeyType::Private), prefix)?;
    let encryption_options = EncryptionOptions::from_js(cx, options, encoding)?;
    let cipher = encryption_options.cipher;
    let name = format_args!("{prefix}.cipher");
    if cipher.is_undefined_or_null() {
        if encryption_options.passphrase.is_undefined() {
            return Ok(encoding.into());
        }
        let reason = "is required when a passphrase is specified";
        return Err(cx.invalid_arg_value_with_reason(&name, cipher, &reason));
    }
    let Some(cipher) = cipher.as_string() else {
        return Err(cx.invalid_arg_value(&name, cipher));
    };
    let unencryptable_type = match encoding {
        KeyEncoding::DerOrPem(DerOrPem::Der, PkEncodingType::Pkcs1) => Some("pkcs1"),
        KeyEncoding::DerOrPem(DerOrPem::Der, PkEncodingType::Sec1) => Some("sec1"),
        // Node ignores the cipher. Bun throws, since a JWK cannot be encrypted.
        KeyEncoding::Jwk => Some("jwk"),
        _ => None,
    };
    if let Some(type_name) = unencryptable_type {
        return Err(incompatible_key_options(&cx.heap, type_name, NO_ENCRYPTION));
    }
    let passphrase = encryption_options.parse_passphrase(cx, prefix)?;
    let cipher = cipher_by_name(&cx.heap, cipher)?;
    Ok(PrivateKeyEncodingConfig {
        encoding,
        encryption: Some(KeyEncryption { cipher, passphrase }),
    })
}
