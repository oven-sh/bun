//! The algorithms, and the parameters that each operation takes for them.

use bun_boringssl_sys::{
    AES_BLOCK_SIZE, CHACHA20_POLY1305_KEY_LENGTH, CHACHA20_POLY1305_NONCE_LENGTH, EVP_MD, EVP_sha1,
    EVP_sha3_256, EVP_sha3_384, EVP_sha3_512, EVP_sha224, EVP_sha256, EVP_sha384, EVP_sha512,
    MLKEM_SHARED_SECRET_BYTES,
};
use bun_core::SensitiveBytes;
use strum::VariantArray as _;

use super::error::ensure;
use super::{CryptoKey, Error, ErrorKind, KeyUsage, KeyUsages, Result};
use crate::digest::MAX_HKDF_INFO_LENGTH;
use crate::ec::NamedCurve;
use crate::key::{AsymmetricAlgorithm, KeyType};
use crate::sign::MAX_CONTEXT_LENGTH;

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray)]
pub enum HashAlgorithm {
    #[strum(serialize = "SHA-1")]
    Sha1,
    #[strum(serialize = "SHA-224")]
    Sha224,
    #[strum(serialize = "SHA-256")]
    Sha256,
    #[strum(serialize = "SHA-384")]
    Sha384,
    #[strum(serialize = "SHA-512")]
    Sha512,
    #[strum(serialize = "SHA3-256")]
    Sha3_256,
    #[strum(serialize = "SHA3-384")]
    Sha3_384,
    #[strum(serialize = "SHA3-512")]
    Sha3_512,
}

impl HashAlgorithm {
    pub fn from_name(name: &[u8]) -> Result<Self> {
        (Self::VARIANTS.iter().copied())
            .find(|it| it.name().as_bytes().eq_ignore_ascii_case(name))
            .ok_or_else(Error::unrecognized_name)
    }

    pub fn name(self) -> &'static str {
        self.into()
    }

    pub(super) fn block_bits(self) -> u32 {
        self.md().block_size() as u32 * 8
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

/// All but the digests.
#[derive(
    Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray, strum::VariantNames,
)]
pub enum Algorithm {
    #[strum(serialize = "RSASSA-PKCS1-v1_5")]
    RsassaPkcs1V15,
    #[strum(serialize = "RSA-PSS")]
    RsaPss,
    #[strum(serialize = "RSA-OAEP")]
    RsaOaep,
    #[strum(serialize = "ECDSA")]
    Ecdsa,
    #[strum(serialize = "ECDH")]
    Ecdh,
    #[strum(serialize = "AES-CTR")]
    AesCtr,
    #[strum(serialize = "AES-CBC")]
    AesCbc,
    #[strum(serialize = "AES-GCM")]
    AesGcm,
    #[strum(serialize = "AES-CFB-8")]
    AesCfb,
    #[strum(serialize = "AES-KW")]
    AesKw,
    #[strum(serialize = "HMAC")]
    Hmac,
    #[strum(serialize = "HKDF")]
    Hkdf,
    #[strum(serialize = "PBKDF2")]
    Pbkdf2,
    #[strum(serialize = "Ed25519")]
    Ed25519,
    #[strum(serialize = "X25519")]
    X25519,
    #[strum(serialize = "ChaCha20-Poly1305")]
    ChaCha20Poly1305,
    #[strum(serialize = "ML-DSA-44")]
    MlDsa44,
    #[strum(serialize = "ML-DSA-65")]
    MlDsa65,
    #[strum(serialize = "ML-DSA-87")]
    MlDsa87,
    #[strum(serialize = "ML-KEM-768")]
    MlKem768,
    #[strum(serialize = "ML-KEM-1024")]
    MlKem1024,
}

#[derive(Clone, Copy)]
pub enum KeyClass {
    Rsa,
    Ec,
    /// Ed25519 and X25519
    Okp(AsymmetricAlgorithm),
    /// ML-DSA and ML-KEM
    Akp(AsymmetricAlgorithm),
    Aes,
    Hmac,
    ChaCha20Poly1305,
    /// HKDF and PBKDF2
    Kdf,
}

