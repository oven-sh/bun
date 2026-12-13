//! Symmetric ciphers.

use core::ffi::{c_char, c_int, c_uint, c_void};
use core::mem::MaybeUninit;
use core::ptr::{null, null_mut};

use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_core::{CStrRef, RacyBytes};

use crate::{ENGINE, ERR_clear_error, EVP_CIPHER, EVP_CIPHER_CTX, output};

pub const AES_BLOCK_SIZE: usize = 16;
const AES_MAXNR: usize = 14;
/// RFC 3394: the input is a multiple of this, and the output is longer by this.
pub const AES_KEY_WRAP_BLOCK_SIZE: usize = 8;
pub const CHACHA20_POLY1305_KEY_LENGTH: usize = 32;
pub const CHACHA20_POLY1305_NONCE_LENGTH: usize = 12;
pub const CHACHA20_POLY1305_TAG_LENGTH: usize = 16;
pub const EVP_MAX_BLOCK_LENGTH: usize = 32;
const EVP_MAX_IV_LENGTH: usize = 16;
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

/// The fields of `EVP_CIPHER_CTX`.
#[repr(C)]
struct evp_cipher_ctx_st {
    cipher: &'static EVP_CIPHER,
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

bun_opaque::assert_ffi_layout!(evp_cipher_ctx_st, 144, 8; cipher @ 0, flags @ 32, final_used @ 108, r#final @ 112);

/// `struct aes_key_st`
#[repr(C)]
struct AES_KEY {
    rd_key: [u32; 4 * (AES_MAXNR + 1)],
    rounds: c_uint,
}

bun_opaque::assert_ffi_layout!(AES_KEY, 244, 4);

bun_opaque::opaque_handle! {
    struct EVP_AEAD;
    struct EVP_AEAD_CTX;
}

bun_opaque::owned_handle! {
    /// Has a cipher once it is initialized.
    OwnedEvpCipherCtx(EVP_CIPHER_CTX) => EVP_CIPHER_CTX_free;
    OwnedEvpAeadCtx(EVP_AEAD_CTX) => EVP_AEAD_CTX_free;
}

type AeadFn = unsafe extern "C" fn(
    ctx: &EVP_AEAD_CTX,
    out: *mut u8,
    out_len: &mut usize,
    max_out_len: usize,
    nonce: *const u8,
    nonce_len: usize,
    input: *const u8,
    input_len: usize,
    ad: *const u8,
    ad_len: usize,
) -> c_int;

unsafe extern "C" {
    pub safe fn EVP_get_cipherbyname(name: CStrRef<'_>) -> Option<&'static EVP_CIPHER>;
    pub safe fn EVP_get_cipherbynid(nid: c_int) -> Option<&'static EVP_CIPHER>;
    pub safe fn EVP_aes_128_cbc() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_192_cbc() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_256_cbc() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_128_ctr() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_192_ctr() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_256_ctr() -> &'static EVP_CIPHER;
    safe fn EVP_aes_128_ecb() -> &'static EVP_CIPHER;
    safe fn EVP_aes_192_ecb() -> &'static EVP_CIPHER;
    safe fn EVP_aes_256_ecb() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_128_gcm() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_192_gcm() -> &'static EVP_CIPHER;
    pub safe fn EVP_aes_256_gcm() -> &'static EVP_CIPHER;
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

    fn AES_set_encrypt_key(key: *const u8, bits: c_uint, aeskey: *mut AES_KEY) -> c_int;
    fn AES_set_decrypt_key(key: *const u8, bits: c_uint, aeskey: *mut AES_KEY) -> c_int;
    fn AES_encrypt(
        input: &[u8; AES_BLOCK_SIZE],
        out: &mut [u8; AES_BLOCK_SIZE],
        key: *const AES_KEY,
    );
    fn AES_wrap_key(
        key: *const AES_KEY,
        iv: *const u8,
        out: *mut u8,
        input: *const u8,
        in_len: usize,
    ) -> c_int;
    fn AES_unwrap_key(
        key: *const AES_KEY,
        iv: *const u8,
        out: *mut u8,
        input: *const u8,
        in_len: usize,
    ) -> c_int;

    safe fn EVP_aead_chacha20_poly1305() -> &'static EVP_AEAD;
    fn EVP_AEAD_CTX_new(
        aead: &'static EVP_AEAD,
        key: *const u8,
        key_len: usize,
        tag_len: usize,
    ) -> Option<OwnedEvpAeadCtx>;
    fn EVP_AEAD_CTX_free(ctx: *mut EVP_AEAD_CTX);
    fn EVP_AEAD_CTX_seal(
        ctx: &EVP_AEAD_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
        nonce: *const u8,
        nonce_len: usize,
        input: *const u8,
        input_len: usize,
        ad: *const u8,
        ad_len: usize,
    ) -> c_int;
    fn EVP_AEAD_CTX_open(
        ctx: &EVP_AEAD_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
        nonce: *const u8,
        nonce_len: usize,
        input: *const u8,
        input_len: usize,
        ad: *const u8,
        ad_len: usize,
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
        // RC2 and Blowfish cast it to `int`.
        c_int::try_from(len).is_ok_and(|len| {
            // SAFETY: it has a cipher.
            unsafe { EVP_CIPHER_CTX_set_key_length(self, len as c_uint) == 1 }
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
    pub const HEAP_SIZE: usize = size_of::<evp_cipher_ctx_st>();

    pub fn new(
        cipher: &'static EVP_CIPHER,
        direction: CipherDirection,
        key: RacyBytes<'_>,
        iv: RacyBytes<'_>,
    ) -> Result<Self, CipherInitError> {
        /// RC4 accepts longer keys, but reads only this many bytes.
        const MAX_KEY_LENGTH: usize = 256;
        const KEEP_DIRECTION: c_int = -1;
        // Some ciphers read a byte of the key twice, so they get a copy.
        let mut buf = [MaybeUninit::uninit(); MAX_KEY_LENGTH];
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
            if !ctx.set_key_length(key.len().min(MAX_KEY_LENGTH)) {
                return Err(CipherInitError::InvalidKeyLength);
            }
            let mut copy = BorrowedBuf::from(&mut buf[..]);
            key.copy_to_buf(copy.unfilled());
            let key = copy.filled_mut();
            let ok = EVP_CipherInit_ex(
                &ctx,
                None,
                null_mut(),
                key.as_ptr(),
                iv.as_ptr(),
                KEEP_DIRECTION,
            );
            bun_core::secure_zero(key);
            match ok {
                1 => Ok(Self(ctx)),
                _ => Err(CipherInitError::Failed),
            }
        }
    }

    fn fields(&self) -> &evp_cipher_ctx_st {
        // SAFETY: `EVP_CIPHER_CTX_new` has zeroed them, the cipher is set, and BoringSSL only writes them for `&mut self`.
        unsafe { self.0.0.cast().as_ref() }
    }

    pub fn cipher(&self) -> &'static EVP_CIPHER {
        self.fields().cipher
    }

    pub fn set_padding(&mut self, padding: bool) {
        // SAFETY: it sets a flag.
        unsafe { EVP_CIPHER_CTX_set_padding(&self.0, padding.into()) };
    }

    /// The buffered final block, which BoringSSL loses if padding is turned off mid-stream.
    fn held_back_block(&self) -> &[u8] {
        let fields = self.fields();
        if fields.final_used == 0 || fields.flags & EVP_CIPH_NO_PADDING == 0 {
            return &[];
        }
        &fields.r#final[..fields.cipher.block_size()]
    }

    fn flush_held_back_block(&mut self, out: &mut BorrowedCursor<'_, u8>) {
        let block = self.held_back_block();
        if !block.is_empty() {
            out.append(block);
            // SAFETY: as in `fields`, and `block` is not used again.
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
        // SAFETY: BoringSSL reads `input.len()` bytes, whatever they are. What `out` borrows is not racy, so it is elsewhere.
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
    pub fn write_tag(&mut self, out: BorrowedCursor<'_, u8>) -> bool {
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

/// An AES key schedule. Only borrowed, since a move would leave a copy behind.
pub struct AesKey(MaybeUninit<AES_KEY>);

impl AesKey {
    /// `None` unless `key` has 16, 24 or 32 bytes.
    pub fn with<R>(
        direction: CipherDirection,
        key: &[u8],
        f: impl FnOnce(&Self) -> R,
    ) -> Option<R> {
        if !matches!(key.len(), 16 | 24 | 32) {
            return None;
        }
        let set_key = match direction {
            CipherDirection::Encrypt => AES_set_encrypt_key,
            CipherDirection::Decrypt => AES_set_decrypt_key,
        };
        let mut this = Self(MaybeUninit::uninit());
        // SAFETY: the key has that many bits.
        let result = unsafe { set_key(key.as_ptr(), key.len() as c_uint * 8, this.0.as_mut_ptr()) };
        (result == 0).then(|| f(&this))
    }

    #[inline]
    pub fn encrypt_block(&self, block: &[u8; AES_BLOCK_SIZE], out: &mut [u8; AES_BLOCK_SIZE]) {
        // SAFETY: `with` has set the key.
        unsafe { AES_encrypt(block, out, self.0.as_ptr()) }
    }

    /// RFC 3394. `out` needs [`AES_KEY_WRAP_BLOCK_SIZE`] bytes more than `data`.
    pub fn wrap_key(&self, data: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: `with` has set the key, and there is room for what it writes.
        unsafe {
            output::fill(out, |out, capacity| {
                assert!(capacity >= data.len() + AES_KEY_WRAP_BLOCK_SIZE);
                let len = AES_wrap_key(self.0.as_ptr(), null(), out, data.as_ptr(), data.len());
                len.try_into().ok()
            })
        }
    }

    /// RFC 3394. `out` needs [`AES_KEY_WRAP_BLOCK_SIZE`] bytes less than `data`, and is written to even on failure.
    pub fn unwrap_key(&self, data: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: `with` has set the key, and there is room for what it writes.
        unsafe {
            output::fill(out, |out, capacity| {
                assert!(capacity + AES_KEY_WRAP_BLOCK_SIZE >= data.len());
                let len = AES_unwrap_key(self.0.as_ptr(), null(), out, data.as_ptr(), data.len());
                len.try_into().ok()
            })
        }
    }
}

impl Drop for AesKey {
    fn drop(&mut self) {
        bun_core::secure_zero_uninit(core::slice::from_mut(&mut self.0));
    }
}

/// RFC 8439. The tag follows the ciphertext.
pub fn chacha20_poly1305(
    direction: CipherDirection,
    key: &[u8],
    nonce: &[u8],
    input: &[u8],
    aad: &[u8],
    out: BorrowedCursor<'_, u8>,
) -> bool {
    let operation: AeadFn = match direction {
        CipherDirection::Encrypt => EVP_AEAD_CTX_seal,
        CipherDirection::Decrypt => EVP_AEAD_CTX_open,
    };
    let aead = EVP_aead_chacha20_poly1305();
    let mut written = 0;
    // SAFETY: each pointer is valid for the length next to it.
    unsafe {
        output::fill(out, |out, capacity| {
            let ctx =
                EVP_AEAD_CTX_new(aead, key.as_ptr(), key.len(), CHACHA20_POLY1305_TAG_LENGTH)?;
            let ok = operation(
                &ctx,
                out,
                &mut written,
                capacity,
                nonce.as_ptr(),
                nonce.len(),
                input.as_ptr(),
                input.len(),
                aad.as_ptr(),
                aad.len(),
            );
            (ok == 1).then_some(written)
        })
    }
}
