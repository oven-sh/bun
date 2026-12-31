use std::sync::Arc;

use bun_boringssl::c::pbkdf2_hmac;
use bun_boringssl::curve25519::{KEY_LEN, x25519};
use bun_boringssl::digest::hkdf;

use crate::ErrorKind::{InvalidAccess, Operation};
use crate::ec::CURVE_MISMATCH;
use crate::error::OrFail as _;
use crate::key::Material;
use crate::{Algorithm, Hash, Key, KeyType, Result, Secret, SecretSource, Source};

/// The limit of OpenSSL, and so of Node.js.
const MAX_INFO_LEN: usize = 1024;

pub enum DeriveParams<S, HkdfSalt = S> {
    /// ECDH and X25519.
    Agreement {
        public: Arc<Key>,
    },
    Hkdf {
        hash: Hash,
        info: S,
        salt: HkdfSalt,
    },
    Pbkdf2 {
        hash: Hash,
        iterations: u32,
        salt: S,
    },
}

impl<S> DeriveParams<S> {
    /// For `SubtleCrypto.supports`.
    pub fn supports_length(&self, algorithm: Algorithm, bits: Option<u32>) -> bool {
        let Self::Agreement { public } = self else {
            return bits.is_some_and(|it| it != 0 && it.is_multiple_of(8));
        };
        let len = match (algorithm, &public.material) {
            (Algorithm::X25519, _) => KEY_LEN,
            (_, Material::Ec(curve, _)) => curve.byte_len(),
            _ => return false,
        };
        bits.is_none_or(|it| it as usize <= len * 8)
    }
}

impl<S: Source> DeriveParams<S> {
    pub fn copy(self) -> Result<DeriveParams<Vec<u8>, Secret>> {
        Ok(match self {
            Self::Agreement { public } => DeriveParams::Agreement { public },
            Self::Hkdf { hash, info, salt } => DeriveParams::Hkdf {
                hash,
                info: info.copy()?,
                salt: salt.copy_secret()?,
            },
            Self::Pbkdf2 {
                hash,
                iterations,
                salt,
            } => DeriveParams::Pbkdf2 {
                hash,
                iterations,
                salt: salt.copy()?,
            },
        })
    }
}

enum Method {
    Agreement {
        public: Arc<Key>,
        bits: Option<u32>,
    },
    Hkdf {
        hash: Hash,
        len: usize,
        info: Vec<u8>,
        salt: Secret,
    },
    Pbkdf2 {
        hash: Hash,
        len: usize,
        iterations: u32,
        salt: Vec<u8>,
    },
}

pub struct Derivation {
    key: Arc<Key>,
    method: Method,
}

impl Derivation {
    pub fn new(
        key: Arc<Key>,
        params: DeriveParams<impl Source, impl SecretSource>,
        bits: Option<u32>,
    ) -> Result<Self> {
        let len = || match bits {
            None => Err(Operation.with("length cannot be null")),
            Some(bits) if bits.is_multiple_of(8) => Ok(bits as usize / 8),
            Some(_) => Err(Operation.with("length must be a multiple of 8")),
        };
        let method = match params {
            DeriveParams::Agreement { public } => {
                InvalidAccess.unless(
                    key.kind == KeyType::Private && public.kind == KeyType::Public,
                    "",
                )?;
                InvalidAccess.unless(
                    key.attributes.algorithm == public.attributes.algorithm,
                    "key algorithm mismatch",
                )?;
                if let (Material::Ec(ours, _), Material::Ec(theirs, _)) =
                    (&key.material, &public.material)
                {
                    InvalidAccess.unless(ours == theirs, CURVE_MISMATCH)?;
                }
                Method::Agreement { public, bits }
            }
            DeriveParams::Hkdf { hash, info, salt } => {
                let (len, info) = (len()?, info.copy()?);
                Operation.unless(
                    info.len() <= MAX_INFO_LEN,
                    "algorithm.info must be at most 1024 bytes",
                )?;
                Method::Hkdf {
                    hash,
                    len,
                    info,
                    salt: salt.copy_secret()?,
                }
            }
            DeriveParams::Pbkdf2 {
                hash,
                iterations,
                salt,
            } => Method::Pbkdf2 {
                hash,
                len: len()?,
                iterations,
                salt: salt.copy()?,
            },
        };
        Ok(Self { key, method })
    }

    pub fn run(&self) -> Result<Secret> {
        match &self.method {
            Method::Agreement { public, bits } => {
                let shared = match (&self.key.material, &public.material) {
                    (Material::Ec(_, ours), Material::Ec(_, theirs)) => ours.derive(theirs),
                    (Material::Okp(_, ours), Material::Okp(_, theirs)) => x25519(ours, theirs),
                    _ => None,
                };
                first_bits(shared.or_fail()?, *bits)
            }
            Method::Hkdf {
                hash,
                len,
                info,
                salt,
            } => hkdf(hash.md(), self.key.secret().or_fail()?, salt, info, *len).or_fail(),
            Method::Pbkdf2 {
                hash,
                len,
                iterations,
                salt,
            } => {
                Operation.unless(*iterations != 0, "")?;
                let (password, mut out) = (
                    self.key.secret().or_fail()?,
                    Secret::try_zeroed(*len).or_fail()?,
                );
                pbkdf2_hmac(password, salt, *iterations, hash.md(), &mut out)
                    .then_some(out)
                    .or_fail()
            }
        }
    }
}

fn first_bits(secret: Secret, bits: Option<u32>) -> Result<Secret> {
    let Some(bits) = bits else { return Ok(secret) };
    let len = bits.div_ceil(8) as usize;
    Operation.unless(len <= secret.len(), "derived bit length is too small")?;
    let mut secret = secret.truncated(len);
    if let Some(last) = secret.last_mut() {
        *last &= 0xff << (len * 8 - bits as usize);
    }
    Ok(secret)
}
