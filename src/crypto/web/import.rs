use core::cmp::Ordering;
use std::collections::BTreeSet;

use bun_boringssl_sys::*;
use bun_core::{RacyBytes, SensitiveBytes, String, WTFString};

use super::{
    Algorithm, Cause, CryptoKey, Curve, Error, ErrorKind, Family, Format, Hash, Normalized, Params,
    Result, Usages, check, public_key_of,
};
use crate::error::Errors;
use crate::jwk;
use crate::key::{self, Key, KeyType};

#[derive(Default)]
pub struct JsonWebKey {
    pub alg: Option<String>,
    pub crv: Option<String>,
    pub d: Option<String>,
    pub dp: Option<String>,
    pub dq: Option<String>,
    pub e: Option<String>,
    pub ext: Option<bool>,
    pub k: Option<String>,
    pub key_ops: Option<KeyOperations>,
    pub kty: Option<String>,
    pub n: Option<String>,
    pub has_oth: bool,
    pub p: Option<String>,
    pub r#priv: Option<String>,
    pub r#pub: Option<String>,
    pub q: Option<String>,
    pub qi: Option<String>,
    pub r#use: Option<String>,
    pub x: Option<String>,
    pub y: Option<String>,
}

struct Hashed(u32, String);

impl Ord for Hashed {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.0.cmp(&other.0))
            .then_with(|| (self.1.to_encoded_slice()).cmp_code_units(other.1.to_encoded_slice()))
    }
}

