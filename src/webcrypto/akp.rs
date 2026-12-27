//! The keys of ML-DSA and ML-KEM.

use bun_boringssl::c::{ERR_get_error, constant_time_eq};
use bun_boringssl::pkey::{Der, Encapsulated, Kind, Raw};

use crate::ErrorKind::{Data, InvalidAccess, NotSupported};
use crate::error::{OrFail as _, invalid_key_data};
use crate::jwk::Member as _;
use crate::key::Material;
use crate::okp::parse;
use crate::{
    Algorithm, Attributes, Cause, Error, Exported, ExportedJwk, Format, ImportedJwk, Key, KeyData,
    KeyType, PKey, Result, Secret, Source,
};

/// About that of `MLDSA44_public_key` and its like: BoringSSL keeps a key expanded.
pub(crate) fn estimated_size(algorithm: Algorithm, kind: KeyType) -> usize {
    let (public_kib, private_kib) = match algorithm {
        Algorithm::MlDsa44 => (4, 16),
        Algorithm::MlDsa65 => (6, 23),
        Algorithm::MlDsa87 => (8, 31),
        Algorithm::MlKem768 => (6, 8),
        Algorithm::MlKem1024 => (10, 12),
        _ => return 0,
    };
    match kind {
        KeyType::Public => public_kib * 1024,
        _ => private_kib * 1024,
    }
}

fn key_type_in(format: Format) -> Option<KeyType> {
    match format {
        Format::Spki | Format::RawPublic => Some(KeyType::Public),
        Format::Pkcs8 | Format::RawSeed => Some(KeyType::Private),
        Format::Raw | Format::RawSecret | Format::Jwk => None,
    }
}

/// Node.js tells a key that is only expanded by its length.
fn check_has_seed(scheme: Kind, pkcs8: &[u8]) -> Result<()> {
    let name = match (scheme, pkcs8.len()) {
        (Kind::MlDsa44, 2588) | (Kind::MlDsa65, 4060) | (Kind::MlDsa87, 4924) => "ML-DSA",
        (Kind::MlKem768, 2428) | (Kind::MlKem1024, 3196) => "ML-KEM",
        _ => return Ok(()),
    };
    Err(NotSupported.with(format!(
        "Importing an {name} PKCS#8 key without a seed is not supported"
    )))
}

pub(crate) fn import(attributes: Attributes, scheme: Kind, data: KeyData<'_>) -> Result<Key> {
    let algorithm = attributes.algorithm;
    let kind = match data {
        KeyData::Jwk(jwk) => {
            jwk.check("AKP", &[&jwk.alg, &jwk.r#pub], attributes)?;
            Data.unless(
                jwk.alg.is(algorithm.name()),
                "JWK \"alg\" Parameter and algorithm name mismatch",
            )?;
            if jwk.r#priv.is_some() {
                KeyType::Private
            } else {
                KeyType::Public
            }
        }
        KeyData::Bytes(format, _) => {
            key_type_in(format).ok_or_else(|| algorithm.unable_to_import(format))?
        }
    };
    attributes.check_usages_to_import(kind)?;
    let from_raw = |part, bytes| PKey::from_raw(scheme, part, bytes).ok_or_else(invalid_key_data);
    let key = match data {
        KeyData::Jwk(jwk) => from_jwk(scheme, jwk).ok_or_else(invalid_key_data),
        KeyData::Bytes(Format::Spki, der) => parse(Der::Spki, scheme, der),
        KeyData::Bytes(Format::Pkcs8, der) => {
            check_has_seed(scheme, der)?;
            parse(Der::Pkcs8, scheme, der)
        }
        KeyData::Bytes(Format::RawSeed, seed) => from_raw(Raw::Seed, seed),
        KeyData::Bytes(_, public) => from_raw(Raw::Public, public),
    };
    let with_cause = |error| Error {
        cause: Some(ERR_get_error())
            .filter(|&it| it != 0)
            .map(Cause::BoringSsl),
        ..error
    };
    Ok(attributes.key(kind, Material::Akp(key.map_err(with_cause)?)))
}

fn from_jwk(scheme: Kind, jwk: &ImportedJwk) -> Option<PKey> {
    let public = jwk.r#pub.decode()?;
    if jwk.r#priv.is_none() {
        return PKey::from_raw(scheme, Raw::Public, &public);
    }
    let key = PKey::from_raw(scheme, Raw::Seed, &jwk.r#priv.decode()?)?;
    constant_time_eq(&key.to_raw(Raw::Public)?, &public).then_some(key)
}

pub(crate) fn export(key: &Key, akp: &PKey, format: Format) -> Result<Exported> {
    let bytes = match (format, key.kind) {
        (Format::Spki, KeyType::Public) => akp.to_der(Der::Spki),
        (Format::RawPublic, KeyType::Public) => akp.to_raw(Raw::Public),
        (Format::Pkcs8, KeyType::Private) => akp.to_der(Der::Pkcs8),
        (Format::RawSeed, KeyType::Private) => akp.to_raw(Raw::Seed),
        (Format::Jwk, kind) => {
            let mut jwk = ExportedJwk::new("AKP", key.attributes);
            jwk.alg = Some(key.attributes.algorithm.name());
            jwk.r#pub = Some(akp.to_raw(Raw::Public).or_fail()?);
            if kind == KeyType::Private {
                jwk.r#priv = Some(akp.to_raw(Raw::Seed).or_fail()?);
            }
            return Ok(Exported::Jwk(jwk));
        }
        _ => return Err(key.unable_to_export(format)),
    };
    bytes.map(Exported::Bytes).or_fail()
}

fn half(key: &Key, kind: KeyType) -> Result<&PKey> {
    key.check_kind(kind)?;
    match &key.material {
        Material::Akp(akp) => Ok(akp),
        _ => Err(InvalidAccess.into()),
    }
}

pub fn encapsulate(key: &Key) -> Result<Encapsulated> {
    half(key, KeyType::Public)?.encapsulate().or_fail()
}

pub fn decapsulate(key: &Key, ciphertext: impl Source) -> Result<Secret> {
    half(key, KeyType::Private)?
        .decapsulate(&ciphertext.copy()?)
        .or_fail()
}
