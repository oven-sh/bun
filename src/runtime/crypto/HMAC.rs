use core::ffi::c_uint;
use core::mem::MaybeUninit;
use core::ptr;

use bun_alloc::ApartBox;
use bun_boringssl_sys as boringssl;

use super::evp;

pub(crate) struct HMAC {
    ctx: boringssl::HMAC_CTX,
    pub(crate) algorithm: evp::Algorithm,
}

impl HMAC {
    fn empty(algorithm: evp::Algorithm) -> HMAC {
        let mut ctx = MaybeUninit::<boringssl::HMAC_CTX>::uninit();
        boringssl::HMAC_CTX_init(&mut ctx);
        HMAC {
            // SAFETY: ctx was initialized by HMAC_CTX_init above.
            ctx: unsafe { ctx.assume_init() },
            algorithm,
        }
    }

    pub(crate) fn init(algorithm: evp::Algorithm, key: &[u8]) -> Option<ApartBox<HMAC>> {
        // The caller reads the error queue to learn why this failed. Clearing an empty one costs six times a peek.
        if boringssl::ERR_peek_last_error() != 0 {
            boringssl::ERR_clear_error();
        }
        let md = algorithm.md()?;
        let mut hmac = HMAC::empty(algorithm);
        // SAFETY: ctx is initialized; key.ptr/len are a valid readable region; md is non-null.
        let rc = unsafe {
            boringssl::HMAC_Init_ex(
                &raw mut hmac.ctx,
                key.as_ptr().cast(),
                key.len(),
                md,
                ptr::null_mut(),
            )
        };
        if rc != 1 {
            return None;
        }
        Some(ApartBox::new(hmac))
    }

    /// BoringSSL documents that `HMAC_Update` returns one.
    pub(crate) fn update(&mut self, data: &[u8]) {
        // SAFETY: self.ctx is initialized; data is a valid readable slice.
        let _ = unsafe { boringssl::HMAC_Update(&raw mut self.ctx, data.as_ptr(), data.len()) };
    }

    pub(crate) fn size(&self) -> usize {
        // SAFETY: self.ctx is initialized.
        unsafe { boringssl::HMAC_size(&raw const self.ctx) }
    }

    pub(crate) fn copy(&self) -> crate::Result<ApartBox<HMAC>> {
        boringssl::ERR_clear_error();
        let mut hmac = HMAC::empty(self.algorithm);
        // SAFETY: both are initialized HMAC_CTX values.
        if unsafe { boringssl::HMAC_CTX_copy(&raw mut hmac.ctx, &raw const self.ctx) } != 1 {
            return Err(crate::Error::BoringSSLError);
        }
        Ok(ApartBox::new(hmac))
    }

    pub(crate) fn r#final<'a>(&mut self, out: &'a mut [u8]) -> &'a mut [u8] {
        let mut outlen: c_uint = 0;
        // SAFETY: self.ctx is initialized; out is a valid writable buffer of at least
        // HMAC_size(&self.ctx) bytes (caller invariant).
        let _ =
            unsafe { boringssl::HMAC_Final(&raw mut self.ctx, out.as_mut_ptr(), &raw mut outlen) };
        &mut out[..outlen as usize]
    }
}

impl Drop for HMAC {
    fn drop(&mut self) {
        // SAFETY: self.ctx was initialized by HMAC_CTX_init in `empty`.
        unsafe { boringssl::HMAC_CTX_cleanup(&raw mut self.ctx) };
    }
}
