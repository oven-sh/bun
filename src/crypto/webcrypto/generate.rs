//! `generateKey()`

use bun_boringssl_sys::{CHACHA20_POLY1305_KEY_LENGTH, ClearErrorOnReturn, EcParamEncoding};

use super::algorithm::exponent_to_u32;
use super::error::ensure;
use super::{
    Algorithm, Cause, CryptoKey, Error, ErrorKind, HashAlgorithm, KeyClass, KeyUsages,
    NormalizedAlgorithm, Params, Result,
};
use crate::key::KeyObjectData;
use crate::keygen::KeyPairParams;

enum KeyGenConfig {
    Secret { len: usize },
    Pair(KeyPairParams),
}

pub struct GenerateKeyOperation {
    algorithm: Algorithm,
    hash: Option<HashAlgorithm>,
    is_extractable: bool,
    usages: KeyUsages,
    config: KeyGenConfig,
}

pub enum GeneratedKey {
    Secret(CryptoKey),
    Pair {
        public: CryptoKey,
        private: CryptoKey,
    },
}

impl GenerateKeyOperation {
    pub fn new(
        normalized: &NormalizedAlgorithm,
        is_extractable: bool,
        usages: KeyUsages,
    ) -> Result<Self> {
        let algorithm = normalized.identifier;
        let allowed = algorithm.allowed_usages();
        algorithm.verify_acceptable_key_use(usages, allowed.public | allowed.private_or_secret)?;
        normalized.validate()?;
        ensure(
            !usages.is_disjoint(allowed.private_or_secret),
            ErrorKind::SyntaxError,
            "Usages cannot be empty when creating a key.",
        )?;
        let config = match (&normalized.params, algorithm.key_class()) {
            (
                Params::RsaHashedKeyGen {
                    modulus_length,
                    public_exponent,
                    ..
                },
                _,
            ) => KeyGenConfig::Pair(KeyPairParams::Rsa {
                modulus_bits: (*modulus_length).try_into().unwrap_or(i32::MAX),
                exponent: exponent_to_u32(public_exponent)?,
            }),
            (
                Params::EcKey {
                    named_curve: Some(curve),
                },
                _,
            ) => KeyGenConfig::Pair(KeyPairParams::Ec {
                nid: curve.nid(),
                param_encoding: EcParamEncoding::Named,
            }),
            (_, KeyClass::Okp(it) | KeyClass::Akp(it)) => {
                KeyGenConfig::Pair(KeyPairParams::Named(it))
            }
            (Params::AesKey { length }, _) => KeyGenConfig::Secret {
                len: usize::from(length / 8),
            },
            (Params::HmacKeyGen { hash, length }, _) => KeyGenConfig::Secret {
                len: length.unwrap_or_else(|| hash.block_size_bits()) as usize / 8,
            },
            (_, KeyClass::ChaCha20Poly1305) => KeyGenConfig::Secret {
                len: CHACHA20_POLY1305_KEY_LENGTH,
            },
            _ => return Err(Error::operation_failed()),
        };
        Ok(Self {
            algorithm,
            hash: normalized.hash(),
            is_extractable,
            usages,
            config,
        })
    }

    /// RSA searches for primes.
    pub fn should_run_off_thread(&self) -> bool {
        matches!(self.config, KeyGenConfig::Pair(KeyPairParams::Rsa { .. }))
    }

    pub fn run(self) -> Result<GeneratedKey> {
        let _clear = ClearErrorOnReturn::new();
        let new_key = |handle, usages| CryptoKey {
            algorithm: self.algorithm,
            hash: self.hash,
            is_extractable: self.is_extractable,
            usages: self.usages & usages,
            handle,
        };
        let allowed = self.algorithm.allowed_usages();
        let generated = match self.config {
            KeyGenConfig::Secret { len } => (KeyObjectData::generate_secret(len).ok())
                .map(|secret| GeneratedKey::Secret(new_key(secret, allowed.private_or_secret))),
            KeyGenConfig::Pair(params) => params.generate().and_then(|private| {
                Some(GeneratedKey::Pair {
                    public: CryptoKey {
                        is_extractable: true,
                        ..new_key(
                            KeyObjectData::Public(private.copy_public()?),
                            allowed.public,
                        )
                    },
                    private: new_key(KeyObjectData::Private(private), allowed.private_or_secret),
                })
            }),
        };
        generated.ok_or_else(|| {
            Error::operation_failed_with(Cause::capture_openssl_error("Key generation job failed"))
        })
    }
}
