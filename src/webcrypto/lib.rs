//! The keys and the algorithms of <https://w3c.github.io/webcrypto/> and
//! <https://wicg.github.io/webcrypto-modern-algos/>. `bun_jsc::webcore::SubtleCrypto` converts the
//! arguments and settles the promises. Nothing here runs JavaScript.
//!
//! A [`Key`] never changes. [`Cipher`], [`Signing`], [`Verification`] and [`Derivation`] are made on
//! the calling thread, own all that they need and run on any thread. An error of `new` rejects a
//! promise at once and one of `run` from the event loop, so a program can tell where a check is, and
//! from the message, in which order the checks are. Most messages are those of Node.js.

#![forbid(unsafe_code)]

mod akp;
mod algorithm;
mod cipher;
mod derivation;
mod ec;
mod error;
mod jwk;
mod key;
mod okp;
mod rsa;
mod signature;
mod stored;
mod symmetric;

pub use akp::{decapsulate, encapsulate};
pub use algorithm::{Algorithm, Family, Format, Hash, KeyType, Usages};
pub use bun_boringssl::Secret;
pub use bun_boringssl::cipher::Direction;
pub use bun_boringssl::digest::Digest;
pub use bun_boringssl::pkey::{Curve, PKey, RsaPrivate};
pub use cipher::{Cipher, CipherParams, key_wrap};
pub use derivation::{Derivation, DeriveParams};
pub use error::{Cause, Error, ErrorKind, Result};
pub use jwk::{ExportedJwk, ImportedJwk, Jwk, KeyOps, encode_base64url};
pub use key::{
    Attributes, Details, Exported, GenerateParams, Generated, ImportParams, Key, KeyData,
};
pub use signature::{SignParams, Signing, Verification};
pub use stored::Stored;
pub use symmetric::LengthParams;

/// The most bytes in an argument.
pub const MAX_INPUT_LEN: usize = i32::MAX as usize;

/// The most bytes in a result: [`MAX_INPUT_LEN`], unless a test has lowered it.
pub fn max_output_len() -> usize {
    bun_core::String::max_length()
}

/// A buffer among the parameters. A getter that runs after it has been converted can still change or
/// detach it, so it is not read until the operation is made.
pub trait Source {
    fn copy(self) -> Result<Vec<u8>>;
}

impl<S: Source> Source for Option<S> {
    fn copy(self) -> Result<Vec<u8>> {
        self.map_or_else(|| Ok(Vec::new()), S::copy)
    }
}
