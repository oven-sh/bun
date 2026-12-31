//! The keys of ECDSA and ECDH.

use bun_boringssl::asn1::{Element, Sequence};
use bun_boringssl::pkey::{Der, Kind, Trailing};

use crate::ErrorKind::{Data, NotSupported};
use crate::error::{invalid_key_data, invalid_key_type};
use crate::jwk::Member as _;
use crate::key::Material;
use crate::{
    Algorithm, Curve, Exported, ExportedJwk, Format, ImportedJwk, Key, KeyData, KeyType, PKey,
    Result, Secret,
};

pub(crate) const CURVE_MISMATCH: &str = "Named curve mismatch";

// RFC 5480, 2.1.
const ID_EC_PUBLIC_KEY: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const ID_ECDH: &[u8] = &[0x2b, 0x81, 0x04, 0x01, 0x0c];

fn oid(curve: Curve) -> &'static [u8] {
    match curve {
        Curve::P256 => &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07],
        Curve::P384 => &[0x2b, 0x81, 0x04, 0x00, 0x22],
        Curve::P521 => &[0x2b, 0x81, 0x04, 0x00, 0x23],
    }
}

fn ecdsa_alg(curve: Curve) -> &'static str {
    match curve {
        Curve::P256 => "ES256",
        Curve::P384 => "ES384",
        Curve::P521 => "ES512",
    }
}

pub(crate) fn recognized(curve: Option<Curve>) -> Result<Curve> {
    curve.ok_or_else(|| NotSupported.with("Unrecognized namedCurve"))
}

pub(crate) fn import(algorithm: Algorithm, curve: Curve, data: &KeyData<'_>) -> Result<Material> {
    let key = match data {
        KeyData::Jwk(jwk) => {
            Data.unless(
                jwk.crv.is(curve.name()),
                "JWK \"crv\" does not match the requested algorithm",
            )?;
            if algorithm == Algorithm::Ecdsa {
                jwk.check_alg(Some(ecdsa_alg(curve)))?;
            }
            from_jwk(curve, jwk).ok_or_else(invalid_key_data)
        }
        KeyData::Bytes(Format::Spki, der) => from_spki(algorithm, curve, der),
        KeyData::Bytes(Format::Pkcs8, der) => from_pkcs8(curve, der),
        KeyData::Bytes(_, point) => PKey::from_ec_point(curve, point).ok_or_else(invalid_key_data),
    };
    Ok(Material::Ec(curve, key?))
}

fn from_jwk(curve: Curve, jwk: &ImportedJwk) -> Option<PKey> {
    let d = match jwk.d {
        Some(_) => Some(jwk.d.decode()?),
        None => None,
    };
    PKey::from_ec_numbers(curve, &jwk.x.decode()?, &jwk.y.decode()?, d.as_deref())
}

/// Taken apart here because BoringSSL does not know `id-ecDH`.
fn from_spki(algorithm: Algorithm, curve: Curve, der: &[u8]) -> Result<PKey> {
    let info = Sequence::parse(der).ok_or_else(invalid_key_data)?;
    let Some([Element::Sequence(identifier), point]) = info.as_pair() else {
        return Err(invalid_key_data());
    };
    let identifier = Sequence::parse(identifier).ok_or_else(invalid_key_data)?;
    let parameters = match identifier.as_pair() {
        Some([Element::ObjectIdentifier(ID_EC_PUBLIC_KEY), parameters]) => parameters,
        Some([Element::ObjectIdentifier(ID_ECDH), parameters]) if algorithm == Algorithm::Ecdh => {
            parameters
        }
        _ if PKey::from_der(Der::Spki, der, Trailing::Ignore).is_some() => {
            return Err(invalid_key_type());
        }
        _ => return Err(invalid_key_data()),
    };
    let Element::ObjectIdentifier(named_curve) = parameters else {
        return Err(invalid_key_data());
    };
    Data.unless(named_curve == oid(curve), CURVE_MISMATCH)?;
    let Element::BitString(point) = point else {
        return Err(invalid_key_data());
    };
    PKey::from_ec_point(curve, point).ok_or_else(invalid_key_data)
}

pub(crate) fn from_pkcs8(curve: Curve, der: &[u8]) -> Result<PKey> {
    let key = PKey::from_pkcs8_info(der, Trailing::Refuse).ok_or_else(invalid_key_data)?;
    if !key.is(Kind::Ec) {
        return Err(invalid_key_type());
    }
    if !key.is_valid_ec_key() {
        return Err(invalid_key_data());
    }
    Data.unless(key.ec_curve() == Some(curve), CURVE_MISMATCH)?;
    Ok(key)
}

pub(crate) fn export(key: &Key, curve: Curve, ec: &PKey, format: Format) -> Option<Exported> {
    let bytes = match format {
        Format::Spki => ec.to_der(Der::Spki),
        Format::Pkcs8 => ec.to_complete_ec_pkcs8(),
        Format::Jwk => return to_jwk(key, curve, ec).map(Exported::Jwk),
        Format::Raw | Format::RawPublic | Format::RawSecret | Format::RawSeed => ec.ec_point(),
    };
    bytes.map(Exported::Bytes)
}

fn to_jwk(key: &Key, curve: Curve, ec: &PKey) -> Option<Box<ExportedJwk>> {
    let point = ec.ec_point()?;
    let (x, y) = point.get(1..)?.split_at_checked(curve.byte_len())?;
    let mut jwk = ExportedJwk::new("EC", key.attributes);
    jwk.crv = Some(curve.name());
    (jwk.x, jwk.y) = (Some(Secret::try_copy(x)?), Some(Secret::try_copy(y)?));
    if key.kind == KeyType::Private {
        jwk.d = Some(ec.ec_scalar()?.to_padded_bytes(curve.byte_len())?);
    }
    Some(jwk)
}
