//! `parseKeyEncoding()` of Node's lib/internal/crypto/keys.js.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{Asn1Format, EVP_CIPHER, PointConversionForm};
use bun_core::SensitiveBytes;
use bun_crypto::ExportRawError;
use bun_crypto::key::{AsymmetricAlgorithm, EncodingType, InputFormat, KeyType};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{BuiltinName, ErrorCode, JSObject};

use super::byte_source::ByteSource;
use super::util::{cipher_by_name, lookup_keyword};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum FormatType {
    Pem,
    Der,
    Jwk,
    RawPublic,
    RawPrivate,
    RawSeed,
}

impl FormatType {
    pub(super) fn from_js<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, Option<Self>> {
        const NAMES: [(&str, FormatType); 6] = [
            ("pem", FormatType::Pem),
            ("der", FormatType::Der),
            ("jwk", FormatType::Jwk),
            ("raw-public", FormatType::RawPublic),
            ("raw-private", FormatType::RawPrivate),
            ("raw-seed", FormatType::RawSeed),
        ];
        lookup_keyword(heap, value, &NAMES)
    }
}

pub(super) const POINT_FORMS: [(&str, PointConversionForm); 2] = [
    ("compressed", PointConversionForm::Compressed),
    ("uncompressed", PointConversionForm::Uncompressed),
];

#[derive(Clone, Copy)]
pub(super) enum KeyEncoding {
    Asn1(Asn1Format, EncodingType),
    /// Input only: the PEM label gives the type.
    UntypedPem,
    Jwk,
    RawPublic(PointConversionForm),
    RawPrivate,
    RawSeed,
}

pub(super) struct Encryption {
    pub cipher: &'static EVP_CIPHER,
    pub passphrase: SensitiveBytes,
}

pub(super) struct KeyEncodingConfig {
    pub encoding: KeyEncoding,
    pub encryption: Option<Encryption>,
}

impl From<KeyEncoding> for KeyEncodingConfig {
    fn from(encoding: KeyEncoding) -> Self {
        Self {
            encoding,
            encryption: None,
        }
    }
}

#[derive(Clone, Copy)]
enum Direction {
    Input,
    /// `None` for a key type that BoringSSL lacks.
    Output(Option<AsymmetricAlgorithm>),
}

#[cold]
fn incompatible_key_options<'a>(heap: &JsHeap<'a>, encoding: &str, reason: &str) -> Error<'a> {
    let message = format_args!("The selected key encoding {encoding} {reason}.");
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

#[cold]
pub(super) fn incompatible_key_encoding<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("{}", ExportRawError::Incompatible);
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

/// `key_type` is `None` if the key can be either.
fn parse_key_format_and_type<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    direction: Direction,
    key_type: Option<KeyType>,
    prefix: &str,
) -> Result<'a, KeyEncoding> {
    const ENCODING_TYPES: [(&str, EncodingType); 4] = [
        ("pkcs1", EncodingType::Pkcs1),
        ("spki", EncodingType::Spki),
        ("pkcs8", EncodingType::Pkcs8),
        ("sec1", EncodingType::Sec1),
    ];
    let format = options.get_named(cx, "format")?;
    let r#type = options.get(cx, BuiltinName::type_)?;
    let is_input = matches!(direction, Direction::Input);
    let is_public = key_type == Some(KeyType::Public);
    let is_private = key_type == Some(KeyType::Private);
    let format_type = match FormatType::from_js(&cx.heap, format)? {
        None if format.is_undefined() && is_input => Some(FormatType::Pem),
        Some(FormatType::RawPublic) if is_private => None,
        Some(FormatType::RawPrivate | FormatType::RawSeed) if is_public => None,
        format_type => format_type,
    };
    let Some(format_type) = format_type else {
        return Err(cx.invalid_arg_value(&format_args!("{prefix}.format"), format));
    };
    let heap = &cx.heap;
    let has_type = !r#type.is_undefined();
    let encoding = match format_type {
        FormatType::RawPublic if has_type => {
            lookup_keyword(heap, r#type, &POINT_FORMS)?.map(KeyEncoding::RawPublic)
        }
        FormatType::RawPublic => Some(KeyEncoding::RawPublic(PointConversionForm::Uncompressed)),
        FormatType::RawPrivate => (!has_type).then_some(KeyEncoding::RawPrivate),
        FormatType::RawSeed => (!has_type).then_some(KeyEncoding::RawSeed),
        FormatType::Jwk if !has_type => Some(KeyEncoding::Jwk),
        FormatType::Pem if !has_type && is_input => Some(KeyEncoding::UntypedPem),
        FormatType::Pem | FormatType::Der | FormatType::Jwk => {
            let is_wrong_algorithm =
                |it| matches!(direction, Direction::Output(actual) if actual != Some(it));
            let encoding_type = match lookup_keyword(heap, r#type, &ENCODING_TYPES)? {
                Some(EncodingType::Pkcs1) if is_wrong_algorithm(AsymmetricAlgorithm::Rsa) => {
                    return Err(incompatible_key_options(
                        heap,
                        "pkcs1",
                        "can only be used for RSA keys",
                    ));
                }
                Some(EncodingType::Spki) if is_private => None,
                Some(EncodingType::Pkcs8 | EncodingType::Sec1) if is_public => None,
                Some(EncodingType::Sec1) if is_wrong_algorithm(AsymmetricAlgorithm::Ec) => {
                    return Err(incompatible_key_options(
                        heap,
                        "sec1",
                        "can only be used for EC keys",
                    ));
                }
                encoding_type => encoding_type,
            };
            encoding_type.map(|encoding_type| match format_type {
                FormatType::Pem => KeyEncoding::Asn1(Asn1Format::Pem, encoding_type),
                FormatType::Der => KeyEncoding::Asn1(Asn1Format::Der, encoding_type),
                _ => KeyEncoding::Jwk,
            })
        }
    };
    encoding.ok_or_else(|| cx.invalid_arg_value(&format_args!("{prefix}.type"), r#type))
}

struct EncryptionOptions<'a> {
    cipher: JsLocal<'a>,
    passphrase: JsLocal<'a>,
    encoding: JsLocal<'a>,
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
            encoding: options.get(cx, BuiltinName::encoding)?,
        };
        if matches!(key_encoding, KeyEncoding::RawPrivate | KeyEncoding::RawSeed)
            && !(this.cipher.is_undefined_or_null() && this.passphrase.is_undefined())
        {
            let reason = "does not support encryption";
            return Err(incompatible_key_options(&cx.heap, "raw format", reason));
        }
        Ok(this)
    }

    fn parse_passphrase(&self, cx: &mut JsScope<'a>, prefix: &str) -> Result<'a, SensitiveBytes> {
        let Some(passphrase) = ByteSource::from_js(&cx.heap, self.passphrase, self.encoding)?
        else {
            let name = format_args!("{prefix}.passphrase");
            return Err(cx.invalid_arg_value(&name, self.passphrase));
        };
        (passphrase.require_attached(&cx.heap)?).copy_checked(&cx.heap, "passphrase is too big")
    }
}

