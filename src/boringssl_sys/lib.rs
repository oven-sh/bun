#![feature(core_io_borrowed_buf)]
#![allow(non_snake_case, non_camel_case_types, non_upper_case_globals)]
#![warn(unused_must_use)]
pub mod boringssl;
pub use boringssl::*;

use core::mem::MaybeUninit;

use bun_core::vec::{BorrowedBuf, BorrowedCursor};

/// Fill `buf` with cryptographically-secure random bytes via BoringSSL `RAND_bytes`.
///
/// BoringSSL's `RAND_bytes` is a thread-local AES-CTR DRBG seeded once from the
/// OS entropy source and then run entirely in userspace, so this does not incur
/// a syscall per call. This is the CSPRNG for all of Bun.
#[inline]
pub fn rand_bytes(buf: &mut [u8]) {
    rand_bytes_buf(BorrowedBuf::from(buf).unfilled());
}

/// [`rand_bytes`] for memory that can be uninitialized.
#[inline]
pub fn rand_bytes_buf(mut buf: BorrowedCursor<'_, u8>) {
    let len = buf.capacity();
    if len == 0 {
        return;
    }
    // SAFETY: `buf` is writable for `len` bytes. BoringSSL's `RAND_bytes`
    // writes all of them (it `abort()`s on failure).
    unsafe {
        boringssl::RAND_bytes(buf.as_mut().as_mut_ptr().cast(), len);
        buf.advance(len);
    }
}

/// Formats `packed_error` into `buf` via `ERR_error_string_n`, cut short to fit.
pub fn error_string(packed_error: u32, buf: &mut [u8]) -> &[u8] {
    // SAFETY: BoringSSL writes at most `buf.len()` bytes.
    unsafe { boringssl::ERR_error_string_n(packed_error, buf.as_mut_ptr().cast(), buf.len()) };
    bun_core::slice_to_nul(buf)
}

/// Fills `out` via `PKCS5_PBKDF2_HMAC`.
pub fn pbkdf2_hmac(
    password: &[u8],
    salt: &[u8],
    iterations: u32,
    digest: &EVP_MD,
    out: &mut [u8],
) -> bool {
    // SAFETY: each pointer is valid for the length next to it.
    unsafe {
        boringssl::PKCS5_PBKDF2_HMAC(
            password.as_ptr(),
            password.len(),
            salt.as_ptr(),
            salt.len(),
            iterations,
            digest,
            out.len(),
            out.as_mut_ptr(),
        ) > 0
    }
}

/// Encrypts single blocks, for a mode of operation that BoringSSL does not have.
pub struct Aes(boringssl::AES_KEY);

impl Aes {
    /// `None` unless `key` has 16, 24 or 32 bytes.
    pub fn new(key: &[u8]) -> Option<Self> {
        let bits = u32::try_from(key.len()).ok()?.checked_mul(8)?;
        let mut expanded = MaybeUninit::zeroed();
        // SAFETY: it reads `bits / 8` bytes or none. Zeros are valid integers, where a shorter key leaves them.
        unsafe {
            let result = boringssl::AES_set_encrypt_key(key.as_ptr(), bits, expanded.as_mut_ptr());
            (result == 0).then(|| Self(expanded.assume_init()))
        }
    }

    #[inline]
    pub fn encrypt(&self, block: [u8; 16]) -> [u8; 16] {
        let mut out = [0; 16];
        boringssl::AES_encrypt(&block, &mut out, &self.0);
        out
    }
}

/// Constant-time byte-slice equality via BoringSSL `CRYPTO_memcmp`.
///
/// Returns `false` when lengths differ (the length comparison itself is NOT
/// constant-time — matches all existing call sites, which already early-out on len).
#[inline]
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    // SAFETY: both pointers are valid for `a.len()` bytes; lengths verified equal above.
    unsafe { boringssl::CRYPTO_memcmp(a.as_ptr().cast(), b.as_ptr().cast(), a.len()) == 0 }
}
