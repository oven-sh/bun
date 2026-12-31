#![feature(core_io_borrowed_buf)]
#![allow(non_snake_case, non_camel_case_types, non_upper_case_globals)]
#![warn(unused_must_use)]
mod asn1;
mod bio;
mod bn;
pub mod boringssl;
mod cipher;
mod dh;
mod digest;
mod dsa;
mod ec;
mod err;
mod kdf;
mod output;
mod pem;
mod pkey;
mod rsa;
mod secret;
mod x509;
pub use asn1::*;
pub use bio::*;
pub use bn::*;
pub use boringssl::*;
pub use cipher::*;
pub use dh::*;
pub use digest::*;
pub use dsa::*;
pub use ec::*;
pub use err::*;
pub use kdf::*;
pub use pem::*;
pub use pkey::*;
pub use rsa::*;
pub use secret::Secret;
pub use x509::*;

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

/// Forgets `owner` if `set0` returns 1, which means that BoringSSL took ownership.
fn transfer_ownership<T>(owner: T, set0: impl FnOnce(&T) -> core::ffi::c_int) -> bool {
    let ok = set0(&owner) == 1;
    if ok {
        let _ = core::mem::ManuallyDrop::new(owner);
    }
    ok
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