pub(super) fn parse_input_key_encoding<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key_type: Option<KeyType>,
    prefix: &str,
) -> Result<'a, (InputFormat, Option<SensitiveBytes>)> {
    let options = cx.validate_object(options, &"options")?;
    let encoding = parse_key_format_and_type(cx, options, Direction::Input, key_type, prefix)?;
    let encryption = EncryptionOptions::from_js(cx, options, encoding)?;
    let passphrase = if encryption.passphrase.is_undefined() {
        None
    } else {
        Some(encryption.parse_passphrase(cx, prefix)?)
    };
    match encoding {
        KeyEncoding::Asn1(Asn1Format::Pem, _) | KeyEncoding::UntypedPem => {
            Ok((InputFormat::Pem, passphrase))
        }
        KeyEncoding::Asn1(Asn1Format::Der, encoding_type) => {
            Ok((InputFormat::Der(encoding_type), passphrase))
        }
        // Only reachable if a `format` getter changed its value since the caller read it.
        _ => Err(incompatible_key_encoding(&cx.heap)),
    }
}

pub(super) fn parse_output_key_encoding<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    algorithm: Option<AsymmetricAlgorithm>,
    key_type: KeyType,
    prefix: &str,
) -> Result<'a, KeyEncodingConfig> {
    let options = cx.validate_object(options, &"options")?;
    let encoding = parse_key_format_and_type(
        cx,
        options,
        Direction::Output(algorithm),
        Some(key_type),
        prefix,
    )?;
    if key_type == KeyType::Public {
        return Ok(encoding.into());
    }
    let encryption = EncryptionOptions::from_js(cx, options, encoding)?;
    let cipher = encryption.cipher;
    let name = format_args!("{prefix}.cipher");
    if cipher.is_undefined_or_null() {
        if encryption.passphrase.is_undefined() {
            return Ok(encoding.into());
        }
        let reason = "is required when a passphrase is specified";
        return Err(cx.invalid_arg_value_with_reason(&name, cipher, &reason));
    }
    let Some(cipher) = cipher.as_string() else {
        return Err(cx.invalid_arg_value(&name, cipher));
    };
    let unsupported_type = match encoding {
        KeyEncoding::Asn1(Asn1Format::Der, EncodingType::Pkcs1) => Some("pkcs1"),
        KeyEncoding::Asn1(Asn1Format::Der, EncodingType::Sec1) => Some("sec1"),
        // Node ignores the cipher.
        KeyEncoding::Jwk => Some("jwk"),
        _ => None,
    };
    if let Some(type_name) = unsupported_type {
        let reason = "does not support encryption";
        return Err(incompatible_key_options(&cx.heap, type_name, reason));
    }
    let passphrase = encryption.parse_passphrase(cx, prefix)?;
    let cipher = cipher_by_name(&cx.heap, cipher)?;
    Ok(KeyEncodingConfig {
        encoding,
        encryption: Some(Encryption { cipher, passphrase }),
    })
}
