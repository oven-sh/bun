//! Digests, HMAC and key derivation.

use core::ffi::{c_int, c_uint};
use core::mem::MaybeUninit;
use core::ptr::{NonNull, null, null_mut};

use bun_alloc::ApartBox;
use bun_core::RacyBytes;
use bun_core::vec::{BorrowedBuf, BorrowedCursor};

use crate::{
    EVP_Digest, EVP_DigestFinal_ex, EVP_DigestUpdate, EVP_MAX_MD_SIZE, EVP_MD, EVP_MD_CTX,
    EVP_MD_size, HMAC, HMAC_CTX, HMAC_Final, HMAC_Init_ex, HMAC_Update, output,
};

unsafe extern "C" {
    pub safe fn EVP_md5_sha1() -> &'static EVP_MD;
    #[link_name = "EVP_DigestInit"]
    safe fn EVP_DigestInit_uninit(ctx: &mut MaybeUninit<EVP_MD_CTX>, md: &'static EVP_MD) -> c_int;
    safe fn EVP_MD_block_size(md: &EVP_MD) -> usize;
    pub(crate) fn EVP_MD_CTX_cleanse(ctx: *mut EVP_MD_CTX);
    safe fn HMAC_CTX_new() -> Option<NonNull<HMAC_CTX>>;
    fn HMAC_CTX_free(ctx: *mut HMAC_CTX);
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

/// The result of a digest or an HMAC.
pub struct DigestBytes {
    bytes: [MaybeUninit<u8>; EVP_MAX_MD_SIZE as usize],
    len: c_uint,
}

impl DigestBytes {
    /// SAFETY: `write` gets room for `EVP_MAX_MD_SIZE` bytes, and sets the length to what it has written.
    #[inline]
    pub(crate) unsafe fn new(write: impl FnOnce(*mut u8, *mut c_uint)) -> Self {
        let mut this = Self {
            bytes: [MaybeUninit::uninit(); _],
            len: 0,
        };
        write(this.bytes.as_mut_ptr().cast(), &raw mut this.len);
        this
    }

    /// For a function that writes nothing if it fails.
    #[inline]
    pub(crate) fn unless_empty(self) -> Option<Self> {
        (!self.is_empty()).then_some(self)
    }
}

impl core::ops::Deref for DigestBytes {
    type Target = [u8];
    #[inline]
    fn deref(&self) -> &[u8] {
        // SAFETY: that is the contract of `new`.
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
            DigestBytes::new(|out, len| {
                EVP_Digest(data.as_ptr().cast(), data.len(), out, len, self, null_mut());
            })
        }
    }

    pub fn hmac(&self, key: &[u8], data: &[u8]) -> Option<DigestBytes> {
        // SAFETY: each pointer is valid for the length next to it.
        let hmac = unsafe {
            DigestBytes::new(|out, len| {
                let (key, key_len) = (key.as_ptr().cast(), key.len());
                HMAC(self, key, key_len, data.as_ptr(), data.len(), out, len);
            })
        };
        hmac.unless_empty()
    }

    /// Fills all of `out`.
    pub fn pbkdf2(
        &self,
        password: &[u8],
        salt: &[u8],
        iterations: u32,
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
                    self,
                    len,
                    out,
                );
                (ok == 1).then_some(len)
            })
        }
    }

    /// Fills all of `out`, unless that is more than 255 digests.
    pub fn hkdf(
        &self,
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
                    self,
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
}

/// [`EVP_MD::pbkdf2`] for memory that is initialized.
pub fn pbkdf2_hmac(
    password: &[u8],
    salt: &[u8],
    iterations: u32,
    digest: &EVP_MD,
    out: &mut [u8],
) -> bool {
    let mut out = BorrowedBuf::from(out);
    digest.pbkdf2(password, salt, iterations, out.unfilled())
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

bun_opaque::assert_ffi_layout!(EVP_MD_CTX, 264, 8; digest @ 240, pctx @ 248);
bun_opaque::assert_ffi_layout!(HMAC_CTX, 800, 8);

/// A digest that is being computed. The state has no pointer into itself, or to anything that it owns.
#[derive(Clone)]
pub struct DigestCtx(ApartBox<MaybeUninit<EVP_MD_CTX>>);

impl DigestCtx {
    pub const HEAP_SIZE: usize = size_of::<EVP_MD_CTX>();

    #[inline]
    pub fn new(md: &'static EVP_MD) -> Self {
        let mut this = Self(ApartBox::new(MaybeUninit::uninit()));
        EVP_DigestInit_uninit(&mut this.0, md);
        this
    }

    #[inline]
    pub fn md(&self) -> &'static EVP_MD {
        // SAFETY: `new` has set it.
        unsafe { &*(*self.0.as_ptr()).digest }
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
            DigestBytes::new(|out, len| {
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

/// An HMAC that is being computed. It stays where it is, so that no move leaves behind what is derived from the key.
pub struct HmacCtx(NonNull<HMAC_CTX>);

impl HmacCtx {
    pub const HEAP_SIZE: usize = size_of::<HMAC_CTX>();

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
            DigestBytes::new(|out, len| {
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