impl PartialOrd for Hashed {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Hashed {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for Hashed {}

#[derive(Default)]
pub struct KeyOperations {
    known: Usages,
    unknown: BTreeSet<Hashed>,
    has_duplicate: bool,
}

impl KeyOperations {
    pub fn add(&mut self, name: WTFString) {
        if self.has_duplicate {
            return;
        }
        let (hash, name) = (name.hash(), String::from_wtf(name));
        match Usages::by_name(&name) {
            Some(usage) => {
                self.has_duplicate = self.known.contains(usage);
                self.known |= usage;
            }
            None => self.has_duplicate = !self.unknown.insert(Hashed(hash, name)),
        }
    }
}

#[derive(Clone, Copy)]
pub enum KeyData<'a> {
    /// In any format but [`Format::Jwk`].
    Bytes(Format, RacyBytes<'a>),
    Jwk(&'a JsonWebKey),
    /// That of a `KeyObject`.
    Key(&'a Key),
}

const ALG_MISMATCH: &str = "JWK \"alg\" does not match the requested algorithm";

fn is(member: &Option<String>, expected: &str) -> bool {
    (member.as_ref()).is_some_and(|it| it.eq_ascii(expected.as_bytes()))
}

fn decode(member: &Option<String>) -> Option<SensitiveBytes> {
    jwk::decode(member.as_ref()?.to_encoded_slice()).ok()
}

/// `None` if it is there, and cannot be decoded.
fn optional(member: &Option<String>) -> Option<Option<SensitiveBytes>> {
    match member {
        Some(_) => decode(member).map(Some),
        None => Some(None),
    }
}

impl JsonWebKey {
    fn validate(&self, algorithm: Algorithm, is_extractable: bool, usages: Usages) -> Result<()> {
        use ErrorKind::Data;
        let (kty, required): (_, &[_]) = match algorithm.family() {
            Family::Rsa if self.d.is_none() => ("RSA", &[&self.n, &self.e]),
            Family::Rsa => (
                "RSA",
                &[
                    &self.n, &self.e, &self.p, &self.q, &self.dp, &self.dq, &self.qi,
                ],
            ),
            Family::Ec => ("EC", &[&self.crv, &self.x, &self.y]),
            Family::OctetKeyPair(_) => ("OKP", &[&self.crv, &self.x]),
            Family::PostQuantum(_) => ("AKP", &[&self.alg, &self.r#pub]),
            _ => ("oct", &[&self.k]),
        };
        check(self.kty.is_some(), Data, "Invalid keyData")?;
        check(is(&self.kty, kty), Data, "Invalid JWK \"kty\" Parameter")?;
        check(
            required.iter().all(|it| it.is_some()),
            Data,
            "Invalid keyData",
        )?;
        let expected_use = match algorithm.usages().1.contains(Usages::SIGN) {
            true => "sig",
            false => "enc",
        };
        check(
            usages.is_empty() || self.r#use.is_none() || is(&self.r#use, expected_use),
            Data,
            "Invalid JWK \"use\" Parameter",
        )?;
        if let Some(operations) = &self.key_ops {
            check(!operations.has_duplicate, Data, "Duplicate key operation")?;
            check(
                operations.known.contains(usages),
                Data,
                "Key operations and usage mismatch",
            )?;
        }
        check(
            !is_extractable || self.ext != Some(false),
            Data,
            "JWK \"ext\" Parameter and extractable mismatch",
        )
    }

    fn check_alg(&self, expected: Option<&str>) -> Result<()> {
        let matches = self.alg.is_none() || expected.is_some_and(|it| is(&self.alg, it));
        check(matches, ErrorKind::Data, ALG_MISMATCH)
    }

    fn to_rsa_key(&self) -> Option<PKey> {
        let (n, e) = (decode(&self.n)?, decode(&self.e)?);
        // RFC 7518, 6.3.1.1
        let n = n.strip_prefix(&[0]).unwrap_or(&n);
        // BoringSSL has no multi-prime RSA.
        if n.is_empty() || e.is_empty() || self.has_oth {
            return None;
        }
        if self.d.is_none() {
            return jwk::import_rsa(n, &e, None);
        }
        let part = |member| decode(member).filter(|it| !it.is_empty());
        let (d, p, q) = (part(&self.d)?, part(&self.p)?, part(&self.q)?);
        let (dp, dq, qi) = (part(&self.dp)?, part(&self.dq)?, part(&self.qi)?);
        let parts = RsaPrivateParts {
            d: &*d,
            p: &p,
            q: &q,
            dp: &dp,
            dq: &dq,
            qi: &qi,
        };
        jwk::import_rsa(n, &e, Some(parts))
    }

    fn to_asymmetric_key(&self, normalized: &Normalized) -> Result<PKey> {
        use ErrorKind::Data;
        let algorithm = normalized.algorithm;
        let (key, invalid) = match (algorithm.family(), &normalized.params) {
            (Family::OctetKeyPair(kind), _) => {
                let message = "JWK \"crv\" Parameter and algorithm name mismatch";
                check(is(&self.crv, algorithm.name()), Data, message)?;
                if algorithm == Algorithm::Ed25519 && !is(&self.alg, "EdDSA") {
                    self.check_alg(Some("Ed25519"))?;
                }
                let import = || {
                    let (x, d) = (decode(&self.x)?, optional(&self.d)?);
                    // Other libraries append the public key to the seed.
                    let seed = (d.as_deref()).and_then(|it| it.strip_suffix(&x[..]));
                    let seed = seed.filter(|it| it.len() == 32 && algorithm == Algorithm::Ed25519);
                    jwk::import_raw(kind, &x, seed.or(d.as_deref()))
                };
                (import(), "Invalid JWK OKP key")
            }
            (Family::PostQuantum(kind), _) => {
                let message = "JWK \"alg\" Parameter and algorithm name mismatch";
                check(is(&self.alg, algorithm.name()), Data, message)?;
                let import = || {
                    let (public, seed) = (decode(&self.r#pub)?, optional(&self.r#priv)?);
                    jwk::import_raw(kind, &public, seed.as_deref())
                };
                (import(), "Invalid JWK AKP key")
            }
            (_, &Params::Curve(Some(curve))) => {
                let message = "JWK \"crv\" does not match the requested algorithm";
                check(is(&self.crv, curve.name()), Data, message)?;
                if algorithm == Algorithm::Ecdsa {
                    self.check_alg(Some(curve.jwk_alg()))?;
                }
                let import = || {
                    let (x, y, d) = (decode(&self.x)?, decode(&self.y)?, optional(&self.d)?);
                    jwk::import_ec(curve.nid(), &x, &y, d.as_deref())
                };
                (import(), "Invalid JWK EC key")
            }
            _ => {
                self.check_alg(algorithm.jwk_alg(normalized.hash(), 0))?;
                (self.to_rsa_key(), "Invalid JWK RSA key")
            }
        };
        key.ok_or_else(|| Error::invalid_key_data(Cause::InvalidJwk(invalid)))
    }
}

/// The contents of the first element, if it has that tag.
fn take_der<'a>(input: &mut &'a [u8], tag: u8) -> Option<&'a [u8]> {
    let (len, rest) = match **input {
        [first, ..] if first != tag => return None,
        [_, len @ ..=0x7f, ref rest @ ..] | [_, 0x81, len @ 0x80..=0xff, ref rest @ ..] => {
            (usize::from(len), rest)
        }
        _ => return None,
    };
    let contents;
    (contents, *input) = rest.split_at_checked(len)?;
    Some(contents)
}

/// The OID of the curve, and the point. BoringSSL's parser does not know `id-ecDH` (RFC 5480, 2.1.2).
fn parse_ec_spki(mut der: &[u8], algorithm: Algorithm) -> Option<(&[u8], &[u8])> {
    const ID_EC_PUBLIC_KEY: &[u8] = b"\x2a\x86\x48\xce\x3d\x02\x01";
    const ID_EC_DH: &[u8] = b"\x2b\x81\x04\x01\x0c";
    let mut info = take_der(&mut der, 0x30)?;
    let mut identifier = take_der(&mut info, 0x30)?;
    let (oid, curve) = (take_der(&mut identifier, 6)?, take_der(&mut identifier, 6)?);
    let (&unused_bits, point) = take_der(&mut info, 3)?.split_first()?;
    let is_valid = der.is_empty()
        && u32::from(unused_bits) <= point.last()?.trailing_zeros().min(7)
        && info.is_empty()
        && identifier.is_empty()
        && (oid == ID_EC_PUBLIC_KEY || (oid == ID_EC_DH && algorithm == Algorithm::Ecdh));
    is_valid.then_some((curve, point))
}

/// What follows an RSA key is ignored.
fn parse_der(
    mut der: &[u8],
    parse: fn(&mut &[u8]) -> Option<PKey>,
    fallback: &'static str,
) -> Result<PKey> {
    let key = parse(&mut der).filter(|it| der.is_empty() || it.rsa().is_some());
    key.ok_or_else(|| Error::invalid_key_data(Cause::Library(Errors::take(), fallback)))
}

fn parse_pkcs8(der: &[u8], family: Family) -> Result<PKey> {
    let parse = match family {
        Family::Rsa | Family::Ec => PKey::parse_pkcs8_with_attributes,
        _ => PKey::parse_pkcs8,
    };
    parse_der(der, parse, "Failed to read private key")
}

fn ec_public_key(curve: Curve, point: &[u8]) -> Option<PKey> {
    PKey::from_ec_key(crate::ec::public_key(curve.nid(), point)?)
}

fn reject_pkcs8_without_seed(algorithm: Algorithm, der: &[u8]) -> Result<()> {
    let (kind, len) = match algorithm {
        Algorithm::MlDsa44 => ("DSA", 2588),
        Algorithm::MlDsa65 => ("DSA", 4060),
        Algorithm::MlDsa87 => ("DSA", 4924),
        Algorithm::MlKem768 => ("KEM", 2428),
        Algorithm::MlKem1024 => ("KEM", 3196),
        _ => return Ok(()),
    };
    if der.len() != len {
        return Ok(());
    }
    Err(ErrorKind::NotSupported.with(format!(
        "Importing an ML-{kind} PKCS#8 key without a seed is not supported"
    )))
}

fn check_fits(key: &EVP_PKEY, normalized: &Normalized) -> Result<()> {
    let expected = match normalized.algorithm.family() {
        Family::OctetKeyPair(it) | Family::PostQuantum(it) => it,
        Family::Ec => key::Algorithm::Ec,
        _ => key::Algorithm::Rsa,
    };
    check(
        key.id() == expected.id(),
        ErrorKind::Data,
        "Invalid key type",
    )
}

fn check_curve(key: &EVP_PKEY, normalized: &Normalized) -> Result<()> {
    let Params::Curve(curve) = normalized.params else {
        return Ok(());
    };
    check(
        key.ec_key().is_some_and(EC_KEY::check),
        ErrorKind::Data,
        "Invalid keyData",
    )?;
    check(
        Curve::of(key) == curve,
        ErrorKind::Data,
        "Named curve mismatch",
    )
}

/// `None` if the algorithm does not have the format.
fn import_asymmetric(
    data: KeyData<'_>,
    normalized: &Normalized,
    is_extractable: bool,
    usages: Usages,
) -> Result<Option<Key>> {
    let (algorithm, family) = (normalized.algorithm, normalized.algorithm.family());
    let is_private = match (data, family) {
        (KeyData::Key(key), _) => key.key_type() == KeyType::Private,
        (KeyData::Jwk(jwk), Family::PostQuantum(_)) => jwk.r#priv.is_some(),
        (KeyData::Jwk(jwk), _) => jwk.d.is_some(),
        (KeyData::Bytes(Format::Spki, _), _)
        | (KeyData::Bytes(Format::Raw, _), Family::Ec | Family::OctetKeyPair(_))
        | (KeyData::Bytes(Format::RawPublic, _), Family::PostQuantum(_)) => false,
        (KeyData::Bytes(Format::Pkcs8, _), _)
        | (KeyData::Bytes(Format::RawSeed, _), Family::PostQuantum(_)) => true,
        (KeyData::Bytes(..), _) => return Ok(None),
    };
    let (public, private) = algorithm.usages();
    algorithm.check_usages(usages, if is_private { private } else { public })?;
    let invalid_raw = || Error::invalid_key_data(Cause::InvalidKeyData);
    let bytes = match data {
        KeyData::Bytes(_, bytes) => {
            SensitiveBytes::try_copy(bytes).map_err(|_| Error::operation_failed())?
        }
        _ => SensitiveBytes::default(),
    };
    let key = match (data, family, &normalized.params) {
        (KeyData::Key(key), ..) => {
            let Some(key) = key.as_asymmetric() else {
                return Ok(None);
            };
            check_fits(key, normalized)?;
            let key = match is_private {
                true => Some(key.clone()),
                false => public_key_of(key),
            };
            let key = (key.filter(|it| it.rsa().is_none_or(RSA::check)))
                .ok_or_else(|| ErrorKind::Data.with("Invalid keyData"))?;
            check_curve(&key, normalized)?;
            key
        }
        (KeyData::Jwk(jwk), ..) => {
            jwk.validate(algorithm, is_extractable, usages)?;
            jwk.to_asymmetric_key(normalized)?
        }
        (KeyData::Bytes(Format::Pkcs8, _), ..) => {
            reject_pkcs8_without_seed(algorithm, &bytes)?;
            let key = parse_pkcs8(&bytes, family)?;
            check_fits(&key, normalized)?;
            check_curve(&key, normalized)?;
            key
        }
        (KeyData::Bytes(Format::Spki, _), _, &Params::Curve(Some(curve)))
            if let Some((oid, point)) = parse_ec_spki(&bytes, algorithm) =>
        {
            check(oid == curve.oid(), ErrorKind::Data, "Named curve mismatch")?;
            ec_public_key(curve, point).ok_or_else(|| {
                let cause = Cause::Library(Errors::take(), "Failed to read asymmetric key");
                Error::invalid_key_data(cause)
            })?
        }
        (KeyData::Bytes(Format::Spki, _), ..) => {
            let key = parse_der(&bytes, PKey::parse_spki, "Failed to read asymmetric key")?;
            check_fits(&key, normalized)?;
            check_curve(&key, normalized)?;
            key
        }
        (KeyData::Bytes(..), _, &Params::Curve(Some(curve))) => {
            ec_public_key(curve, &bytes).ok_or_else(invalid_raw)?
        }
        (KeyData::Bytes(..), Family::OctetKeyPair(kind) | Family::PostQuantum(kind), _) => {
            let key = match is_private {
                true => kind.private_key_from(&bytes),
                false => PKey::from_raw_public_key(kind.id(), &bytes),
            };
            key.ok_or_else(invalid_raw)?
        }
        (KeyData::Bytes(..), ..) => return Ok(None),
    };
    Ok(Some(match is_private {
        true => Key::Private(key),
        false => Key::Public(key),
    }))
}

fn has_valid_length(family: Family, len: usize) -> bool {
    match family {
        Family::Aes => matches!(len, 16 | 24 | 32),
        Family::ChaCha20Poly1305 => len == 32,
        Family::Hmac => len != 0,
        _ => true,
    }
}

/// `None` if the algorithm does not have the format.
fn import_secret(
    data: KeyData<'_>,
    normalized: &Normalized,
    is_extractable: bool,
    usages: Usages,
) -> Result<Option<Key>> {
    use ErrorKind::{Data, Syntax};
    let (algorithm, family) = (normalized.algorithm, normalized.algorithm.family());
    if is_extractable && matches!(family, Family::Derivation) {
        let name = algorithm.name();
        return Err(Syntax.with(format!("{name} keys are not extractable")));
    }
    algorithm.check_usages(usages, algorithm.usages().1)?;
    let check_length = |len| {
        let message = match family {
            Family::Hmac => "Zero-length key is not supported",
            _ => "Invalid key length",
        };
        check(has_valid_length(family, len), Data, message)?;
        match normalized.params {
            Params::HmacImport {
                length: Some(length),
                ..
            } => check(length as usize / 8 == len, Data, "Invalid key length"),
            _ => Ok(()),
        }
    };
    match (data, family) {
        (KeyData::Key(key @ Key::Secret(secret)), _) => {
            check_length(secret.len())?;
            Ok(Some(key.clone()))
        }
        (KeyData::Bytes(Format::Raw, _), Family::ChaCha20Poly1305)
        | (KeyData::Jwk(_), Family::Derivation) => Ok(None),
        (KeyData::Bytes(Format::Raw | Format::RawSecret, bytes), _) => {
            check_length(bytes.len())?;
            let copy = SensitiveBytes::try_copy(bytes).map_err(|_| Error::operation_failed())?;
            Ok(Some(Key::secret(copy)))
        }
        (KeyData::Jwk(jwk), _) => {
            jwk.validate(algorithm, is_extractable, usages)?;
            let k = decode(&jwk.k).ok_or_else(Error::operation_failed)?;
            if matches!(family, Family::Aes) {
                check_length(k.len())?;
            }
            jwk.check_alg(algorithm.jwk_alg(normalized.hash(), k.len()))?;
            check_length(k.len())?;
            Ok(Some(Key::secret(k)))
        }
        _ => Ok(None),
    }
}

pub fn import_key(
    mut data: KeyData<'_>,
    normalized: &Normalized,
    is_extractable: bool,
    usages: Usages,
) -> Result<CryptoKey> {
    let _clear = ClearErrorOnReturn::enter();
    let algorithm = normalized.algorithm;
    match (&mut data, algorithm.family()) {
        (KeyData::Bytes(format @ Format::RawPublic, _), Family::Ec | Family::OctetKeyPair(_)) => {
            *format = Format::Raw;
        }
        (KeyData::Key(key), _)
            if algorithm.is_asymmetric() == (key.key_type() == KeyType::Secret)
                || algorithm == Algorithm::AesCfb =>
        {
            return Err(ErrorKind::NotSupported.with("Unrecognized algorithm name"));
        }
        _ => {}
    }
    normalized.validate()?;
    let key = match algorithm.is_asymmetric() {
        true => import_asymmetric(data, normalized, is_extractable, usages)?,
        false => import_secret(data, normalized, is_extractable, usages)?,
    };
    let Some(key) = key else {
        let format = match data {
            KeyData::Bytes(format, _) => format,
            _ => Format::Jwk,
        };
        let (name, format) = (algorithm.name(), format.name());
        return Err(
            ErrorKind::NotSupported.with(format!("Unable to import {name} using {format} format"))
        );
    };
    if usages.is_empty() && key.key_type() != KeyType::Public {
        let kind = key.key_type().name();
        return Err(ErrorKind::Syntax.with(format!(
            "Usages cannot be empty when importing a {kind} key."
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

pub fn get_public_key(key: &CryptoKey, usages: Usages) -> Result<CryptoKey> {
    let private = match &key.key {
        Key::Private(private) => private,
        Key::Public(_) => return Err(ErrorKind::InvalidAccess.with("key must be a private key")),
        Key::Secret(_) => return Err(ErrorKind::NotSupported.with("key must be a private key")),
    };
    (key.algorithm).check_usages(usages, key.algorithm.usages().0)?;
    let _clear = ClearErrorOnReturn::enter();
    Ok(CryptoKey {
        is_extractable: true,
        usages,
        key: Key::Public(
            public_key_of(private).ok_or_else(|| ErrorKind::Data.with("Invalid keyData"))?,
        ),
        ..*key
    })
}

/// How a structured clone stores what is secret, or public, about a key.
pub enum Cloned<'a> {
    Secret(&'a [u8]),
    Rsa {
        n: &'a [u8],
        e: &'a [u8],
        private: Option<RsaPrivateParts<&'a [u8]>>,
    },
    EcPoint(Curve, &'a [u8]),
    EcPkcs8(Curve, &'a [u8]),
    RawPublic(&'a [u8]),
    /// That of Ed25519 may be followed by the public key.
    RawPrivate(&'a [u8]),
    Pkcs8(&'a [u8]),
}

pub fn import_clone(
    algorithm: Algorithm,
    hash: Option<Hash>,
    is_extractable: bool,
    usages: Usages,
    cloned: Cloned<'_>,
) -> Option<CryptoKey> {
    let _clear = ClearErrorOnReturn::enter();
    let family = algorithm.family();
    let key = match (cloned, family) {
        (Cloned::Secret(bytes), _) if !algorithm.is_asymmetric() => {
            let bytes = Some(bytes).filter(|it| has_valid_length(family, it.len()))?;
            Key::secret(SensitiveBytes::try_copy(bytes).ok()?)
        }
        (Cloned::Rsa { n, e, private }, Family::Rsa) => {
            let parts = (private.iter()).flat_map(|it| [it.d, it.p, it.q, it.dp, it.dq, it.qi]);
            if parts.chain([n, e]).any(<[u8]>::is_empty) {
                return None;
            }
            match private {
                Some(_) => Key::Private(jwk::import_rsa(n, e, private)?),
                None => Key::Public(jwk::import_rsa(n, e, None)?),
            }
        }
        (Cloned::EcPoint(curve, point), Family::Ec) => Key::Public(ec_public_key(curve, point)?),
        (Cloned::EcPkcs8(curve, der), Family::Ec) => {
            let key = parse_pkcs8(der, family).ok()?;
            let is_valid = Curve::of(&key) == Some(curve) && key.ec_key()?.check();
            Key::Private(is_valid.then_some(key)?)
        }
        (Cloned::RawPublic(raw), Family::OctetKeyPair(kind) | Family::PostQuantum(kind)) => {
            Key::Public(PKey::from_raw_public_key(kind.id(), raw)?)
        }
        (Cloned::RawPrivate(raw), Family::OctetKeyPair(kind)) => {
            Key::Private(match raw.split_at_checked(32)? {
                (private, []) => kind.private_key_from(private)?,
                (private, public) if algorithm == Algorithm::Ed25519 => {
                    jwk::import_raw(kind, public, Some(private))?
                }
                _ => return None,
            })
        }
        (Cloned::Pkcs8(der), Family::PostQuantum(kind)) => {
            let key = parse_pkcs8(der, family).ok()?;
            Key::Private((key.id() == kind.id()).then_some(key)?)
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
