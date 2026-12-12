//! Symmetric ciphers.

use core::ffi::{c_char, c_int, c_uint, c_void};
use core::mem::MaybeUninit;
use core::ptr::{NonNull, null, null_mut};

use bun_core::vec::{BorrowedBuf, BorrowedCursor};
use bun_core::{CStrRef, RacyBytes};

use crate::{ENGINE, EVP_CIPHER, EVP_CIPHER_CTX, EVP_CIPHER_CTX_free, EVP_CIPHER_CTX_new, output};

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

/// `struct evp_cipher_ctx_st`
#[repr(C)]
struct ContextFields {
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
    final_block: [u8; EVP_MAX_BLOCK_LENGTH],
}

bun_opaque::assert_ffi_layout!(ContextFields, 144, 8; flags @ 32, final_used @ 108, final_block @ 112);

/// `struct aes_key_st`
#[repr(C)]
struct AES_KEY {
    rd_key: [u32; 60],
    rounds: c_uint,
}

bun_opaque::opaque_handle! {
    struct EVP_AEAD;
    struct EVP_AEAD_CTX;
}

bun_opaque::owned_handle! {
    AeadContext(EVP_AEAD_CTX) => EVP_AEAD_CTX_free;
}

type AeadOperation = unsafe extern "C" fn(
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
    fn EVP_CipherInit_ex(
        ctx: *mut EVP_CIPHER_CTX,
        cipher: Option<&'static EVP_CIPHER>,
        engine: *mut ENGINE,
        key: *const u8,
        iv: *const u8,
        enc: c_int,
    ) -> c_int;
    fn EVP_CIPHER_CTX_ctrl(
        ctx: *mut EVP_CIPHER_CTX,
        command: c_int,
        arg: c_int,
        ptr: *mut c_void,
    ) -> c_int;
    fn EVP_CIPHER_CTX_set_padding(ctx: *mut EVP_CIPHER_CTX, pad: c_int) -> c_int;
    fn EVP_CIPHER_CTX_set_key_length(ctx: *mut EVP_CIPHER_CTX, key_len: c_uint) -> c_int;
    fn EVP_CIPHER_CTX_iv_length(ctx: *const EVP_CIPHER_CTX) -> c_uint;
    fn EVP_CIPHER_CTX_max_next_update(ctx: *const EVP_CIPHER_CTX, in_len: usize) -> usize;
    fn EVP_CipherUpdate_ex(
        ctx: *mut EVP_CIPHER_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
        input: *const u8,
        in_len: usize,
    ) -> c_int;
    fn EVP_CipherUpdateAAD(ctx: *mut EVP_CIPHER_CTX, input: *const u8, in_len: usize) -> c_int;
    fn EVP_CipherFinal_ex2(
        ctx: *mut EVP_CIPHER_CTX,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
    ) -> c_int;

    fn AES_set_encrypt_key(key: *const u8, bits: c_uint, aeskey: *mut AES_KEY) -> c_int;
    fn AES_set_decrypt_key(key: *const u8, bits: c_uint, aeskey: *mut AES_KEY) -> c_int;
    fn AES_encrypt(input: &[u8; 16], out: &mut [u8; 16], key: *const AES_KEY);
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
    fn OPENSSL_cleanse(ptr: *mut c_void, len: usize);

    safe fn EVP_aead_chacha20_poly1305() -> &'static EVP_AEAD;
    fn EVP_AEAD_CTX_new(
        aead: &'static EVP_AEAD,
        key: *const u8,
        key_len: usize,
        tag_len: usize,
    ) -> Option<AeadContext>;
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

    pub fn takes_key_length(&'static self, len: usize) -> bool {
        RawContext::new(self, Direction::Encrypt).is_some_and(|ctx| ctx.set_key_length(len))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Decrypt,
    Encrypt,
}

/// Has a cipher.
struct RawContext(NonNull<EVP_CIPHER_CTX>);

impl RawContext {
    fn new(cipher: &'static EVP_CIPHER, direction: Direction) -> Option<Self> {
        let this = Self(NonNull::new(EVP_CIPHER_CTX_new())?);
        let (ctx, cipher, direction) = (this.0.as_ptr(), Some(cipher), direction as c_int);
        // SAFETY: the context is new.
        let ok = unsafe { EVP_CipherInit_ex(ctx, cipher, null_mut(), null(), null(), direction) };
        (ok == 1).then_some(this)
    }

    fn set_key_length(&self, len: usize) -> bool {
        // RC2 and Blowfish take it for an `int`.
        c_int::try_from(len).is_ok_and(|len| {
            // SAFETY: it has a cipher.
            unsafe { EVP_CIPHER_CTX_set_key_length(self.0.as_ptr(), len as c_uint) == 1 }
        })
    }

    /// SAFETY: `ptr` is what the command takes, for `len` bytes.
    unsafe fn control(&self, command: c_int, len: usize, ptr: *mut u8) -> bool {
        c_int::try_from(len).is_ok_and(|len| {
            // SAFETY: forwarded.
            unsafe { EVP_CIPHER_CTX_ctrl(self.0.as_ptr(), command, len, ptr.cast()) > 0 }
        })
    }
}

impl Drop for RawContext {
    fn drop(&mut self) {
        // SAFETY: nothing else has the pointer.
        unsafe { EVP_CIPHER_CTX_free(self.0.as_ptr()) }
    }
}

pub enum CipherInitError {
    IvLength,
    KeyLength,
    Other,
}

/// Has a cipher, a key and an IV.
pub struct CipherContext(RawContext);

// SAFETY: it is the only owner of the context, which is tied to no thread.
unsafe impl Send for CipherContext {}

impl CipherContext {
    pub const SIZE: usize = size_of::<ContextFields>();

    pub fn new(
        cipher: &'static EVP_CIPHER,
        direction: Direction,
        key: RacyBytes<'_>,
        iv: RacyBytes<'_>,
    ) -> Result<Self, CipherInitError> {
        // Some ciphers read a byte of the key again. One that takes a longer key does not read the rest.
        let mut room = [MaybeUninit::uninit(); 256];
        let raw = RawContext::new(cipher, direction).ok_or(CipherInitError::Other)?;
        let ctx = raw.0.as_ptr();
        // SAFETY: the command has no pointer. The key and the IV are only read if the context takes their lengths.
        unsafe {
            if cipher.mode() == EVP_CIPH_GCM_MODE {
                raw.control(EVP_CTRL_AEAD_SET_IVLEN, iv.len(), null_mut());
            }
            if EVP_CIPHER_CTX_iv_length(ctx) as usize != iv.len() {
                return Err(CipherInitError::IvLength);
            }
            if !raw.set_key_length(key.len().min(room.len())) {
                return Err(CipherInitError::KeyLength);
            }
            let mut copy = BorrowedBuf::from(&mut room[..]);
            key.append_to(copy.unfilled());
            let key = copy.filled_mut();
            let ok = EVP_CipherInit_ex(ctx, None, null_mut(), key.as_ptr(), iv.as_ptr(), -1);
            bun_core::secure_zero(key);
            match ok {
                1 => Ok(Self(raw)),
                _ => Err(CipherInitError::Other),
            }
        }
    }

    fn as_ptr(&self) -> *mut EVP_CIPHER_CTX {
        self.0.0.as_ptr()
    }

    fn fields(&self) -> &ContextFields {
        // SAFETY: `EVP_CIPHER_CTX_new` has zeroed them, the cipher is set, and BoringSSL only writes them for `&mut self`.
        unsafe { self.0.0.cast().as_ref() }
    }

    pub fn cipher(&self) -> &'static EVP_CIPHER {
        self.fields().cipher
    }

    pub fn set_padding(&mut self, padding: bool) {
        // SAFETY: it sets a flag.
        unsafe { EVP_CIPHER_CTX_set_padding(self.as_ptr(), padding.into()) };
    }

    /// The block that was kept in case it is the last, which BoringSSL drops once padding is off.
    fn held_back_block(&self) -> &[u8] {
        let fields = self.fields();
        match fields.final_used != 0 && fields.flags & EVP_CIPH_NO_PADDING != 0 {
            true => &fields.final_block[..fields.cipher.block_size()],
            false => &[],
        }
    }

    fn release_held_back_block(&mut self, out: &mut BorrowedCursor<'_, u8>) {
        let block = self.held_back_block();
        if !block.is_empty() {
            out.append(block);
            // SAFETY: as in `fields`, and `block` is not used again.
            unsafe { self.0.0.cast::<ContextFields>().as_mut().final_used = 0 };
        }
    }

    /// The room that [`update`](Self::update) needs.
    pub fn max_next_update(&self, input_len: usize) -> usize {
        // SAFETY: it has a cipher.
        let next = unsafe { EVP_CIPHER_CTX_max_next_update(self.as_ptr(), input_len) };
        self.held_back_block().len() + next
    }

    pub fn update<'a>(
        &mut self,
        input: impl Into<RacyBytes<'a>>,
        mut out: BorrowedCursor<'_, u8>,
    ) -> bool {
        self.release_held_back_block(&mut out);
        let (ctx, input, mut written) = (self.as_ptr(), input.into(), 0);
        // SAFETY: BoringSSL reads `input.len()` bytes, whatever they are. What `out` borrows is not racy, so it is elsewhere.
        unsafe {
            output::fill(out, |out, room| {
                let (input, len) = (input.as_ptr(), input.len());
                let ok = EVP_CipherUpdate_ex(ctx, out, &mut written, room, input, len);
                (ok == 1).then_some(written)
            })
        }
    }

    pub fn update_aad<'a>(&mut self, aad: impl Into<RacyBytes<'a>>) -> bool {
        let aad = aad.into();
        // SAFETY: BoringSSL reads `aad.len()` bytes, whatever they are.
        unsafe { EVP_CipherUpdateAAD(self.as_ptr(), aad.as_ptr(), aad.len()) == 1 }
    }

    /// Two blocks are enough room.
    pub fn finish(&mut self, mut out: BorrowedCursor<'_, u8>) -> bool {
        self.release_held_back_block(&mut out);
        let (ctx, mut written) = (self.as_ptr(), 0);
        // SAFETY: it is told the room.
        unsafe {
            output::fill(out, |out, room| {
                (EVP_CipherFinal_ex2(ctx, out, &mut written, room) == 1).then_some(written)
            })
        }
    }

    pub fn set_tag<'a>(&mut self, tag: impl Into<RacyBytes<'a>>) -> bool {
        let tag = tag.into();
        let (len, tag) = (tag.len(), tag.as_ptr().cast_mut());
        // SAFETY: it copies the tag.
        unsafe { self.0.control(EVP_CTRL_AEAD_SET_TAG, len, tag) }
    }

    /// Fills all of `out`.
    pub fn write_tag(&mut self, out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: it writes `len` bytes, or fails.
        unsafe {
            output::fill(out, |out, len| {
                let ok = self.0.control(EVP_CTRL_AEAD_GET_TAG, len, out);
                ok.then_some(len)
            })
        }
    }
}

