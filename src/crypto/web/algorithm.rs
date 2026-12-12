//! Which algorithms there are, and what they have to be told.

use bun_boringssl_sys::*;

use super::{CryptoKey, Curve, Error, ErrorKind, Result, Usages, check};
use crate::key::{self, KeyType};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Hash {
    Sha1,
    Sha224,
    Sha256,
    Sha384,
    Sha512,
    Sha3_256,
    Sha3_384,
    Sha3_512,
}

fn unrecognized_name() -> Error {
    ErrorKind::NotSupported.with("Unrecognized algorithm name")
}

impl Hash {
    /// In the order of the variants: the name, and the bits of a block.
    const ALL: [(Self, &str, u32); 8] = [
        (Self::Sha1, "SHA-1", 512),
        (Self::Sha224, "SHA-224", 512),
        (Self::Sha256, "SHA-256", 512),
        (Self::Sha384, "SHA-384", 1024),
        (Self::Sha512, "SHA-512", 1024),
        (Self::Sha3_256, "SHA3-256", 1088),
        (Self::Sha3_384, "SHA3-384", 832),
        (Self::Sha3_512, "SHA3-512", 576),
    ];

    pub fn by_name(name: &[u8]) -> Result<Self> {
        let found = (Self::ALL.iter()).find(|it| it.1.as_bytes().eq_ignore_ascii_case(name));
        found.map(|it| it.0).ok_or_else(unrecognized_name)
    }

    pub fn name(self) -> &'static str {
        Self::ALL[self as usize].1
    }

    pub(super) fn block_bits(self) -> u32 {
        Self::ALL[self as usize].2
    }

    pub fn md(self) -> &'static EVP_MD {
        match self {
            Self::Sha1 => EVP_sha1(),
            Self::Sha224 => EVP_sha224(),
            Self::Sha256 => EVP_sha256(),
            Self::Sha384 => EVP_sha384(),
            Self::Sha512 => EVP_sha512(),
            Self::Sha3_256 => EVP_sha3_256(),
            Self::Sha3_384 => EVP_sha3_384(),
            Self::Sha3_512 => EVP_sha3_512(),
        }
    }
}

/// Those that have keys.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Algorithm {
    RsassaPkcs1V15,
    RsaPss,
    RsaOaep,
    Ecdsa,
    Ecdh,
    AesCtr,
    AesCbc,
    AesGcm,
    AesCfb,
    AesKw,
    Hmac,
    Hkdf,
    Pbkdf2,
    Ed25519,
    X25519,
    ChaCha20Poly1305,
    MlDsa44,
    MlDsa65,
    MlDsa87,
    MlKem768,
    MlKem1024,
}

/// Algorithms whose keys are alike.
#[derive(Clone, Copy)]
pub enum Family {
    Rsa,
    Ec,
    /// Ed25519 and X25519
    OctetKeyPair(key::Algorithm),
    /// ML-DSA and ML-KEM
    PostQuantum(key::Algorithm),
    Aes,
    Hmac,
    ChaCha20Poly1305,
    /// HKDF and PBKDF2
    Derivation,
}

/// An operation takes what its inverse takes.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Operation {
    Encrypt,
    Sign,
    DeriveBits,
    GenerateKey,
    ImportKey,
    ExportKey,
    WrapKey,
    Encapsulate,
    GetKeyLength,
}

#[derive(Clone, Copy)]
pub enum Dictionary {
    /// Nothing but a name.
    Algorithm,
    RsaHashedKeyGenParams,
    RsaHashedImportParams,
    RsaPssParams,
    RsaOaepParams,
    EcKeyGenParams,
    EcKeyImportParams,
    EcdsaParams,
    EcdhKeyDeriveParams,
    AesKeyGenParams,
    AesDerivedKeyParams,
    AesCtrParams,
    AesCbcParams,
    AesCfbParams,
    AeadParams,
    HmacKeyGenParams,
    HmacImportParams,
    HkdfParams,
    Pbkdf2Params,
    ContextParams,
}

