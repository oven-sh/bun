//! JSON Web Keys (RFC 7517), without the JSON.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, EC_KEY, EVP_PKEY, MarkPopErrorOnReturn, OwnedBignum, OwnedEcKey, OwnedEvpPkey,
    OwnedRsa, RSA, RsaPrivateComponents, constant_time_eq,
};
use bun_core::{SensitiveBytes, strings};

use crate::ec::{self, NamedCurve};
use crate::key::{AsymmetricKeyType, KeyObjectData, KeyType};
use crate::webcrypto::KeyUsages;

/// In the order of the members of a Web IDL dictionary.
#[derive(Clone, Copy, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum MemberName {
    Alg,
    Crv,
    D,
    Dp,
    Dq,
    E,
    Ext,
    K,
    KeyOps,
    Kty,
    N,
    P,
    Priv,
    Pub,
    Q,
    Qi,
    X,
    Y,
}

impl MemberName {
    pub(crate) fn as_str(self) -> &'static str {
        self.into()
    }
}

pub enum MemberValue<'k> {
    Text(&'static str),
    /// To be encoded as base64url.
    Bytes(SensitiveBytes),
    /// A secret key, encoded like `Bytes`.
    BorrowedBytes(&'k [u8]),
    /// Always `true`: only extractable keys are exported.
    Ext,
    KeyOps(KeyUsages),
}

impl MemberValue<'_> {
    pub fn as_bytes(&self) -> Option<&[u8]> {
        match self {
            Self::Bytes(bytes) => Some(bytes),
            Self::BorrowedBytes(bytes) => Some(bytes),
            Self::Text(_) | Self::Ext | Self::KeyOps(_) => None,
        }
    }
}

pub type Members<'k> = Vec<(MemberName, MemberValue<'k>)>;

/// `alg`, `ext` and `key_ops`
const MEMBERS_ADDED_BY_WEB_CRYPTO: usize = 3;
const RSA_MEMBER_COUNT: usize = 9;
const EC_MEMBER_COUNT: usize = 5;
const OKP_OR_AKP_MEMBER_COUNT: usize = 4;
const OCT_MEMBER_COUNT: usize = 2;

fn export_rsa(rsa: &RSA, key_type: KeyType) -> Option<Members<'static>> {
    let mut members = Members::with_capacity(RSA_MEMBER_COUNT + MEMBERS_ADDED_BY_WEB_CRYPTO);
    members.push((MemberName::Kty, MemberValue::Text("RSA")));
    members.push((MemberName::N, MemberValue::Bytes(rsa.n().to_be_bytes()?)));
    members.push((MemberName::E, MemberValue::Bytes(rsa.e().to_be_bytes()?)));
    if key_type == KeyType::Private {
        let components = rsa.private_components()?;
        for (member, component) in [
            (MemberName::D, components.d),
            (MemberName::P, components.p),
            (MemberName::Q, components.q),
            (MemberName::Dp, components.dp),
            (MemberName::Dq, components.dq),
            (MemberName::Qi, components.qi),
        ] {
            members.push((member, MemberValue::Bytes(component.to_be_bytes()?)));
        }
    }
    Some(members)
}

fn export_ec(ec_key: &EC_KEY, curve: NamedCurve, key_type: KeyType) -> Option<Members<'static>> {
    let group = ec_key.group();
    let (x, y) = group.affine_coordinates(ec_key.public_key()?)?;
    let padded = |it: &BIGNUM| (it.to_be_bytes_padded(group.field_bytes())).map(MemberValue::Bytes);
    let mut members = Members::with_capacity(EC_MEMBER_COUNT + MEMBERS_ADDED_BY_WEB_CRYPTO);
    members.push((MemberName::Kty, MemberValue::Text("EC")));
    members.push((MemberName::X, padded(&x)?));
    members.push((MemberName::Y, padded(&y)?));
    members.push((MemberName::Crv, MemberValue::Text(curve.name())));
    if key_type == KeyType::Private {
        members.push((MemberName::D, padded(ec_key.private_key()?)?));
    }
    Some(members)
}

