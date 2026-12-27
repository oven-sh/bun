//! Symmetric ciphers.

use core::ffi::{c_char, c_int, c_uint, c_void};
use core::ptr::{null, null_mut};

use bun_core::vec::BorrowedCursor;
use bun_core::{CStrRef, RacyBytes};

use crate::{ENGINE, ERR_clear_error, output};

const AES_BLOCK_SIZE: usize = 16;

pub const EVP_MAX_BLOCK_LENGTH: usize = 32;
pub const EVP_MAX_IV_LENGTH: usize = 16;
const EVP_CIPH_NO_PADDING: u32 = 0x800;
const EVP_CTRL_AEAD_SET_IVLEN: c_int = 0x9;
const EVP_CTRL_AEAD_GET_TAG: c_int = 0x10;
const EVP_CTRL_AEAD_SET_TAG: c_int = 0x11;

pub const EVP_CIPH_STREAM_CIPHER: u32 = 0;
pub const EVP_CIPH_ECB_MODE: u32 = 1;
pub const EVP_CIPH_CBC_MODE: u32 = 2;
pub const EVP_CIPH_CFB_MODE: u32 = 3;
pub const EVP_CIPH_OFB_MODE: u32 = 4;
pub const EVP_CIPH_CTR_MODE: u32 = 5;
pub const EVP_CIPH_GCM_MODE: u32 = 6;

/// `struct evp_cipher_st`. `Sync`, as `EVP_MD` is.
#[repr(C)]
pub struct EVP_CIPHER {
    _p: [usize; 0],
}

/// The fields of `EVP_CIPHER_CTX`.
#[repr(C)]
struct evp_cipher_ctx_st {
    cipher: *const EVP_CIPHER,
    app_data: *mut c_void,
    cipher_data: *mut c_void,
    key_len: c_uint,
    encrypt: c_int,
    flags: u32,
    oiv: [u8; EVP_MAX_IV_LENGTH],
    iv: [u8; EVP_MAX_IV_LENGTH],
    buf: [u8; EVP_MAX_BLOCK_LENGTH],
    buf_len: c_int,
    num: c_uint,
    final_used: c_int,
    r#final: [u8; EVP_MAX_BLOCK_LENGTH],
}