impl Dictionary {
    pub fn name(self) -> &'static str {
        match self {
            Self::Algorithm => "Algorithm",
            Self::RsaHashedKeyGenParams => "RsaHashedKeyGenParams",
            Self::RsaHashedImportParams => "RsaHashedImportParams",
            Self::RsaPssParams => "RsaPssParams",
            Self::RsaOaepParams => "RsaOaepParams",
            Self::EcKeyGenParams => "EcKeyGenParams",
            Self::EcKeyImportParams => "EcKeyImportParams",
            Self::EcdsaParams => "EcdsaParams",
            Self::EcdhKeyDeriveParams => "EcdhKeyDeriveParams",
            Self::AesKeyGenParams => "AesKeyGenParams",
            Self::AesDerivedKeyParams => "AesDerivedKeyParams",
            Self::AesCtrParams => "AesCtrParams",
            Self::AesCbcParams => "AesCbcParams",
            Self::AesCfbParams => "AesCfbParams",
            Self::AeadParams => "AeadParams",
            Self::HmacKeyGenParams => "HmacKeyGenParams",
            Self::HmacImportParams => "HmacImportParams",
            Self::HkdfParams => "HkdfParams",
            Self::Pbkdf2Params => "Pbkdf2Params",
            Self::ContextParams => "ContextParams",
        }
    }
}

impl Algorithm {
    /// In the order of the variants.
    const ALL: [(Self, &str); 21] = [
        (Self::RsassaPkcs1V15, "RSASSA-PKCS1-v1_5"),
        (Self::RsaPss, "RSA-PSS"),
        (Self::RsaOaep, "RSA-OAEP"),
        (Self::Ecdsa, "ECDSA"),
        (Self::Ecdh, "ECDH"),
        (Self::AesCtr, "AES-CTR"),
        (Self::AesCbc, "AES-CBC"),
        (Self::AesGcm, "AES-GCM"),
        (Self::AesCfb, "AES-CFB-8"),
        (Self::AesKw, "AES-KW"),
        (Self::Hmac, "HMAC"),
        (Self::Hkdf, "HKDF"),
        (Self::Pbkdf2, "PBKDF2"),
        (Self::Ed25519, "Ed25519"),
        (Self::X25519, "X25519"),
        (Self::ChaCha20Poly1305, "ChaCha20-Poly1305"),
        (Self::MlDsa44, "ML-DSA-44"),
        (Self::MlDsa65, "ML-DSA-65"),
        (Self::MlDsa87, "ML-DSA-87"),
        (Self::MlKem768, "ML-KEM-768"),
        (Self::MlKem1024, "ML-KEM-1024"),
    ];

    pub fn look_up(name: &[u8], operation: Operation) -> Result<(Self, Dictionary)> {
        use Operation::*;
        let found = (Self::ALL.iter()).find(|it| it.1.as_bytes().eq_ignore_ascii_case(name));
        match found.and_then(|it| Some((it.0, it.0.dictionary(operation)?))) {
            Some(found) => Ok(found),
            None if matches!(operation, Encrypt | GenerateKey | ImportKey)
                && name.eq_ignore_ascii_case(b"RSAES-PKCS1-v1_5") =>
            {
                Err(ErrorKind::NotSupported.with("RSAES-PKCS1-v1_5 support is deprecated"))
            }
            None => Err(unrecognized_name()),
        }
    }

