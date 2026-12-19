//! Digests and HMAC.

use core::ffi::{c_int, c_uint};
use core::mem::MaybeUninit;
use core::ptr::{NonNull, null_mut};

use bun_alloc::ApartBox;
use bun_core::RacyBytes;

use crate::{
    EVP_Digest, EVP_DigestFinal_ex, EVP_DigestUpdate, EVP_MAX_MD_SIZE, EVP_MD, EVP_MD_CTX,
    EVP_MD_size, HMAC, HMAC_CTX, HMAC_Final, HMAC_Init_ex, HMAC_Update,
};

unsafe extern "C" {
    pub safe fn EVP_md5_sha1() -> &'static EVP_MD;
    safe fn EVP_DigestInit(ctx: &mut MaybeUninit<EVP_MD_CTX>, md: &'static EVP_MD) -> c_int;
    safe fn EVP_MD_block_size(md: &EVP_MD) -> usize;
    fn EVP_MD_CTX_get0_md(ctx: *const EVP_MD_CTX) -> &'static EVP_MD;
    pub(crate) fn EVP_MD_CTX_cleanse(ctx: *mut EVP_MD_CTX);
    safe fn HMAC_CTX_new() -> Option<NonNull<HMAC_CTX>>;
    fn HMAC_CTX_free(ctx: *mut HMAC_CTX);
}

/// The result of a digest or an HMAC.
pub struct DigestBytes {
    bytes: [MaybeUninit<u8>; EVP_MAX_MD_SIZE as usize],
    len: c_uint,
}

impl DigestBytes {
    /// SAFETY: `write` gets room for `EVP_MAX_MD_SIZE` bytes, and sets the length to what it has written.
    #[inline]
    pub(crate) unsafe fn new_with(write: impl FnOnce(*mut u8, *mut c_uint)) -> Self {
        let mut this = Self {
            bytes: [MaybeUninit::uninit(); _],
            len: 0,
        };
        write(this.bytes.as_mut_ptr().cast(), &raw mut this.len);
        this
    }

    /// `None` unless `write` returns `true`.
    ///
    /// SAFETY: as [`new_with`](Self::new_with).
    #[inline]
    pub(crate) unsafe fn try_new_with(
        write: impl FnOnce(*mut u8, *mut c_uint) -> bool,
    ) -> Option<Self> {
        let mut ok = false;
        // SAFETY: forwarded.
        let this = unsafe { Self::new_with(|out, len| ok = write(out, len)) };
        ok.then_some(this)
    }
}

impl core::ops::Deref for DigestBytes {
    type Target = [u8];
    #[inline]
    fn deref(&self) -> &[u8] {
        // SAFETY: that is the contract of `new_with`.
        unsafe { core::slice::from_raw_parts(self.bytes.as_ptr().cast(), self.len as usize) }
    }
}

impl EVP_MD {
    #[inline]
    pub fn size(&self) -> usize {
        EVP_MD_size(self)
    }

    #[inline]
    pub fn block_size(&self) -> usize {
        EVP_MD_block_size(self)
    }

    #[inline]
    pub fn digest(&self, data: RacyBytes<'_>) -> DigestBytes {
        // SAFETY: BoringSSL reads `data.len()` bytes, whatever they are.
        unsafe {
            DigestBytes::new_with(|out, len| {
                EVP_Digest(data.as_ptr().cast(), data.len(), out, len, self, null_mut());
            })
        }
    }

    pub fn hmac(&self, key: &[u8], data: &[u8]) -> Option<DigestBytes> {
        // SAFETY: each pointer is valid for the length next to it.
        unsafe {
            DigestBytes::try_new_with(|out, len| {
                let (key, key_len) = (key.as_ptr().cast(), key.len());
                !HMAC(self, key, key_len, data.as_ptr(), data.len(), out, len).is_null()
            })
        }
    }
}

bun_opaque::assert_ffi_layout!(EVP_MD_CTX, 264, 8);
bun_opaque::assert_ffi_layout!(HMAC_CTX, 800, 8);

/// A digest that is being computed. `Clone` copies the bytes: the state points to nothing that it owns.
#[derive(Clone)]
pub struct DigestCtx(ApartBox<MaybeUninit<EVP_MD_CTX>>);

impl DigestCtx {
    pub const ESTIMATED_SIZE: usize = size_of::<EVP_MD_CTX>();

    #[inline]
    pub fn new(md: &'static EVP_MD) -> Self {
        let mut this = Self(ApartBox::new(MaybeUninit::uninit()));
        EVP_DigestInit(&mut this.0, md);
        this
    }

    #[inline]
    pub fn md(&self) -> &'static EVP_MD {
        // SAFETY: `new` has set it.
        unsafe { EVP_MD_CTX_get0_md(self.0.as_ptr()) }
    }

    #[inline]
    pub fn update(&mut self, data: RacyBytes<'_>) {
        // SAFETY: `new` has initialized the state. BoringSSL reads `data.len()` bytes, whatever they are.
        unsafe { EVP_DigestUpdate(self.0.as_mut_ptr(), data.as_ptr().cast(), data.len()) };
    }

    #[inline]
    pub fn finish(mut self) -> DigestBytes {
        // SAFETY: `new` has initialized the state.
        unsafe {
            DigestBytes::new_with(|out, len| {
                EVP_DigestFinal_ex(self.0.as_mut_ptr(), out, len);
            })
        }
    }
}

impl Drop for DigestCtx {
    #[inline]
    fn drop(&mut self) {
        // SAFETY: `new` has initialized the state.
        unsafe { EVP_MD_CTX_cleanse(self.0.as_mut_ptr()) }
    }
}

/// Heap-allocated, so that a move leaves no key material behind.
pub struct HmacCtx(NonNull<HMAC_CTX>);

impl HmacCtx {
    pub const ESTIMATED_SIZE: usize = size_of::<HMAC_CTX>();

    pub fn new(md: &'static EVP_MD, key: RacyBytes<'_>) -> Option<Self> {
        let this = Self(HMAC_CTX_new()?);
        let (key, len) = (key.as_ptr().cast(), key.len());
        // SAFETY: BoringSSL reads `len` bytes, whatever they are.
        let ok = unsafe { HMAC_Init_ex(this.0.as_ptr(), key, len, md, null_mut()) };
        (ok == 1).then_some(this)
    }

    #[inline]
    pub fn update(&mut self, data: RacyBytes<'_>) {
        // SAFETY: `new` has initialized the state. BoringSSL reads `data.len()` bytes, whatever they are.
        unsafe { HMAC_Update(self.0.as_ptr(), data.as_ptr(), data.len()) };
    }

    #[inline]
    pub fn finish(self) -> DigestBytes {
        // SAFETY: `new` has initialized the state.
        unsafe {
            DigestBytes::new_with(|out, len| {
                HMAC_Final(self.0.as_ptr(), out, len);
            })
        }
    }
}

impl Drop for HmacCtx {
    #[inline]
    fn drop(&mut self) {
        // SAFETY: nothing else has the pointer.
        unsafe { HMAC_CTX_free(self.0.as_ptr()) }
    }
}