fn export_okp_or_akp(
    key: &EVP_PKEY,
    asymmetric_key_type: AsymmetricKeyType,
    key_type: KeyType,
) -> Option<Members<'static>> {
    let (kty, [name, public, private]) = if asymmetric_key_type.is_pqc() {
        ("AKP", [MemberName::Alg, MemberName::Pub, MemberName::Priv])
    } else {
        ("OKP", [MemberName::Crv, MemberName::X, MemberName::D])
    };
    let mut members = Members::with_capacity(OKP_OR_AKP_MEMBER_COUNT + MEMBERS_ADDED_BY_WEB_CRYPTO);
    members.push((MemberName::Kty, MemberValue::Text(kty)));
    members.push((
        name,
        MemberValue::Text(asymmetric_key_type.jwk_crv_or_alg()?),
    ));
    members.push((public, MemberValue::Bytes(key.raw_public_key()?.into())));
    if key_type == KeyType::Private {
        let raw = if asymmetric_key_type.is_pqc() {
            key.private_seed()
        } else {
            key.raw_private_key()
        };
        members.push((private, MemberValue::Bytes(raw?)));
    }
    Some(members)
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum ExportJwkError {
    #[error("Unsupported JWK Key Type.")]
    UnsupportedKeyType,
    #[error("Unsupported JWK EC curve: {}.", .0.escape_ascii())]
    UnsupportedCurve(&'static [u8]),
    #[error("Failed to export JWK")]
    Failed,
}

/// In Node's order.
pub fn export(key: &KeyObjectData) -> Result<Members<'_>, ExportJwkError> {
    let key_type = key.key_type();
    let key = match key {
        KeyObjectData::Public(key) | KeyObjectData::Private(key) => key,
        KeyObjectData::Secret(secret) => {
            let mut members =
                Members::with_capacity(OCT_MEMBER_COUNT + MEMBERS_ADDED_BY_WEB_CRYPTO);
            members.push((MemberName::Kty, MemberValue::Text("oct")));
            members.push((MemberName::K, MemberValue::BorrowedBytes(secret)));
            return Ok(members);
        }
    };
    let _pop = MarkPopErrorOnReturn::new();
    let members = if let Some(rsa) = key.rsa() {
        export_rsa(rsa, key_type)
    } else if let Some(ec_key) = key.ec_key() {
        let group = ec_key.group();
        let curve = NamedCurve::from_group(group).ok_or_else(|| {
            ExportJwkError::UnsupportedCurve(ec::curve_short_name(group).unwrap_or_default())
        })?;
        export_ec(ec_key, curve, key_type)
    } else {
        let asymmetric_key_type = AsymmetricKeyType::from_pkey(key)
            .filter(|it| it.is_okp() || it.is_pqc())
            .ok_or(ExportJwkError::UnsupportedKeyType)?;
        export_okp_or_akp(key, asymmetric_key_type, key_type)
    };
    members.ok_or(ExportJwkError::Failed)
}

pub fn import_rsa(
    n: &[u8],
    e: &[u8],
    private: Option<RsaPrivateComponents<&[u8]>>,
) -> Option<KeyObjectData> {
    let _pop = MarkPopErrorOnReturn::new();
    // BoringSSL computes on leading zeros, which the checks of the sizes do not count.
    let bignum = |bytes| OwnedBignum::from_be_bytes(strings::trim_leading_char(bytes, 0));
    let (n, e) = (bignum(n)?, bignum(e)?);
    let Some(components) = private else {
        return OwnedEvpPkey::from_rsa(OwnedRsa::from_public_components(n, e)?)
            .map(KeyObjectData::Public);
    };
    let components = RsaPrivateComponents {
        d: bignum(components.d)?,
        p: bignum(components.p)?,
        q: bignum(components.q)?,
        dp: bignum(components.dp)?,
        dq: bignum(components.dq)?,
        qi: bignum(components.qi)?,
    };
    OwnedEvpPkey::from_rsa(OwnedRsa::from_private_components(n, e, components)?)
        .map(KeyObjectData::Private)
}

pub fn import_ec(nid: c_int, x: &[u8], y: &[u8], d: Option<&[u8]>) -> Option<KeyObjectData> {
    let _pop = MarkPopErrorOnReturn::new();
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    let (x, y) = (
        OwnedBignum::from_be_bytes(x)?,
        OwnedBignum::from_be_bytes(y)?,
    );
    if !key.set_public_key_affine_coordinates(&x, &y) {
        return None;
    }
    let Some(d) = d else {
        return OwnedEvpPkey::from_ec_key(key).map(KeyObjectData::Public);
    };
    if !key.set_private_key(&*OwnedBignum::from_be_bytes(d)?) || !key.check_key() {
        return None;
    }
    OwnedEvpPkey::from_ec_key(key).map(KeyObjectData::Private)
}

pub fn import_okp_or_akp(
    asymmetric_key_type: AsymmetricKeyType,
    public: &[u8],
    private: Option<&[u8]>,
) -> Option<KeyObjectData> {
    let _pop = MarkPopErrorOnReturn::new();
    let Some(private) = private else {
        return asymmetric_key_type
            .import_raw_public(public)
            .map(KeyObjectData::Public);
    };
    let key = asymmetric_key_type.import_raw_private_or_seed(private)?;
    constant_time_eq(&key.raw_public_key()?, public).then_some(KeyObjectData::Private(key))
}
