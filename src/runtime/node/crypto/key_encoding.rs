//! The options that say how a key is stored: `parseKeyEncoding()` of Node's lib/internal/crypto/keys.js.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{Asn1Format, EVP_CIPHER, PointForm};
use bun_core::SensitiveBytes;
use bun_crypto::RawExportError;
use bun_crypto::key::{AsymmetricAlgorithm, EncodingType, InputFormat, KeyType};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{BuiltinName, ErrorCode, JSObject};

use super::arguments::{cipher_by_name, lookup_keyword};
use super::byte_source::ByteSource;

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

pub(super) const POINT_FORMS: [(&str, PointForm); 2] = [
    ("compressed", PointForm::Compressed),
    ("uncompressed", PointForm::Uncompressed),
];

#[derive(Clone, Copy)]
pub(super) enum FormatAndType {
    Asn1(Asn1Format, EncodingType),
    /// To read a key, whose label tells the type.
    UntypedPem,
    Jwk,
    RawPublic(PointForm),
    RawPrivate,
    RawSeed,
}

pub(super) struct Encryption {
    pub cipher: &'static EVP_CIPHER,
    pub passphrase: SensitiveBytes,
}

/// How to write a key.
pub(super) struct OutputEncoding {
    pub format: FormatAndType,
    pub encryption: Option<Encryption>,
}

impl From<FormatAndType> for OutputEncoding {
    fn from(format: FormatAndType) -> Self {
        Self {
            format,
            encryption: None,
        }
    }
}

#[derive(Clone, Copy)]
enum Direction {
    Input,
    /// `None` for a type that BoringSSL has no keys of.
    Output(Option<AsymmetricAlgorithm>),
}

#[cold]
fn incompatible_key_options<'a>(heap: &JsHeap<'a>, encoding: &str, reason: &str) -> Error<'a> {
    let message = format_args!("The selected key encoding {encoding} {reason}.");
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

#[cold]
pub(super) fn incompatible_with_key_type<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = format_args!("{}", RawExportError::Incompatible);
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

