use std::sync::Arc;

use bun_boringssl::c::{ERR_clear_error, constant_time_eq};
use bun_boringssl::curve25519::{self, KEY_LEN};
use bun_boringssl::digest::hmac;
use bun_boringssl::pkey::RsaPadding;

use crate::ErrorKind::Operation;
use crate::error::OrFail as _;
use crate::key::Material;
use crate::{Cause, Error, Hash, Key, KeyType, Result, Secret, Source};

/// FIPS 204, 5.2.
const MAX_CONTEXT_LEN: usize = 255;

pub enum SignParams<S> {
    Hmac,
    RsassaPkcs1,
    RsaPss { salt_length: u32 },
    Ecdsa { hash: Hash },
    Ed25519,
    MlDsa { context: Option<S> },
}

enum Scheme {
    Hmac,
    Rsa(RsaPadding),
    Ecdsa(Hash),
    Ed25519,
    MlDsa { context: Vec<u8> },
}

impl Scheme {
    fn new(params: SignParams<impl Source>, key: &Key, kind: KeyType) -> Result<Self> {
        let scheme = match params {
            SignParams::Hmac => return Ok(Self::Hmac),
            SignParams::RsassaPkcs1 => Self::Rsa(RsaPadding::Pkcs1),
            SignParams::RsaPss { salt_length } => Self::Rsa(RsaPadding::Pss {
                salt_len: salt_length,
            }),
            SignParams::Ecdsa { hash } => Self::Ecdsa(hash),
            SignParams::Ed25519 => Self::Ed25519,
            SignParams::MlDsa { context } => {
                let context = context.copy()?;
                if context.len() > MAX_CONTEXT_LEN {
                    return Err(Error {
                        cause: Some(Cause::ContextTooLong),
                        ..Operation.into()
                    });
                }
                Self::MlDsa { context }
            }
        };
        key.check_kind(kind)?;
        Ok(scheme)
    }
}

pub struct Signing {
    scheme: Scheme,
    key: Arc<Key>,
    data: Vec<u8>,
}

impl Signing {
    pub fn new<S: Source>(key: Arc<Key>, params: SignParams<S>, data: S) -> Result<Self> {
        Ok(Self {
            scheme: Scheme::new(params, &key, KeyType::Private)?,
            key,
            data: data.copy()?,
        })
    }

    pub fn run(&self) -> Result<Secret> {
        let data = &self.data;
        let signature = match (&self.scheme, &self.key.material) {
            (Scheme::Hmac, Material::Hmac(hash, key)) => {
                hmac(hash.md(), key, data).and_then(|it| Secret::try_copy(&it))
            }
            (Scheme::Rsa(padding), Material::Rsa(hash, key)) => {
                key.rsa_sign(*padding, hash.md(), &hash.digest(data)?)
            }
            (Scheme::Ecdsa(hash), Material::Ec(_, key)) => key.ecdsa_sign(&hash.digest(data)?),
            (Scheme::Ed25519, Material::Okp(_, key)) => {
                curve25519::ed25519_sign(key, data).and_then(|it| Secret::try_copy(&it))
            }
            (Scheme::MlDsa { context }, Material::Akp(key)) => key.sign_message(context, data),
            _ => None,
        };
        signature.or_fail()
    }
}

pub struct Verification {
    scheme: Scheme,
    key: Arc<Key>,
    signature: Vec<u8>,
    data: Vec<u8>,
}

impl Verification {
    pub fn new<S: Source>(
        key: Arc<Key>,
        params: SignParams<S>,
        signature: S,
        data: S,
    ) -> Result<Self> {
        Ok(Self {
            scheme: Scheme::new(params, &key, KeyType::Public)?,
            key,
            signature: signature.copy()?,
            data: data.copy()?,
        })
    }

    pub fn run(&self) -> Result<bool> {
        let (signature, data) = (&self.signature, &self.data);
        let is_valid = match (&self.scheme, &self.key.material) {
            (Scheme::Hmac, Material::Hmac(hash, key)) => {
                hmac(hash.md(), key, data).map(|it| constant_time_eq(&it, signature))
            }
            (Scheme::Rsa(padding), Material::Rsa(..)) if padding.is_salt_too_long() => Some(false),
            (Scheme::Rsa(padding), Material::Rsa(hash, key)) => {
                key.rsa_verify(*padding, hash.md(), signature, &hash.digest(data)?)
            }
            // BoringSSL refuses it too, but by then the data has been hashed.
            (Scheme::Ecdsa(_), Material::Ec(curve, _))
                if signature.len() != 2 * curve.byte_len() =>
            {
                Some(false)
            }
            (Scheme::Ecdsa(hash), Material::Ec(_, key)) => {
                key.ecdsa_verify(signature, &hash.digest(data)?)
            }
            (Scheme::Ed25519, Material::Okp(_, key)) => Some(
                curve25519::ed25519_verify(key, signature, data)
                    && !starts_with_point_of_small_order(key)
                    && !starts_with_point_of_small_order(signature),
            ),
            (Scheme::MlDsa { context }, Material::Akp(key)) => {
                key.verify_message(context, signature, data)
            }
            _ => None,
        };
        if is_valid == Some(false) {
            ERR_clear_error();
        }
        is_valid.or_fail()
    }
}

/// <https://w3c.github.io/webcrypto/#ed25519-operations-verify>, steps 2 and 3.
fn starts_with_point_of_small_order(bytes: &[u8]) -> bool {
    const fn y(low: u8, middle: u8) -> [u8; KEY_LEN] {
        let mut y = [middle; KEY_LEN];
        (y[0], y[KEY_LEN - 1]) = (low, middle & 0x7f);
        y
    }
    /// 0, 1, p - 1, p, p + 1 and the two of order 8.
    const COORDINATES: [[u8; KEY_LEN]; 7] = [
        y(0, 0),
        y(1, 0),
        y(0xec, 0xff),
        y(0xed, 0xff),
        y(0xee, 0xff),
        *b"\xc7\x17\x6a\x70\x3d\x4d\xd8\x4f\xba\x3c\x0b\x76\x0d\x10\x67\x0f\x2a\x20\x53\xfa\x2c\x39\xcc\xc6\x4e\xc7\xfd\x77\x92\xac\x03\x7a",
        *b"\x26\xe8\x95\x8f\xc2\xb2\x27\xb0\x45\xc3\xf4\x89\xf2\xef\x98\xf0\xd5\xdf\xac\x05\xd3\xc6\x33\x39\xb1\x38\x02\x88\x6d\x53\xfc\x05",
    ];
    bytes
        .first_chunk()
        .copied()
        .is_some_and(|mut point: [u8; KEY_LEN]| {
            // The sign of x.
            point[KEY_LEN - 1] &= 0x7f;
            COORDINATES.contains(&point)
        })
}
