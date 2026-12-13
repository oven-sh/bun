//! `generateKey()`

use bun_boringssl_sys::{CHACHA20_POLY1305_KEY_LENGTH, ClearErrorOnReturn, OPENSSL_EC_NAMED_CURVE};

use super::algorithm::exponent_as_u32;
use super::error::check;
use super::{
    Algorithm, CryptoKey, Error, ErrorKind, Family, HashAlgorithm, KeyUsages, NormalizedAlgorithm,
    Params, Result, public_key_of,
};
use crate::key::{Key, KeyGenParams};

enum Material {
    Secret(usize),
    Pair(KeyGenParams),
}

pub struct GenerateKeyOperation {
    algorithm: Algorithm,
    hash: Option<HashAlgorithm>,
    is_extractable: bool,
    usages: KeyUsages,
    material: Material,
}

pub enum GeneratedKey {
    Key(CryptoKey),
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
        let algorithm = normalized.algorithm;
        let allowed = algorithm.allowed_usages();
        algorithm.check_acceptable_usages(usages, allowed.public | allowed.private)?;
        normalized.validate()?;
        let message = "Usages cannot be empty when creating a key.";
        check(
            !usages.is_disjoint(allowed.private),
            ErrorKind::SyntaxError,
            message,
        )?;
        let material = match (&normalized.params, algorithm.family()) {
            (
                Params::RsaKeyGen {
                    modulus_length,
                    public_exponent,
                    ..
                },
                _,
            ) => Material::Pair(KeyGenParams::Rsa {
                bits: (*modulus_length).try_into().unwrap_or(i32::MAX),
                exponent: exponent_as_u32(public_exponent)?,
            }),
            (Params::NamedCurve(Some(curve)), _) => Material::Pair(KeyGenParams::Ec {
                nid: curve.nid(),
                param_encoding: OPENSSL_EC_NAMED_CURVE,
            }),
            (_, Family::Okp(it) | Family::Akp(it)) => Material::Pair(KeyGenParams::Other(it)),
            (Params::AesLength(length), _) => Material::Secret(usize::from(length / 8)),
            (Params::HmacKeyGen { hash, length }, _) => {
                Material::Secret(length.unwrap_or_else(|| hash.block_bits()) as usize / 8)
            }
            (_, Family::ChaCha20Poly1305) => Material::Secret(CHACHA20_POLY1305_KEY_LENGTH),
            _ => return Err(Error::operation_failed()),
        };
        Ok(Self {
            algorithm,
            hash: normalized.hash(),
            is_extractable,
            usages,
            material,
        })
    }

    /// An RSA key takes a search for primes.
    pub fn runs_off_thread(&self) -> bool {
        matches!(self.material, Material::Pair(KeyGenParams::Rsa { .. }))
    }

    pub fn run(self) -> Result<GeneratedKey> {
        let _clear = ClearErrorOnReturn::enter();
        let new_key = |key, usages| CryptoKey {
            algorithm: self.algorithm,
            hash: self.hash,
            is_extractable: self.is_extractable,
            usages: self.usages & usages,
            key,
        };
        let allowed = self.algorithm.allowed_usages();
        let generated = match self.material {
            Material::Secret(len) => (Key::random_secret(len).ok())
                .map(|secret| GeneratedKey::Key(new_key(secret, allowed.private))),
            Material::Pair(params) => params.generate_key().and_then(|private| {
                Some(GeneratedKey::Pair {
                    public: CryptoKey {
                        is_extractable: true,
                        ..new_key(Key::Public(public_key_of(&private)?), allowed.public)
                    },
                    private: new_key(Key::Private(private), allowed.private),
                })
            }),
        };
        generated.ok_or_else(|| Error::from_error_queue("Key generation job failed"))
    }
}
