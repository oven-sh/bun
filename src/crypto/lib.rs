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

pub mod cipher;
mod der;
pub mod dh;
pub mod digest;
pub mod ec;
mod error;
mod error_queue;
pub mod jwk;
pub mod key;
pub mod prime;
pub mod sign;
pub mod spkac;
pub mod web;
pub mod x509;

pub use error::{
    DhPublicKeyError, ExportJwkError, ExportRawError, OpensslError, ParseCertificatesError,
    ParseKeyError, SignatureError, SubjectAltNameError,
};
pub use error_queue::{ErrorDetails, ErrorQueue, library_prefix};

use bun_alloc::AllocError;
use bun_base64::Alphabet;
use bun_core::strings::{self, BOM, CodeUnits};
use bun_core::{CStrRef, EncodedSlice, RacyBytes, SensitiveBytes};
use bun_simdutf_sys::simdutf::base64;

fn with_low_bytes<T>(
    text: EncodedSlice<'_>,
    f: impl FnOnce(&[u8]) -> Result<T, AllocError>,
) -> Result<T, AllocError> {
    match text.code_units() {
        CodeUnits::U8(bytes) => f(bytes),
        CodeUnits::U16(units) => {
            let mut low_bytes = SensitiveBytes::try_zeroed(units.len())?;
            strings::copy_u16_into_u8(&mut low_bytes, units);
            f(&low_bytes)
        }
    }
}

/// As `Buffer.from()` does. It takes both alphabets, and is faster at the one it expects.
pub fn decode_base64(
    text: EncodedSlice<'_>,
    alphabet: Alphabet,
) -> Result<SensitiveBytes, AllocError> {
    with_low_bytes(text, |text| {
        let mut bytes = SensitiveBytes::try_zeroed(bun_base64::decode_lenient_len(text.len()))?;
        let len = bun_base64::decode_lenient(&mut bytes, text, alphabet);
        bytes.truncate(len);
        Ok(bytes)
    })
}

/// One of the alphabets, white space and final padding. `None` for anything else, which [`decode_base64`] skips or stops at.
fn decode_base64_strict(text: EncodedSlice<'_>) -> Result<Option<SensitiveBytes>, AllocError> {
    if text.is_16bit() && !text.is_ascii() {
        return Ok(None);
    }
    with_low_bytes(text, |text| {
        let text = strings::trim_right(text, b"= \t\n\x0c\r");
        let len = bun_base64::decode_lenient_len(text.len());
        let mut bytes = SensitiveBytes::try_with_capacity(len)?;
        let is_decoded = [Alphabet::UrlSafe, Alphabet::Standard]
            .into_iter()
            .map(|alphabet| bytes.append_with(len, |to| base64::decode(text, to, alphabet)))
            .any(|result| result.is_successful());
        Ok(is_decoded.then_some(bytes))
    })
}

/// As in Node, the name ends at a NUL. `None` if it is longer than any in BoringSSL's tables.
fn with_cstr<T>(name: &[u8], find: impl FnOnce(CStrRef<'_>) -> Option<T>) -> Option<T> {
    let name = bun_core::slice_to_nul(name);
    let mut buffer = [0u8; 64];
    let [chars @ .., _nul] = &mut buffer;
    chars.get_mut(..name.len())?.copy_from_slice(name);
    find(CStrRef::from_slice_with_nul(&buffer))
}

/// OpenSSL's PEM reader skips it if something follows, and BoringSSL's does not.
fn without_utf8_bom(pem: RacyBytes<'_>) -> RacyBytes<'_> {
    match pem.split_at(BOM::UTF8_BYTES.len()) {
        Some((prefix, rest)) if prefix.first() == Some(BOM::UTF8_BYTES) && !rest.is_empty() => rest,
        _ => pem,
    }
}
