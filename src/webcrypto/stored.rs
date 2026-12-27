//! A key as a structured clone has it.

use bun_boringssl::pkey::{Der, Raw};

use crate::error::with_own_error_queue;
use crate::key::Material;
use crate::symmetric::{self, CHACHA_KEY_LEN, is_aes_length};
use crate::{Attributes, Curve, Family, Hash, Key, KeyType, PKey, RsaPrivate, Secret, ec, okp};

pub enum Stored {
    Aes(Secret),
    /// ChaCha20-Poly1305, HKDF and PBKDF2.
    Raw(Secret),
    /// With the length in bits, unless all of the bytes are the key.
    Hmac(Hash, Secret, Option<u32>),
    Rsa {
        hash: Hash,
        n: Secret,
        e: Secret,
        private: Option<Box<RsaPrivate<Secret>>>,
    },
    /// PKCS #8, or the point.
    Ec(Curve, KeyType, Secret),
    Okp(KeyType, Secret),
    /// PKCS #8, or the raw public key.
    Akp(KeyType, Secret),
}

impl Key {
    /// Also if it is not extractable.
    pub fn to_stored(&self) -> Option<Stored> {
        let (kind, is_private) = (self.kind, self.kind == KeyType::Private);
        let is_aes = self.attributes.algorithm.family() == Family::Aes;
        with_own_error_queue(|| {
            Some(match &self.material {
                Material::Bytes(bytes) if is_aes => Stored::Aes(Secret::try_copy(bytes)?),
                Material::Bytes(bytes) => Stored::Raw(Secret::try_copy(bytes)?),
                Material::Hmac(hash, bytes, bits) => {
                    Stored::Hmac(*hash, Secret::try_copy(bytes)?, *bits)
                }
                Material::Rsa(hash, key) => Stored::Rsa {
                    hash: *hash,
                    n: key.rsa_modulus()?.to_bytes()?,
                    e: key.rsa_exponent()?.to_bytes()?,
                    private: if is_private {
                        Some(Box::new(key.rsa_private_numbers()?))
                    } else {
                        None
                    },
                },
                // A clone keeps the encoding that the key came with.
                Material::Ec(curve, key) if is_private => {
                    Stored::Ec(*curve, kind, key.to_der(Der::Pkcs8)?)
                }
                Material::Ec(curve, key) => Stored::Ec(*curve, kind, key.ec_point()?),
                Material::Okp(_, bytes) => Stored::Okp(kind, Secret::try_copy(bytes)?),
                Material::Akp(key) if is_private => Stored::Akp(kind, key.to_der(Der::Pkcs8)?),
                Material::Akp(key) => Stored::Akp(kind, key.to_raw(Raw::Public)?),
            })
        })
    }

    /// Neither argument is trusted. `None` unless `stored` is a key of the algorithm.
    pub fn from_stored(attributes: Attributes, stored: Stored) -> Option<Self> {
        use KeyType::{Private, Public};
        let secret = |material| (KeyType::Secret, material);
        with_own_error_queue(|| {
            let (kind, material) = match (attributes.algorithm.family(), stored) {
                (Family::Aes, Stored::Aes(it)) if is_aes_length(it.len() * 8) => {
                    secret(Material::Bytes(it))
                }
                (Family::ChaCha, Stored::Raw(it)) if it.len() == CHACHA_KEY_LEN => {
                    secret(Material::Bytes(it))
                }
                (Family::Kdf, Stored::Raw(it)) => secret(Material::Bytes(it)),
                (Family::Hmac, Stored::Hmac(hash, it, bits)) => {
                    secret(symmetric::hmac(hash, it, bits).ok()?)
                }
                (
                    Family::Rsa,
                    Stored::Rsa {
                        hash,
                        n,
                        e,
                        private,
                    },
                ) => {
                    let key = PKey::from_rsa_numbers(&n, &e, private.as_deref())?;
                    (
                        private.map_or(Public, |_| Private),
                        Material::Rsa(hash, key),
                    )
                }
                (Family::Ec, Stored::Ec(curve, Private, it)) => (
                    Private,
                    Material::Ec(curve, ec::from_pkcs8(curve, &it).ok()?),
                ),
                (Family::Ec, Stored::Ec(curve, Public, it)) => (
                    Public,
                    Material::Ec(curve, PKey::from_ec_point(curve, &it)?),
                ),
                (Family::Okp(curve), Stored::Okp(kind @ (Private | Public), it)) => (
                    kind,
                    Material::Okp(curve, okp::from_bytes(curve, kind, &it)?),
                ),
                (Family::Akp(scheme), Stored::Akp(Private, it)) => (
                    Private,
                    Material::Akp(okp::parse(Der::Pkcs8, scheme, &it).ok()?),
                ),
                (Family::Akp(scheme), Stored::Akp(Public, it)) => (
                    Public,
                    Material::Akp(PKey::from_raw(scheme, Raw::Public, &it)?),
                ),
                _ => return None,
            };
            Some(attributes.key(kind, material))
        })
    }
}
