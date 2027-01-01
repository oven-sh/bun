// Derived from WebKit. The copyright notices and the licenses are in src/webcrypto/lib.rs.

//! Hashes, and what is made of them, in one call each.

use core::ffi::{c_int, c_uint};
use core::ptr::null_mut;

use bun_boringssl_sys::{self as sys, EVP_MD};

use crate::{Secret, succeeded};

unsafe extern "C" {
    fn HKDF(
        out: *mut u8,
        out_len: usize,
        md: &EVP_MD,
        secret: *const u8,
        secret_len: usize,
        salt: *const u8,
        salt_len: usize,
        info: *const u8,
        info_len: usize,
    ) -> c_int;
}

pub struct Digest {
    bytes: [u8; sys::EVP_MAX_MD_SIZE as usize],
    len: c_uint,
}

impl Digest {
    const EMPTY: Self = Self {
        bytes: [0; _],
        len: 0,
    };
}

impl core::ops::Deref for Digest {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.bytes[..self.len as usize]
    }
}

pub fn digest(md: &EVP_MD, data: &[u8]) -> Option<Digest> {
    let mut out = Digest::EMPTY;
    // SAFETY: a slice, and room for any digest.
    succeeded(unsafe {
        sys::EVP_Digest(
            data.as_ptr().cast(),
            data.len(),
            out.bytes.as_mut_ptr(),
            &raw mut out.len,
            md,
            null_mut(),
        )
    })?;
    Some(out)
}

pub fn hmac(md: &EVP_MD, key: &[u8], data: &[u8]) -> Option<Digest> {
    let mut out = Digest::EMPTY;
    // SAFETY: slices, and room for any digest.
    let result = unsafe {
        sys::HMAC(
            md,
            key.as_ptr().cast(),
            key.len(),
            data.as_ptr(),
            data.len(),
            out.bytes.as_mut_ptr(),
            &raw mut out.len,
        )
    };
    (!result.is_null()).then_some(out)
}

pub fn hkdf(md: &EVP_MD, secret: &[u8], salt: &[u8], info: &[u8], len: usize) -> Option<Secret> {
    // RFC 5869, 2.3. BoringSSL refuses it too, but by then the memory has been asked for.
    if len > 255 * sys::EVP_MD_size(md) {
        return None;
    }
    let mut out = Secret::try_zeroed(len)?;
    // SAFETY: slices.
    succeeded(unsafe {
        HKDF(
            out.as_mut_ptr(),
            len,
            md,
            secret.as_ptr(),
            secret.len(),
            salt.as_ptr(),
            salt.len(),
            info.as_ptr(),
            info.len(),
        )
    })?;
    Some(out)
}
