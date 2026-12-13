//! JSON Web Keys (RFC 7517), without the JSON.

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl_sys::{
    BIGNUM, EC_KEY, EVP_PKEY, MarkPopErrorOnReturn, OwnedBignum, OwnedEcKey, OwnedEvpPkey,
    OwnedRsa, RSA, RsaPrivateParts, constant_time_eq,
};
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, SensitiveBytes};

use crate::JwkExportError;
use crate::ec::{self, NamedCurve};
use crate::key::{AsymmetricAlgorithm, Key, KeyType};
use crate::web::KeyUsages;

/// In the order of the alphabet, which the Web Crypto API sorts by.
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
    /// As `Bytes`.
    Secret(&'k [u8]),
    /// Only a key that is extractable gets exported.
    True,
    KeyOps(KeyUsages),
}

impl Value<'_> {
    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Self::Bytes(bytes) => Some(bytes),
            Self::Secret(bytes) => Some(bytes),
            Self::Text(_) | Self::True | Self::KeyOps(_) => None,
        }
    }
}

pub type Members<'k> = Vec<(Member, Value<'k>)>;

/// `alg`, `ext` and `key_ops`
const ADDED_BY_WEB_CRYPTO: usize = 3;

fn number(value: &BIGNUM, len: usize) -> Option<Value<'static>> {
    value.to_be_bytes_padded(len).map(Value::Bytes)
}

fn export_rsa(rsa: &RSA, key_type: KeyType) -> Option<Members<'static>> {
    let mut members = Members::with_capacity(9 + ADDED_BY_WEB_CRYPTO);
    members.push((Member::Kty, Value::Text("RSA")));
    members.push((Member::N, number(rsa.n(), 0)?));
    members.push((Member::E, number(rsa.e(), 0)?));
    if key_type == KeyType::Private {
        let parts = rsa.private_parts()?;
        for (name, part) in [
            (Member::D, parts.d),
            (Member::P, parts.p),
            (Member::Q, parts.q),
            (Member::Dp, parts.dp),
            (Member::Dq, parts.dq),
            (Member::Qi, parts.qi),
        ] {
            members.push((name, number(part, 0)?));
        }
    }
    Some(members)
}

fn export_ec(ec: &EC_KEY, curve: NamedCurve, key_type: KeyType) -> Option<Members<'static>> {
    let (x, y) = ec.group().coordinates_of(ec.public_key()?)?;
    let len = ec.group().field_size();
    let mut members = Members::with_capacity(5 + ADDED_BY_WEB_CRYPTO);
    members.push((Member::Kty, Value::Text("EC")));
    members.push((Member::X, number(&x, len)?));
    members.push((Member::Y, number(&y, len)?));
    members.push((Member::Crv, Value::Text(curve.name())));
    if key_type == KeyType::Private {
        members.push((Member::D, number(ec.private_key()?, len)?));
    }
    Some(members)
}

fn export_raw(
    key: &EVP_PKEY,
    algorithm: AsymmetricAlgorithm,
    key_type: KeyType,
) -> Option<Members<'static>> {
    let (kty, [name, public, private]) = if algorithm.is_pqc() {
        ("AKP", [Member::Alg, Member::Pub, Member::Priv])
    } else {
        ("OKP", [Member::Crv, Member::X, Member::D])
    };
    let mut members = Members::with_capacity(4 + ADDED_BY_WEB_CRYPTO);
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

/// In the order that Node.js has them in.
pub fn export(key: &Key) -> Result<Members<'_>, JwkExportError> {
    let key_type = key.key_type();
    let key = match key {
        Key::Public(key) | Key::Private(key) => key,
        Key::Secret(secret) => {
            let mut members = Members::with_capacity(2 + ADDED_BY_WEB_CRYPTO);
            members.push((Member::Kty, Value::Text("oct")));
            members.push((Member::K, Value::Secret(secret)));
            return Ok(members);
        }
    };
    let _pop = MarkPopErrorOnReturn::enter();
    let members = if let Some(rsa) = key.rsa() {
        export_rsa(rsa, key_type)
    } else if let Some(ec) = key.ec_key() {
        let curve = NamedCurve::of(ec.group()).ok_or_else(|| {
            JwkExportError::UnsupportedCurve(ec::short_name(ec.group()).unwrap_or_default())
        })?;
        export_ec(ec, curve, key_type)
    } else {
        let algorithm = AsymmetricAlgorithm::of(key)
            .filter(|it| it.is_okp() || it.is_pqc())
            .ok_or(JwkExportError::UnsupportedKeyType)?;
        export_raw(key, algorithm, key_type)
    };
    members.ok_or(JwkExportError::Failed)
}

pub fn import_rsa(n: &[u8], e: &[u8], private: Option<RsaPrivateParts<&[u8]>>) -> Option<Key> {
    let _pop = MarkPopErrorOnReturn::enter();
    let number = |bytes: &[u8]| OwnedBignum::from_be_bytes(bytes.into());
    let (n, e) = (number(n)?, number(e)?);
    let Some(parts) = private else {
        return OwnedEvpPkey::from_rsa(OwnedRsa::new_public(n, e)?).map(Key::Public);
    };
    let parts = RsaPrivateParts {
        d: number(parts.d)?,
        p: number(parts.p)?,
        q: number(parts.q)?,
        dp: number(parts.dp)?,
        dq: number(parts.dq)?,
        qi: number(parts.qi)?,
    };
    OwnedEvpPkey::from_rsa(OwnedRsa::new_private(n, e, parts)?).map(Key::Private)
}

pub fn import_ec(nid: c_int, x: &[u8], y: &[u8], d: Option<&[u8]>) -> Option<Key> {
    let _pop = MarkPopErrorOnReturn::enter();
    let number = |bytes: &[u8]| OwnedBignum::from_be_bytes(bytes.into());
    let mut key = OwnedEcKey::new_by_curve_name(nid)?;
    let point = key.group().point_at(&*number(x)?, &*number(y)?)?;
    let ok = key.set_public_key(&point)
        && d.is_none_or(|d| number(d).is_some_and(|d| key.set_private_key(&d)))
        && key.check_key();
    let key = ok.then(|| OwnedEvpPkey::from_ec_key(key))??;
    Some(match d {
        Some(_) => Key::Private(key),
        None => Key::Public(key),
    })
}

/// An octet key pair, or an algorithm key pair.
pub fn import_raw(
    algorithm: AsymmetricAlgorithm,
    public: &[u8],
    private: Option<&[u8]>,
) -> Option<Key> {
    let _pop = MarkPopErrorOnReturn::enter();
    let Some(private) = private else {
        return algorithm.import_raw_public(public).map(Key::Public);
    };
    let key = algorithm.import_raw_private(private)?;
    constant_time_eq(&key.raw_public_key()?, public).then_some(Key::Private(key))
}

pub fn decode(text: EncodedSlice<'_>) -> Result<SensitiveBytes, AllocError> {
    crate::decode_base64(text, Alphabet::UrlSafe)
}

pub fn encoded_len(bytes: &[u8]) -> usize {
    bun_base64::url_safe_encode_len(bytes)
}

pub fn encode(bytes: &[u8], to: BorrowedCursor<'_, u8>) {
    bun_simdutf_sys::simdutf::base64::encode(bytes, to, Alphabet::UrlSafe);
}