/// The key schedule of AES.
pub struct AesKey(MaybeUninit<AES_KEY>);

impl AesKey {
    /// `None` unless `key` has 16, 24 or 32 bytes.
    pub fn with<R>(key: &[u8], direction: Direction, f: impl FnOnce(&Self) -> R) -> Option<R> {
        if !matches!(key.len(), 16 | 24 | 32) {
            return None;
        }
        let set_key = match direction {
            Direction::Encrypt => AES_set_encrypt_key,
            Direction::Decrypt => AES_set_decrypt_key,
        };
        let mut this = Self(MaybeUninit::uninit());
        // SAFETY: the key has that many bits.
        let result = unsafe { set_key(key.as_ptr(), key.len() as c_uint * 8, this.0.as_mut_ptr()) };
        (result == 0).then(|| f(&this))
    }

    #[inline]
    pub fn encrypt_block(&self, block: &[u8; 16], out: &mut [u8; 16]) {
        // SAFETY: `with` has set the key.
        unsafe { AES_encrypt(block, out, self.0.as_ptr()) }
    }

    /// RFC 3394. It needs room for 8 bytes more than `data`.
    pub fn wrap_key(&self, data: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: `with` has set the key, and there is room for what it writes.
        unsafe {
            output::fill(out, |out, room| {
                assert!(room >= data.len() + 8);
                let len = AES_wrap_key(self.0.as_ptr(), null(), out, data.as_ptr(), data.len());
                len.try_into().ok()
            })
        }
    }

