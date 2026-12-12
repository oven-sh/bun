//! The options that say how a key is stored: `parseKeyEncoding()` of Node's lib/internal/crypto/keys.js.

#![forbid(unsafe_code)]

use bun_boringssl_sys::{Container, EVP_CIPHER, PointForm};
use bun_core::SensitiveBytes;
use bun_crypto::key::{Algorithm, Encoding, KeyType, Stored};
use bun_jsc::bindgen::{Error, JsHeap, JsLocal, JsScope, Result};
use bun_jsc::{BuiltinName, ErrorCode, JSObject};

use super::arguments::{Input, error, keyword};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum FormatName {
    Pem,
    Der,
    Jwk,
    RawPublic,
    RawPrivate,
    RawSeed,
}

impl FormatName {
    pub(super) fn of<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, Option<Self>> {
        const NAMES: [(&str, FormatName); 6] = [
            ("pem", FormatName::Pem),
            ("der", FormatName::Der),
            ("jwk", FormatName::Jwk),
            ("raw-public", FormatName::RawPublic),
            ("raw-private", FormatName::RawPrivate),
            ("raw-seed", FormatName::RawSeed),
        ];
        keyword(heap, value, &NAMES)
    }
}

pub(super) const POINT_FORMS: [(&str, PointForm); 2] = [
    ("compressed", PointForm::Compressed),
    ("uncompressed", PointForm::Uncompressed),
];

#[derive(Clone, Copy)]
pub(super) enum Format {
    Asn1(Container, Encoding),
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
pub(super) struct Output {
    pub format: Format,
    pub encryption: Option<Encryption>,
}

impl From<Format> for Output {
    fn from(format: Format) -> Self {
        Self {
            format,
            encryption: None,
        }
    }
}

#[derive(Clone, Copy)]
enum Direction {
    Read,
    /// `None` for a type that BoringSSL has no keys of.
    Write(Option<Algorithm>),
}

#[cold]
pub(super) fn incompatible<'a>(heap: &JsHeap<'a>, encoding: &str, why: &str) -> Error<'a> {
    let message = format_args!("The selected key encoding {encoding} {why}.");
    heap.error_with_code(ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

#[cold]
pub(super) fn incompatible_with_key_type<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let message = "The selected key encoding is incompatible with the key type";
    error(heap, ErrorCode::CRYPTO_INCOMPATIBLE_KEY_OPTIONS, message)
}