    pub fn name(self) -> &'static str {
        Self::ALL[self as usize].1
    }

    pub fn family(self) -> Family {
        match self {
            Self::RsassaPkcs1V15 | Self::RsaPss | Self::RsaOaep => Family::Rsa,
            Self::Ecdsa | Self::Ecdh => Family::Ec,
            Self::AesCtr | Self::AesCbc | Self::AesGcm | Self::AesCfb | Self::AesKw => Family::Aes,
            Self::Hmac => Family::Hmac,
            Self::Hkdf | Self::Pbkdf2 => Family::Derivation,
            Self::Ed25519 => Family::OctetKeyPair(key::Algorithm::Ed25519),
            Self::X25519 => Family::OctetKeyPair(key::Algorithm::X25519),
            Self::ChaCha20Poly1305 => Family::ChaCha20Poly1305,
            Self::MlDsa44 => Family::PostQuantum(key::Algorithm::MlDsa44),
            Self::MlDsa65 => Family::PostQuantum(key::Algorithm::MlDsa65),
            Self::MlDsa87 => Family::PostQuantum(key::Algorithm::MlDsa87),
            Self::MlKem768 => Family::PostQuantum(key::Algorithm::MlKem768),
            Self::MlKem1024 => Family::PostQuantum(key::Algorithm::MlKem1024),
        }
    }

    pub fn is_asymmetric(self) -> bool {
        use Family::*;
        matches!(self.family(), Rsa | Ec | OctetKeyPair(_) | PostQuantum(_))
    }

    fn dictionary(self, operation: Operation) -> Option<Dictionary> {
        use Dictionary::*;
        Some(match (operation, self.family()) {
            (Operation::Encrypt, _) => match self {
                Self::RsaOaep => RsaOaepParams,
                Self::AesCtr => AesCtrParams,
                Self::AesCbc => AesCbcParams,
                Self::AesCfb => AesCfbParams,
                Self::AesGcm | Self::ChaCha20Poly1305 => AeadParams,
                _ => return None,
            },
            (Operation::Sign, _) => match self {
                Self::RsassaPkcs1V15 | Self::Ed25519 | Self::Hmac => Algorithm,
                Self::RsaPss => RsaPssParams,
                Self::Ecdsa => EcdsaParams,
                Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87 => ContextParams,
                _ => return None,
            },
            (Operation::DeriveBits, _) => match self {
                Self::Ecdh | Self::X25519 => EcdhKeyDeriveParams,
                Self::Hkdf => HkdfParams,
                Self::Pbkdf2 => Pbkdf2Params,
                _ => return None,
            },
            (Operation::WrapKey, _) if self == Self::AesKw => Algorithm,
            (Operation::Encapsulate, _) if matches!(self, Self::MlKem768 | Self::MlKem1024) => {
                Algorithm
            }
            (Operation::WrapKey | Operation::Encapsulate, _) => return None,
            (Operation::GenerateKey | Operation::ExportKey, Family::Derivation) => return None,
            (Operation::GenerateKey, Family::Rsa) => RsaHashedKeyGenParams,
            (Operation::GenerateKey, Family::Ec) => EcKeyGenParams,
            (Operation::GenerateKey, Family::Aes) => AesKeyGenParams,
            (Operation::GenerateKey, Family::Hmac) => HmacKeyGenParams,
            (Operation::ImportKey, Family::Rsa) => RsaHashedImportParams,
            (Operation::ImportKey, Family::Ec) => EcKeyImportParams,
            (Operation::ImportKey | Operation::GetKeyLength, Family::Hmac) => HmacImportParams,
            (Operation::GetKeyLength, Family::Aes) => AesDerivedKeyParams,
            (Operation::GetKeyLength, _) if self.is_asymmetric() => return None,
            _ => Algorithm,
        })
    }

    /// Of a public key, and of a private or secret one.
    pub(super) fn usages(self) -> (Usages, Usages) {
        let seal = Usages::ENCRYPT | Usages::WRAP_KEY;
        let open = Usages::DECRYPT | Usages::UNWRAP_KEY;
        match self {
            Self::RsassaPkcs1V15 | Self::RsaPss | Self::Ecdsa | Self::Ed25519 => {
                (Usages::VERIFY, Usages::SIGN)
            }
            Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87 => (Usages::VERIFY, Usages::SIGN),
            Self::RsaOaep => (seal, open),
            Self::Ecdh | Self::X25519 | Self::Hkdf | Self::Pbkdf2 => {
                (Usages::empty(), Usages::DERIVE_KEY | Usages::DERIVE_BITS)
            }
            Self::AesCtr | Self::AesCbc | Self::AesGcm | Self::AesCfb | Self::ChaCha20Poly1305 => {
                (Usages::empty(), seal | open)
            }
            Self::AesKw => (Usages::empty(), Usages::WRAP_KEY | Usages::UNWRAP_KEY),
            Self::Hmac => (Usages::empty(), Usages::SIGN | Usages::VERIFY),
            Self::MlKem768 | Self::MlKem1024 => (
                Usages::ENCAPSULATE_KEY | Usages::ENCAPSULATE_BITS,
                Usages::DECAPSULATE_KEY | Usages::DECAPSULATE_BITS,
            ),
        }
    }

    pub(super) fn check_usages(self, usages: Usages, allowed: Usages) -> Result<()> {
        if allowed.contains(usages) {
            return Ok(());
        }
        let article = match self.family() {
            Family::Derivation => "a ",
            _ => "",
        };
        let name = self.name();
        Err(ErrorKind::Syntax.with(format!("Unsupported key usage for {article}{name} key")))
    }

    /// What `alg` is in a JWK, for the algorithms that it tells the hash or the length of.
    pub(super) fn jwk_alg(self, hash: Option<Hash>, len: usize) -> Option<&'static str> {
        let by_hash = |names: [&'static str; 5]| names.get(hash? as usize).copied();
        let by_len = |names: [&'static str; 3]| names.get((len / 8).checked_sub(2)?).copied();
        match self {
            Self::RsassaPkcs1V15 => by_hash(["RS1", "RS224", "RS256", "RS384", "RS512"]),
            Self::RsaPss => by_hash(["PS1", "PS224", "PS256", "PS384", "PS512"]),
            Self::RsaOaep => by_hash([
                "RSA-OAEP",
                "RSA-OAEP-224",
                "RSA-OAEP-256",
                "RSA-OAEP-384",
                "RSA-OAEP-512",
            ]),
            Self::Hmac => by_hash(["HS1", "HS224", "HS256", "HS384", "HS512"]),
            Self::AesCtr => by_len(["A128CTR", "A192CTR", "A256CTR"]),
            Self::AesCbc => by_len(["A128CBC", "A192CBC", "A256CBC"]),
            Self::AesGcm => by_len(["A128GCM", "A192GCM", "A256GCM"]),
            Self::AesCfb => by_len(["A128CFB8", "A192CFB8", "A256CFB8"]),
            Self::AesKw => by_len(["A128KW", "A192KW", "A256KW"]),
            Self::ChaCha20Poly1305 => Some("C20P"),
            Self::Ed25519 => Some("Ed25519"),
            _ => None,
        }
    }
}

