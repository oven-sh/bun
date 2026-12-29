#![feature(core_io_borrowed_buf)]
#![allow(non_snake_case, non_camel_case_types, non_upper_case_globals)]
#![warn(unused_must_use)]
pub mod boringssl;
pub use boringssl::*;

use core::ptr::{NonNull, null, null_mut};

use bun_core::vec::{BorrowedBuf, BorrowedCursor};

/// Which side of the TLS handshake a socket takes.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TlsRole {
    Client,
    Server,
}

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
#[inline(never)]
pub fn pbkdf2_hmac(
    password: &[u8],
    salt: &[u8],
    iterations: u32,
    digest: &EVP_MD,
    out: &mut [u8],
) -> bool {
    // BoringSSL has its `HMAC_CTX` on the stack, and takes 70% longer if that lies across two pages.
    #[repr(align(4096))]
    struct AlignsTheFrame {
        _byte: u8,
    }
    let aligned = core::mem::MaybeUninit::<AlignsTheFrame>::uninit();
    core::hint::black_box(&aligned);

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

/// Encrypts each block on its own, for a mode of operation that BoringSSL does not have.
pub struct Aes(NonNull<boringssl::EVP_CIPHER_CTX>);

// SAFETY: it is the only owner of the context, which is tied to no thread.
unsafe impl Send for Aes {}

impl Aes {
    /// `None` unless `key` has 16, 24 or 32 bytes, and there is memory.
    pub fn new(key: &[u8]) -> Option<Self> {
        let cipher = match key.len() {
            16 => boringssl::EVP_aes_128_ecb(),
            24 => boringssl::EVP_aes_192_ecb(),
            32 => boringssl::EVP_aes_256_ecb(),
            _ => return None,
        };
        let this = NonNull::new(boringssl::EVP_CIPHER_CTX_new()).map(Self);
        // SAFETY: `key` is as long as `cipher` takes it, which has no IV.
        let this = this.filter(|it| unsafe {
            boringssl::EVP_EncryptInit_ex(it.0.as_ptr(), cipher, null_mut(), key.as_ptr(), null())
                == 1
        });
        if this.is_none() {
            boringssl::ERR_clear_error();
        }
        this
    }

    /// Panics if `out` is shorter than `blocks`.
    pub fn encrypt(&mut self, blocks: &[[u8; 16]], out: &mut [[u8; 16]]) {
        let (blocks, out, mut written) = (blocks.as_flattened(), out.as_flattened_mut(), 0);
        // SAFETY: `new` initialized the context, and each pointer is valid for the length next to it.
        unsafe {
            boringssl::EVP_EncryptUpdate_ex(
                self.0.as_ptr(),
                out.as_mut_ptr(),
                &mut written,
                out.len(),
                blocks.as_ptr(),
                blocks.len(),
            );
        }
        assert_eq!(written, blocks.len());
    }
}

impl Drop for Aes {
    fn drop(&mut self) {
        // SAFETY: nothing else has the pointer.
        unsafe { boringssl::EVP_CIPHER_CTX_free(self.0.as_ptr()) }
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
