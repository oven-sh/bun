use bun_boringssl::c::{self, EVP_MD};
use bun_boringssl::pkey::Kind;

use crate::error::OrFail as _;
use crate::{Digest, Error, ErrorKind, Result};

macro_rules! named {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $text:literal,)+ }) => {
        $(#[$meta])*
        #[derive(Clone, Copy, PartialEq, Eq)]
        pub enum $name {
            $($variant,)+
        }

        impl $name {
            pub const ALL: &[Self] = &[$(Self::$variant,)+];

            pub const fn name(self) -> &'static str {
                match self {
                    $(Self::$variant => $text,)+
                }
            }
        }
    };
}

named! {
    /// One that has keys.
    Algorithm {
        Hmac = "HMAC",
        AesGcm = "AES-GCM",
        AesCbc = "AES-CBC",
        AesCtr = "AES-CTR",
        AesCfb8 = "AES-CFB-8",
        AesKw = "AES-KW",
        ChaCha20Poly1305 = "ChaCha20-Poly1305",
        Hkdf = "HKDF",
        Pbkdf2 = "PBKDF2",
        Ecdsa = "ECDSA",
        Ecdh = "ECDH",
        Ed25519 = "Ed25519",
        X25519 = "X25519",
        RsassaPkcs1 = "RSASSA-PKCS1-v1_5",
        RsaPss = "RSA-PSS",
        RsaOaep = "RSA-OAEP",
        MlDsa44 = "ML-DSA-44",
        MlDsa65 = "ML-DSA-65",
        MlDsa87 = "ML-DSA-87",
        MlKem768 = "ML-KEM-768",
        MlKem1024 = "ML-KEM-1024",
    }
}

named! {
    Hash {
        Sha256 = "SHA-256",
        Sha1 = "SHA-1",
        Sha512 = "SHA-512",
        Sha384 = "SHA-384",
        Sha224 = "SHA-224",
        Sha3_256 = "SHA3-256",
        Sha3_384 = "SHA3-384",
        Sha3_512 = "SHA3-512",
    }
}

named! {
    Format {
        Raw = "raw",
        Jwk = "jwk",
        Spki = "spki",
        Pkcs8 = "pkcs8",
        RawSecret = "raw-secret",
        RawPublic = "raw-public",
        RawSeed = "raw-seed",
    }
}

named! {
    /// `WebCore::CryptoKeyType`.
    #[repr(u8)]
    KeyType {
        Public = "public",
        Private = "private",
        Secret = "secret",
    }
}

bitflags::bitflags! {
    /// In the order in which a key lists them. A structured clone stores the number of each bit.
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct Usages: u16 {
        const ENCRYPT = 1 << 0;
        const DECRYPT = 1 << 1;
        const SIGN = 1 << 2;
        const VERIFY = 1 << 3;
        const DERIVE_KEY = 1 << 4;
        const DERIVE_BITS = 1 << 5;
        const WRAP_KEY = 1 << 6;
        const UNWRAP_KEY = 1 << 7;
        const ENCAPSULATE_KEY = 1 << 8;
        const ENCAPSULATE_BITS = 1 << 9;
        const DECAPSULATE_KEY = 1 << 10;
        const DECAPSULATE_BITS = 1 << 11;
    }
}

/// Algorithms whose keys are alike.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Family {
    Aes,
    ChaCha,
    Hmac,
    Kdf,
    Rsa,
    Ec,
    /// RFC 8037.
    Okp(Kind),
    /// ML-DSA and ML-KEM.
    Akp(Kind),
}

impl Algorithm {
    pub fn family(self) -> Family {
        match self {
            Self::AesGcm | Self::AesCbc | Self::AesCtr | Self::AesCfb8 | Self::AesKw => Family::Aes,
            Self::ChaCha20Poly1305 => Family::ChaCha,
            Self::Hmac => Family::Hmac,
            Self::Hkdf | Self::Pbkdf2 => Family::Kdf,
            Self::RsassaPkcs1 | Self::RsaPss | Self::RsaOaep => Family::Rsa,
            Self::Ecdsa | Self::Ecdh => Family::Ec,
            Self::Ed25519 => Family::Okp(Kind::Ed25519),
            Self::X25519 => Family::Okp(Kind::X25519),
            Self::MlDsa44 => Family::Akp(Kind::MlDsa44),
            Self::MlDsa65 => Family::Akp(Kind::MlDsa65),
            Self::MlDsa87 => Family::Akp(Kind::MlDsa87),
            Self::MlKem768 => Family::Akp(Kind::MlKem768),
            Self::MlKem1024 => Family::Akp(Kind::MlKem1024),
        }
    }