/// `key_type` is `None` if the key can be either.
fn parse_format_and_type<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    direction: Direction,
    key_type: Option<KeyType>,
    prefix: &str,
) -> Result<'a, FormatAndType> {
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
    let format = match format_type {
        FormatType::RawPublic if has_type => {
            lookup_keyword(heap, r#type, &POINT_FORMS)?.map(FormatAndType::RawPublic)
        }
        FormatType::RawPublic => Some(FormatAndType::RawPublic(PointForm::Uncompressed)),
        FormatType::RawPrivate => (!has_type).then_some(FormatAndType::RawPrivate),
        FormatType::RawSeed => (!has_type).then_some(FormatAndType::RawSeed),
        FormatType::Jwk if !has_type => Some(FormatAndType::Jwk),
        FormatType::Pem if !has_type && is_input => Some(FormatAndType::UntypedPem),
        FormatType::Pem | FormatType::Der | FormatType::Jwk => {
            let algorithm_is_not =
                |it| matches!(direction, Direction::Output(actual) if actual != Some(it));
            let encoding = match lookup_keyword(heap, r#type, &ENCODING_TYPES)? {
                Some(EncodingType::Pkcs1) if algorithm_is_not(AsymmetricAlgorithm::Rsa) => {
                    return Err(incompatible_key_options(
                        heap,
                        "pkcs1",
                        "can only be used for RSA keys",
                    ));
                }
                Some(EncodingType::Spki) if is_private => None,
                Some(EncodingType::Pkcs8 | EncodingType::Sec1) if is_public => None,
                Some(EncodingType::Sec1) if algorithm_is_not(AsymmetricAlgorithm::Ec) => {
                    return Err(incompatible_key_options(
                        heap,
                        "sec1",
                        "can only be used for EC keys",
                    ));
                }
                encoding => encoding,
            };
            encoding.map(|encoding| match format_type {
                FormatType::Pem => FormatAndType::Asn1(Asn1Format::Pem, encoding),
                FormatType::Der => FormatAndType::Asn1(Asn1Format::Der, encoding),
                _ => FormatAndType::Jwk,
            })
        }
    };
    format.ok_or_else(|| cx.invalid_arg_value(&format_args!("{prefix}.type"), r#type))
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
        format: FormatAndType,
    ) -> Result<'a, Self> {
        let this = Self {
            cipher: options.get_named(cx, "cipher")?,
            passphrase: options.get_named(cx, "passphrase")?,
            encoding: options.get(cx, BuiltinName::encoding)?,
        };
        if matches!(format, FormatAndType::RawPrivate | FormatAndType::RawSeed)
            && !(this.cipher.is_undefined_or_null() && this.passphrase.is_undefined())
        {
            let reason = "does not support encryption";
            return Err(incompatible_key_options(&cx.heap, "raw format", reason));
        }
        Ok(this)
    }

    fn passphrase(&self, cx: &mut JsScope<'a>, prefix: &str) -> Result<'a, SensitiveBytes> {
        let Some(passphrase) = ByteSource::from_js(&cx.heap, self.passphrase, self.encoding)?
        else {
            let name = format_args!("{prefix}.passphrase");
            return Err(cx.invalid_arg_value(&name, self.passphrase));
        };
        (passphrase.require_attached(&cx.heap)?).copy_checked(&cx.heap, "passphrase")
    }
}

pub(super) fn parse_input_encoding_options<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    key_type: Option<KeyType>,
    prefix: &str,
) -> Result<'a, (InputFormat, Option<SensitiveBytes>)> {
    let options = cx.validate_object(options, &"options")?;
    let format = parse_format_and_type(cx, options, Direction::Input, key_type, prefix)?;
    let encryption = EncryptionOptions::from_js(cx, options, format)?;
    let passphrase = if encryption.passphrase.is_undefined() {
        None
    } else {
        Some(encryption.passphrase(cx, prefix)?)
    };
    match format {
        FormatAndType::Asn1(Asn1Format::Pem, _) | FormatAndType::UntypedPem => {
            Ok((InputFormat::Pem, passphrase))
        }
        FormatAndType::Asn1(Asn1Format::Der, encoding) => {
            Ok((InputFormat::Der(encoding), passphrase))
        }
        // The caller has seen neither JWK nor a raw format, so a getter answers differently now.
        _ => Err(incompatible_with_key_type(&cx.heap)),
    }
}

pub(super) fn parse_output_encoding_options<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    algorithm: Option<AsymmetricAlgorithm>,
    key_type: KeyType,
    prefix: &str,
) -> Result<'a, OutputEncoding> {
    let options = cx.validate_object(options, &"options")?;
    let format = parse_format_and_type(
        cx,
        options,
        Direction::Output(algorithm),
        Some(key_type),
        prefix,
    )?;
    if key_type == KeyType::Public {
        return Ok(format.into());
    }
    let encryption = EncryptionOptions::from_js(cx, options, format)?;
    let cipher = encryption.cipher;
    let name = format_args!("{prefix}.cipher");
    if cipher.is_undefined_or_null() {
        if encryption.passphrase.is_undefined() {
            return Ok(format.into());
        }
        let reason = "is required when a passphrase is specified";
        return Err(cx.invalid_arg_value_with_reason(&name, cipher, &reason));
    }
    let Some(cipher) = cipher.as_string() else {
        return Err(cx.invalid_arg_value(&name, cipher));
    };
    let unencryptable_encoding = match format {
        FormatAndType::Asn1(Asn1Format::Der, EncodingType::Pkcs1) => Some("pkcs1"),
        FormatAndType::Asn1(Asn1Format::Der, EncodingType::Sec1) => Some("sec1"),
        _ => None,
    };
    if let Some(encoding) = unencryptable_encoding {
        let reason = "does not support encryption";
        return Err(incompatible_key_options(&cx.heap, encoding, reason));
    }
    let passphrase = encryption.passphrase(cx, prefix)?;
    let cipher = cipher_by_name(&cx.heap, cipher)?;
    Ok(OutputEncoding {
        format,
        encryption: Some(Encryption { cipher, passphrase }),
    })
}
