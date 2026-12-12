//! The Web Crypto API. The checks, their order and their messages are those of Node.js.

mod algorithm;
mod export;
mod generate;
mod import;
mod operations;

use core::ffi::c_int;
use std::borrow::Cow;

use bun_boringssl_sys::*;

pub use algorithm::*;
pub use export::*;
pub use generate::*;
pub use import::*;
pub use operations::*;

use crate::error::Errors;
use crate::key::{Key, KeyType};

#[derive(Clone, Copy)]
pub enum ErrorKind {
    NotSupported,
    Syntax,
    InvalidAccess,
    Data,
    Operation,
    /// `ERR_INVALID_ARG_VALUE`, which is not a `DOMException`.
    InvalidArgValue,
}

pub enum Cause {
    /// With what to say if BoringSSL has nothing to report.
    Library(Errors, &'static str),
    /// `ERR_CRYPTO_OPERATION_FAILED`
    OperationFailed(&'static str),
    InvalidJwk(&'static str),
    InvalidKeyData,
}

pub struct Error {
    pub kind: ErrorKind,
    pub message: Cow<'static, str>,
    pub cause: Option<Cause>,
}

pub type Result<T> = core::result::Result<T, Error>;

impl ErrorKind {
    #[cold]
    pub fn with(self, message: impl Into<Cow<'static, str>>) -> Error {
        Error {
            kind: self,
            message: message.into(),
            cause: None,
        }
    }
}

impl Error {
    const OPERATION_FAILED: &str = "The operation failed for an operation-specific reason";

    pub fn operation_failed() -> Self {
        ErrorKind::Operation.with(Self::OPERATION_FAILED)
    }

    /// Empties the error queue.
    #[cold]
    fn operation_failed_because(fallback: &'static str) -> Self {
        Self {
            cause: Some(Cause::Library(Errors::take(), fallback)),
            ..Self::operation_failed()
        }
    }

    #[cold]
    fn invalid_key_data(cause: impl Into<Option<Cause>>) -> Self {
        Self {
            cause: cause.into(),
            ..ErrorKind::Data.with("Invalid keyData")
        }
    }
}

fn check(is_ok: bool, kind: ErrorKind, message: &'static str) -> Result<()> {
    match is_ok {
        true => Ok(()),
        false => Err(kind.with(message)),
    }
}

bitflags::bitflags! {
    #[derive(Clone, Copy, Default, PartialEq, Eq)]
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

impl Usages {
    /// By the number of the bit.
    const NAMES: [&str; 12] = [
        "encrypt",
        "decrypt",
        "sign",
        "verify",
        "deriveKey",
        "deriveBits",
        "wrapKey",
        "unwrapKey",
        "encapsulateKey",
        "encapsulateBits",
        "decapsulateKey",
        "decapsulateBits",
    ];

    pub fn by_name(name: &bun_core::String) -> Option<Self> {
        let bit = (Self::NAMES.iter()).position(|it| name.eq_ascii(it.as_bytes()))?;
        Some(Self::from_bits_retain(1 << bit))
    }

    pub fn names(self) -> impl Iterator<Item = &'static str> {
        (self.iter()).map(|usage| Self::NAMES[usage.bits().trailing_zeros() as usize])
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Raw,
    RawPublic,
    RawSeed,
    RawSecret,
    RawPrivate,
    Pkcs8,
    Spki,
    Jwk,
}

impl Format {
    /// In the order of the variants.
    const ALL: [(Self, &str); 8] = [
        (Self::Raw, "raw"),
        (Self::RawPublic, "raw-public"),
        (Self::RawSeed, "raw-seed"),
        (Self::RawSecret, "raw-secret"),
        (Self::RawPrivate, "raw-private"),
        (Self::Pkcs8, "pkcs8"),
        (Self::Spki, "spki"),
        (Self::Jwk, "jwk"),
    ];

    pub fn by_name(name: &bun_core::String) -> Option<Self> {
        let found = Self::ALL.iter().find(|it| name.eq_ascii(it.1.as_bytes()));
        found.map(|it| it.0)
    }

    fn name(self) -> &'static str {
        Self::ALL[self as usize].1
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Curve {
    P256,
    P384,
    P521,
}

impl Curve {
    /// In the order of the variants: the name, the NID, the OID, and what a JWK calls ECDSA on it.
    const ALL: [(Self, &str, c_int, &[u8], &str); 3] = [
        (
            Self::P256,
            "P-256",
            NID_X9_62_prime256v1,
            b"\x2a\x86\x48\xce\x3d\x03\x01\x07",
            "ES256",
        ),
        (
            Self::P384,
            "P-384",
            NID_secp384r1,
            b"\x2b\x81\x04\x00\x22",
            "ES384",
        ),
        (
            Self::P521,
            "P-521",
            NID_secp521r1,
            b"\x2b\x81\x04\x00\x23",
            "ES512",
        ),
    ];

    pub fn by_name(name: bun_core::EncodedSlice<'_>) -> Option<Self> {
        let found = Self::ALL.iter().find(|it| name.eq_ascii(it.1.as_bytes()));
        found.map(|it| it.0)
    }

    fn of(key: &EVP_PKEY) -> Option<Self> {
        let nid = key.ec_key()?.group().curve_name();
        Self::ALL.iter().find(|it| it.2 == nid).map(|it| it.0)
    }

    pub fn name(self) -> &'static str {
        Self::ALL[self as usize].1
    }

    fn nid(self) -> c_int {
        Self::ALL[self as usize].2
    }

    fn oid(self) -> &'static [u8] {
        Self::ALL[self as usize].3
    }

    fn jwk_alg(self) -> &'static str {
        Self::ALL[self as usize].4
    }
}

/// The key is one that the algorithm works with.
#[derive(Clone, PartialEq)]
pub struct CryptoKey {
    algorithm: Algorithm,
    /// For HMAC and RSA.
    hash: Option<Hash>,
    is_extractable: bool,
    usages: Usages,
    key: Key,
}

impl CryptoKey {
    pub fn algorithm(&self) -> Algorithm {
        self.algorithm
    }

    pub fn hash(&self) -> Option<Hash> {
        self.hash
    }

    pub fn is_extractable(&self) -> bool {
        self.is_extractable
    }

    pub fn usages(&self) -> Usages {
        self.usages
    }

    pub fn key(&self) -> &Key {
        &self.key
    }

    pub fn curve(&self) -> Option<Curve> {
        Curve::of(self.key.as_asymmetric()?)
    }

    fn require_public(&self, message: &'static str) -> Result<&PKey> {
        match &self.key {
            Key::Public(key) => Ok(key),
            _ => Err(ErrorKind::InvalidAccess.with(message)),
        }
    }

    fn require_private(&self, message: &'static str) -> Result<&PKey> {
        match &self.key {
            Key::Private(key) => Ok(key),
            _ => Err(ErrorKind::InvalidAccess.with(message)),
        }
    }

    fn key_type(&self) -> KeyType {
        self.key.key_type()
    }
}

/// One that shares nothing with the private key, and is not compressed when it is encoded.
fn public_key_of(key: &EVP_PKEY) -> Option<PKey> {
    let Some(ec) = key.ec_key() else {
        return key.copy_public_key();
    };
    let mut public = OwnedEcKey::by_curve_name(ec.group().curve_name())?;
    (public.set_public_key(ec.public_key()?)).then(|| PKey::from_ec_key(public))?
}