/// The members of a [`Dictionary`]. A buffer that is missing is empty.
pub enum Params {
    None,
    RsaKeyGen {
        modulus_length: u32,
        public_exponent: Vec<u8>,
        hash: Hash,
    },
    Hash(Hash),
    RsaPss {
        salt_length: u32,
    },
    RsaOaep {
        label: Vec<u8>,
    },
    /// `None` if there is none of that name.
    Curve(Option<Curve>),
    PublicKey(CryptoKey),
    AesLength(u16),
    AesCtr {
        counter: Vec<u8>,
        length: u8,
    },
    Iv(Vec<u8>),
    Aead {
        additional_data: Vec<u8>,
        iv: Vec<u8>,
        tag_length: Option<u8>,
    },
    HmacKeyGen {
        hash: Hash,
        length: Option<u32>,
    },
    HmacImport {
        hash: Hash,
        length: Option<u32>,
    },
    Hkdf {
        hash: Hash,
        info: Vec<u8>,
        salt: Vec<u8>,
    },
    Pbkdf2 {
        hash: Hash,
        iterations: u32,
        salt: Vec<u8>,
    },
    Context(Vec<u8>),
}

pub struct Normalized {
    pub algorithm: Algorithm,
    pub params: Params,
}

pub(super) fn check_max_length(len: usize, name: &str, max: usize) -> Result<()> {
    match len <= max {
        true => Ok(()),
        false => Err(ErrorKind::Operation.with(format!("{name} must be at most {max} bytes"))),
    }
}

fn check_length(bytes: &[u8], name: &str, len: usize) -> Result<()> {
    match bytes.len() == len {
        true => Ok(()),
        false => Err(ErrorKind::Operation.with(format!("{name} must contain exactly {len} bytes"))),
    }
}

pub(super) const MAX_BUFFER_LENGTH: usize = i32::MAX as usize;

pub(super) fn exponent_as_u32(big_endian: &[u8]) -> Result<u32> {
    let (high, low) = big_endian.split_at(big_endian.len().saturating_sub(4));
    check(
        bun_core::strings::index_of_not_char(high, 0).is_none(),
        ErrorKind::Operation,
        "algorithm.publicExponent must fit in an unsigned 32-bit integer",
    )?;
    Ok(low.iter().fold(0, |all, &byte| all << 8 | u32::from(byte)))
}

