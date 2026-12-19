//! The algorithms, and the parameters that each operation takes for them.

use bun_boringssl_sys::{
    AES_BLOCK_SIZE, CHACHA20_POLY1305_KEY_LENGTH, CHACHA20_POLY1305_NONCE_LENGTH, EVP_MD, EVP_sha1,
    EVP_sha3_256, EVP_sha3_384, EVP_sha3_512, EVP_sha224, EVP_sha256, EVP_sha384, EVP_sha512,
    MLKEM_SHARED_SECRET_BYTES,
};
use bun_core::SensitiveBytes;
use strum::VariantArray as _;

use super::error::{ALGORITHM_MISMATCH_LOWERCASE, ensure};
use super::{CryptoKey, Error, ErrorKind, KeyUsage, KeyUsages, Result};
use crate::ec::NamedCurve;
use crate::hkdf;
use crate::key::{AsymmetricKeyType, KeyType};
use crate::sign::MAX_CONTEXT_STRING_LENGTH;

#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray)]
pub enum HashAlgorithm {
    #[strum(serialize = "SHA-1")]
    Sha1,
    /// Not in Node.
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
            .ok_or_else(Error::unrecognized_algorithm_name)
    }

    pub fn name(self) -> &'static str {
        self.into()
    }

    pub(super) fn block_size_bits(self) -> u32 {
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
#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray)]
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
    /// Not in Node.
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
    Okp(AsymmetricKeyType),
    /// ML-DSA and ML-KEM
    Akp(AsymmetricKeyType),
    Aes,
    Hmac,
    ChaCha20Poly1305,
    /// HKDF and PBKDF2
    Kdf,
}

#[derive(Clone, Copy)]
pub enum Operation {
    EncryptOrDecrypt,
    SignOrVerify,
    DeriveBits,
    GenerateKey,
    ImportKey,
    ExportKey,
    WrapOrUnwrapKey,
    EncapsulateOrDecapsulate,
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
    pub(super) private_or_secret: KeyUsages,
}

impl AllowedUsages {
    pub(super) fn for_key_type(&self, key_type: KeyType) -> KeyUsages {
        match key_type {
            KeyType::Public => self.public,
            KeyType::Private | KeyType::Secret => self.private_or_secret,
        }
    }
}

pub(super) fn select_by_aes_key_len<T>(len: usize, [aes128, aes192, aes256]: [T; 3]) -> Option<T> {
    match len {
        16 => Some(aes128),
        24 => Some(aes192),
        32 => Some(aes256),
        _ => None,
    }
}