/// `Encrypt`, `Sign`, `WrapKey` and `Encapsulate` also stand for their inverse, which has the same parameters.
#[derive(Clone, Copy)]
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

#[derive(Clone, Copy, strum::IntoStaticStr)]
pub enum DictionaryType {
    /// Only `name`.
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

impl DictionaryType {
    pub fn name(self) -> &'static str {
        self.into()
    }
}

pub(super) struct AllowedUsages {
    pub(super) public: KeyUsages,
    /// Also for secret keys.
    pub(super) private: KeyUsages,
}

/// 0, 1 or 2 for a key of 16, 24 or 32 bytes.
pub(super) fn aes_key_index(len: usize) -> Option<usize> {
    (len / 8).checked_sub(2)
}

impl Algorithm {
    pub fn lookup(name: &[u8], operation: Operation) -> Result<(Self, DictionaryType)> {
        use Operation::{Encrypt, GenerateKey, ImportKey};
        let names = <Self as strum::VariantNames>::VARIANTS;
        let found = (names.iter().zip(Self::VARIANTS))
            .find(|it| it.0.as_bytes().eq_ignore_ascii_case(name));
        match found.and_then(|(_, &it)| Some((it, it.dictionary_type(operation)?))) {
            Some(found) => Ok(found),
            None if matches!(operation, Encrypt | GenerateKey | ImportKey)
                && name.eq_ignore_ascii_case(b"RSAES-PKCS1-v1_5") =>
            {
                Err(ErrorKind::NotSupportedError
                    .with_message("RSAES-PKCS1-v1_5 support is deprecated"))
            }
            None => Err(Error::unrecognized_name()),
        }
    }