    /// RFC 3394. It needs room for 8 bytes less than `data`, which it writes to even if it fails.
    pub fn unwrap_key(&self, data: &[u8], out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: `with` has set the key, and there is room for what it writes.
        unsafe {
            output::fill(out, |out, room| {
                assert!(room + 8 >= data.len());
                let len = AES_unwrap_key(self.0.as_ptr(), null(), out, data.as_ptr(), data.len());
                len.try_into().ok()
            })
        }
    }
}

impl Drop for AesKey {
    fn drop(&mut self) {
        // SAFETY: it writes that many bytes.
        unsafe { OPENSSL_cleanse(self.0.as_mut_ptr().cast(), size_of::<AES_KEY>()) }
    }
}

pub const CHACHA20_POLY1305_TAG_LENGTH: usize = 16;

/// RFC 8439. The tag follows the ciphertext.
pub fn chacha20_poly1305(
    direction: Direction,
    key: &[u8],
    nonce: &[u8],
    input: &[u8],
    aad: &[u8],
    out: BorrowedCursor<'_, u8>,
) -> bool {
    let operation: AeadOperation = match direction {
        Direction::Encrypt => EVP_AEAD_CTX_seal,
        Direction::Decrypt => EVP_AEAD_CTX_open,
    };
    let (aead, mut written) = (EVP_aead_chacha20_poly1305(), 0);
    // SAFETY: each pointer is valid for the length next to it.
    unsafe {
        output::fill(out, |out, room| {
            let ctx =
                EVP_AEAD_CTX_new(aead, key.as_ptr(), key.len(), CHACHA20_POLY1305_TAG_LENGTH)?;
            let ok = operation(
                &ctx,
                out,
                &mut written,
                room,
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
