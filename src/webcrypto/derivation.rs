use std::sync::Arc;

use bun_boringssl::c::{EVP_MD_size, pbkdf2_hmac};
use bun_boringssl::curve25519::{KEY_LEN, x25519};
use bun_boringssl::digest::hkdf;

use crate::ErrorKind::{InvalidAccess, Operation};
use crate::ec::CURVE_MISMATCH;
use crate::error::{OrFail as _, check_max_len, or_fail_with_cause};
use crate::key::Material;
use crate::{Algorithm, Hash, Key, KeyType, Result, Secret};

/// The limit of OpenSSL, and so of Node.js.
pub(crate) const MAX_INFO_LEN: usize = 1024;

pub enum DeriveParams {
    /// ECDH and X25519.
    Agreement { public: Arc<Key> },
    Hkdf {
        hash: Hash,
        info: Vec<u8>,
        salt: Secret,
    },
    Pbkdf2 {
        hash: Hash,
        iterations: u32,
        salt: Vec<u8>,
    },
}

fn whole_bytes(bits: Option<u32>) -> Result<usize> {
    match bits {
        None => Err(Operation.with("length cannot be null")),
        Some(bits) if bits.is_multiple_of(8) => Ok(bits as usize / 8),
        Some(_) => Err(Operation.with("length must be a multiple of 8")),
    }
}

impl DeriveParams {
    fn check(&self, algorithm: Algorithm, bits: Option<u32>) -> Result<()> {
        match self {
            Self::Agreement { public } => {
                InvalidAccess.unless(
                    public.kind == KeyType::Public,
                    "algorithm.public must be a public key",
                )?;
                InvalidAccess.unless(
                    public.attributes.algorithm == algorithm,
                    "key algorithm mismatch",
                )
            }
            Self::Hkdf { hash, info, .. } => {
                // RFC 5869, 2.3.
                Operation.unless(
                    whole_bytes(bits)? <= 255 * EVP_MD_size(hash.md()),
                    "length exceeds the maximum derived bit length",
                )?;
                check_max_len(info, "algorithm.info", MAX_INFO_LEN)
            }
            &Self::Pbkdf2 { iterations, .. } => {
                let len = whole_bytes(bits)?;
                Operation.unless(iterations != 0, "iterations cannot be zero")?;
                Operation.unless(
                    len == 0 || i32::try_from(iterations).is_ok(),
                    "iterations exceeds the implementation limit",
                )
            }
        }
    }

    /// For `SubtleCrypto.supports`.
    pub fn supports_length(&self, algorithm: Algorithm, bits: Option<u32>) -> bool {
        let max_len = match self {
            Self::Agreement { public } => match public.material {
                Material::Ec(curve, _) => curve.byte_len(),
                _ => KEY_LEN,
            },
            _ => usize::MAX,
        };
        self.check(algorithm, bits).is_ok()
            && bits.is_none_or(|it| it.div_ceil(8) as usize <= max_len)
    }
}

pub struct Derivation {
    key: Arc<Key>,
    params: DeriveParams,
    bits: Option<u32>,
}

impl Derivation {
    pub fn new(key: Arc<Key>, params: DeriveParams, bits: Option<u32>) -> Result<Self> {
        params.check(key.attributes.algorithm, bits)?;
        if let DeriveParams::Agreement { public } = &params {
            InvalidAccess.unless(
                key.kind == KeyType::Private,
                "baseKey must be a private key",
            )?;
            if let (Material::Ec(ours, _), Material::Ec(theirs, _)) =
                (&key.material, &public.material)
            {
                InvalidAccess.unless(ours == theirs, CURVE_MISMATCH)?;
            }
        }
        Ok(Self { key, params, bits })
    }

    pub fn run(&self) -> Result<Secret> {
        match &self.params {
            DeriveParams::Agreement { public } => {
                let shared = match (&self.key.material, &public.material) {
                    (Material::Ec(_, ours), Material::Ec(_, theirs)) => ours.derive(theirs),
                    (Material::Okp(_, ours), Material::Okp(_, theirs)) => x25519(ours, theirs),
                    _ => None,
                };
                first_bits(shared.or_fail()?, self.bits)
            }
            DeriveParams::Hkdf { hash, info, salt } => {
                let len = whole_bytes(self.bits)?;
                or_fail_with_cause(|| hkdf(hash.md(), self.key.secret()?, salt, info, len))
            }
            DeriveParams::Pbkdf2 {
                hash,
                iterations,
                salt,
            } => {
                let len = whole_bytes(self.bits)?;
                or_fail_with_cause(|| {
                    let mut out = Secret::try_zeroed(len)?;
                    pbkdf2_hmac(self.key.secret()?, salt, *iterations, hash.md(), &mut out)
                        .then_some(out)
                })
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
