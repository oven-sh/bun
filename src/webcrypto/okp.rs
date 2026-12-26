//! The keys of Ed25519 and X25519.

use bun_boringssl::c::constant_time_eq;
use bun_boringssl::curve25519::{self, KEY_LEN};
use bun_boringssl::pkey::{Der, Kind, Raw, Trailing};

use crate::ErrorKind::{Data, NotSupported};
use crate::error::{OrFail as _, invalid_key_data, invalid_key_type};
use crate::jwk::{ALG_MISMATCH, Member as _};
use crate::key::Material;
use crate::{
    Attributes, Exported, ExportedJwk, Format, Generated, ImportedJwk, Key, KeyData, KeyType, PKey,
    Result, Secret,
};

pub(crate) fn generate(attributes: Attributes, curve: Kind) -> Option<Generated> {
    let (pair, private_len) = match curve {
        Kind::Ed25519 => (
            curve25519::ed25519_pair_from_seed(&Secret::try_random(KEY_LEN)?)?,
            2 * KEY_LEN,
        ),
        _ => (curve25519::x25519_generate_pair()?, KEY_LEN),
    };
    let public = Material::Okp(curve, Secret::try_copy(pair.get(KEY_LEN..)?)?);
    Some(attributes.pair(Material::Okp(curve, pair.truncated(private_len)), public))
}

/// The seed of an Ed25519 key may be followed by its public key. Signing with another would give the seed away.
pub(crate) fn from_bytes(curve: Kind, kind: KeyType, bytes: &[u8]) -> Option<Secret> {
    let (key, rest) = bytes.split_at_checked(KEY_LEN)?;
    if curve == Kind::Ed25519 && kind == KeyType::Private {
        return curve25519::ed25519_pair_from_seed(key)
            .filter(|pair| rest.is_empty() || constant_time_eq(pair, bytes));
    }
    Secret::try_copy(key).filter(|_| rest.is_empty())
}

pub(crate) fn public_of(curve: Kind, private: &[u8]) -> Option<Secret> {
    match curve {
        Kind::Ed25519 => Secret::try_copy(private.get(KEY_LEN..)?),
        _ => Secret::try_copy(&curve25519::x25519_public(private)?),
    }
}

pub(crate) fn to_pkey(curve: Kind, kind: KeyType, bytes: &[u8]) -> Option<PKey> {
    let part = if kind == KeyType::Private {
        Raw::Private
    } else {
        Raw::Public
    };
    PKey::from_raw(curve, part, bytes.get(..KEY_LEN)?)
}

/// All of `der`, which has a key of that kind.
pub(crate) fn parse(format: Der, kind: Kind, der: &[u8]) -> Result<PKey> {
    let key = PKey::from_der(format, der, Trailing::Refuse).ok_or_else(invalid_key_data)?;
    key.is(kind).then_some(key).ok_or_else(invalid_key_type)
}

pub(crate) fn import(attributes: Attributes, curve: Kind, data: KeyData<'_>) -> Result<Key> {
    let kind = data.key_type().ok_or(NotSupported)?;
    attributes.check_usages_to_import(kind)?;
    let bytes = match data {
        KeyData::Jwk(jwk) => {
            let name = attributes.algorithm.name();
            jwk.check_use(attributes)?;
            Data.unless(
                jwk.crv.is_absent_or(name),
                "JWK \"crv\" Parameter and algorithm name mismatch",
            )?;
            if curve == Kind::Ed25519 {
                Data.unless(
                    jwk.alg.is_absent_or(name) || jwk.alg.is("EdDSA"),
                    ALG_MISMATCH,
                )?;
            }
            from_jwk(attributes, curve, jwk)
        }
        KeyData::Bytes(Format::Spki, der) => parse(Der::Spki, curve, der)?.to_raw(Raw::Public),
        KeyData::Bytes(Format::Pkcs8, der) => from_private_pkey(&parse(Der::Pkcs8, curve, der)?),
        KeyData::Bytes(_, bytes) => from_bytes(curve, kind, bytes),
    };
    let bytes = bytes.ok_or_else(invalid_key_data)?;
    Ok(attributes.key(kind, Material::Okp(curve, bytes)))
}

fn from_private_pkey(key: &PKey) -> Option<Secret> {
    let private = key.to_raw(Raw::Private)?;
    if !key.is(Kind::Ed25519) {
        return Some(private);
    }
    // The parser has computed it from the seed.
    Secret::try_concat(&[&private, &key.to_raw(Raw::Public)?])
}

fn from_jwk(attributes: Attributes, curve: Kind, jwk: &ImportedJwk) -> Option<Secret> {
    jwk.check("OKP", &[&jwk.crv], attributes).ok()?;
    let x = jwk.x.decode_leniently()?;
    if jwk.d.is_none() {
        return from_bytes(curve, KeyType::Public, &x);
    }
    let private = from_bytes(curve, KeyType::Private, &jwk.d.decode_leniently()?)?;
    constant_time_eq(&x, &public_of(curve, &private)?).then_some(private)
}

pub(crate) fn export(key: &Key, curve: Kind, bytes: &[u8], format: Format) -> Result<Exported> {
    // RFC 8410. An `EVP_PKEY` would compute the public key first.
    let arc = if curve == Kind::Ed25519 { 112 } else { 110 };
    let identifier = [0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, arc];
    let raw = bytes.get(..KEY_LEN).or_fail()?;
    match format {
        Format::Raw => key.export_if(KeyType::Public, || Secret::try_copy(raw)),
        Format::Spki => key.export_if(KeyType::Public, || {
            Secret::try_concat(&[b"\x30\x2a", &identifier, b"\x03\x21\x00", raw])
        }),
        Format::Pkcs8 => key.export_if(KeyType::Private, || {
            Secret::try_concat(&[
                b"\x30\x2e\x02\x01\x00",
                &identifier,
                b"\x04\x22\x04\x20",
                raw,
            ])
        }),
        Format::Jwk => {
            let mut jwk = ExportedJwk::new("OKP", key.attributes);
            jwk.crv = Some(key.attributes.algorithm.name());
            jwk.alg = jwk.crv.filter(|_| curve == Kind::Ed25519);
            let raw = Some(Secret::try_copy(raw).or_fail()?);
            (jwk.d, jwk.x) = match key.kind {
                KeyType::Private => (raw, Some(public_of(curve, bytes).or_fail()?)),
                _ => (None, raw),
            };
            Ok(Exported::Jwk(jwk))
        }
        _ => Err(NotSupported.into()),
    }
}
