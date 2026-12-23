//! What `node:crypto` and the Web Crypto API compute, without JavaScript.
#![feature(core_io_borrowed_buf)]
#![forbid(unsafe_code)]
// Keys and certificates come from anywhere and a panic aborts the process.
#![deny(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable
)]
#![warn(unused_must_use)]

pub mod base64;
pub mod cipher;
mod crypto_error_store;
mod der;
pub mod dh;
pub mod digest;
pub mod ec;
pub mod hkdf;
pub mod jwk;
pub mod key;
pub mod keygen;
pub mod prime;
pub mod sign;
pub mod spkac;
pub mod webcrypto;
pub mod x509;

pub use crypto_error_store::{CryptoErrorStore, ErrorDetails, OpensslError, error_code_prefix};

use bun_core::strings::{self, BOM};
use bun_core::{CStrRef, RacyBytes};

/// As in Node, the name ends at a NUL. `None` if it is longer than any in BoringSSL's tables.
fn with_cstr<T>(name: &[u8], find: impl FnOnce(CStrRef<'_>) -> Option<T>) -> Option<T> {
    const MAX_OBJECT_NAME_LENGTH: usize = 63;
    let mut buffer = [0; MAX_OBJECT_NAME_LENGTH + 1];
    find(strings::copy_z(&mut buffer, bun_core::slice_to_nul(name))?.into())
}

/// OpenSSL's PEM reader skips it if something follows, and BoringSSL's does not.
fn skip_byte_order_mark(pem: RacyBytes<'_>) -> RacyBytes<'_> {
    match pem.split_at(BOM::UTF8_BYTES.len()) {
        Some((prefix, rest)) if prefix.first() == Some(BOM::UTF8_BYTES) && !rest.is_empty() => rest,
        _ => pem,
    }
}