    pub fn has_key_pairs(self) -> bool {
        matches!(
            self.family(),
            Family::Rsa | Family::Ec | Family::Okp(_) | Family::Akp(_)
        )
    }

    pub fn is_exportable(self) -> bool {
        self.family() != Family::Kdf
    }

    /// All that its keys may have.
    pub(crate) fn usages(self) -> Usages {
        let wrapping = Usages::WRAP_KEY | Usages::UNWRAP_KEY;
        match self {
            Self::AesKw => wrapping,
            Self::AesGcm
            | Self::AesCbc
            | Self::AesCtr
            | Self::AesCfb8
            | Self::ChaCha20Poly1305
            | Self::RsaOaep => Usages::ENCRYPT | Usages::DECRYPT | wrapping,
            Self::Hmac
            | Self::RsassaPkcs1
            | Self::RsaPss
            | Self::Ecdsa
            | Self::Ed25519
            | Self::MlDsa44
            | Self::MlDsa65
            | Self::MlDsa87 => Usages::SIGN | Usages::VERIFY,
            Self::Hkdf | Self::Pbkdf2 | Self::Ecdh | Self::X25519 => {
                Usages::DERIVE_KEY | Usages::DERIVE_BITS
            }
            Self::MlKem768 | Self::MlKem1024 => {
                Usages::ENCAPSULATE_KEY
                    | Usages::ENCAPSULATE_BITS
                    | Usages::DECAPSULATE_KEY
                    | Usages::DECAPSULATE_BITS
            }
        }
    }

    /// What `format` means to `importKey` and `unwrapKey`, as `aliasKeyFormat` of Node.js has it.
    pub fn import_format(self, format: Format) -> Result<Format> {
        match (self.family(), format) {
            (Family::Akp(_), _) => Ok(format),
            (
                Family::Kdf | Family::Rsa | Family::Ec | Family::Okp(_),
                Format::RawSecret | Format::RawPublic,
            ) => Ok(Format::Raw),
            (_, Format::RawPublic | Format::RawSeed) => Err(self.unable_to_import(format)),
            _ => Ok(format),
        }
    }

    pub(crate) fn unable_to_import(self, format: Format) -> Error {
        let (name, format) = (self.name(), format.name());
        ErrorKind::NotSupported.with(format!("Unable to import {name} using {format} format"))
    }
}

impl KeyType {
    /// All that a key of this type may have.
    pub(crate) fn usages(self) -> Usages {
        let public = Usages::ENCRYPT
            | Usages::VERIFY
            | Usages::WRAP_KEY
            | Usages::ENCAPSULATE_KEY
            | Usages::ENCAPSULATE_BITS;
        match self {
            Self::Public => public,
            Self::Private => !public,
            Self::Secret => Usages::all(),
        }
    }
}

impl Hash {
    pub(crate) fn md(self) -> &'static EVP_MD {
        match self {
            Self::Sha1 => c::EVP_sha1(),
            Self::Sha224 => c::EVP_sha224(),
            Self::Sha256 => c::EVP_sha256(),
            Self::Sha384 => c::EVP_sha384(),
            Self::Sha512 => c::EVP_sha512(),
            Self::Sha3_256 => c::EVP_sha3_256(),
            Self::Sha3_384 => c::EVP_sha3_384(),
            Self::Sha3_512 => c::EVP_sha3_512(),
        }
    }

    pub(crate) fn block_bits(self) -> u32 {
        match self {
            Self::Sha1 | Self::Sha224 | Self::Sha256 => 512,
            Self::Sha384 | Self::Sha512 => 1024,
            Self::Sha3_256 => 1088,
            Self::Sha3_384 => 832,
            Self::Sha3_512 => 576,
        }
    }

    pub fn digest(self, data: &[u8]) -> Result<Digest> {
        bun_boringssl::digest::digest(self.md(), data).or_fail()
    }
}
