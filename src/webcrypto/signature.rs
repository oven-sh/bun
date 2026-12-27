use std::sync::Arc;

use bun_boringssl::c::constant_time_eq;
use bun_boringssl::curve25519;
use bun_boringssl::digest::{digest, hmac};
use bun_boringssl::pkey::RsaPadding;

use crate::error::{check_max_len, or_fail_with_cause};
use crate::key::Material;
use crate::{Hash, Key, KeyType, Result, Secret};

/// FIPS 204, 5.2.
pub(crate) const MAX_CONTEXT_LEN: usize = 255;

pub enum SignParams {
    Hmac,
    Rsa(RsaPadding),
    Ecdsa(Hash),
    Ed25519,
    MlDsa { context: Vec<u8> },
}

impl SignParams {
    pub fn check(&self) -> Result<()> {
        match self {
            Self::MlDsa { context } => {
                check_max_len(context, "ContextParams.context", MAX_CONTEXT_LEN)
            }
            _ => Ok(()),
        }
    }

    fn check_with(&self, key: &Key, kind: KeyType) -> Result<()> {
        if !matches!(self, Self::Hmac) {
            key.check_kind(kind)?;
        }
        self.check()
    }
}

pub struct Signing {
    params: SignParams,
    key: Arc<Key>,
    data: Vec<u8>,
}

impl Signing {
    pub fn new(key: Arc<Key>, params: SignParams, data: Vec<u8>) -> Result<Self> {
        params.check_with(&key, KeyType::Private)?;
        Ok(Self { params, key, data })
    }

    pub fn run(&self) -> Result<Secret> {
        let data = &self.data;
        or_fail_with_cause(|| match (&self.params, &self.key.material) {
            (SignParams::Hmac, Material::Hmac(hash, key, _)) => {
                Secret::try_copy(&hmac(hash.md(), key, data)?)
            }
            (SignParams::Rsa(padding), Material::Rsa(hash, key)) => {
                key.rsa_sign(*padding, hash.md(), &digest(hash.md(), data)?)
            }
            (SignParams::Ecdsa(hash), Material::Ec(_, key)) => {
                key.ecdsa_sign(&digest(hash.md(), data)?)
            }
            (SignParams::Ed25519, Material::Okp(_, key)) => {
                Secret::try_copy(&curve25519::ed25519_sign(key, data)?)
            }
            (SignParams::MlDsa { context }, Material::Akp(key)) => key.sign_message(context, data),
            _ => None,
        })
    }
}

pub struct Verification {
    params: SignParams,
    key: Arc<Key>,
    signature: Vec<u8>,
    data: Vec<u8>,
}

impl Verification {
    pub fn new(
        key: Arc<Key>,
        params: SignParams,
        signature: Vec<u8>,
        data: Vec<u8>,
    ) -> Result<Self> {
        params.check_with(&key, KeyType::Public)?;
        Ok(Self {
            params,
            key,
            signature,
            data,
        })
    }

    pub fn run(&self) -> Result<bool> {
        let (signature, data) = (&self.signature, &self.data);
        or_fail_with_cause(|| match (&self.params, &self.key.material) {
            (SignParams::Hmac, Material::Hmac(hash, key, _)) => {
                hmac(hash.md(), key, data).map(|it| constant_time_eq(&it, signature))
            }
            (SignParams::Rsa(padding), Material::Rsa(..)) if padding.is_salt_too_long() => {
                Some(false)
            }
            (SignParams::Rsa(padding), Material::Rsa(hash, key)) => {
                key.rsa_verify(*padding, hash.md(), signature, &digest(hash.md(), data)?)
            }
            // BoringSSL refuses it too, but by then the data has been hashed.
            (SignParams::Ecdsa(_), Material::Ec(curve, _))
                if signature.len() != 2 * curve.byte_len() =>
            {
                Some(false)
            }
            (SignParams::Ecdsa(hash), Material::Ec(_, key)) => {
                key.ecdsa_verify(signature, &digest(hash.md(), data)?)
            }
            (SignParams::Ed25519, Material::Okp(_, key)) => Some(
                curve25519::ed25519_verify(key, signature, data)
                    && !starts_with_point_of_small_order(key)
                    && !starts_with_point_of_small_order(signature),
            ),
            (SignParams::MlDsa { context }, Material::Akp(key)) => {
                key.verify_message(context, signature, data)
            }
            _ => None,
        })
    }
}

/// <https://w3c.github.io/webcrypto/#ed25519-operations-verify>, steps 2 and 3.
fn starts_with_point_of_small_order(bytes: &[u8]) -> bool {
    (bytes.first_chunk()).is_some_and(curve25519::ed25519_has_small_order)
}
