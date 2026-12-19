//! The Web Crypto API. The checks, their order and their messages are those of Node.js, except where noted.

mod algorithm;
mod derive_bits;
mod encrypt_decrypt;
mod error;
mod export;
mod generate;
mod import;
mod json_web_key;
mod kem;
mod sign_verify;

pub use algorithm::{
    Algorithm, DictionaryType, HashAlgorithm, KeyClass, MAX_BUFFER_LENGTH, NormalizedAlgorithm,
    Operation, Params, check_data_length,
};
pub use derive_bits::{DeriveBitsOperation, can_derive_bits};
pub use encrypt_decrypt::CipherOperation;
pub use error::{Cause, Error, ErrorKind, Result};
pub use export::{ExportedKey, export_key, to_pkcs8_der_with_public_key};
pub use generate::{GenerateKeyOperation, GeneratedKey};
pub use import::{
    ImportKeyOperation, KeyData, StructuredCloneKey, import_key, import_structured_clone_key,
};
pub use json_web_key::{JsonWebKey, KeyOps, jwk_to_padded_json};
pub use kem::{decapsulate, encapsulate};
pub use sign_verify::SignOperation;

use bun_boringssl_sys::{ClearErrorOnReturn, OwnedEvpPkey};
use bun_core::EncodedSlice;
use strum::VariantArray as _;

use self::error::{ALGORITHM_MISMATCH_CAPITALIZED, INVALID_KEY_DATA, ensure};
use crate::ec::NamedCurve;
use crate::key::{KeyObjectData, KeyType};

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
    pub fn from_name(name: EncodedSlice<'_>) -> Option<Self> {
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
    pub fn from_name(name: EncodedSlice<'_>) -> Option<Self> {
        (Self::VARIANTS.iter().copied()).find(|it| name.eq_ascii(it.name().as_bytes()))
    }

    fn name(self) -> &'static str {
        self.into()
    }
}

/// The key always suits the algorithm.
#[derive(Clone, PartialEq)]
pub struct CryptoKey {
    algorithm: Algorithm,
    /// For HMAC and RSA.
    hash: Option<HashAlgorithm>,
    is_extractable: bool,
    usages: KeyUsages,
    handle: KeyObjectData,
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

    pub fn handle(&self) -> &KeyObjectData {
        &self.handle
    }

    pub fn key_type(&self) -> KeyType {
        self.handle.key_type()
    }

    pub fn named_curve(&self) -> Option<NamedCurve> {
        NamedCurve::from_pkey(self.handle.as_asymmetric()?)
    }

    fn require_public(&self, message: &'static str) -> Result<&OwnedEvpPkey> {
        match &self.handle {
            KeyObjectData::Public(key) => Ok(key),
            _ => Err(ErrorKind::InvalidAccessError.with_message(message)),
        }
    }

    fn require_private(&self, message: &'static str) -> Result<&OwnedEvpPkey> {
        match &self.handle {
            KeyObjectData::Private(key) => Ok(key),
            _ => Err(ErrorKind::InvalidAccessError.with_message(message)),
        }
    }

    fn check_algorithm(&self, algorithm: Algorithm, message: &'static str) -> Result<()> {
        ensure(
            self.algorithm == algorithm,
            ErrorKind::InvalidAccessError,
            message,
        )
    }

    pub fn check_algorithm_and_usage(&self, algorithm: Algorithm, usage: KeyUsage) -> Result<()> {
        self.check_algorithm(algorithm, ALGORITHM_MISMATCH_CAPITALIZED)?;
        if self.usages.contains(usage) {
            return Ok(());
        }
        let usage = usage.name();
        Err(ErrorKind::InvalidAccessError
            .with_message(format!("Unable to use this key to {usage}")))
    }

    fn check_usage(&self, arg_name: &str, usage: KeyUsage) -> Result<()> {
        if self.usages.contains(usage) {
            return Ok(());
        }
        let usage = usage.name();
        Err(ErrorKind::InvalidAccessError
            .with_message(format!("{arg_name} does not have {usage} usage")))
    }

    pub fn check_as_base_key(&self, algorithm: Algorithm, usage: KeyUsage) -> Result<()> {
        self.check_usage("baseKey", usage)?;
        self.check_algorithm(algorithm, ALGORITHM_MISMATCH_CAPITALIZED)
    }

    pub fn get_public_key(&self, usages: KeyUsages) -> Result<Self> {
        let private = match &self.handle {
            KeyObjectData::Private(private) => private,
            KeyObjectData::Public(_) => {
                return Err(ErrorKind::InvalidAccessError.with_message("key must be a private key"));
            }
            KeyObjectData::Secret(_) => {
                return Err(ErrorKind::NotSupportedError.with_message("key must be a private key"));
            }
        };
        (self.algorithm)
            .verify_acceptable_key_use(usages, self.algorithm.allowed_usages().public)?;
        let _clear = ClearErrorOnReturn::new();
        Ok(Self {
            is_extractable: true,
            usages,
            handle: KeyObjectData::Public(
                private
                    .copy_public()
                    .ok_or_else(|| ErrorKind::DataError.with_message(INVALID_KEY_DATA))?,
            ),
            ..*self
        })
    }
}
