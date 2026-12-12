//! JSON Web Keys (RFC 7517), without the JSON.

use core::ffi::c_int;

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_boringssl_sys::*;
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, SensitiveBytes};

use crate::key::{Algorithm, Key};
use crate::web::Usages;

/// In the order of the alphabet.
#[derive(Clone, Copy)]
pub enum Name {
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

impl Name {
    pub fn text(self) -> &'static str {
        [
            "alg", "crv", "d", "dp", "dq", "e", "ext", "k", "key_ops", "kty", "n", "p", "priv",
            "pub", "q", "qi", "x", "y",
        ][self as usize]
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
    Operations(Usages),
}

impl Value<'_> {
    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Self::Bytes(bytes) => Some(bytes),
            Self::Secret(bytes) => Some(bytes),
            Self::Text(_) | Self::True | Self::Operations(_) => None,
        }
    }
}

pub type Members<'k> = Vec<(Name, Value<'k>)>;

/// `alg`, `ext` and `key_ops`
const ADDED_BY_WEB_CRYPTO: usize = 3;

pub enum ExportError {
    UnsupportedKeyType,
    UnsupportedCurve(&'static [u8]),
    Failed,
}

fn number(number: &BIGNUM, len: usize) -> Option<Value<'static>> {
    number.to_be_bytes_padded(len).map(Value::Bytes)
}

fn export_rsa(rsa: &RSA, is_private: bool) -> Option<Members<'static>> {
    let mut members = Members::with_capacity(9 + ADDED_BY_WEB_CRYPTO);
    members.push((Name::Kty, Value::Text("RSA")));
    members.push((Name::N, number(rsa.n(), 0)?));
    members.push((Name::E, number(rsa.e(), 0)?));
    if is_private {
        let parts = rsa.private_parts()?;
        for (name, part) in [
            (Name::D, parts.d),
            (Name::P, parts.p),
            (Name::Q, parts.q),
            (Name::Dp, parts.dp),
            (Name::Dq, parts.dq),
            (Name::Qi, parts.qi),
        ] {
            members.push((name, number(part, 0)?));
        }
    }
    Some(members)
}

fn export_ec(ec: &EC_KEY, curve: &'static str, is_private: bool) -> Option<Members<'static>> {
    let (x, y) = ec.group().coordinates_of(ec.public_key()?)?;
    let len = ec.group().field_size();
    let mut members = Members::with_capacity(5 + ADDED_BY_WEB_CRYPTO);
    members.push((Name::Kty, Value::Text("EC")));
    members.push((Name::X, number(&x, len)?));
    members.push((Name::Y, number(&y, len)?));
    members.push((Name::Crv, Value::Text(curve)));
    if is_private {
        members.push((Name::D, number(ec.private_key()?, len)?));
    }
    Some(members)
}

fn export_raw(key: &EVP_PKEY, algorithm: Algorithm, is_private: bool) -> Option<Members<'static>> {
    let (kty, [name, public, private]) = match algorithm.is_post_quantum() {
        true => ("AKP", [Name::Alg, Name::Pub, Name::Priv]),
        false => ("OKP", [Name::Crv, Name::X, Name::D]),
    };
    let mut members = Members::with_capacity(4 + ADDED_BY_WEB_CRYPTO);
    members.push((Name::Kty, Value::Text(kty)));
    members.push((name, Value::Text(algorithm.jwk_name())));
    members.push((public, Value::Bytes(key.raw_public_key()?.into())));
    if is_private {
        let raw = match algorithm.is_post_quantum() {
            true => key.private_seed(),
            false => key.raw_private_key(),
        };
        members.push((private, Value::Bytes(raw?)));
    }
    Some(members)
}

/// In the order that Node.js has them in.
pub fn export(key: &Key) -> Result<Members<'_>, ExportError> {
    let (key, is_private) = match key {
        Key::Public(key) => (key, false),
        Key::Private(key) => (key, true),
        Key::Secret(secret) => {
            let mut members = Members::with_capacity(2 + ADDED_BY_WEB_CRYPTO);
            members.push((Name::Kty, Value::Text("oct")));
            members.push((Name::K, Value::Secret(secret)));
            return Ok(members);
        }
    };
    let _pop = MarkPopErrorOnReturn::enter();
    let members = if let Some(rsa) = key.rsa() {
        export_rsa(rsa, is_private)
    } else if let Some(ec) = key.ec_key() {
        let curve = match ec.group().curve_name() {
            NID_X9_62_prime256v1 => "P-256",
            NID_secp256k1 => "secp256k1",
            NID_secp384r1 => "P-384",
            NID_secp521r1 => "P-521",
            _ => {
                let name = crate::ec::short_name(ec.group());
                return Err(ExportError::UnsupportedCurve(name.unwrap_or_default()));
            }
        };
        export_ec(ec, curve, is_private)
    } else {
        let algorithm = Algorithm::of(key)
            .filter(|it| it.is_octet_key_pair() || it.is_post_quantum())
            .ok_or(ExportError::UnsupportedKeyType)?;
        export_raw(key, algorithm, is_private)
    };
    members.ok_or(ExportError::Failed)
}

pub fn import_rsa(n: &[u8], e: &[u8], private: Option<RsaPrivateParts<&[u8]>>) -> Option<PKey> {
    let _pop = MarkPopErrorOnReturn::enter();
    let number = BigNum::from_be_bytes;
    let (n, e) = (number(n)?, number(e)?);
    PKey::from_rsa(match private {
        None => OwnedRsa::new_public(n, e)?,
        Some(parts) => OwnedRsa::new_private(
            n,
            e,
            RsaPrivateParts {
                d: number(parts.d)?,
                p: number(parts.p)?,
                q: number(parts.q)?,
                dp: number(parts.dp)?,
                dq: number(parts.dq)?,
                qi: number(parts.qi)?,
            },
        )?,
    })
}

pub fn import_ec(nid: c_int, x: &[u8], y: &[u8], d: Option<&[u8]>) -> Option<PKey> {
    let _pop = MarkPopErrorOnReturn::enter();
    let mut key = OwnedEcKey::by_curve_name(nid)?;
    let (x, y) = (BigNum::from_be_bytes(x)?, BigNum::from_be_bytes(y)?);
    let point = key.group().point_at(&x, &y)?;
    let ok = key.set_public_key(&point)
        && d.is_none_or(|d| BigNum::from_be_bytes(d).is_some_and(|d| key.set_private_key(&d)))
        && key.check();
    ok.then(|| PKey::from_ec_key(key))?
}

/// An octet key pair, or an algorithm key pair.
pub fn import_raw(algorithm: Algorithm, public: &[u8], private: Option<&[u8]>) -> Option<PKey> {
    let _pop = MarkPopErrorOnReturn::enter();
    let Some(private) = private else {
        return PKey::from_raw_public_key(algorithm.id(), public);
    };
    let key = algorithm.private_key_from(private)?;
    constant_time_eq(&key.raw_public_key()?, public).then_some(key)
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