bun_opaque::assert_ffi_layout!(evp_cipher_ctx_st, 144, 8; flags @ 32, final_used @ 108, r#final @ 112);

bun_opaque::opaque_handle! {
    struct EVP_CIPHER_CTX;
}

bun_opaque::owned_handle! {
    /// Always has a cipher outside its constructors.
    OwnedEvpCipherCtx(EVP_CIPHER_CTX) => EVP_CIPHER_CTX_free;
}

unsafe extern "C" {
    pub safe fn EVP_get_cipherbyname(name: CStrRef<'_>) -> Option<&'static EVP_CIPHER>;
    pub safe fn EVP_get_cipherbynid(nid: c_int) -> Option<&'static EVP_CIPHER>;
    pub safe fn EVP_aes_128_cbc() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_192_cbc() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_256_cbc() -> &'static EVP_CIPHER;
    safe fn EVP_aes_128_ecb() -> &'static EVP_CIPHER;
    safe fn EVP_aes_192_ecb() -> &'static EVP_CIPHER;
    safe fn EVP_aes_256_ecb() -> &'static EVP_CIPHER;
    pub safe fn EVP_des_ede3_cbc() -> &'static EVP_CIPHER;
    fn EVP_CIPHER_do_all_sorted(
        callback: unsafe extern "C" fn(
            *const EVP_CIPHER,
            CStrRef<'static>,
            *const c_char,
            *mut c_void,
        ),
        arg: *mut c_void,
    );
    safe fn EVP_CIPHER_nid(cipher: &EVP_CIPHER) -> c_int;
    safe fn EVP_CIPHER_block_size(cipher: &EVP_CIPHER) -> c_uint;
    safe fn EVP_CIPHER_key_length(cipher: &EVP_CIPHER) -> c_uint;
    safe fn EVP_CIPHER_iv_length(cipher: &EVP_CIPHER) -> c_uint;
    safe fn EVP_CIPHER_mode(cipher: &EVP_CIPHER) -> u32;
    fn EVP_CIPHER_CTX_new() -> Option<OwnedEvpCipherCtx>;
    fn EVP_CIPHER_CTX_free(ctx: *mut EVP_CIPHER_CTX);
    fn EVP_EncryptInit_ex(
        ctx: &EVP_CIPHER_CTX,
        cipher: &'static EVP_CIPHER,
        engine: *mut ENGINE,
        key: *const u8,
        iv: *const u8,
    ) -> c_int;
    fn EVP_EncryptUpdate_ex(
        ctx: &EVP_CIPHER_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
        input: *const u8,
        in_len: usize,
    ) -> c_int;
    fn EVP_CipherInit_ex(
        ctx: &EVP_CIPHER_CTX,
        cipher: Option<&'static EVP_CIPHER>,
        engine: *mut ENGINE,
        key: *const u8,
        iv: *const u8,
        enc: c_int,
    ) -> c_int;
    fn EVP_CIPHER_CTX_ctrl(
        ctx: &EVP_CIPHER_CTX,
        command: c_int,
        arg: c_int,
        ptr: *mut c_void,
    ) -> c_int;
    fn EVP_CIPHER_CTX_set_padding(ctx: &EVP_CIPHER_CTX, pad: c_int) -> c_int;
    fn EVP_CIPHER_CTX_set_key_length(ctx: &EVP_CIPHER_CTX, key_len: c_uint) -> c_int;
    fn EVP_CIPHER_CTX_block_size(ctx: &EVP_CIPHER_CTX) -> c_uint;
    fn EVP_CIPHER_CTX_iv_length(ctx: &EVP_CIPHER_CTX) -> c_uint;
    fn EVP_CIPHER_CTX_max_next_update(ctx: &EVP_CIPHER_CTX, in_len: usize) -> usize;
    fn EVP_CipherUpdate_ex(
        ctx: &EVP_CIPHER_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
        input: *const u8,
        in_len: usize,
    ) -> c_int;
    fn EVP_CipherUpdateAAD(ctx: &EVP_CIPHER_CTX, input: *const u8, in_len: usize) -> c_int;
    fn EVP_CipherFinal_ex2(
        ctx: &EVP_CIPHER_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
    ) -> c_int;
}

/// `EVP_CIPHER_do_all_sorted`
pub fn cipher_names() -> Vec<&'static [u8]> {
    unsafe extern "C" fn add(
        _: *const EVP_CIPHER,
        name: CStrRef<'static>,
        _: *const c_char,
        names: *mut c_void,
    ) {
        // SAFETY: it is the vector below, which nothing else uses meanwhile.
        unsafe { &mut *names.cast::<Vec<&[u8]>>() }.push(name.to_cstr().to_bytes());
    }
    let mut names = Vec::new();
    // SAFETY: the names are string literals, and neither argument is kept.
    unsafe { EVP_CIPHER_do_all_sorted(add, (&raw mut names).cast()) };
    names
}

impl EVP_CIPHER {
    pub fn nid(&self) -> c_int {
        EVP_CIPHER_nid(self)
    }

    pub fn block_size(&self) -> usize {
        EVP_CIPHER_block_size(self) as usize
    }

    pub fn key_length(&self) -> usize {
        EVP_CIPHER_key_length(self) as usize
    }

    pub fn iv_length(&self) -> usize {
        EVP_CIPHER_iv_length(self) as usize
    }

    pub fn mode(&self) -> u32 {
        EVP_CIPHER_mode(self)
    }

    pub fn supports_key_length(&'static self, len: usize) -> bool {
        OwnedEvpCipherCtx::new(self, CipherDirection::Encrypt)
            .is_some_and(|ctx| ctx.set_key_length(len))
    }
}

/// `enc` of `EVP_CipherInit_ex`
#[derive(Clone, Copy)]
pub enum CipherDirection {
    Decrypt = 0,
    Encrypt = 1,
}

impl OwnedEvpCipherCtx {
    fn new(cipher: &'static EVP_CIPHER, direction: CipherDirection) -> Option<Self> {
        let enc = direction as c_int;
        // SAFETY: nothing else has the context. There is neither a key nor an IV to read.
        unsafe {
            EVP_CIPHER_CTX_new().filter(|ctx| {
                EVP_CipherInit_ex(ctx, Some(cipher), null_mut(), null(), null(), enc) == 1
            })
        }
    }

    fn set_key_length(&self, len: usize) -> bool {
        c_uint::try_from(len).is_ok_and(|len| {
            // SAFETY: it has a cipher.
            unsafe { EVP_CIPHER_CTX_set_key_length(self, len) == 1 }
        })
    }

    /// SAFETY: `ptr` is what the command takes, for `len` bytes.
    unsafe fn ctrl(&self, command: c_int, len: usize, ptr: *mut u8) -> bool {
        c_int::try_from(len).is_ok_and(|len| {
            // SAFETY: forwarded.
            unsafe { EVP_CIPHER_CTX_ctrl(self, command, len, ptr.cast()) > 0 }
        })
    }
}

pub enum CipherInitError {
    InvalidIvLength,
    InvalidKeyLength,
    Failed,
}

/// Has a cipher, a key and an IV.
pub struct CipherCtx(OwnedEvpCipherCtx);

impl CipherCtx {
    pub const ESTIMATED_SIZE: usize = size_of::<evp_cipher_ctx_st>();

    pub fn new(
        cipher: &'static EVP_CIPHER,
        direction: CipherDirection,
        key: RacyBytes<'_>,
        iv: RacyBytes<'_>,
    ) -> Result<Self, CipherInitError> {
        const KEEP_DIRECTION: c_int = -1;
        let ctx = OwnedEvpCipherCtx::new(cipher, direction).ok_or(CipherInitError::Failed)?;
        // SAFETY: the command has no pointer. The key and the IV are only read if the context takes their lengths.
        unsafe {
            if cipher.mode() == EVP_CIPH_GCM_MODE {
                // The length check below catches a failure.
                ctx.ctrl(EVP_CTRL_AEAD_SET_IVLEN, iv.len(), null_mut());
            }
            if EVP_CIPHER_CTX_iv_length(&ctx) as usize != iv.len() {
                return Err(CipherInitError::InvalidIvLength);
            }
            if !ctx.set_key_length(key.len()) {
                return Err(CipherInitError::InvalidKeyLength);
            }
            let ok = EVP_CipherInit_ex(
                &ctx,
                None,
                null_mut(),
                key.as_ptr(),
                iv.as_ptr(),
                KEEP_DIRECTION,
            );
            match ok {
                1 => Ok(Self(ctx)),
                _ => Err(CipherInitError::Failed),
            }
        }
    }

    pub fn block_size(&self) -> usize {
        // SAFETY: it has a cipher.
        unsafe { EVP_CIPHER_CTX_block_size(&self.0) as usize }
    }

    pub fn set_padding(&mut self, padding: bool) {
        // SAFETY: it sets a flag.
        unsafe { EVP_CIPHER_CTX_set_padding(&self.0, padding.into()) };
    }

    /// The buffered final block, which BoringSSL loses if padding is turned off mid-stream.
    fn held_back_block(&self) -> &[u8] {
        // SAFETY: `EVP_CIPHER_CTX_new` has zeroed them, and BoringSSL only writes them for `&mut self`.
        let fields = unsafe { self.0.0.cast::<evp_cipher_ctx_st>().as_ref() };
        if fields.final_used == 0 || fields.flags & EVP_CIPH_NO_PADDING == 0 {
            return &[];
        }
        &fields.r#final[..self.block_size()]
    }

    fn flush_held_back_block(&mut self, out: &mut BorrowedCursor<'_, u8>) {
        let block = self.held_back_block();
        if !block.is_empty() {
            out.append(block);
            // SAFETY: as in `held_back_block`, and `block` is not used again.
            unsafe { self.0.0.cast::<evp_cipher_ctx_st>().as_mut().final_used = 0 };
        }
    }

    /// The capacity that [`update`](Self::update) needs.
    pub fn max_next_update(&self, input_len: usize) -> usize {
        // SAFETY: it has a cipher.
        let next = unsafe { EVP_CIPHER_CTX_max_next_update(&self.0, input_len) };
        self.held_back_block().len() + next
    }

    pub fn update(&mut self, input: RacyBytes<'_>, mut out: BorrowedCursor<'_, u8>) -> bool {
        self.flush_held_back_block(&mut out);
        let mut written = 0;
        // SAFETY: BoringSSL reads `input.len()` bytes, whatever they are. `out` is borrowed exclusively, so it does not overlap them.
        unsafe {
            output::fill(out, |out, capacity| {
                let (input, len) = (input.as_ptr(), input.len());
                let ok = EVP_CipherUpdate_ex(&self.0, out, &mut written, capacity, input, len);
                (ok == 1).then_some(written)
            })
        }
    }

    pub fn update_aad(&mut self, aad: RacyBytes<'_>) -> bool {
        // SAFETY: BoringSSL reads `aad.len()` bytes, whatever they are.
        unsafe { EVP_CipherUpdateAAD(&self.0, aad.as_ptr(), aad.len()) == 1 }
    }

    /// Writes two blocks at most.
    pub fn finish(&mut self, mut out: BorrowedCursor<'_, u8>) -> bool {
        self.flush_held_back_block(&mut out);
        let mut written = 0;
        // SAFETY: it writes at most `capacity` bytes.
        unsafe {
            output::fill(out, |out, capacity| {
                (EVP_CipherFinal_ex2(&self.0, out, &mut written, capacity) == 1).then_some(written)
            })
        }
    }

    pub fn set_tag(&mut self, tag: RacyBytes<'_>) -> bool {
        let (len, tag) = (tag.len(), tag.as_ptr().cast_mut());
        // SAFETY: it copies the tag.
        unsafe { self.0.ctrl(EVP_CTRL_AEAD_SET_TAG, len, tag) }
    }

    /// Fills all of `out`.
    pub fn get_tag(&mut self, out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: it writes `len` bytes, or fails.
        unsafe {
            output::fill(out, |out, len| {
                let ok = self.0.ctrl(EVP_CTRL_AEAD_GET_TAG, len, out);
                ok.then_some(len)
            })
        }
    }
}

/// Encrypts each block on its own, for a mode of operation that BoringSSL does not have.
pub struct Aes(OwnedEvpCipherCtx);

// SAFETY: it is the only owner of the context, which is tied to no thread.
unsafe impl Send for Aes {}

impl Aes {
    /// `None` unless `key` has 16, 24 or 32 bytes, and there is memory.
    pub fn new(key: &[u8]) -> Option<Self> {
        let cipher = match key.len() {
            16 => EVP_aes_128_ecb(),
            24 => EVP_aes_192_ecb(),
            32 => EVP_aes_256_ecb(),
            _ => return None,
        };
        // SAFETY: `key` is as long as `cipher` takes it, which has no IV.
        let ctx = unsafe {
            EVP_CIPHER_CTX_new().filter(|ctx| {
                EVP_EncryptInit_ex(ctx, cipher, null_mut(), key.as_ptr(), null()) == 1
            })
        };
        if ctx.is_none() {
            ERR_clear_error();
        }
        ctx.map(Self)
    }

    /// Panics if `out` is shorter than `blocks`.
    pub fn encrypt(&mut self, blocks: &[[u8; AES_BLOCK_SIZE]], out: &mut [[u8; AES_BLOCK_SIZE]]) {
        let (blocks, out, mut written) = (blocks.as_flattened(), out.as_flattened_mut(), 0);
        // SAFETY: `new` initialized the context, and each pointer is valid for the length next to it.
        unsafe {
            EVP_EncryptUpdate_ex(
                &self.0,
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