impl Algorithm {
    pub fn find_registered(name: &[u8], operation: Operation) -> Result<(Self, DictionaryType)> {
        use Operation::{EncryptOrDecrypt, GenerateKey, ImportKey};
        let algorithm = (Self::VARIANTS.iter().copied())
            .find(|it| it.name().as_bytes().eq_ignore_ascii_case(name));
        match algorithm.and_then(|it| Some((it, it.dictionary_type(operation)?))) {
            Some(registered) => Ok(registered),
            // WebKit's message. Node does not know the name.
            None if matches!(operation, EncryptOrDecrypt | GenerateKey | ImportKey)
                && name.eq_ignore_ascii_case(b"RSAES-PKCS1-v1_5") =>
            {
                Err(ErrorKind::NotSupportedError
                    .with_message("RSAES-PKCS1-v1_5 support is deprecated"))
            }
            None => Err(Error::unrecognized_algorithm_name()),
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
            Self::Ed25519 => KeyClass::Okp(AsymmetricKeyType::Ed25519),
            Self::X25519 => KeyClass::Okp(AsymmetricKeyType::X25519),
            Self::ChaCha20Poly1305 => KeyClass::ChaCha20Poly1305,
            Self::MlDsa44 => KeyClass::Akp(AsymmetricKeyType::MlDsa44),
            Self::MlDsa65 => KeyClass::Akp(AsymmetricKeyType::MlDsa65),
            Self::MlDsa87 => KeyClass::Akp(AsymmetricKeyType::MlDsa87),
            Self::MlKem768 => KeyClass::Akp(AsymmetricKeyType::MlKem768),
            Self::MlKem1024 => KeyClass::Akp(AsymmetricKeyType::MlKem1024),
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
            (Operation::EncryptOrDecrypt, _) => match self {
                Self::RsaOaep => DictionaryType::RsaOaepParams,
                Self::AesCtr => DictionaryType::AesCtrParams,
                Self::AesCbc => DictionaryType::AesCbcParams,
                Self::AesCfb => DictionaryType::AesCfbParams,
                Self::AesGcm | Self::ChaCha20Poly1305 => DictionaryType::AeadParams,
                _ => return None,
            },
            (Operation::SignOrVerify, _) => match self {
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
            (Operation::WrapOrUnwrapKey, _) if self == Self::AesKw => DictionaryType::Algorithm,
            (Operation::EncapsulateOrDecapsulate, _)
                if matches!(self, Self::MlKem768 | Self::MlKem1024) =>
            {
                DictionaryType::Algorithm
            }
            (Operation::WrapOrUnwrapKey | Operation::EncapsulateOrDecapsulate, _) => return None,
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
        let (public, private_or_secret) = match self {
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
        AllowedUsages {
            public,
            private_or_secret,
        }
    }

    pub(super) fn verify_acceptable_key_use(
        self,
        usages: KeyUsages,
        allowed: KeyUsages,
    ) -> Result<()> {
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

    /// `None` if there is none, and for ECDSA (`NamedCurve::jwk_alg`) and AKP keys (`AsymmetricKeyType::jwk_crv_or_alg`).
    pub(super) fn jwk_alg(
        self,
        hash: Option<HashAlgorithm>,
        secret_key_len: Option<usize>,
    ) -> Option<&'static str> {
        let by_hash = |[sha1, sha224, sha256, sha384, sha512]: [&'static str; 5]| match hash? {
            HashAlgorithm::Sha1 => Some(sha1),
            HashAlgorithm::Sha224 => Some(sha224),
            HashAlgorithm::Sha256 => Some(sha256),
            HashAlgorithm::Sha384 => Some(sha384),
            HashAlgorithm::Sha512 => Some(sha512),
            HashAlgorithm::Sha3_256 | HashAlgorithm::Sha3_384 | HashAlgorithm::Sha3_512 => None,
        };
        let by_len = |names| select_by_aes_key_len(secret_key_len?, names);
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
    RsaHashedKeyGen {
        modulus_length: u32,
        public_exponent: SensitiveBytes,
        hash: HashAlgorithm,
    },
    RsaHashedImport {
        hash: HashAlgorithm,
    },
    RsaPss {
        salt_length: u32,
    },
    RsaOaep {
        label: SensitiveBytes,
    },
    EcKey {
        /// `None` for an unknown name.
        named_curve: Option<NamedCurve>,
    },
    Ecdsa {
        hash: HashAlgorithm,
    },
    EcdhKeyDerive {
        public: CryptoKey,
    },
    AesKey {
        length: u16,
    },
    AesCtr {
        counter: SensitiveBytes,
        length: u8,
    },
    AesCbcOrCfb {
        iv: SensitiveBytes,
    },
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
    Context {
        context: SensitiveBytes,
    },
}

pub struct NormalizedAlgorithm {
    pub identifier: Algorithm,
    pub params: Params,
}

pub(super) fn validate_max_buffer_length(len: usize, name: &str, max: usize) -> Result<()> {
    if len <= max {
        return Ok(());
    }
    Err(ErrorKind::OperationError.with_message(format!("{name} must be at most {max} bytes")))
}

fn validate_byte_length(len: usize, name: &str, target: usize) -> Result<()> {
    if len == target {
        return Ok(());
    }
    Err(ErrorKind::OperationError
        .with_message(format!("{name} must contain exactly {target} bytes")))
}

pub const MAX_BUFFER_LENGTH: usize = i32::MAX as usize;
/// In bits.
pub(super) const DEFAULT_TAG_LENGTH: u8 = 128;
/// https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/webidl.js#L182
const MIN_RSA_MODULUS_LENGTH: u32 = 512;

pub fn check_data_length(len: usize) -> Result<()> {
    validate_max_buffer_length(len, "data", MAX_BUFFER_LENGTH)
}

pub(super) fn exponent_to_u32(bytes: &[u8]) -> Result<u32> {
    let (high, low) = bytes.split_at(bytes.len().saturating_sub(size_of::<u32>()));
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
        use ErrorKind::{DataError, NotSupportedError, OperationError};
        match &self.params {
            Params::RsaHashedKeyGen {
                modulus_length,
                public_exponent,
                ..
            } => {
                if *modulus_length < MIN_RSA_MODULUS_LENGTH {
                    return Err(OperationError.with_message(format!(
                        "algorithm.modulusLength must be at least {MIN_RSA_MODULUS_LENGTH}"
                    )));
                }
                let exponent = exponent_to_u32(public_exponent)?;
                ensure(
                    exponent >= 3,
                    OperationError,
                    "algorithm.publicExponent must be at least 3",
                )?;
                ensure(
                    exponent % 2 == 1,
                    OperationError,
                    "algorithm.publicExponent must be odd",
                )
            }
            Params::EcKey { named_curve } => ensure(
                named_curve.is_some(),
                NotSupportedError,
                "Unrecognized namedCurve",
            ),
            Params::EcdhKeyDerive { public } => {
                public.require_public("algorithm.public must be a public key")?;
                public.check_algorithm(self.identifier, ALGORITHM_MISMATCH_LOWERCASE)
            }
            Params::AesKey { length } => ensure(
                matches!(length, 128 | 192 | 256),
                OperationError,
                "AES key length must be 128, 192, or 256 bits",
            ),
            Params::AesCtr { counter, length } => {
                validate_byte_length(counter.len(), "algorithm.counter", AES_BLOCK_SIZE)?;
                ensure(
                    matches!(length, 1..=128),
                    OperationError,
                    "AES-CTR algorithm.length must be between 1 and 128",
                )
            }
            Params::AesCbcOrCfb { iv } => {
                validate_byte_length(iv.len(), "algorithm.iv", AES_BLOCK_SIZE)
            }
            Params::Aead {
                additional_data,
                iv,
                tag_length,
            } => {
                let is_gcm = self.identifier == Algorithm::AesGcm;
                validate_max_buffer_length(
                    additional_data.len(),
                    "algorithm.additionalData",
                    MAX_BUFFER_LENGTH,
                )?;
                if is_gcm {
                    validate_max_buffer_length(iv.len(), "algorithm.iv", MAX_BUFFER_LENGTH)?;
                } else {
                    validate_byte_length(iv.len(), "algorithm.iv", CHACHA20_POLY1305_NONCE_LENGTH)?;
                }
                match *tag_length {
                    None | Some(DEFAULT_TAG_LENGTH) => Ok(()),
                    Some(32 | 64 | 96 | 104 | 112 | 120) if is_gcm => Ok(()),
                    Some(length) => {
                        let name = self.identifier.name();
                        Err(OperationError
                            .with_message(format!("{length} is not a valid {name} tag length")))
                    }
                }
            }
            // Node takes a length that is not a multiple of 8, here and below.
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
                validate_max_buffer_length(info.len(), "algorithm.info", hkdf::MAX_INFO_LENGTH)
            }
            Params::Context { context } => validate_max_buffer_length(
                context.len(),
                "ContextParams.context",
                MAX_CONTEXT_STRING_LENGTH,
            ),
            Params::None
            | Params::RsaHashedImport { .. }
            | Params::Ecdsa { .. }
            | Params::RsaPss { .. }
            | Params::RsaOaep { .. }
            | Params::Pbkdf2 { .. } => Ok(()),
        }
    }

    pub(super) fn hash(&self) -> Option<HashAlgorithm> {
        match self.params {
            Params::RsaHashedKeyGen { hash, .. }
            | Params::RsaHashedImport { hash }
            | Params::Ecdsa { hash }
            | Params::HmacKeyGen { hash, .. }
            | Params::HmacImport { hash, .. } => Some(hash),
            _ => None,
        }
    }

    /// In bits.
    pub fn get_key_length(&self) -> Result<Option<u32>> {
        match self.params {
            Params::AesKey { length } => self.validate().map(|()| Some(length.into())),
            Params::HmacImport {
                length: Some(0), ..
            } => Err(ErrorKind::InvalidArgValue
                .with_message("The property 'algorithm.length' must not be zero. Received 0")),
            Params::HmacImport { hash, length } => {
                Ok(Some(length.unwrap_or_else(|| hash.block_size_bits())))
            }
            _ => Ok((self.identifier == Algorithm::ChaCha20Poly1305)
                .then_some(CHACHA20_POLY1305_KEY_LENGTH as u32 * 8)),
        }
    }

    /// Whether the shared secret of ML-KEM can be imported as a key.
    pub fn can_import_raw_secret(&self) -> bool {
        match self.params {
            Params::HmacImport { length, .. } => {
                length.is_none_or(|length| length as usize == MLKEM_SHARED_SECRET_BYTES * 8)
            }
            _ => !self.identifier.is_asymmetric(),
        }
    }
}
