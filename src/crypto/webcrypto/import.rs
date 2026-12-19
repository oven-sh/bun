//! `importKey()`, `toCryptoKey()` and structured clone.

use bun_boringssl_sys::{
    Asn1Value, CHACHA20_POLY1305_KEY_LENGTH, ClearErrorOnReturn, EC_KEY, EVP_PKEY,
    MarkPopErrorOnReturn, NID_X9_62_id_ecPublicKey, OwnedAsn1Sequence, OwnedEvpPkey, RSA,
    RsaPrivateComponents,
};
use bun_core::{RacyBytes, SensitiveBytes};

use super::error::{INVALID_KEY_DATA, NAMED_CURVE_MISMATCH, ensure};
use super::{
    Algorithm, Cause, CryptoKey, Error, ErrorKind, HashAlgorithm, JsonWebKey, KeyClass, KeyFormat,
    KeyUsages, NormalizedAlgorithm, Params, Result,
};
use crate::ec::{self, NamedCurve};
use crate::jwk;
use crate::key::{
    AsymmetricKeyType, KeyObjectData, KeyType, OKP_PRIVATE_KEY_LENGTH, READ_PRIVATE_KEY_FAILED,
    READ_PUBLIC_KEY_FAILED,
};

#[derive(Clone, Copy)]
pub enum KeyData<'a> {
    /// In any format but [`KeyFormat::Jwk`].
    Bytes(KeyFormat, RacyBytes<'a>),
    Jwk(&'a JsonWebKey),
    KeyObject(&'a KeyObjectData),
}

/// `None` unless it names a curve and has a point. `EVP_parse_public_key` knows neither `id-ecDH` (RFC 5480, 2.1.2), which
/// WebKit takes and Node does not, nor the curves that BoringSSL lacks, which are a mismatch here.
fn import_ec_spki(
    mut spki: &[u8],
    algorithm: Algorithm,
    curve: NamedCurve,
) -> Option<Result<OwnedEvpPkey>> {
    use Asn1Value::{BitString, Object, Sequence};
    const ID_EC_DH: &[u8] = b"\x2b\x81\x04\x01\x0c";
    let _pop = MarkPopErrorOnReturn::new();
    let info = OwnedAsn1Sequence::parse(&mut spki).filter(|_| spki.is_empty())?;
    let [Sequence(mut identifier), BitString(point)] = info.to_array()? else {
        return None;
    };
    let identifier = OwnedAsn1Sequence::parse(&mut identifier)?;
    let [Object(oid), Object(parameters)] = identifier.to_array()? else {
        return None;
    };
    let is_supported = oid.nid() == Some(NID_X9_62_id_ecPublicKey)
        || (oid.as_bytes() == ID_EC_DH && algorithm == Algorithm::Ecdh);
    is_supported.then(|| {
        ensure(
            parameters.nid() == Some(curve.nid()),
            ErrorKind::DataError,
            NAMED_CURVE_MISMATCH,
        )?;
        ec::import_raw_public(curve.nid(), point).ok_or_else(|| {
            Error::invalid_key_data(Cause::capture_openssl_error(READ_PUBLIC_KEY_FAILED))
        })
    })
}

/// As in WebKit, what follows an RSA key is ignored.
fn import_der_key(
    mut der: &[u8],
    parse: fn(&mut &[u8]) -> Option<OwnedEvpPkey>,
    default_message: &'static str,
) -> Result<OwnedEvpPkey> {
    let key = parse(&mut der).filter(|it| der.is_empty() || it.rsa().is_some());
    key.ok_or_else(|| Error::invalid_key_data(Cause::capture_openssl_error(default_message)))
}

/// As in WebKit, malformed attributes make an RSA or EC key invalid.
fn parse_pkcs8(der: &[u8], class: KeyClass) -> Result<OwnedEvpPkey> {
    let parse = match class {
        KeyClass::Rsa | KeyClass::Ec => OwnedEvpPkey::parse_pkcs8_checking_attributes,
        _ => OwnedEvpPkey::parse_pkcs8,
    };
    import_der_key(der, parse, READ_PRIVATE_KEY_FAILED)
}

/// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/ml_dsa.js#L107-L120
/// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/ml_kem.js#L107-L120
fn reject_pkcs8_without_seed(algorithm: Algorithm, der: &[u8]) -> Result<()> {
    let (scheme, priv_only_len) = match algorithm {
        Algorithm::MlDsa44 => ("ML-DSA", 2588),
        Algorithm::MlDsa65 => ("ML-DSA", 4060),
        Algorithm::MlDsa87 => ("ML-DSA", 4924),
        Algorithm::MlKem768 => ("ML-KEM", 2428),
        Algorithm::MlKem1024 => ("ML-KEM", 3196),
        _ => return Ok(()),
    };
    if der.len() != priv_only_len {
        return Ok(());
    }
    Err(ErrorKind::NotSupportedError.with_message(format!(
        "Importing an {scheme} PKCS#8 key without a seed is not supported"
    )))
}

fn check_asymmetric_key_type(key: &EVP_PKEY, normalized: &NormalizedAlgorithm) -> Result<()> {
    let expected = match normalized.identifier.key_class() {
        KeyClass::Okp(it) | KeyClass::Akp(it) => Some(it),
        KeyClass::Ec => Some(AsymmetricKeyType::Ec),
        KeyClass::Rsa => Some(AsymmetricKeyType::Rsa),
        KeyClass::Aes | KeyClass::Hmac | KeyClass::ChaCha20Poly1305 | KeyClass::Kdf => None,
    };
    ensure(
        expected.is_some_and(|it| it.id() == key.id()),
        ErrorKind::DataError,
        "Invalid key type",
    )
}

fn check_ec_key(key: &EVP_PKEY, normalized: &NormalizedAlgorithm) -> Result<()> {
    let Params::EcKey { named_curve } = normalized.params else {
        return Ok(());
    };
    ensure(
        key.ec_key().is_some_and(EC_KEY::check_key),
        ErrorKind::DataError,
        INVALID_KEY_DATA,
    )?;
    ensure(
        NamedCurve::from_pkey(key) == named_curve,
        ErrorKind::DataError,
        NAMED_CURVE_MISMATCH,
    )
}

fn check_asymmetric_key_type_and_curve(
    key: &EVP_PKEY,
    normalized: &NormalizedAlgorithm,
) -> Result<()> {
    check_asymmetric_key_type(key, normalized)?;
    check_ec_key(key, normalized)
}

fn check_rsa_or_ec_key(key: &EVP_PKEY, normalized: &NormalizedAlgorithm) -> Result<()> {
    ensure(
        key.rsa().is_none_or(RSA::check_key),
        ErrorKind::DataError,
        INVALID_KEY_DATA,
    )?;
    check_ec_key(key, normalized)
}

/// `None` if the algorithm does not have the format.
fn import_asymmetric(
    data: KeyData<'_>,
    normalized: &NormalizedAlgorithm,
    is_extractable: bool,
    usages: KeyUsages,
) -> Result<Option<KeyObjectData>> {
    let (algorithm, class) = (normalized.identifier, normalized.identifier.key_class());
    let key_type = match (data, class) {
        (KeyData::KeyObject(key), _) => key.key_type(),
        (KeyData::Jwk(jwk), _) => jwk.key_type(class),
        (KeyData::Bytes(KeyFormat::Spki, _), _)
        | (KeyData::Bytes(KeyFormat::Raw, _), KeyClass::Ec | KeyClass::Okp(_))
        | (KeyData::Bytes(KeyFormat::RawPublic, _), KeyClass::Akp(_)) => KeyType::Public,
        (KeyData::Bytes(KeyFormat::Pkcs8, _), _)
        | (KeyData::Bytes(KeyFormat::RawSeed, _), KeyClass::Akp(_)) => KeyType::Private,
        (KeyData::Bytes(..), _) => return Ok(None),
    };
    algorithm
        .verify_acceptable_key_use(usages, algorithm.allowed_usages().for_key_type(key_type))?;
    let invalid_raw = || Error::invalid_key_data(Cause::InvalidRawKey);
    let bytes = match data {
        KeyData::Bytes(_, bytes) => SensitiveBytes::try_copy(bytes)?,
        _ => SensitiveBytes::default(),
    };
    Ok(Some(match (data, class, &normalized.params) {
        (KeyData::KeyObject(KeyObjectData::Secret(_)), ..) => return Ok(None),
        (KeyData::KeyObject(KeyObjectData::Private(pkey)), ..) => {
            check_asymmetric_key_type(pkey, normalized)?;
            check_rsa_or_ec_key(pkey, normalized)?;
            KeyObjectData::Private(pkey.clone())
        }
        (KeyData::KeyObject(KeyObjectData::Public(pkey)), ..) => {
            check_asymmetric_key_type(pkey, normalized)?;
            let pkey = (pkey.copy_public())
                .ok_or_else(|| ErrorKind::DataError.with_message(INVALID_KEY_DATA))?;
            check_rsa_or_ec_key(&pkey, normalized)?;
            KeyObjectData::Public(pkey)
        }
        (KeyData::Jwk(jwk), ..) => {
            jwk.validate(algorithm, is_extractable, usages)?;
            jwk.to_asymmetric_key(normalized)?
        }
        (KeyData::Bytes(KeyFormat::Pkcs8, _), ..) => {
            reject_pkcs8_without_seed(algorithm, &bytes)?;
            let key = parse_pkcs8(&bytes, class)?;
            check_asymmetric_key_type_and_curve(&key, normalized)?;
            KeyObjectData::Private(key)
        }
        (
            KeyData::Bytes(KeyFormat::Spki, _),
            _,
            &Params::EcKey {
                named_curve: Some(curve),
            },
        ) if let Some(key) = import_ec_spki(&bytes, algorithm, curve) => {
            KeyObjectData::Public(key?)
        }
        (KeyData::Bytes(KeyFormat::Spki, _), ..) => {
            let key = import_der_key(&bytes, OwnedEvpPkey::parse_spki, READ_PUBLIC_KEY_FAILED)?;
            check_asymmetric_key_type_and_curve(&key, normalized)?;
            KeyObjectData::Public(key)
        }
        (
            KeyData::Bytes(..),
            _,
            &Params::EcKey {
                named_curve: Some(curve),
            },
        ) => KeyObjectData::Public(
            ec::import_raw_public(curve.nid(), &bytes).ok_or_else(invalid_raw)?,
        ),
        (KeyData::Bytes(KeyFormat::RawSeed, _), KeyClass::Akp(it), _) => KeyObjectData::Private(
            it.import_raw_private_or_seed(&bytes)
                .ok_or_else(invalid_raw)?,
        ),
        (KeyData::Bytes(..), KeyClass::Okp(it) | KeyClass::Akp(it), _) => {
            KeyObjectData::Public(it.import_raw_public(&bytes).ok_or_else(invalid_raw)?)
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
) -> Result<Option<KeyObjectData>> {
    use ErrorKind::{DataError, SyntaxError};
    let (algorithm, class) = (normalized.identifier, normalized.identifier.key_class());
    if is_extractable && matches!(class, KeyClass::Kdf) {
        let name = algorithm.name();
        return Err(SyntaxError.with_message(format!("{name} keys are not extractable")));
    }
    algorithm.verify_acceptable_key_use(usages, algorithm.allowed_usages().private_or_secret)?;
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
        (KeyData::KeyObject(key @ KeyObjectData::Secret(secret)), _) => {
            check_key_length(secret.len())?;
            Ok(Some(key.clone()))
        }
        (KeyData::Bytes(KeyFormat::Raw, _), KeyClass::ChaCha20Poly1305)
        | (KeyData::Jwk(_), KeyClass::Kdf) => Ok(None),
        (KeyData::Bytes(KeyFormat::Raw | KeyFormat::RawSecret, bytes), _) => {
            check_key_length(bytes.len())?;
            Ok(Some(KeyObjectData::new_secret(SensitiveBytes::try_copy(
                bytes,
            )?)))
        }
        (KeyData::Jwk(jwk), _) => {
            jwk.validate(algorithm, is_extractable, usages)?;
            let secret = jwk.to_secret_bytes()?;
            let len = secret.as_ref().map_or(0, |it| it.len());
            let alg = algorithm.jwk_alg(normalized.hash(), Some(len));
            // The `alg` of AES depends on the length.
            if matches!(class, KeyClass::Aes) {
                check_key_length(len)?;
                jwk.check_alg(alg)?;
            } else {
                jwk.check_alg(alg)?;
                check_key_length(len)?;
            }
            Ok(secret.map(KeyObjectData::new_secret))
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
    let algorithm = normalized.identifier;
    match (&mut data, algorithm.key_class()) {
        // An alias, as in Node's `aliasKeyFormat`.
        (KeyData::Bytes(format @ KeyFormat::RawPublic, _), KeyClass::Ec | KeyClass::Okp(_)) => {
            *format = KeyFormat::Raw;
        }
        // `toCryptoKey()` has separate algorithm lists for secret and asymmetric keys. AES-CFB is in neither.
        (KeyData::KeyObject(key), _)
            if algorithm.is_asymmetric() != key.as_asymmetric().is_some()
                || algorithm == Algorithm::AesCfb =>
        {
            return Err(Error::unrecognized_algorithm_name());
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
        handle: key,
    })
}

/// The arguments of `importKey()` except `keyData`.
pub struct ImportKeyOperation {
    pub format: KeyFormat,
    pub algorithm: NormalizedAlgorithm,
    pub is_extractable: bool,
    pub usages: KeyUsages,
}

impl ImportKeyOperation {
    fn import(&self, data: KeyData<'_>) -> Result<CryptoKey> {
        import_key(data, &self.algorithm, self.is_extractable, self.usages)
    }

    pub fn import_jwk(&self, jwk: &JsonWebKey) -> Result<CryptoKey> {
        self.import(KeyData::Jwk(jwk))
    }

    pub fn import_bytes(&self, bytes: RacyBytes<'_>) -> Result<CryptoKey> {
        self.import(KeyData::Bytes(self.format, bytes))
    }
}

pub enum StructuredCloneKey<'a> {
    Secret(&'a [u8]),
    Rsa {
        n: &'a [u8],
        e: &'a [u8],
        private: Option<RsaPrivateComponents<&'a [u8]>>,
    },
    /// A point.
    EcPublic(NamedCurve, &'a [u8]),
    /// PKCS #8
    EcPrivate(NamedCurve, &'a [u8]),
    OkpOrAkpPublic(&'a [u8]),
    /// For Ed25519, the public key may follow.
    OkpPrivate(&'a [u8]),
    /// PKCS #8
    AkpPrivate(&'a [u8]),
}

pub fn import_structured_clone_key(
    algorithm: Algorithm,
    hash: Option<HashAlgorithm>,
    is_extractable: bool,
    usages: KeyUsages,
    serialized: StructuredCloneKey<'_>,
) -> Option<CryptoKey> {
    let _clear = ClearErrorOnReturn::new();
    let class = algorithm.key_class();
    let key = match (serialized, class) {
        (StructuredCloneKey::Secret(bytes), _) if !algorithm.is_asymmetric() => {
            let bytes = Some(bytes).filter(|it| is_valid_key_length(class, it.len()))?;
            KeyObjectData::new_secret(SensitiveBytes::try_copy(bytes).ok()?)
        }
        (StructuredCloneKey::Rsa { n, e, private }, KeyClass::Rsa) => {
            let components =
                (private.iter()).flat_map(|it| [it.d, it.p, it.q, it.dp, it.dq, it.qi]);
            if components.chain([n, e]).any(<[u8]>::is_empty) {
                return None;
            }
            jwk::import_rsa(n, e, private)?
        }
        (StructuredCloneKey::EcPublic(curve, point), KeyClass::Ec) => {
            KeyObjectData::Public(ec::import_raw_public(curve.nid(), point)?)
        }
        (StructuredCloneKey::EcPrivate(curve, der), KeyClass::Ec) => {
            let key = parse_pkcs8(der, class).ok()?;
            let is_valid = NamedCurve::from_pkey(&key) == Some(curve) && key.ec_key()?.check_key();
            KeyObjectData::Private(is_valid.then_some(key)?)
        }
        (StructuredCloneKey::OkpOrAkpPublic(raw), KeyClass::Okp(it) | KeyClass::Akp(it)) => {
            KeyObjectData::Public(it.import_raw_public(raw)?)
        }
        (StructuredCloneKey::OkpPrivate(raw), KeyClass::Okp(it)) => {
            match raw.split_at_checked(OKP_PRIVATE_KEY_LENGTH)? {
                (private, []) => KeyObjectData::Private(it.import_raw_private_or_seed(private)?),
                (seed, public) if algorithm == Algorithm::Ed25519 => {
                    jwk::import_okp_or_akp(it, public, Some(seed))?
                }
                _ => return None,
            }
        }
        (StructuredCloneKey::AkpPrivate(der), KeyClass::Akp(it)) => {
            let key = parse_pkcs8(der, class).ok()?;
            KeyObjectData::Private((key.id() == it.id()).then_some(key)?)
        }
        _ => return None,
    };
    Some(CryptoKey {
        algorithm,
        hash,
        is_extractable,
        usages,
        handle: key,
    })
}
