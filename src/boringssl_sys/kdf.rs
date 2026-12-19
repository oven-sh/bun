//! HKDF, PBKDF2 and scrypt.

use core::ffi::{c_int, c_uint};
use core::ptr::{null, null_mut};

use bun_core::vec::{BorrowedBuf, BorrowedCursor};

use crate::{EVP_MD, output};

unsafe extern "C" {
    fn HKDF(
        out_key: *mut u8,
        out_len: usize,
        digest: &EVP_MD,
        secret: *const u8,
        secret_len: usize,
        salt: *const u8,
        salt_len: usize,
        info: *const u8,
        info_len: usize,
    ) -> c_int;
    fn EVP_PBE_validate_scrypt_params(
        password: *const u8,
        password_len: usize,
        salt: *const u8,
        salt_len: usize,
        N: u64,
        r: u64,
        p: u64,
        max_mem: usize,
        out_key: *mut u8,
        key_len: usize,
    ) -> c_int;
    fn EVP_PBE_scrypt(
        password: *const u8,
        password_len: usize,
        salt: *const u8,
        salt_len: usize,
        N: u64,
        r: u64,
        p: u64,
        max_mem: usize,
        out_key: *mut u8,
        key_len: usize,
    ) -> c_int;
    fn PKCS5_PBKDF2_HMAC(
        password: *const u8,
        password_len: usize,
        salt: *const u8,
        salt_len: usize,
        iterations: c_uint,
        digest: *const EVP_MD,
        key_len: usize,
        out_key: *mut u8,
    ) -> c_int;
}

/// Fills all of `out`, unless that is more than 255 digests.
pub fn hkdf(
    digest: &EVP_MD,
    secret: &[u8],
    salt: &[u8],
    info: &[u8],
    out: BorrowedCursor<'_, u8>,
) -> bool {
    // SAFETY: each pointer is valid for the length next to it.
    unsafe {
        output::fill(out, |out, len| {
            let ok = HKDF(
                out,
                len,
                digest,
                secret.as_ptr(),
                secret.len(),
                salt.as_ptr(),
                salt.len(),
                info.as_ptr(),
                info.len(),
            );
            (ok == 1).then_some(len)
        })
    }
}

pub fn pbkdf2_hmac(
    password: &[u8],
    salt: &[u8],
    iterations: u32,
    digest: &EVP_MD,
    out: &mut [u8],
) -> bool {
    let mut out = BorrowedBuf::from(out);
    pbkdf2_hmac_buf(password, salt, iterations, digest, out.unfilled())
}

/// [`pbkdf2_hmac`] for memory that can be uninitialized. Fills all of `out`.
pub fn pbkdf2_hmac_buf(
    password: &[u8],
    salt: &[u8],
    iterations: u32,
    digest: &EVP_MD,
    out: BorrowedCursor<'_, u8>,
) -> bool {
    // SAFETY: each pointer is valid for the length next to it.
    unsafe {
        output::fill(out, |out, len| {
            let ok = PKCS5_PBKDF2_HMAC(
                password.as_ptr(),
                password.len(),
                salt.as_ptr(),
                salt.len(),
                iterations,
                digest,
                len,
                out,
            );
            (ok == 1).then_some(len)
        })
    }
}

#[derive(Clone, Copy)]
pub struct ScryptParams {
    pub n: u64,
    pub r: u64,
    pub p: u64,
    pub max_mem: usize,
}

impl ScryptParams {
    pub fn is_valid(self) -> bool {
        let Self { n, r, p, .. } = self;
        // SAFETY: there is nothing to read or write.
        unsafe {
            EVP_PBE_validate_scrypt_params(
                null(),
                0,
                null(),
                0,
                n,
                r,
                p,
                self.max_mem,
                null_mut(),
                0,
            ) == 1
        }
    }

    /// Fills all of `out`.
    pub fn derive(self, password: &[u8], salt: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: each pointer is valid for the length next to it.
        unsafe {
            output::fill(out, |out, len| {
                let ok = EVP_PBE_scrypt(
                    password.as_ptr(),
                    password.len(),
                    salt.as_ptr(),
                    salt.len(),
                    self.n,
                    self.r,
                    self.p,
                    self.max_mem,
                    out,
                    len,
                );
                (ok == 1).then_some(len)
            })
        }
    }
}
