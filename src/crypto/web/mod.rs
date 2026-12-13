//! The Web Crypto API. The checks, their order and their messages are those of Node.js.

mod algorithm;
mod error;
mod export;
mod generate;
mod import;
mod jwk;
mod operations;

pub use algorithm::{
    Algorithm, Dictionary, Family, HashAlgorithm, NormalizedAlgorithm, Operation, Params,
};
pub use error::{Cause, Error, ErrorKind, Result};
pub use export::{ExportedKey, export_key, export_pkcs8};
pub use generate::{GenerateKeyOperation, GeneratedKey};
pub use import::{ClonedKey, KeyData, get_public_key, import_cloned_key, import_key};
pub use jwk::{JsonWebKey, KeyOps, jwk_to_json};
pub use operations::{
    CipherOperation, DeriveBitsOperation, SignOperation, can_derive, check_digest_input,
    decapsulate, encapsulate,
};

use bun_boringssl_sys::{EVP_PKEY, OwnedEcKey, OwnedEvpPkey};
use strum::VariantArray as _;

use crate::ec::NamedCurve;
use crate::key::{Key, KeyType};

/// In the order of `CryptoKey.usages`.
#[derive(enumset::EnumSetType, strum::IntoStaticStr)]
#[strum(serialize_all = "camelCase")]
pub enum KeyUsage {
    Encrypt,
    Decrypt,
    Sign,
    Verify,
    DeriveKey,
    DeriveBits,
    WrapKey,
    UnwrapKey,
    EncapsulateKey,
    EncapsulateBits,
    DecapsulateKey,
    DecapsulateBits,
}

pub type KeyUsages = enumset::EnumSet<KeyUsage>;

impl KeyUsage {
    pub fn from_name(name: &bun_core::String) -> Option<Self> {
        (KeyUsages::all().iter()).find(|it| name.eq_ascii(it.name().as_bytes()))
    }

    fn name(self) -> &'static str {
        self.into()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray)]
#[strum(serialize_all = "kebab-case")]
pub enum KeyFormat {
    Raw,
    RawPublic,
    RawSeed,
    RawSecret,
    RawPrivate,
    Pkcs8,
    Spki,
    Jwk,
}

impl KeyFormat {
    pub fn from_name(name: &bun_core::String) -> Option<Self> {
        (Self::VARIANTS.iter().copied()).find(|it| name.eq_ascii(it.name().as_bytes()))
    }

    fn name(self) -> &'static str {
        self.into()
    }
}

/// The key is one that the algorithm works with.
#[derive(Clone, PartialEq)]
pub struct CryptoKey {
    algorithm: Algorithm,
    /// For HMAC and RSA.
    hash: Option<HashAlgorithm>,
    is_extractable: bool,
    usages: KeyUsages,
    key: Key,
}

impl CryptoKey {
    pub fn algorithm(&self) -> Algorithm {
        self.algorithm
    }

    pub fn hash(&self) -> Option<HashAlgorithm> {
        self.hash
    }

    pub fn is_extractable(&self) -> bool {
        self.is_extractable
    }

    pub fn usages(&self) -> KeyUsages {
        self.usages
    }

    pub fn key(&self) -> &Key {
        &self.key
    }

    pub fn key_type(&self) -> KeyType {
        self.key.key_type()
    }

    pub fn curve(&self) -> Option<NamedCurve> {
        named_curve(self.key.as_asymmetric()?)
    }

    fn require_public(&self, message: &'static str) -> Result<&OwnedEvpPkey> {
        match &self.key {
            Key::Public(key) => Ok(key),
            _ => Err(ErrorKind::InvalidAccessError.with_message(message)),
        }
    }

    fn require_private(&self, message: &'static str) -> Result<&OwnedEvpPkey> {
        match &self.key {
            Key::Private(key) => Ok(key),
            _ => Err(ErrorKind::InvalidAccessError.with_message(message)),
        }
    }
}

fn named_curve(key: &EVP_PKEY) -> Option<NamedCurve> {
    NamedCurve::from_group(key.ec_key()?.group())
}

/// One that shares nothing with the private key, and is not compressed when it is encoded.
fn extract_public_key(key: &EVP_PKEY) -> Option<OwnedEvpPkey> {
    let Some(ec) = key.ec_key() else {
        return key.copy_public_key();
    };
    let mut public = OwnedEcKey::new_by_curve_name(ec.group().curve_nid())?;
    (public.set_public_key(ec.public_key()?)).then(|| OwnedEvpPkey::from_ec_key(public))?
}
