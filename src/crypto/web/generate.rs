use bun_boringssl_sys::*;
use bun_core::SensitiveBytes;

use super::algorithm::exponent_as_u32;
use super::{
    Algorithm, CryptoKey, Error, ErrorKind, Family, Hash, Normalized, Params, Result, Usages,
    check, public_key_of,
};
use crate::key::{Key, Parameters};

enum Material {
    Secret(usize),
    Pair(Parameters),
}

pub struct Generate {
    algorithm: Algorithm,
    hash: Option<Hash>,
    is_extractable: bool,
    usages: Usages,
    material: Material,
}

pub enum Generated {
    Key(CryptoKey),
    Pair {
        public: CryptoKey,
        private: CryptoKey,
    },
}

impl Generate {
    pub fn new(normalized: &Normalized, is_extractable: bool, usages: Usages) -> Result<Self> {
        let algorithm = normalized.algorithm;
        let (public, private) = algorithm.usages();
        algorithm.check_usages(usages, public | private)?;
        normalized.validate()?;
        let message = "Usages cannot be empty when creating a key.";
        check(usages.intersects(private), ErrorKind::Syntax, message)?;
        let material = match (&normalized.params, algorithm.family()) {
            (
                Params::RsaKeyGen {
                    modulus_length,
                    public_exponent,
                    ..
                },
                _,
            ) => Material::Pair(Parameters::Rsa {
                bits: (*modulus_length).try_into().unwrap_or(i32::MAX),
                exponent: exponent_as_u32(public_exponent)?,
            }),
            (Params::Curve(Some(curve)), _) => Material::Pair(Parameters::Ec {
                nid: curve.nid(),
                encoding: OPENSSL_EC_NAMED_CURVE,
            }),
            (_, Family::OctetKeyPair(it) | Family::PostQuantum(it)) => {
                Material::Pair(Parameters::Other(it))
            }
            (Params::AesLength(length), _) => Material::Secret(usize::from(length / 8)),
            (Params::HmacKeyGen { hash, length }, _) => {
                Material::Secret(length.unwrap_or_else(|| hash.block_bits()) as usize / 8)
            }
            (_, Family::ChaCha20Poly1305) => Material::Secret(32),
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

    pub fn is_slow(&self) -> bool {
        matches!(self.material, Material::Pair(Parameters::Rsa { .. }))
    }

    pub fn run(self) -> Result<Generated> {
        let _clear = ClearErrorOnReturn::enter();
        let wrap = |key, is_extractable, allowed| CryptoKey {
            algorithm: self.algorithm,
            hash: self.hash,
            is_extractable,
            usages: self.usages & allowed,
            key,
        };
        let (of_public, of_private) = self.algorithm.usages();
        let generated = match self.material {
            Material::Secret(len) => {
                SensitiveBytes::try_with_capacity(len)
                    .ok()
                    .map(|mut bytes| {
                        bytes.append_with(len, rand_bytes_buf);
                        Generated::Key(wrap(Key::secret(bytes), self.is_extractable, of_private))
                    })
            }
            Material::Pair(parameters) => parameters.generate().and_then(|private| {
                Some(Generated::Pair {
                    public: wrap(Key::Public(public_key_of(&private)?), true, of_public),
                    private: wrap(Key::Private(private), self.is_extractable, of_private),
                })
            }),
        };
        generated.ok_or_else(|| Error::operation_failed_because("Key generation job failed"))
    }
}