    pub fn name(self) -> &'static str {
        self.into()
    }

    pub fn key_class(self) -> KeyClass {
        match self {
            Self::RsassaPkcs1V15 | Self::RsaPss | Self::RsaOaep => KeyClass::Rsa,
            Self::Ecdsa | Self::Ecdh => KeyClass::Ec,
            Self::AesCtr | Self::AesCbc | Self::AesGcm | Self::AesCfb | Self::AesKw => {
                KeyClass::Aes
            }
            Self::Hmac => KeyClass::Hmac,
            Self::Hkdf | Self::Pbkdf2 => KeyClass::Kdf,
            Self::Ed25519 => KeyClass::Okp(AsymmetricAlgorithm::Ed25519),
            Self::X25519 => KeyClass::Okp(AsymmetricAlgorithm::X25519),
            Self::ChaCha20Poly1305 => KeyClass::ChaCha20Poly1305,
            Self::MlDsa44 => KeyClass::Akp(AsymmetricAlgorithm::MlDsa44),
            Self::MlDsa65 => KeyClass::Akp(AsymmetricAlgorithm::MlDsa65),
            Self::MlDsa87 => KeyClass::Akp(AsymmetricAlgorithm::MlDsa87),
            Self::MlKem768 => KeyClass::Akp(AsymmetricAlgorithm::MlKem768),
            Self::MlKem1024 => KeyClass::Akp(AsymmetricAlgorithm::MlKem1024),
        }
    }

    pub fn is_asymmetric(self) -> bool {
        matches!(
            self.key_class(),
            KeyClass::Rsa | KeyClass::Ec | KeyClass::Okp(_) | KeyClass::Akp(_)
        )
    }

    fn dictionary_type(self, operation: Operation) -> Option<DictionaryType> {
        Some(match (operation, self.key_class()) {
            (Operation::Encrypt, _) => match self {
                Self::RsaOaep => DictionaryType::RsaOaepParams,
                Self::AesCtr => DictionaryType::AesCtrParams,
                Self::AesCbc => DictionaryType::AesCbcParams,
                Self::AesCfb => DictionaryType::AesCfbParams,
                Self::AesGcm | Self::ChaCha20Poly1305 => DictionaryType::AeadParams,
                _ => return None,
            },
            (Operation::Sign, _) => match self {
                Self::RsassaPkcs1V15 | Self::Ed25519 | Self::Hmac => DictionaryType::Algorithm,
                Self::RsaPss => DictionaryType::RsaPssParams,
                Self::Ecdsa => DictionaryType::EcdsaParams,
                Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87 => DictionaryType::ContextParams,
                _ => return None,
            },
            (Operation::DeriveBits, _) => match self {
                Self::Ecdh | Self::X25519 => DictionaryType::EcdhKeyDeriveParams,
                Self::Hkdf => DictionaryType::HkdfParams,
                Self::Pbkdf2 => DictionaryType::Pbkdf2Params,
                _ => return None,
            },
            (Operation::WrapKey, _) if self == Self::AesKw => DictionaryType::Algorithm,
            (Operation::Encapsulate, _) if matches!(self, Self::MlKem768 | Self::MlKem1024) => {
                DictionaryType::Algorithm
            }
            (Operation::WrapKey | Operation::Encapsulate, _) => return None,
            (Operation::GenerateKey | Operation::ExportKey, KeyClass::Kdf) => return None,
            (Operation::GenerateKey, KeyClass::Rsa) => DictionaryType::RsaHashedKeyGenParams,
            (Operation::GenerateKey, KeyClass::Ec) => DictionaryType::EcKeyGenParams,
            (Operation::GenerateKey, KeyClass::Aes) => DictionaryType::AesKeyGenParams,
            (Operation::GenerateKey, KeyClass::Hmac) => DictionaryType::HmacKeyGenParams,
            (Operation::ImportKey, KeyClass::Rsa) => DictionaryType::RsaHashedImportParams,
            (Operation::ImportKey, KeyClass::Ec) => DictionaryType::EcKeyImportParams,
            (Operation::ImportKey | Operation::GetKeyLength, KeyClass::Hmac) => {
                DictionaryType::HmacImportParams
            }
            (Operation::GetKeyLength, KeyClass::Aes) => DictionaryType::AesDerivedKeyParams,
            (Operation::GetKeyLength, _) if self.is_asymmetric() => return None,
            _ => DictionaryType::Algorithm,
        })
    }

    pub(super) fn allowed_usages(self) -> AllowedUsages {
        use KeyUsage::*;
        let none = KeyUsages::empty();
        let (encrypt, decrypt) = (Encrypt | WrapKey, Decrypt | UnwrapKey);
        let (public, private) = match self {
            Self::RsassaPkcs1V15 | Self::RsaPss | Self::Ecdsa | Self::Ed25519 => {
                (Verify.into(), Sign.into())
            }
            Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87 => (Verify.into(), Sign.into()),
            Self::RsaOaep => (encrypt, decrypt),
            Self::Ecdh | Self::X25519 | Self::Hkdf | Self::Pbkdf2 => (none, DeriveKey | DeriveBits),
            Self::AesCtr | Self::AesCbc | Self::AesGcm | Self::AesCfb | Self::ChaCha20Poly1305 => {
                (none, encrypt | decrypt)
            }
            Self::AesKw => (none, WrapKey | UnwrapKey),
            Self::Hmac => (none, Sign | Verify),
            Self::MlKem768 | Self::MlKem1024 => (
                EncapsulateKey | EncapsulateBits,
                DecapsulateKey | DecapsulateBits,
            ),
        };
        AllowedUsages { public, private }
    }

    pub(super) fn check_allowed_usages(self, usages: KeyUsages, allowed: KeyUsages) -> Result<()> {
        if allowed.is_superset(usages) {
            return Ok(());
        }
        let article = match self.key_class() {
            KeyClass::Kdf => "a ",
            _ => "",
        };
        let name = self.name();
        Err(ErrorKind::SyntaxError
            .with_message(format!("Unsupported key usage for {article}{name} key")))
    }

    /// `None` if there is none, and for ECDSA (`NamedCurve::jwk_alg`) and AKP keys (`AsymmetricAlgorithm::jwk_name`).
    pub(super) fn jwk_alg(
        self,
        hash: Option<HashAlgorithm>,
        key_len: usize,
    ) -> Option<&'static str> {
        let by_hash = |[sha1, sha224, sha256, sha384, sha512]: [&'static str; 5]| match hash? {
            HashAlgorithm::Sha1 => Some(sha1),
            HashAlgorithm::Sha224 => Some(sha224),
            HashAlgorithm::Sha256 => Some(sha256),
            HashAlgorithm::Sha384 => Some(sha384),
            HashAlgorithm::Sha512 => Some(sha512),
            HashAlgorithm::Sha3_256 | HashAlgorithm::Sha3_384 | HashAlgorithm::Sha3_512 => None,
        };
        let by_len = |names: [&'static str; 3]| names.get(aes_key_index(key_len)?).copied();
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

/// The members of a [`DictionaryType`]. A buffer that is missing is empty.
pub enum Params {
    None,
    RsaKeyGen {
        modulus_length: u32,
        public_exponent: SensitiveBytes,
        hash: HashAlgorithm,
    },
    /// For ECDSA, and to import an RSA key.
    Hash(HashAlgorithm),
    RsaPss {
        salt_length: u32,
    },
    RsaOaep {
        label: SensitiveBytes,
    },
    /// `None` for an unknown name.
    NamedCurve(Option<NamedCurve>),
    PublicKey(CryptoKey),
    AesLength(u16),
    AesCtr {
        counter: SensitiveBytes,
        length: u8,
    },
    Iv(SensitiveBytes),
    Aead {
        additional_data: SensitiveBytes,
        iv: SensitiveBytes,
        tag_length: Option<u8>,
    },
    HmacKeyGen {
        hash: HashAlgorithm,
        length: Option<u32>,
    },
    HmacImport {
        hash: HashAlgorithm,
        length: Option<u32>,
    },
    Hkdf {
        hash: HashAlgorithm,
        info: SensitiveBytes,
        salt: SensitiveBytes,
    },
    Pbkdf2 {
        hash: HashAlgorithm,
        iterations: u32,
        salt: SensitiveBytes,
    },
    Context(SensitiveBytes),
}

pub struct NormalizedAlgorithm {
    pub algorithm: Algorithm,
    pub params: Params,
}

pub(super) fn check_max_length(len: usize, name: &str, max: usize) -> Result<()> {
    if len <= max {
        return Ok(());
    }
    Err(ErrorKind::OperationError.with_message(format!("{name} must be at most {max} bytes")))
}

fn check_exact_length(bytes: &[u8], name: &str, len: usize) -> Result<()> {
    if bytes.len() == len {
        return Ok(());
    }
    Err(ErrorKind::OperationError.with_message(format!("{name} must contain exactly {len} bytes")))
}

pub(super) const MAX_BUFFER_LENGTH: usize = i32::MAX as usize;

pub(super) fn exponent_to_u32(bytes: &[u8]) -> Result<u32> {
    let (high, low) = bytes.split_at(bytes.len().saturating_sub(4));
    ensure(
        bun_core::strings::index_of_not_char(high, 0).is_none(),
        ErrorKind::OperationError,
        "algorithm.publicExponent must fit in an unsigned 32-bit integer",
    )?;
    Ok(low.iter().fold(0, |acc, &byte| acc << 8 | u32::from(byte)))
}

impl NormalizedAlgorithm {
    /// The checks that need only the parameters.
    pub fn validate(&self) -> Result<()> {
        use ErrorKind::{DataError, InvalidAccessError, NotSupportedError, OperationError};
        match &self.params {
            Params::RsaKeyGen {
                modulus_length,
                public_exponent,
                ..
            } => {
                let message = "algorithm.modulusLength must be at least 512";
                ensure(*modulus_length >= 512, OperationError, message)?;
                let exponent = exponent_to_u32(public_exponent)?;
                let message = "algorithm.publicExponent must be at least 3";
                ensure(exponent >= 3, OperationError, message)?;
                let message = "algorithm.publicExponent must be odd";
                ensure(exponent % 2 == 1, OperationError, message)
            }
            Params::NamedCurve(curve) => ensure(
                curve.is_some(),
                NotSupportedError,
                "Unrecognized namedCurve",
            ),
            Params::PublicKey(key) => {
                let message = "algorithm.public must be a public key";
                ensure(
                    key.key_type() == KeyType::Public,
                    InvalidAccessError,
                    message,
                )?;
                key.check_algorithm(self.algorithm, "key algorithm mismatch")
            }
            Params::AesLength(length) => ensure(
                matches!(length, 128 | 192 | 256),
                OperationError,
                "AES key length must be 128, 192, or 256 bits",
            ),
            Params::AesCtr { counter, length } => {
                check_exact_length(counter, "algorithm.counter", AES_BLOCK_SIZE)?;
                let message = "AES-CTR algorithm.length must be between 1 and 128";
                ensure(matches!(length, 1..=128), OperationError, message)
            }
            Params::Iv(iv) => check_exact_length(iv, "algorithm.iv", AES_BLOCK_SIZE),
            Params::Aead {
                additional_data,
                iv,
                tag_length,
            } => {
                let is_gcm = self.algorithm == Algorithm::AesGcm;
                let name = "algorithm.additionalData";
                check_max_length(additional_data.len(), name, MAX_BUFFER_LENGTH)?;
                if is_gcm {
                    check_max_length(iv.len(), "algorithm.iv", MAX_BUFFER_LENGTH)?;
                } else {
                    check_exact_length(iv, "algorithm.iv", CHACHA20_POLY1305_NONCE_LENGTH)?;
                }
                match *tag_length {
                    None | Some(128) => Ok(()),
                    Some(32 | 64 | 96 | 104 | 112 | 120) if is_gcm => Ok(()),
                    Some(length) => {
                        let name = self.algorithm.name();
                        Err(OperationError
                            .with_message(format!("{length} is not a valid {name} tag length")))
                    }
                }
            }
            Params::HmacKeyGen { length, .. } => match length {
                Some(0) => Err(OperationError.with_message("HmacKeyGenParams.length cannot be 0")),
                Some(length) if length % 8 != 0 => Err(Error::operation_failed()),
                _ => Ok(()),
            },
            Params::HmacImport { length, .. } => match length {
                Some(0) => Err(DataError.with_message("HmacImportParams.length cannot be 0")),
                Some(length) if length % 8 != 0 => {
                    Err(NotSupportedError.with_message("Unsupported HmacImportParams.length"))
                }
                _ => Ok(()),
            },
            Params::Hkdf { info, .. } => {
                check_max_length(info.len(), "algorithm.info", MAX_HKDF_INFO_LENGTH)
            }
            Params::Context(context) => {
                check_max_length(context.len(), "ContextParams.context", MAX_CONTEXT_LENGTH)
            }
            Params::None
            | Params::Hash(_)
            | Params::RsaPss { .. }
            | Params::RsaOaep { .. }
            | Params::Pbkdf2 { .. } => Ok(()),
        }
    }

    pub(super) fn hash(&self) -> Option<HashAlgorithm> {
        match self.params {
            Params::RsaKeyGen { hash, .. }
            | Params::Hash(hash)
            | Params::HmacKeyGen { hash, .. }
            | Params::HmacImport { hash, .. } => Some(hash),
            _ => None,
        }
    }

    /// The "get key length" operation, in bits.
    pub fn key_length(&self) -> Result<Option<u32>> {
        match self.params {
            Params::AesLength(length) => self.validate().map(|()| Some(length.into())),
            Params::HmacImport {
                length: Some(0), ..
            } => Err(ErrorKind::InvalidArgValue
                .with_message("The property 'algorithm.length' must not be zero. Received 0")),
            Params::HmacImport { hash, length } => {
                Ok(Some(length.unwrap_or_else(|| hash.block_bits())))
            }
            _ => Ok((self.algorithm == Algorithm::ChaCha20Poly1305)
                .then_some(CHACHA20_POLY1305_KEY_LENGTH as u32 * 8)),
        }
    }

    /// Whether the shared secret of ML-KEM can be imported as a key.
    pub fn can_import_raw_secret(&self) -> bool {
        match self.params {
            Params::HmacImport { length, .. } => {
                length.is_none_or(|length| length as usize == MLKEM_SHARED_SECRET_BYTES * 8)
            }
            _ => !self.algorithm.is_asymmetric(),
        }
    }
}
