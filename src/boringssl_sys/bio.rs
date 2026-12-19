//! Memory BIOs.

use core::ffi::{c_int, c_void};
use core::marker::PhantomData;
use core::ptr::{NonNull, null};

use bun_core::RacyBytes;

use crate::boringssl::ossl_ssize_t;
use crate::{BIO, BIO_METHOD, BIO_new};

unsafe extern "C" {
    safe fn BIO_s_mem() -> &'static BIO_METHOD;
    fn BIO_new_mem_buf(buf: *const c_void, len: ossl_ssize_t) -> *mut BIO;
    fn BIO_mem_contents(bio: *const BIO, out: &mut *const u8, out_len: &mut usize) -> c_int;
    fn BIO_free(bio: *mut BIO) -> c_int;
}

/// A `BIO` that reads from memory.
pub struct MemBio<'a>(NonNull<BIO>, PhantomData<RacyBytes<'a>>);

impl<'a> MemBio<'a> {
    pub fn new(data: impl Into<RacyBytes<'a>>) -> Option<Self> {
        let data = data.into();
        // SAFETY: the `BIO` only hands out copies of `data`, which outlives it.
        let bio = unsafe { BIO_new_mem_buf(data.as_ptr().cast(), data.len() as ossl_ssize_t) };
        NonNull::new(bio).map(|bio| Self(bio, PhantomData))
    }

    pub fn as_ptr(&self) -> *mut BIO {
        self.0.as_ptr()
    }
}

impl Drop for MemBio<'_> {
    fn drop(&mut self) {
        // SAFETY: we own the `BIO`, freed once.
        unsafe { BIO_free(self.0.as_ptr()) };
    }
}

/// What BoringSSL has written to a memory BIO. `OPENSSL_memory_free` zeroes it.
pub struct BioBytes(NonNull<BIO>);

impl BioBytes {
    /// `None` unless `write` returns `true`.
    pub(crate) fn try_new_with(write: impl FnOnce(&BIO) -> bool) -> Option<Self> {
        let this = Self(BIO_new(BIO_s_mem())?);
        // SAFETY: it is alive, and nothing borrows the bytes yet.
        write(unsafe { this.0.as_ref() }).then_some(this)
    }
}

impl core::ops::Deref for BioBytes {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        let (mut bytes, mut len) = (null(), 0);
        // SAFETY: the `BIO` owns the bytes, and only `try_new_with` writes to it.
        unsafe {
            BIO_mem_contents(self.0.as_ptr(), &mut bytes, &mut len);
            bun_core::ffi::slice(bytes, len)
        }
    }
}

impl Drop for BioBytes {
    fn drop(&mut self) {
        // SAFETY: nothing else has the pointer.
        unsafe { BIO_free(self.0.as_ptr()) };
    }
}

pub(crate) fn write_to_new_bio<T>(
    value: &T,
    write: extern "C" fn(&BIO, &T) -> c_int,
) -> Option<BioBytes> {
    BioBytes::try_new_with(|bio| write(bio, value) == 1)
}