/// `kind` is `None` if the key can be either.
fn format<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    direction: Direction,
    kind: Option<KeyType>,
    prefix: &str,
) -> Result<'a, Format> {
    const ENCODINGS: [(&str, Encoding); 4] = [
        ("pkcs1", Encoding::Pkcs1),
        ("spki", Encoding::Spki),
        ("pkcs8", Encoding::Pkcs8),
        ("sec1", Encoding::Sec1),
    ];
    let format = options.get_named(cx, "format")?;
    let r#type = options.get(cx, BuiltinName::type_)?;
    let is_read = matches!(direction, Direction::Read);
    let (is_public, is_private) = (
        kind == Some(KeyType::Public),
        kind == Some(KeyType::Private),
    );
    let name = match FormatName::of(&cx.heap, format)? {
        None if format.is_undefined() && is_read => Some(FormatName::Pem),
        Some(FormatName::RawPublic) if is_private => None,
        Some(FormatName::RawPrivate | FormatName::RawSeed) if is_public => None,
        name => name,
    };
    let Some(name) = name else {
        return Err(cx.invalid_arg_value(&format_args!("{prefix}.format"), format));
    };
    let heap = &cx.heap;
    let has_type = !r#type.is_undefined();
    let format = match name {
        FormatName::RawPublic if has_type => {
            keyword(heap, r#type, &POINT_FORMS)?.map(Format::RawPublic)
        }
        FormatName::RawPublic => Some(Format::RawPublic(PointForm::Uncompressed)),
        FormatName::RawPrivate => (!has_type).then_some(Format::RawPrivate),
        FormatName::RawSeed => (!has_type).then_some(Format::RawSeed),
        FormatName::Jwk if !has_type => Some(Format::Jwk),
        // The label tells.
        FormatName::Pem if !has_type && is_read => {
            Some(Format::Asn1(Container::Pem, Encoding::Pkcs8))
        }
        FormatName::Pem | FormatName::Der | FormatName::Jwk => {
            let is_not = |it| matches!(direction, Direction::Write(of_key) if of_key != Some(it));
            let encoding = match keyword(heap, r#type, &ENCODINGS)? {
                Some(Encoding::Pkcs1) if is_not(Algorithm::Rsa) => {
                    return Err(incompatible(heap, "pkcs1", "can only be used for RSA keys"));
                }
                Some(Encoding::Spki) if is_private => None,
                Some(Encoding::Pkcs8 | Encoding::Sec1) if is_public => None,
                Some(Encoding::Sec1) if is_not(Algorithm::Ec) => {
                    return Err(incompatible(heap, "sec1", "can only be used for EC keys"));
                }
                encoding => encoding,
            };
            encoding.map(|encoding| match name {
                FormatName::Pem => Format::Asn1(Container::Pem, encoding),
                FormatName::Der => Format::Asn1(Container::Der, encoding),
                _ => Format::Jwk,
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
    fn read(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a, JSObject>,
        format: Format,
    ) -> Result<'a, Self> {
        let this = Self {
            cipher: options.get_named(cx, "cipher")?,
            passphrase: options.get_named(cx, "passphrase")?,
            encoding: options.get(cx, BuiltinName::encoding)?,
        };
        if matches!(format, Format::RawPrivate | Format::RawSeed)
            && !(this.cipher.is_undefined_or_null() && this.passphrase.is_undefined())
        {
            let why = "does not support encryption";
            return Err(incompatible(&cx.heap, "raw format", why));
        }
        Ok(this)
    }

    fn passphrase(&self, cx: &mut JsScope<'a>, prefix: &str) -> Result<'a, SensitiveBytes> {
        let Some(passphrase) = Input::of(&cx.heap, self.passphrase, self.encoding)? else {
            let name = format_args!("{prefix}.passphrase");
            return Err(cx.invalid_arg_value(&name, self.passphrase));
        };
        (passphrase.unless_detached(&cx.heap)?).copy(&cx.heap, "passphrase")
    }
}

/// With the passphrase.
pub(super) fn for_reading<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    kind: Option<KeyType>,
    prefix: &str,
) -> Result<'a, (Stored, Option<SensitiveBytes>)> {
    let options = cx.validate_object(options, &"options")?;
    let format = format(cx, options, Direction::Read, kind, prefix)?;
    let encryption = EncryptionOptions::read(cx, options, format)?;
    let passphrase = match encryption.passphrase.is_undefined() {
        true => None,
        false => Some(encryption.passphrase(cx, prefix)?),
    };
    match format {
        Format::Asn1(Container::Pem, _) => Ok((Stored::Pem, passphrase)),
        Format::Asn1(Container::Der, encoding) => Ok((Stored::Der(encoding), passphrase)),
        // A getter has said something else before.
        _ => Err(incompatible_with_key_type(&cx.heap)),
    }
}

pub(super) fn for_writing<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a>,
    algorithm: Option<Algorithm>,
    kind: KeyType,
    prefix: &str,
) -> Result<'a, Output> {
    let options = cx.validate_object(options, &"options")?;
    let format = format(cx, options, Direction::Write(algorithm), Some(kind), prefix)?;
    if kind == KeyType::Public {
        return Ok(format.into());
    }
    let encryption = EncryptionOptions::read(cx, options, format)?;
    let (cipher, name) = (encryption.cipher, format_args!("{prefix}.cipher"));
    if cipher.is_undefined_or_null() {
        if encryption.passphrase.is_undefined() {
            return Ok(format.into());
        }
        let reason = "is required when a passphrase is specified";
        return Err(cx.invalid_arg_value_because(&name, cipher, &reason));
    }
    let Some(cipher) = cipher.as_string() else {
        return Err(cx.invalid_arg_value(&name, cipher));
    };
    if let Format::Asn1(Container::Der, encoding @ (Encoding::Pkcs1 | Encoding::Sec1)) = format {
        let encoding = if encoding == Encoding::Pkcs1 {
            "pkcs1"
        } else {
            "sec1"
        };
        return Err(incompatible(
            &cx.heap,
            encoding,
            "does not support encryption",
        ));
    }
    let passphrase = encryption.passphrase(cx, prefix)?;
    let cipher = cipher
        .look_up(&cx.heap, bun_crypto::cipher::by_name)?
        .ok_or_else(|| error(&cx.heap, ErrorCode::CRYPTO_UNKNOWN_CIPHER, "Unknown cipher"))?;
    Ok(Output {
        format,
        encryption: Some(Encryption { cipher, passphrase }),
    })
}
