//! `importKey()`, `getPublicKey()`, `toCryptoKey()` and structured clone.

use bun_boringssl_sys::{
    CHACHA20_POLY1305_KEY_LENGTH, ClearErrorOnReturn, EC_KEY, EVP_PKEY, OwnedEvpPkey, RSA,
    RsaPrivateComponents,
};
use bun_core::{RacyBytes, SensitiveBytes};

use super::error::{INVALID_KEY_DATA, NAMED_CURVE_MISMATCH, ensure};
use super::{
    Algorithm, Cause, CryptoKey, Error, ErrorKind, HashAlgorithm, JsonWebKey, KeyClass, KeyFormat,
    KeyUsages, NormalizedAlgorithm, Params, Result, extract_public_key, named_curve,
};
use crate::ec::{self, NamedCurve};
use crate::key::{AsymmetricAlgorithm, Key, KeyType, OKP_PRIVATE_KEY_LENGTH};
use crate::{der, jwk};

#[derive(Clone, Copy)]
pub enum KeyData<'a> {
    /// In any format but [`KeyFormat::Jwk`].
    Bytes(KeyFormat, RacyBytes<'a>),
    Jwk(&'a JsonWebKey),
    KeyObject(&'a Key),
}

/// The OID of the curve, and the point. `EVP_parse_public_key` does not know `id-ecDH` (RFC 5480, 2.1.2).
fn parse_ec_spki(mut spki: &[u8], algorithm: Algorithm) -> Option<(&[u8], &[u8])> {
    const ID_EC_PUBLIC_KEY: &[u8] = b"\x2a\x86\x48\xce\x3d\x02\x01";
    const ID_EC_DH: &[u8] = b"\x2b\x81\x04\x01\x0c";
    let mut info = der::take_contents(&mut spki, der::SEQUENCE)?;
    let mut identifier = der::take_contents(&mut info, der::SEQUENCE)?;
    let oid = der::take_contents(&mut identifier, der::OBJECT)?;
    let curve = der::take_contents(&mut identifier, der::OBJECT)?;
    let (&unused_bits, point) = der::take_contents(&mut info, der::BIT_STRING)?.split_first()?;
    let is_valid = spki.is_empty()
        && u32::from(unused_bits) <= point.last()?.trailing_zeros().min(7)
        && info.is_empty()
        && identifier.is_empty()
        && (oid == ID_EC_PUBLIC_KEY || (oid == ID_EC_DH && algorithm == Algorithm::Ecdh));
    is_valid.then_some((curve, point))
}

/// What follows an RSA key is ignored.
fn parse_der(
    mut der: &[u8],
    parse: fn(&mut &[u8]) -> Option<OwnedEvpPkey>,
    default_message: &'static str,
) -> Result<OwnedEvpPkey> {
    let key = parse(&mut der).filter(|it| der.is_empty() || it.rsa().is_some());
    key.ok_or_else(|| Error::invalid_key_data(Cause::from_error_queue(default_message)))
}

/// `EVP_parse_private_key` skips the attributes.
fn parse_pkcs8(der: &[u8], class: KeyClass) -> Result<OwnedEvpPkey> {
    let parse = match class {
        KeyClass::Rsa | KeyClass::Ec => OwnedEvpPkey::parse_pkcs8_with_attributes,
        _ => OwnedEvpPkey::parse_pkcs8,
    };
    parse_der(der, parse, "Failed to read private key")
}

/// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/ml_dsa.js#L107-L120
fn check_pkcs8_seed(algorithm: Algorithm, der: &[u8]) -> Result<()> {
    let (scheme, len) = match algorithm {
        Algorithm::MlDsa44 => ("ML-DSA", 2588),
        Algorithm::MlDsa65 => ("ML-DSA", 4060),
        Algorithm::MlDsa87 => ("ML-DSA", 4924),
        Algorithm::MlKem768 => ("ML-KEM", 2428),
        Algorithm::MlKem1024 => ("ML-KEM", 3196),
        _ => return Ok(()),
    };
    if der.len() != len {
        return Ok(());
    }
    Err(ErrorKind::NotSupportedError.with_message(format!(
        "Importing an {scheme} PKCS#8 key without a seed is not supported"
    )))
}

fn check_key_type(key: &EVP_PKEY, normalized: &NormalizedAlgorithm) -> Result<()> {
    let expected = match normalized.algorithm.key_class() {
        KeyClass::Okp(it) | KeyClass::Akp(it) => it,
        KeyClass::Ec => AsymmetricAlgorithm::Ec,
        _ => AsymmetricAlgorithm::Rsa,
    };
    ensure(
        key.id() == expected.id(),
        ErrorKind::DataError,
        "Invalid key type",
    )
}

fn check_curve(key: &EVP_PKEY, normalized: &NormalizedAlgorithm) -> Result<()> {
    let Params::NamedCurve(curve) = normalized.params else {
        return Ok(());
    };
    ensure(
        key.ec_key().is_some_and(EC_KEY::check_key),
        ErrorKind::DataError,
        INVALID_KEY_DATA,
    )?;
    ensure(
        named_curve(key) == curve,
        ErrorKind::DataError,
        NAMED_CURVE_MISMATCH,
    )
}

fn check_parsed_key(key: OwnedEvpPkey, normalized: &NormalizedAlgorithm) -> Result<OwnedEvpPkey> {
    check_key_type(&key, normalized)?;
    check_curve(&key, normalized)?;
    Ok(key)
}

/// `None` if the algorithm does not have the format.
fn import_asymmetric(
    data: KeyData<'_>,
    normalized: &NormalizedAlgorithm,
    is_extractable: bool,
    usages: KeyUsages,
) -> Result<Option<Key>> {
    const READ_SPKI_FAILED: &str = "Failed to read asymmetric key";
    let (algorithm, class) = (normalized.algorithm, normalized.algorithm.key_class());
    let is_private = match (data, class) {
        (KeyData::KeyObject(key), _) => key.key_type() == KeyType::Private,
        (KeyData::Jwk(jwk), KeyClass::Akp(_)) => jwk.r#priv.is_some(),
        (KeyData::Jwk(jwk), _) => jwk.d.is_some(),
        (KeyData::Bytes(KeyFormat::Spki, _), _)
        | (KeyData::Bytes(KeyFormat::Raw, _), KeyClass::Ec | KeyClass::Okp(_))
        | (KeyData::Bytes(KeyFormat::RawPublic, _), KeyClass::Akp(_)) => false,
        (KeyData::Bytes(KeyFormat::Pkcs8, _), _)
        | (KeyData::Bytes(KeyFormat::RawSeed, _), KeyClass::Akp(_)) => true,
        (KeyData::Bytes(..), _) => return Ok(None),
    };
    let allowed = algorithm.allowed_usages();
    let allowed = if is_private {
        allowed.private
    } else {
        allowed.public
    };
    algorithm.check_allowed_usages(usages, allowed)?;
    let invalid_raw = || Error::invalid_key_data(Cause::InvalidKeyData);
    let bytes = match data {
        KeyData::Bytes(_, bytes) => SensitiveBytes::try_copy(bytes)?,
        _ => SensitiveBytes::default(),
    };
    Ok(Some(match (data, class, &normalized.params) {
        (KeyData::KeyObject(key), ..) => {
            let Some(pkey) = key.as_asymmetric() else {
                return Ok(None);
            };
            check_key_type(pkey, normalized)?;
            let copy = if is_private {
                Some(pkey.clone())
            } else {
                extract_public_key(pkey)
            };
            let copy = (copy.filter(|it| it.rsa().is_none_or(RSA::check_key)))
                .ok_or_else(|| ErrorKind::DataError.with_message(INVALID_KEY_DATA))?;
            check_curve(&copy, normalized)?;
            if is_private {
                Key::Private(copy)
            } else {
                Key::Public(copy)
            }
        }
        (KeyData::Jwk(jwk), ..) => {
            jwk.validate(algorithm, is_extractable, usages)?;
            jwk.to_asymmetric_key(normalized)?
        }
        (KeyData::Bytes(KeyFormat::Pkcs8, _), ..) => {
            check_pkcs8_seed(algorithm, &bytes)?;
            Key::Private(check_parsed_key(parse_pkcs8(&bytes, class)?, normalized)?)
        }
        (KeyData::Bytes(KeyFormat::Spki, _), _, &Params::NamedCurve(Some(curve)))
            if let Some((oid, point)) = parse_ec_spki(&bytes, algorithm) =>
        {
            ensure(
                oid == curve.oid(),
                ErrorKind::DataError,
                NAMED_CURVE_MISMATCH,
            )?;
            Key::Public(ec::import_raw_public(curve.nid(), point).ok_or_else(|| {
                Error::invalid_key_data(Cause::from_error_queue(READ_SPKI_FAILED))
            })?)
        }
        (KeyData::Bytes(KeyFormat::Spki, _), ..) => {
            let key = parse_der(&bytes, OwnedEvpPkey::parse_spki, READ_SPKI_FAILED)?;
            Key::Public(check_parsed_key(key, normalized)?)
        }
        (KeyData::Bytes(..), _, &Params::NamedCurve(Some(curve))) => {
            Key::Public(ec::import_raw_public(curve.nid(), &bytes).ok_or_else(invalid_raw)?)
        }
        (KeyData::Bytes(..), KeyClass::Okp(it) | KeyClass::Akp(it), _) if is_private => {
            Key::Private(it.import_raw_private(&bytes).ok_or_else(invalid_raw)?)
        }
        (KeyData::Bytes(..), KeyClass::Okp(it) | KeyClass::Akp(it), _) => {
            Key::Public(it.import_raw_public(&bytes).ok_or_else(invalid_raw)?)
        }
        (KeyData::Bytes(..), ..) => return Ok(None),
    }))
}

fn is_valid_key_length(class: KeyClass, len: usize) -> bool {
    match class {
        KeyClass::Aes => matches!(len, 16 | 24 | 32),
        KeyClass::ChaCha20Poly1305 => len == CHACHA20_POLY1305_KEY_LENGTH,
        KeyClass::Hmac => len != 0,
        _ => true,
    }
}

/// `None` if the algorithm does not have the format.
fn import_secret(
    data: KeyData<'_>,
    normalized: &NormalizedAlgorithm,
    is_extractable: bool,
    usages: KeyUsages,
) -> Result<Option<Key>> {
    use ErrorKind::{DataError, SyntaxError};
    let (algorithm, class) = (normalized.algorithm, normalized.algorithm.key_class());
    if is_extractable && matches!(class, KeyClass::Kdf) {
        let name = algorithm.name();
        return Err(SyntaxError.with_message(format!("{name} keys are not extractable")));
    }
    algorithm.check_allowed_usages(usages, algorithm.allowed_usages().private)?;
    let check_key_length = |len| {
        let message = match class {
            KeyClass::Hmac => "Zero-length key is not supported",
            _ => "Invalid key length",
        };
        ensure(is_valid_key_length(class, len), DataError, message)?;
        match normalized.params {
            Params::HmacImport {
                length: Some(length),
                ..
            } => ensure(length as usize / 8 == len, DataError, "Invalid key length"),
            _ => Ok(()),
        }
    };
    match (data, class) {
        (KeyData::KeyObject(key @ Key::Secret(secret)), _) => {
            check_key_length(secret.len())?;
            Ok(Some(key.clone()))
        }
        (KeyData::Bytes(KeyFormat::Raw, _), KeyClass::ChaCha20Poly1305)
        | (KeyData::Jwk(_), KeyClass::Kdf) => Ok(None),
        (KeyData::Bytes(KeyFormat::Raw | KeyFormat::RawSecret, bytes), _) => {
            check_key_length(bytes.len())?;
            Ok(Some(Key::new_secret(SensitiveBytes::try_copy(bytes)?)))
        }
        (KeyData::Jwk(jwk), _) => {
            jwk.validate(algorithm, is_extractable, usages)?;
            let k = jwk.to_secret()?;
            let len = k.as_ref().map_or(0, |it| it.len());
            // The `alg` of AES depends on the length, so check the length first.
            if matches!(class, KeyClass::Aes) {
                check_key_length(len)?;
            }
            jwk.check_alg(algorithm.jwk_alg(normalized.hash(), len))?;
            check_key_length(len)?;
            Ok(k.map(Key::new_secret))
        }
        _ => Ok(None),
    }
}

pub fn import_key(
    mut data: KeyData<'_>,
    normalized: &NormalizedAlgorithm,
    is_extractable: bool,
    usages: KeyUsages,
) -> Result<CryptoKey> {
    let _clear = ClearErrorOnReturn::new();
    let algorithm = normalized.algorithm;
    match (&mut data, algorithm.key_class()) {
        (KeyData::Bytes(format @ KeyFormat::RawPublic, _), KeyClass::Ec | KeyClass::Okp(_)) => {
            *format = KeyFormat::Raw;
        }
        // `toCryptoKey()` has separate algorithm lists for secret and asymmetric keys. AES-CFB is in neither.
        (KeyData::KeyObject(key), _)
            if algorithm.is_asymmetric() != key.as_asymmetric().is_some()
                || algorithm == Algorithm::AesCfb =>
        {
            return Err(Error::unrecognized_name());
        }
        _ => {}
    }
    normalized.validate()?;
    let key = if algorithm.is_asymmetric() {
        import_asymmetric(data, normalized, is_extractable, usages)?
    } else {
        import_secret(data, normalized, is_extractable, usages)?
    };
    let Some(key) = key else {
        let format = match data {
            KeyData::Bytes(format, _) => format,
            _ => KeyFormat::Jwk,
        };
        let (name, format) = (algorithm.name(), format.name());
        return Err(ErrorKind::NotSupportedError
            .with_message(format!("Unable to import {name} using {format} format")));
    };
    if usages.is_empty() && key.key_type() != KeyType::Public {
        let key_type = key.key_type().name();
        return Err(ErrorKind::SyntaxError.with_message(format!(
            "Usages cannot be empty when importing a {key_type} key."
        )));
    }
    Ok(CryptoKey {
        algorithm,
        hash: normalized.hash(),
        is_extractable,
        usages,
        key,
    })
}

pub fn get_public_key(key: &CryptoKey, usages: KeyUsages) -> Result<CryptoKey> {
    let private = match &key.key {
        Key::Private(private) => private,
        Key::Public(_) => {
            return Err(ErrorKind::InvalidAccessError.with_message("key must be a private key"));
        }
        Key::Secret(_) => {
            return Err(ErrorKind::NotSupportedError.with_message("key must be a private key"));
        }
    };
    (key.algorithm).check_allowed_usages(usages, key.algorithm.allowed_usages().public)?;
    let _clear = ClearErrorOnReturn::new();
    Ok(CryptoKey {
        is_extractable: true,
        usages,
        key: Key::Public(
            extract_public_key(private)
                .ok_or_else(|| ErrorKind::DataError.with_message(INVALID_KEY_DATA))?,
        ),
        ..*key
    })
}

/// Key material as structured clone serializes it.
pub enum SerializedKey<'a> {
    Secret(&'a [u8]),
    Rsa {
        n: &'a [u8],
        e: &'a [u8],
        private: Option<RsaPrivateComponents<&'a [u8]>>,
    },
    EcPoint(NamedCurve, &'a [u8]),
    EcPkcs8(NamedCurve, &'a [u8]),
    RawPublic(&'a [u8]),
    /// For Ed25519, the public key may follow.
    RawPrivate(&'a [u8]),
    Pkcs8(&'a [u8]),
}

pub fn import_serialized_key(
    algorithm: Algorithm,
    hash: Option<HashAlgorithm>,
    is_extractable: bool,
    usages: KeyUsages,
    serialized: SerializedKey<'_>,
) -> Option<CryptoKey> {
    let _clear = ClearErrorOnReturn::new();
    let class = algorithm.key_class();
    let key = match (serialized, class) {
        (SerializedKey::Secret(bytes), _) if !algorithm.is_asymmetric() => {
            let bytes = Some(bytes).filter(|it| is_valid_key_length(class, it.len()))?;
            Key::new_secret(SensitiveBytes::try_copy(bytes).ok()?)
        }
        (SerializedKey::Rsa { n, e, private }, KeyClass::Rsa) => {
            let components =
                (private.iter()).flat_map(|it| [it.d, it.p, it.q, it.dp, it.dq, it.qi]);
            if components.chain([n, e]).any(<[u8]>::is_empty) {
                return None;
            }
            jwk::import_rsa(n, e, private)?
        }
        (SerializedKey::EcPoint(curve, point), KeyClass::Ec) => {
            Key::Public(ec::import_raw_public(curve.nid(), point)?)
        }
        (SerializedKey::EcPkcs8(curve, der), KeyClass::Ec) => {
            let key = parse_pkcs8(der, class).ok()?;
            let is_valid = named_curve(&key) == Some(curve) && key.ec_key()?.check_key();
            Key::Private(is_valid.then_some(key)?)
        }
        (SerializedKey::RawPublic(raw), KeyClass::Okp(it) | KeyClass::Akp(it)) => {
            Key::Public(it.import_raw_public(raw)?)
        }
        (SerializedKey::RawPrivate(raw), KeyClass::Okp(it)) => {
            match raw.split_at_checked(OKP_PRIVATE_KEY_LENGTH)? {
                (private, []) => Key::Private(it.import_raw_private(private)?),
                (seed, public) if algorithm == Algorithm::Ed25519 => {
                    jwk::import_okp_or_akp(it, public, Some(seed))?
                }
                _ => return None,
            }
        }
        (SerializedKey::Pkcs8(der), KeyClass::Akp(it)) => {
            let key = parse_pkcs8(der, class).ok()?;
            Key::Private((key.id() == it.id()).then_some(key)?)
        }
        _ => return None,
    };
    Some(CryptoKey {
        algorithm,
        hash,
        is_extractable,
        usages,
        key,
    })
}
