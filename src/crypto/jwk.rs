//! JSON Web Keys (RFC 7517), without the JSON.

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl_sys::{
    BIGNUM, EC_KEY, EVP_PKEY, MarkPopErrorOnReturn, OwnedBignum, OwnedEcKey, OwnedEvpPkey,
    OwnedRsa, RSA, RsaPrivateComponents, constant_time_eq,
};
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, SensitiveBytes};

use crate::ExportJwkError;
use crate::ec::{self, NamedCurve};
use crate::key::{AsymmetricAlgorithm, Key, KeyType};
use crate::web::KeyUsages;

/// Alphabetical, which the Web Crypto API sorts by.
#[derive(Clone, Copy, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum Member {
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

impl Member {
    pub(crate) fn name(self) -> &'static str {
        self.into()
    }
}

pub enum Value<'k> {
    Text(&'static str),
    /// To be encoded as base64url.
    Bytes(SensitiveBytes),
    /// A secret key, encoded like `Bytes`.
    BorrowedBytes(&'k [u8]),
    /// `ext`: only extractable keys are exported.
    True,
    KeyOps(KeyUsages),
}

impl Value<'_> {
    pub fn as_bytes(&self) -> Option<&[u8]> {
        match self {
            Self::Bytes(bytes) => Some(bytes),
            Self::BorrowedBytes(bytes) => Some(bytes),
            Self::Text(_) | Self::True | Self::KeyOps(_) => None,
        }
    }
}

pub type Members<'k> = Vec<(Member, Value<'k>)>;

/// `alg`, `ext` and `key_ops`
const WEB_CRYPTO_MEMBER_COUNT: usize = 3;

fn bignum_value(value: &BIGNUM, len: usize) -> Option<Value<'static>> {
    value.to_be_bytes_padded(len).map(Value::Bytes)
}

fn export_rsa(rsa: &RSA, key_type: KeyType) -> Option<Members<'static>> {
    let mut members = Members::with_capacity(9 + WEB_CRYPTO_MEMBER_COUNT);
    members.push((Member::Kty, Value::Text("RSA")));
    members.push((Member::N, bignum_value(rsa.n(), 0)?));
    members.push((Member::E, bignum_value(rsa.e(), 0)?));
    if key_type == KeyType::Private {
        let components = rsa.private_components()?;
        for (member, component) in [
            (Member::D, components.d),
            (Member::P, components.p),
            (Member::Q, components.q),
            (Member::Dp, components.dp),
            (Member::Dq, components.dq),
            (Member::Qi, components.qi),
        ] {
            members.push((member, bignum_value(component, 0)?));
        }
    }
    Some(members)
}

fn export_ec(ec: &EC_KEY, curve: NamedCurve, key_type: KeyType) -> Option<Members<'static>> {
    let (x, y) = ec.group().affine_coordinates(ec.public_key()?)?;
    let len = ec.group().field_size();
    let mut members = Members::with_capacity(5 + WEB_CRYPTO_MEMBER_COUNT);
    members.push((Member::Kty, Value::Text("EC")));
    members.push((Member::X, bignum_value(&x, len)?));
    members.push((Member::Y, bignum_value(&y, len)?));
    members.push((Member::Crv, Value::Text(curve.name())));
    if key_type == KeyType::Private {
        members.push((Member::D, bignum_value(ec.private_key()?, len)?));
    }
    Some(members)
}

fn export_okp_or_akp(
    key: &EVP_PKEY,
    algorithm: AsymmetricAlgorithm,
    key_type: KeyType,
) -> Option<Members<'static>> {
    let (kty, [name, public, private]) = if algorithm.is_pqc() {
        ("AKP", [Member::Alg, Member::Pub, Member::Priv])
    } else {
        ("OKP", [Member::Crv, Member::X, Member::D])
    };
    let mut members = Members::with_capacity(4 + WEB_CRYPTO_MEMBER_COUNT);
    members.push((Member::Kty, Value::Text(kty)));
    members.push((name, Value::Text(algorithm.jwk_name()?)));
    members.push((public, Value::Bytes(key.raw_public_key()?.into())));
    if key_type == KeyType::Private {
        let raw = if algorithm.is_pqc() {
            key.private_seed()
        } else {
            key.raw_private_key()
        };
        members.push((private, Value::Bytes(raw?)));
    }
    Some(members)
}