impl Normalized {
    /// What can be told without a key.
    pub fn validate(&self) -> Result<()> {
        use ErrorKind::*;
        match &self.params {
            Params::RsaKeyGen {
                modulus_length,
                public_exponent,
                ..
            } => {
                let message = "algorithm.modulusLength must be at least 512";
                check(*modulus_length >= 512, Operation, message)?;
                let exponent = exponent_as_u32(public_exponent)?;
                let message = "algorithm.publicExponent must be at least 3";
                check(exponent >= 3, Operation, message)?;
                let message = "algorithm.publicExponent must be odd";
                check(exponent % 2 == 1, Operation, message)
            }
            Params::Curve(curve) => check(curve.is_some(), NotSupported, "Unrecognized namedCurve"),
            Params::PublicKey(key) => {
                let message = "algorithm.public must be a public key";
                check(key.key_type() == KeyType::Public, InvalidAccess, message)?;
                let is_same = key.algorithm == self.algorithm;
                check(is_same, InvalidAccess, "key algorithm mismatch")
            }
            Params::AesLength(length) => check(
                matches!(length, 128 | 192 | 256),
                Operation,
                "AES key length must be 128, 192, or 256 bits",
            ),
            Params::AesCtr { counter, length } => {
                check_length(counter, "algorithm.counter", 16)?;
                let message = "AES-CTR algorithm.length must be between 1 and 128";
                check(matches!(length, 1..=128), Operation, message)
            }
            Params::Iv(iv) => check_length(iv, "algorithm.iv", 16),
            Params::Aead {
                additional_data,
                iv,
                tag_length,
            } => {
                let is_gcm = self.algorithm == Algorithm::AesGcm;
                let name = "algorithm.additionalData";
                check_max_length(additional_data.len(), name, MAX_BUFFER_LENGTH)?;
                match is_gcm {
                    true => check_max_length(iv.len(), "algorithm.iv", MAX_BUFFER_LENGTH)?,
                    false => check_length(iv, "algorithm.iv", 12)?,
                }
                match *tag_length {
                    None | Some(128) => Ok(()),
                    Some(32 | 64 | 96 | 104 | 112 | 120) if is_gcm => Ok(()),
                    Some(length) => {
                        let name = self.algorithm.name();
                        Err(Operation.with(format!("{length} is not a valid {name} tag length")))
                    }
                }
            }
            Params::HmacKeyGen { length, .. } => match length {
                Some(0) => Err(Operation.with("HmacKeyGenParams.length cannot be 0")),
                Some(length) if length % 8 != 0 => Err(Error::operation_failed()),
                _ => Ok(()),
            },
            Params::HmacImport { length, .. } => match length {
                Some(0) => Err(Data.with("HmacImportParams.length cannot be 0")),
                Some(length) if length % 8 != 0 => {
                    Err(NotSupported.with("Unsupported HmacImportParams.length"))
                }
                _ => Ok(()),
            },
            Params::Hkdf { info, .. } => check_max_length(info.len(), "algorithm.info", 1024),
            Params::Context(context) => {
                check_max_length(context.len(), "ContextParams.context", 255)
            }
            Params::None
            | Params::Hash(_)
            | Params::RsaPss { .. }
            | Params::RsaOaep { .. }
            | Params::Pbkdf2 { .. } => Ok(()),
        }
    }

    pub(super) fn hash(&self) -> Option<Hash> {
        match self.params {
            Params::RsaKeyGen { hash, .. }
            | Params::Hash(hash)
            | Params::HmacKeyGen { hash, .. }
            | Params::HmacImport { hash, .. } => Some(hash),
            _ => None,
        }
    }

    /// The bits to derive for a key, if the algorithm has a say.
    pub fn key_length(&self) -> Result<Option<u32>> {
        match self.params {
            Params::AesLength(length) => self.validate().map(|()| Some(length.into())),
            Params::HmacImport {
                length: Some(0), ..
            } => Err(ErrorKind::InvalidArgValue
                .with("The property 'algorithm.length' must not be zero. Received 0")),
            Params::HmacImport { hash, length } => {
                Ok(Some(length.unwrap_or_else(|| hash.block_bits())))
            }
            _ => Ok((self.algorithm == Algorithm::ChaCha20Poly1305).then_some(256)),
        }
    }

    /// Whether what ML-KEM agrees on makes a key.
    pub fn takes_shared_key(&self) -> bool {
        match self.params {
            Params::HmacImport { length, .. } => length.is_none_or(|length| length == 256),
            _ => !self.algorithm.is_asymmetric(),
        }
    }
}
