// Derived from WebKit. The copyright notices and the licenses are in src/webcrypto/lib.rs.

//! Symmetric ciphers. A function that takes `buffer` and `len` replaces the first `len` bytes with its
//! output and returns the length of that. It fails if `buffer` has no room for it.

use core::ffi::{c_int, c_uint, c_void};
use core::ptr::{null, null_mut};

use crate::{Secret, succeeded};

pub const AES_BLOCK_SIZE: usize = 16;
pub type Block = [u8; AES_BLOCK_SIZE];

bun_opaque::opaque_handle! {
    struct EvpCipher;
    struct EvpCipherCtx;
    struct EvpAead;
    struct EvpAeadCtx;
}

bun_opaque::owned_handle! {
    CipherContext(EvpCipherCtx) => EVP_CIPHER_CTX_free;
    AeadContext(EvpAeadCtx) => EVP_AEAD_CTX_free;
}

/// `AES_KEY`. boringssl_assertions.cpp asserts the layout.
#[repr(C, align(4))]
struct AesKey([u8; 244]);

unsafe extern "C" {
    safe fn EVP_aes_128_cbc() -> &'static EvpCipher;
    safe fn EVP_aes_192_cbc() -> &'static EvpCipher;
    safe fn EVP_aes_256_cbc() -> &'static EvpCipher;
    safe fn EVP_aes_128_ctr() -> &'static EvpCipher;
    safe fn EVP_aes_192_ctr() -> &'static EvpCipher;
    safe fn EVP_aes_256_ctr() -> &'static EvpCipher;
    safe fn EVP_CIPHER_CTX_new() -> Option<CipherContext>;
    fn EVP_CIPHER_CTX_free(ctx: *mut EvpCipherCtx);
    fn EVP_CipherInit_ex(
        ctx: &EvpCipherCtx,
        cipher: &EvpCipher,
        engine: *mut c_void,
        key: *const u8,
        iv: &Block,
        encrypt: c_int,
    ) -> c_int;
    fn EVP_CipherUpdate_ex(
        ctx: &EvpCipherCtx,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
        input: *const u8,
        input_len: usize,
    ) -> c_int;
    fn EVP_CipherFinal_ex2(
        ctx: &EvpCipherCtx,
        out: *mut u8,
        out_len: &mut usize,
        max_out_len: usize,
    ) -> c_int;

    safe fn EVP_aead_aes_128_gcm() -> &'static EvpAead;
    safe fn EVP_aead_aes_192_gcm() -> &'static EvpAead;
    safe fn EVP_aead_aes_256_gcm() -> &'static EvpAead;
    safe fn EVP_aead_chacha20_poly1305() -> &'static EvpAead;
    fn EVP_AEAD_CTX_new(
        aead: &EvpAead,
        key: *const u8,
        key_len: usize,
        tag_len: usize,
    ) -> Option<AeadContext>;
    fn EVP_AEAD_CTX_free(ctx: *mut EvpAeadCtx);
    fn EVP_AEAD_CTX_seal(
        ctx: &EvpAeadCtx,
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
        ctx: &EvpAeadCtx,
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

    fn AES_set_encrypt_key(key: *const u8, bits: c_uint, out: &mut AesKey) -> c_int;
    fn AES_set_decrypt_key(key: *const u8, bits: c_uint, out: &mut AesKey) -> c_int;
    fn AES_encrypt(input: &Block, out: &mut Block, key: &AesKey);
    fn AES_wrap_key(
        key: &AesKey,
        iv: *const u8,
        out: *mut u8,
        input: *const u8,
        len: usize,
    ) -> c_int;
    fn AES_unwrap_key(
        key: &AesKey,
        iv: *const u8,
        out: *mut u8,
        input: *const u8,
        len: usize,
    ) -> c_int;
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Encrypt,
    Decrypt,
}

fn by_aes_key_length<T>(key: &[u8], [aes_128, aes_192, aes_256]: [T; 3]) -> Option<T> {
    match key.len() {
        16 => Some(aes_128),
        24 => Some(aes_192),
        32 => Some(aes_256),
        _ => None,
    }
}

fn aes(
    ciphers: [extern "C" fn() -> &'static EvpCipher; 3],
    direction: Direction,
    key: &[u8],
    iv: &Block,
    buffer: &mut [u8],
    len: usize,
) -> Option<usize> {
    assert!(len <= buffer.len());
    let (cipher, ctx) = (by_aes_key_length(key, ciphers)?(), EVP_CIPHER_CTX_new()?);
    let encrypt = c_int::from(direction == Direction::Encrypt);
    // SAFETY: `cipher` is the one for a key of this length.
    succeeded(unsafe { EVP_CipherInit_ex(&ctx, cipher, null_mut(), key.as_ptr(), iv, encrypt) })?;
    let (room, bytes, mut head, mut tail) = (buffer.len(), buffer.as_mut_ptr(), 0, 0);
    // SAFETY: within `buffer`. The input may be the output while `ctx` holds no partial block.
    succeeded(unsafe { EVP_CipherUpdate_ex(&ctx, bytes, &mut head, room, bytes, len) })?;
    let rest = &mut buffer[head..];
    // SAFETY: a slice.
    succeeded(unsafe { EVP_CipherFinal_ex2(&ctx, rest.as_mut_ptr(), &mut tail, rest.len()) })?;
    Some(head + tail)
}

/// With the padding of PKCS #7.
pub fn aes_cbc(
    direction: Direction,
    key: &[u8],
    iv: &Block,
    buffer: &mut [u8],
    len: usize,
) -> Option<usize> {
    let ciphers = [EVP_aes_128_cbc, EVP_aes_192_cbc, EVP_aes_256_cbc];
    aes(ciphers, direction, key, iv, buffer, len)
}

/// All 128 bits of `counter` count.
pub fn aes_ctr(key: &[u8], counter: u128, data: &mut [u8]) -> Option<()> {
    let ciphers = [EVP_aes_128_ctr, EVP_aes_192_ctr, EVP_aes_256_ctr];
    let (counter, len) = (counter.to_be_bytes(), data.len());
    aes(ciphers, Direction::Encrypt, key, &counter, data, len).map(drop)
}

pub struct Aead(AeadContext);

impl Aead {
    fn new(aead: &EvpAead, key: &[u8], tag_len: usize) -> Option<Self> {
        // SAFETY: a slice.
        unsafe { EVP_AEAD_CTX_new(aead, key.as_ptr(), key.len(), tag_len) }.map(Self)
    }

    pub fn aes_gcm(key: &[u8], tag_len: usize) -> Option<Self> {
        let aeads = [
            EVP_aead_aes_128_gcm,
            EVP_aead_aes_192_gcm,
            EVP_aead_aes_256_gcm,
        ];
        Self::new(by_aes_key_length(key, aeads)?(), key, tag_len)
    }

    pub fn chacha20_poly1305(key: &[u8], tag_len: usize) -> Option<Self> {
        Self::new(EVP_aead_chacha20_poly1305(), key, tag_len)
    }

    /// The tag follows the ciphertext. A failure zeroes `buffer`.
    pub fn apply(
        &self,
        direction: Direction,
        nonce: &[u8],
        ad: &[u8],
        buffer: &mut [u8],
        len: usize,
    ) -> Option<usize> {
        assert!(len <= buffer.len());
        let apply = match direction {
            Direction::Encrypt => EVP_AEAD_CTX_seal,
            Direction::Decrypt => EVP_AEAD_CTX_open,
        };
        let (room, bytes, mut written) = (buffer.len(), buffer.as_mut_ptr(), 0);
        // SAFETY: slices. The input may be the output.
        succeeded(unsafe {
            apply(
                &self.0,
                bytes,
                &mut written,
                room,
                nonce.as_ptr(),
                nonce.len(),
                bytes,
                len,
                ad.as_ptr(),
                ad.len(),
            )
        })?;
        Some(written)
    }
}

/// The schedule is only lent, so no move leaves a copy of it.
fn with_aes_key<R>(direction: Direction, key: &[u8], f: impl FnOnce(&AesKey) -> R) -> Option<R> {
    let bits = by_aes_key_length(key, [128, 192, 256])?;
    let expand = match direction {
        Direction::Encrypt => AES_set_encrypt_key,
        Direction::Decrypt => AES_set_decrypt_key,
    };
    let mut schedule = AesKey([0; _]);
    // SAFETY: `key` has `bits` bits.
    let result = (unsafe { expand(key.as_ptr(), bits, &mut schedule) } == 0).then(|| f(&schedule));
    bun_alloc::secure_zero(&mut schedule.0);
    result
}

/// NIST SP 800-38A, 6.3, with segments of 8 bits, which BoringSSL does not have.
pub fn aes_cfb8(direction: Direction, key: &[u8], iv: &Block, data: &mut [u8]) -> Option<()> {
    with_aes_key(Direction::Encrypt, key, |key| {
        let (mut register, mut stream) = (u128::from_le_bytes(*iv), [0; AES_BLOCK_SIZE]);
        for byte in data {
            // SAFETY: `key` has been expanded.
            unsafe { AES_encrypt(&register.to_le_bytes(), &mut stream, key) };
            let input = *byte;
            *byte ^= stream[0];
            let ciphertext = match direction {
                Direction::Encrypt => *byte,
                Direction::Decrypt => input,
            };
            register = (register >> 8) | (u128::from(ciphertext) << 120);
        }
        bun_alloc::secure_zero(&mut stream);
    })
}

/// RFC 3394.
pub fn aes_key_wrap(direction: Direction, key: &[u8], data: &[u8]) -> Option<Secret> {
    let mut out = Secret::try_zeroed(match direction {
        Direction::Encrypt => data.len() + 8,
        Direction::Decrypt => data.len().checked_sub(8)?,
    })?;
    let apply = match direction {
        Direction::Encrypt => AES_wrap_key,
        Direction::Decrypt => AES_unwrap_key,
    };
    let written = with_aes_key(direction, key, |key| {
        // SAFETY: `key` has been expanded, and `out` is as long as the output.
        unsafe { apply(key, null(), out.as_mut_ptr(), data.as_ptr(), data.len()) }
    })?;
    (written >= 0).then_some(out)
}