/// In Node's order.
pub fn export(key: &Key) -> Result<Members<'_>, ExportJwkError> {
    let key_type = key.key_type();
    let key = match key {
        Key::Public(key) | Key::Private(key) => key,
        Key::Secret(secret) => {
            let mut members = Members::with_capacity(2 + WEB_CRYPTO_MEMBER_COUNT);
            members.push((Member::Kty, Value::Text("oct")));
            members.push((Member::K, Value::BorrowedBytes(secret)));
            return Ok(members);
        }
    };
    let _pop = MarkPopErrorOnReturn::new();
    let members = if let Some(rsa) = key.rsa() {
        export_rsa(rsa, key_type)
    } else if let Some(ec) = key.ec_key() {
        let curve = NamedCurve::from_group(ec.group()).ok_or_else(|| {
            ExportJwkError::UnsupportedCurve(ec::short_name(ec.group()).unwrap_or_default())
        })?;
        export_ec(ec, curve, key_type)
    } else {
        let algorithm = AsymmetricAlgorithm::from_pkey(key)
            .filter(|it| it.is_okp() || it.is_pqc())
            .ok_or(ExportJwkError::UnsupportedKeyType)?;
        export_okp_or_akp(key, algorithm, key_type)
    };
    members.ok_or(ExportJwkError::Failed)
}

pub fn import_rsa(n: &[u8], e: &[u8], private: Option<RsaPrivateComponents<&[u8]>>) -> Option<Key> {
    let _pop = MarkPopErrorOnReturn::new();
    let bignum = |bytes: &[u8]| OwnedBignum::from_be_bytes_trimmed(bytes.into());
    let (n, e) = (bignum(n)?, bignum(e)?);
    let Some(components) = private else {
        return OwnedEvpPkey::from_rsa(OwnedRsa::from_public_components(n, e)?).map(Key::Public);
    };
    let components = RsaPrivateComponents {
        d: bignum(components.d)?,
        p: bignum(components.p)?,
        q: bignum(components.q)?,
        dp: bignum(components.dp)?,
        dq: bignum(components.dq)?,
        qi: bignum(components.qi)?,
    };
    OwnedEvpPkey::from_rsa(OwnedRsa::from_private_components(n, e, components)?).map(Key::Private)
}

pub fn import_ec(nid: c_int, x: &[u8], y: &[u8], d: Option<&[u8]>) -> Option<Key> {
    let _pop = MarkPopErrorOnReturn::new();
    let bignum = |bytes: &[u8]| OwnedBignum::from_be_bytes(bytes.into());
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    let point = key
        .group()
        .point_from_coordinates(&*bignum(x)?, &*bignum(y)?)?;
    let ok = key.set_public_key(&point)
        && d.is_none_or(|d| bignum(d).is_some_and(|d| key.set_private_key(&d)))
        && key.check_key();
    let key = ok.then(|| OwnedEvpPkey::from_ec_key(key))??;
    Some(match d {
        Some(_) => Key::Private(key),
        None => Key::Public(key),
    })
}

pub fn import_okp_or_akp(
    algorithm: AsymmetricAlgorithm,
    public: &[u8],
    private: Option<&[u8]>,
) -> Option<Key> {
    let _pop = MarkPopErrorOnReturn::new();
    let Some(private) = private else {
        return algorithm.import_raw_public(public).map(Key::Public);
    };
    let key = algorithm.import_raw_private(private)?;
    constant_time_eq(&key.raw_public_key()?, public).then_some(Key::Private(key))
}

pub fn decode_base64url(text: EncodedSlice<'_>) -> Result<SensitiveBytes, AllocError> {
    crate::decode_base64(text, Alphabet::UrlSafe)
}

pub fn base64url_len(bytes: &[u8]) -> usize {
    bun_base64::url_safe_encode_len(bytes)
}

pub fn encode_base64url(bytes: &[u8], to: BorrowedCursor<'_, u8>) {
    bun_simdutf_sys::simdutf::base64::encode(bytes, to, Alphabet::UrlSafe);
}
