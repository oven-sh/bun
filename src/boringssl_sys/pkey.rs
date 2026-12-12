//! Asymmetric keys.

use core::ffi::{c_int, c_long, c_void};
use core::mem::{ManuallyDrop, MaybeUninit};
use core::ptr::{NonNull, null, null_mut};

use bun_core::{RacyBytes, SensitiveBytes};

use crate::bio::with_passphrase;
use crate::digest::EVP_MD_CTX_cleanse;
use crate::{
    BIGNUM, BIO, BigNum, BioBytes, DH, DSA, EC_KEY, ENGINE, EVP_CIPHER, EVP_MD, EVP_MD_CTX,
    EVP_PKEY_CTX, MemBio, OpensslBytes, OwnedDh, OwnedEcKey, OwnedRsa, RSA, output,
    pem_password_cb,
};

pub const EVP_PKEY_RSA: c_int = 6;
pub const EVP_PKEY_DH: c_int = 28;
pub const EVP_PKEY_DSA: c_int = 116;
pub const EVP_PKEY_EC: c_int = 408;
pub const EVP_PKEY_X25519: c_int = 948;
pub const EVP_PKEY_ED25519: c_int = 949;
pub const NID_ED448: c_int = 960;
pub const NID_X448: c_int = 961;
pub const EVP_PKEY_ML_KEM_1024: c_int = 966;
pub const EVP_PKEY_ML_DSA_44: c_int = 967;
pub const EVP_PKEY_ML_DSA_65: c_int = 968;
pub const EVP_PKEY_ML_DSA_87: c_int = 969;
pub const EVP_PKEY_ML_KEM_768: c_int = 970;

bun_opaque::opaque_handle! {
    /// `struct evp_pkey_st`. It has a public key. Nothing changes it, or what it lends, once there is a reference to it.
    pub struct EVP_PKEY;
    struct EVP_PKEY_ALG;
    struct PKCS8_PRIV_KEY_INFO;
}

// SAFETY: "A given object may be used concurrently on multiple threads by non-mutating functions" (evp.h).
unsafe impl Sync for EVP_PKEY {}

bun_opaque::owned_handle! {
    pub PKey(EVP_PKEY) => EVP_PKEY_free;
    OwnedContext(EVP_PKEY_CTX) => EVP_PKEY_CTX_free;
    OwnedPkcs8(PKCS8_PRIV_KEY_INFO) => PKCS8_PRIV_KEY_INFO_free;
}

// SAFETY: it is an `Arc` of what is `Sync`, and tied to no thread.
unsafe impl Send for PKey {}
// SAFETY: as above.
unsafe impl Sync for PKey {}

#[repr(C)]
struct CBS {
    data: *const u8,
    len: usize,
}

/// `struct cbb_st`
#[repr(C)]
struct CBB([MaybeUninit<usize>; 6]);

type Password = Option<pem_password_cb>;
type Cipher = Option<&'static EVP_CIPHER>;
type Transform =
    unsafe extern "C" fn(&EVP_PKEY_CTX, *mut u8, &mut usize, *const u8, usize) -> c_int;
type WriteEncrypted<T> =
    unsafe extern "C" fn(*mut BIO, &T, Cipher, *const u8, c_int, Password, *mut c_void) -> c_int;

unsafe extern "C" {
    safe fn EVP_PKEY_new() -> Option<PKey>;
    fn EVP_PKEY_free(pkey: *mut EVP_PKEY);
    safe fn EVP_PKEY_dup_ref(pkey: &EVP_PKEY) -> PKey;
    safe fn EVP_PKEY_id(pkey: &EVP_PKEY) -> c_int;
    safe fn EVP_PKEY_size(pkey: &EVP_PKEY) -> c_int;
    safe fn EVP_PKEY_eq(a: &EVP_PKEY, b: &EVP_PKEY) -> c_int;
    safe fn EVP_PKEY_copy_public(pkey: &EVP_PKEY) -> Option<PKey>;
    fn EVP_PKEY_assign_RSA(pkey: &EVP_PKEY, key: &RSA) -> c_int;
    fn EVP_PKEY_assign_EC_KEY(pkey: &EVP_PKEY, key: &EC_KEY) -> c_int;
    fn EVP_PKEY_assign_DH(pkey: &EVP_PKEY, key: &DH) -> c_int;
    safe fn EVP_PKEY_get0_RSA(pkey: &EVP_PKEY) -> Option<&RSA>;
    safe fn EVP_PKEY_get0_EC_KEY(pkey: &EVP_PKEY) -> Option<&EC_KEY>;
    safe fn EVP_PKEY_get0_DSA(pkey: &EVP_PKEY) -> Option<&DSA>;
    fn EVP_PKEY_new_raw_public_key(
        r#type: c_int,
        unused: *mut ENGINE,
        input: *const u8,
        len: usize,
    ) -> Option<PKey>;
    fn EVP_PKEY_new_raw_private_key(
        r#type: c_int,
        unused: *mut ENGINE,
        input: *const u8,
        len: usize,
    ) -> Option<PKey>;
    fn EVP_PKEY_from_private_seed(alg: &EVP_PKEY_ALG, input: *const u8, len: usize)
    -> Option<PKey>;
    fn EVP_PKEY_get_raw_public_key(pkey: &EVP_PKEY, out: *mut u8, out_len: &mut usize) -> c_int;
    fn EVP_PKEY_get_raw_private_key(pkey: &EVP_PKEY, out: *mut u8, out_len: &mut usize) -> c_int;
    fn EVP_PKEY_get_private_seed(pkey: &EVP_PKEY, out: *mut u8, out_len: &mut usize) -> c_int;
    safe fn EVP_pkey_ml_dsa_44() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_dsa_65() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_dsa_87() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_kem_768() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_kem_1024() -> &'static EVP_PKEY_ALG;

    fn EVP_parse_public_key(cbs: &mut CBS) -> Option<PKey>;
    fn EVP_parse_private_key(cbs: &mut CBS) -> Option<PKey>;
    fn EVP_marshal_private_key(cbb: &mut CBB, key: &EVP_PKEY) -> c_int;
    fn CBB_init(cbb: &mut CBB, initial_capacity: usize) -> c_int;
    fn CBB_finish(cbb: &mut CBB, out_data: &mut *mut u8, out_len: &mut usize) -> c_int;
    fn CBB_cleanup(cbb: &mut CBB);
    fn i2d_PUBKEY(pkey: &EVP_PKEY, outp: &mut *mut u8) -> c_int;
    fn d2i_PublicKey(
        r#type: c_int,
        out: *mut *mut EVP_PKEY,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<PKey>;
    fn d2i_PrivateKey(
        r#type: c_int,
        out: *mut *mut EVP_PKEY,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<PKey>;
    fn d2i_PrivateKey_bio(bio: *mut BIO, out: *mut *mut EVP_PKEY) -> Option<PKey>;
    fn d2i_PKCS8PrivateKey_bio(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<PKey>;
    fn d2i_PKCS8_PRIV_KEY_INFO(
        out: *mut *mut PKCS8_PRIV_KEY_INFO,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<OwnedPkcs8>;
    fn d2i_PKCS8_PRIV_KEY_INFO_bio(
        bio: *mut BIO,
        out: *mut *mut PKCS8_PRIV_KEY_INFO,
    ) -> Option<OwnedPkcs8>;
    fn PKCS8_PRIV_KEY_INFO_free(key: *mut PKCS8_PRIV_KEY_INFO);
    safe fn EVP_PKCS82PKEY(p8: &PKCS8_PRIV_KEY_INFO) -> Option<PKey>;
    fn PEM_read_bio_PrivateKey(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<PKey>;
    fn PEM_read_bio_PUBKEY(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<PKey>;

    fn i2d_PUBKEY_bio(bio: *mut BIO, pkey: &EVP_PKEY) -> c_int;
    fn i2d_RSAPublicKey_bio(bio: *mut BIO, rsa: &RSA) -> c_int;
    fn i2d_RSAPrivateKey_bio(bio: *mut BIO, rsa: &RSA) -> c_int;
    fn i2d_ECPrivateKey_bio(bio: *mut BIO, eckey: &EC_KEY) -> c_int;
    fn i2d_PKCS8PrivateKey_bio(
        bio: *mut BIO,
        key: &EVP_PKEY,
        enc: Cipher,
        pass: *const u8,
        pass_len: c_int,
        cb: Password,
        userdata: *mut c_void,
    ) -> c_int;
    fn PEM_write_bio_PUBKEY(bio: *mut BIO, key: &EVP_PKEY) -> c_int;
    fn PEM_write_bio_RSAPublicKey(bio: *mut BIO, key: &RSA) -> c_int;
    fn PEM_write_bio_PKCS8PrivateKey(
        bio: *mut BIO,
        key: &EVP_PKEY,
        enc: Cipher,
        pass: *const u8,
        pass_len: c_int,
        cb: Password,
        userdata: *mut c_void,
    ) -> c_int;
    fn PEM_write_bio_RSAPrivateKey(
        bio: *mut BIO,
        key: &RSA,
        enc: Cipher,
        pass: *const u8,
        pass_len: c_int,
        cb: Password,
        userdata: *mut c_void,
    ) -> c_int;
    fn PEM_write_bio_ECPrivateKey(
        bio: *mut BIO,
        key: &EC_KEY,
        enc: Cipher,
        pass: *const u8,
        pass_len: c_int,
        cb: Password,
        userdata: *mut c_void,
    ) -> c_int;

    fn EVP_PKEY_CTX_new(pkey: &EVP_PKEY, e: *mut ENGINE) -> Option<OwnedContext>;
    fn EVP_PKEY_CTX_new_id(id: c_int, e: *mut ENGINE) -> Option<OwnedContext>;
    fn EVP_PKEY_CTX_free(ctx: *mut EVP_PKEY_CTX);
    safe fn EVP_PKEY_sign_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_verify_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_verify_recover_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_encrypt_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_decrypt_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_derive_init(ctx: &EVP_PKEY_CTX) -> c_int;
    safe fn EVP_PKEY_keygen_init(ctx: &EVP_PKEY_CTX) -> c_int;
    fn EVP_PKEY_encapsulate_init(ctx: &EVP_PKEY_CTX, params: *const c_void) -> c_int;
    fn EVP_PKEY_decapsulate_init(ctx: &EVP_PKEY_CTX, params: *const c_void) -> c_int;
    fn EVP_PKEY_sign(
        ctx: &EVP_PKEY_CTX,
        sig: *mut u8,
        sig_len: &mut usize,
        digest: *const u8,
        digest_len: usize,
    ) -> c_int;
    fn EVP_PKEY_verify(
        ctx: &EVP_PKEY_CTX,
        sig: *const u8,
        sig_len: usize,
        digest: *const u8,
        digest_len: usize,
    ) -> c_int;
    fn EVP_PKEY_verify_recover(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        sig: *const u8,
        sig_len: usize,
    ) -> c_int;
    fn EVP_PKEY_encrypt(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        input: *const u8,
        in_len: usize,
    ) -> c_int;
    fn EVP_PKEY_decrypt(
        ctx: &EVP_PKEY_CTX,
        out: *mut u8,
        out_len: &mut usize,
        input: *const u8,
        in_len: usize,
    ) -> c_int;
    safe fn EVP_PKEY_derive_set_peer(ctx: &EVP_PKEY_CTX, peer: &EVP_PKEY) -> c_int;
    fn EVP_PKEY_derive(ctx: &EVP_PKEY_CTX, key: *mut u8, out_key_len: &mut usize) -> c_int;
    fn EVP_PKEY_keygen(ctx: &EVP_PKEY_CTX, out_pkey: &mut Option<PKey>) -> c_int;
    fn EVP_PKEY_encapsulate(
        ctx: &EVP_PKEY_CTX,
        out_ciphertext: *mut u8,
        out_ciphertext_len: &mut usize,
        out_secret: *mut u8,
        out_secret_len: &mut usize,
    ) -> c_int;
    fn EVP_PKEY_decapsulate(
        ctx: &EVP_PKEY_CTX,
        out_secret: *mut u8,
        out_secret_len: &mut usize,
        ciphertext: *const u8,
        ciphertext_len: usize,
    ) -> c_int;
    safe fn EVP_PKEY_CTX_set_signature_md(ctx: &EVP_PKEY_CTX, md: &'static EVP_MD) -> c_int;
    fn EVP_PKEY_CTX_set1_signature_context_string(
        ctx: &EVP_PKEY_CTX,
        context: *const u8,
        context_len: usize,
    ) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_padding(ctx: &EVP_PKEY_CTX, padding: c_int) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_pss_saltlen(ctx: &EVP_PKEY_CTX, salt_len: c_int) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_oaep_md(ctx: &EVP_PKEY_CTX, md: &'static EVP_MD) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_mgf1_md(ctx: &EVP_PKEY_CTX, md: &'static EVP_MD) -> c_int;
    fn EVP_PKEY_CTX_set0_rsa_oaep_label(ctx: &EVP_PKEY_CTX, label: *mut u8, len: usize) -> c_int;
    safe fn EVP_PKEY_CTX_set_rsa_keygen_bits(ctx: &EVP_PKEY_CTX, bits: c_int) -> c_int;
    fn EVP_PKEY_CTX_set_rsa_keygen_pubexp(ctx: &EVP_PKEY_CTX, e: NonNull<BIGNUM>) -> c_int;
    safe fn EVP_PKEY_CTX_set_ec_paramgen_curve_nid(ctx: &EVP_PKEY_CTX, nid: c_int) -> c_int;
    safe fn EVP_PKEY_CTX_set_ec_param_enc(ctx: &EVP_PKEY_CTX, encoding: c_int) -> c_int;
    fn OPENSSL_memdup(data: *const c_void, size: usize) -> *mut c_void;

    fn EVP_DigestSignInit(
        ctx: *mut EVP_MD_CTX,
        pctx: *mut *mut EVP_PKEY_CTX,
        md: Option<&'static EVP_MD>,
        e: *mut ENGINE,
        pkey: &EVP_PKEY,
    ) -> c_int;
    fn EVP_DigestVerifyInit(
        ctx: *mut EVP_MD_CTX,
        pctx: *mut *mut EVP_PKEY_CTX,
        md: Option<&'static EVP_MD>,
        e: *mut ENGINE,
        pkey: &EVP_PKEY,
    ) -> c_int;
    fn EVP_DigestSign(
        ctx: *mut EVP_MD_CTX,
        out_sig: *mut u8,
        out_sig_len: &mut usize,
        data: *const u8,
        data_len: usize,
    ) -> c_int;
    fn EVP_DigestVerify(
        ctx: *mut EVP_MD_CTX,
        sig: *const u8,
        sig_len: usize,
        data: *const u8,
        len: usize,
    ) -> c_int;
}

impl Clone for PKey {
    fn clone(&self) -> Self {
        Self::retain(self)
    }
}

/// SAFETY: `assign` takes over what `key` owns if it returns 1.
unsafe fn wrap<K>(key: K, assign: impl FnOnce(&EVP_PKEY, &K) -> c_int) -> Option<PKey> {
    let pkey = EVP_PKEY_new().filter(|pkey| assign(pkey, &key) == 1)?;
    let _ = ManuallyDrop::new(key);
    Some(pkey)
}

/// Leaves what follows the key in `der`.
fn parse(der: &mut &[u8], parse: unsafe extern "C" fn(&mut CBS) -> Option<PKey>) -> Option<PKey> {
    let mut cbs = CBS {
        data: der.as_ptr(),
        len: der.len(),
    };
    // SAFETY: `cbs` is a slice.
    let key = unsafe { parse(&mut cbs) };
    *der = &der[der.len() - cbs.len..];
    key
}

impl PKey {
    pub fn retain(key: &EVP_PKEY) -> Self {
        EVP_PKEY_dup_ref(key)
    }

    pub fn from_rsa(rsa: OwnedRsa) -> Option<Self> {
        // SAFETY: nothing else has `pkey`, which takes the key over.
        unsafe { wrap(rsa, |pkey, rsa| EVP_PKEY_assign_RSA(pkey, rsa)) }
    }

    /// `None` without a public key.
    pub fn from_ec_key(key: OwnedEcKey) -> Option<Self> {
        key.public_key()?;
        // SAFETY: as in `from_rsa`.
        unsafe { wrap(key, |pkey, key| EVP_PKEY_assign_EC_KEY(pkey, key)) }
    }

    pub fn from_raw_public_key(id: c_int, key: &[u8]) -> Option<Self> {
        // SAFETY: BoringSSL reads `key.len()` bytes at most.
        unsafe { EVP_PKEY_new_raw_public_key(id, null_mut(), key.as_ptr(), key.len()) }
    }

    pub fn from_raw_private_key(id: c_int, key: &[u8]) -> Option<Self> {
        // SAFETY: BoringSSL reads `key.len()` bytes at most.
        unsafe { EVP_PKEY_new_raw_private_key(id, null_mut(), key.as_ptr(), key.len()) }
    }

    pub fn from_private_seed(id: c_int, seed: &[u8]) -> Option<Self> {
        let algorithm = match id {
            EVP_PKEY_ML_DSA_44 => EVP_pkey_ml_dsa_44(),
            EVP_PKEY_ML_DSA_65 => EVP_pkey_ml_dsa_65(),
            EVP_PKEY_ML_DSA_87 => EVP_pkey_ml_dsa_87(),
            EVP_PKEY_ML_KEM_768 => EVP_pkey_ml_kem_768(),
            EVP_PKEY_ML_KEM_1024 => EVP_pkey_ml_kem_1024(),
            _ => return None,
        };
        // SAFETY: BoringSSL reads `seed.len()` bytes at most.
        unsafe { EVP_PKEY_from_private_seed(algorithm, seed.as_ptr(), seed.len()) }
    }

    /// `EVP_parse_public_key`. Leaves what follows the key in `der`.
    pub fn parse_spki(der: &mut &[u8]) -> Option<Self> {
        parse(der, EVP_parse_public_key)
    }

    /// `EVP_parse_private_key`. Leaves what follows the key in `der`.
    pub fn parse_pkcs8(der: &mut &[u8]) -> Option<Self> {
        parse(der, EVP_parse_private_key)
    }

    /// `d2i_PKCS8_PRIV_KEY_INFO`, which checks the attributes too. Leaves what follows the key in `der`.
    pub fn parse_pkcs8_with_attributes(der: &mut &[u8]) -> Option<Self> {
        let (len, mut next) = (c_long::try_from(der.len()).ok()?, der.as_ptr());
        // SAFETY: BoringSSL reads `len` bytes at most.
        let info = unsafe { d2i_PKCS8_PRIV_KEY_INFO(null_mut(), &mut next, len)? };
        *der = &der[next.addr() - der.as_ptr().addr()..];
        EVP_PKCS82PKEY(&info)
    }

    /// `d2i_PKCS8_PRIV_KEY_INFO_bio`
    pub fn read_pkcs8(der: RacyBytes<'_>) -> Option<Self> {
        let bio = MemBio::new(der)?;
        // SAFETY: it reads from `bio`.
        let info = unsafe { d2i_PKCS8_PRIV_KEY_INFO_bio(bio.as_ptr(), null_mut())? };
        EVP_PKCS82PKEY(&info)
    }

    pub fn read_encrypted_pkcs8(der: RacyBytes<'_>, passphrase: Option<&[u8]>) -> Option<Self> {
        let bio = MemBio::new(der)?;
        // SAFETY: it reads from `bio`, and keeps nothing.
        with_passphrase(passphrase, |cb, user| unsafe {
            d2i_PKCS8PrivateKey_bio(bio.as_ptr(), null_mut(), cb, user)
        })
    }

    pub fn read_pkcs1_public_key(der: &[u8]) -> Option<Self> {
        let len = c_long::try_from(der.len()).ok()?;
        // SAFETY: BoringSSL reads `len` bytes at most.
        unsafe { d2i_PublicKey(EVP_PKEY_RSA, null_mut(), &mut der.as_ptr(), len) }
    }

    /// `d2i_PrivateKey`
    pub fn read_private_key_of(id: c_int, der: &[u8]) -> Option<Self> {
        let len = c_long::try_from(der.len()).ok()?;
        // SAFETY: BoringSSL reads `len` bytes at most.
        unsafe { d2i_PrivateKey(id, null_mut(), &mut der.as_ptr(), len) }
    }

    /// `d2i_PrivateKey_bio`, which guesses the encoding.
    pub fn read_private_key(der: RacyBytes<'_>) -> Option<Self> {
        let bio = MemBio::new(der)?;
        // SAFETY: it reads from `bio`.
        unsafe { d2i_PrivateKey_bio(bio.as_ptr(), null_mut()) }
    }

    pub fn read_private_key_pem(pem: RacyBytes<'_>, passphrase: Option<&[u8]>) -> Option<Self> {
        let bio = MemBio::new(pem)?;
        // SAFETY: it reads from `bio`, and keeps nothing.
        with_passphrase(passphrase, |cb, user| unsafe {
            PEM_read_bio_PrivateKey(bio.as_ptr(), null_mut(), cb, user)
        })
    }

    pub fn read_spki_pem(pem: RacyBytes<'_>) -> Option<Self> {
        let bio = MemBio::new(pem)?;
        // SAFETY: it reads from `bio`, and keeps nothing.
        with_passphrase(None, |cb, user| unsafe {
            PEM_read_bio_PUBKEY(bio.as_ptr(), null_mut(), cb, user)
        })
    }

    /// A key pair in the group of `parameters`.
    pub fn generate_dh(parameters: OwnedDh) -> Option<Self> {
        // SAFETY: as in `from_rsa`. It has no public key, which to generate one does not take.
        unsafe {
            let parameters = wrap(parameters, |pkey, dh| EVP_PKEY_assign_DH(pkey, dh))?;
            KeyGenerator::init(EVP_PKEY_CTX_new(&parameters, null_mut())?)?.generate()
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Container {
    Der,
    Pem,
}

/// How to encrypt a private key.
#[derive(Clone, Copy)]
pub struct KeyEncryption<'a> {
    pub cipher: &'static EVP_CIPHER,
    pub passphrase: &'a [u8],
}

fn write<T>(key: &T, write: unsafe extern "C" fn(*mut BIO, &T) -> c_int) -> Option<BioBytes> {
    // SAFETY: it writes to `bio`.
    BioBytes::collect(|bio| unsafe { write(bio, key) == 1 })
}

fn write_encrypted<T>(
    key: &T,
    encryption: Option<KeyEncryption<'_>>,
    write: WriteEncrypted<T>,
) -> Option<BioBytes> {
    let (cipher, passphrase) = encryption.map(|it| (it.cipher, it.passphrase)).unzip();
    let passphrase = passphrase.unwrap_or_default();
    let (pass, len) = (passphrase.as_ptr(), c_int::try_from(passphrase.len()).ok()?);
    // SAFETY: it writes to `bio`, and reads `len` bytes of the passphrase.
    BioBytes::collect(|bio| unsafe { write(bio, key, cipher, pass, len, None, null_mut()) == 1 })
}

impl EVP_PKEY {
    pub fn id(&self) -> c_int {
        EVP_PKEY_id(self)
    }

    /// Of the longest signature, or of what corresponds to it.
    pub fn size(&self) -> usize {
        EVP_PKEY_size(self) as usize
    }

    pub fn has_same_public_key(&self, other: &Self) -> bool {
        EVP_PKEY_eq(self, other) == 1
    }

    pub fn copy_public_key(&self) -> Option<PKey> {
        EVP_PKEY_copy_public(self)
    }

    pub fn rsa(&self) -> Option<&RSA> {
        (self.id() == EVP_PKEY_RSA).then(|| EVP_PKEY_get0_RSA(self))?
    }

    pub fn ec_key(&self) -> Option<&EC_KEY> {
        (self.id() == EVP_PKEY_EC).then(|| EVP_PKEY_get0_EC_KEY(self))?
    }

    pub fn dsa(&self) -> Option<&DSA> {
        (self.id() == EVP_PKEY_DSA).then(|| EVP_PKEY_get0_DSA(self))?
    }

    pub fn raw_public_key(&self) -> Option<Vec<u8>> {
        // SAFETY: that is how it works.
        let key = unsafe {
            output::measure_and_collect(|out, len| EVP_PKEY_get_raw_public_key(self, out, len))
        };
        key.map(SensitiveBytes::into_vec)
    }

    pub fn raw_private_key(&self) -> Option<SensitiveBytes> {
        // SAFETY: that is how it works.
        unsafe {
            output::measure_and_collect(|out, len| EVP_PKEY_get_raw_private_key(self, out, len))
        }
    }

    pub fn private_seed(&self) -> Option<SensitiveBytes> {
        // SAFETY: that is how it works.
        unsafe { output::measure_and_collect(|out, len| EVP_PKEY_get_private_seed(self, out, len)) }
    }

    pub fn marshal_spki(&self) -> Option<OpensslBytes> {
        let mut der = null_mut();
        // SAFETY: given null, it allocates `len` bytes, or leaves it null.
        unsafe {
            let len = i2d_PUBKEY(self, &mut der);
            OpensslBytes::from_raw(der, len as usize)
        }
    }

    pub fn marshal_pkcs8(&self) -> Option<OpensslBytes> {
        const ENOUGH_FOR_P256: usize = 144;
        let (mut cbb, mut der, mut len) = (CBB([MaybeUninit::uninit(); _]), null_mut(), 0);
        // SAFETY: `CBB_init` zeroes it first. `CBB_finish` gives up `len` bytes from `OPENSSL_malloc`, and cleans up.
        unsafe {
            if CBB_init(&mut cbb, ENOUGH_FOR_P256) != 1
                || EVP_marshal_private_key(&mut cbb, self) != 1
                || CBB_finish(&mut cbb, &mut der, &mut len) != 1
            {
                CBB_cleanup(&mut cbb);
                return None;
            }
            OpensslBytes::from_raw(der, len)
        }
    }

    pub fn write_spki(&self, container: Container) -> Option<BioBytes> {
        match container {
            Container::Der => write(self, i2d_PUBKEY_bio),
            Container::Pem => write(self, PEM_write_bio_PUBKEY),
        }
    }

    pub fn write_pkcs8(
        &self,
        container: Container,
        encryption: Option<KeyEncryption<'_>>,
    ) -> Option<BioBytes> {
        match container {
            Container::Der => write_encrypted(self, encryption, i2d_PKCS8PrivateKey_bio),
            Container::Pem => write_encrypted(self, encryption, PEM_write_bio_PKCS8PrivateKey),
        }
    }

    /// As long as what is computed, which for Diffie-Hellman has no leading zeros. The second is the most it can be.
    pub fn derive(&self, peer: &Self) -> Option<(SensitiveBytes, usize)> {
        let ctx = KeyContext::new(self, EVP_PKEY_derive_init)?.0;
        if EVP_PKEY_derive_set_peer(&ctx, peer) != 1 {
            return None;
        }
        let mut most = 0;
        // SAFETY: that is how it works, and both keys have a public key.
        let secret = unsafe {
            output::measure_and_collect(|out, len| {
                most = *len;
                EVP_PKEY_derive(&ctx, out, len)
            })?
        };
        Some((secret, most))
    }

    /// The ciphertext and the shared secret.
    pub fn encapsulate(&self) -> Option<(Vec<u8>, SensitiveBytes)> {
        let (mut ciphertext_len, mut secret_len, mut secret) = (0, 0, None);
        // SAFETY: given null, it sets the lengths to the room it needs. Otherwise, it is told the room.
        unsafe {
            let ctx = KeyContext::new(self, |ctx| EVP_PKEY_encapsulate_init(ctx, null()))?.0;
            let (none, len) = (null_mut(), &mut ciphertext_len);
            if EVP_PKEY_encapsulate(&ctx, none, len, none, &mut secret_len) != 1 {
                return None;
            }
            let ciphertext = output::collect(ciphertext_len, |ciphertext, mut ciphertext_len| {
                secret = Some(output::collect(secret_len, |secret, mut secret_len| {
                    let len = &mut ciphertext_len;
                    let ok = EVP_PKEY_encapsulate(&ctx, ciphertext, len, secret, &mut secret_len);
                    (ok == 1).then_some(secret_len)
                })?);
                Some(ciphertext_len)
            })?;
            Some((ciphertext.into_vec(), secret?))
        }
    }

    pub fn decapsulate(&self, ciphertext: &[u8]) -> Option<SensitiveBytes> {
        // SAFETY: that is how it works.
        unsafe {
            let ctx = KeyContext::new(self, |ctx| EVP_PKEY_decapsulate_init(ctx, null()))?.0;
            output::measure_and_collect(|out, len| {
                EVP_PKEY_decapsulate(&ctx, out, len, ciphertext.as_ptr(), ciphertext.len())
            })
        }
    }
}

impl RSA {
    pub fn write_pkcs1_public_key(&self, container: Container) -> Option<BioBytes> {
        match container {
            Container::Der => write(self, i2d_RSAPublicKey_bio),
            Container::Pem => write(self, PEM_write_bio_RSAPublicKey),
        }
    }

    pub fn write_pkcs1_private_key_der(&self) -> Option<BioBytes> {
        write(self, i2d_RSAPrivateKey_bio)
    }

    pub fn write_pkcs1_private_key_pem(
        &self,
        encryption: Option<KeyEncryption<'_>>,
    ) -> Option<BioBytes> {
        write_encrypted(self, encryption, PEM_write_bio_RSAPrivateKey)
    }
}

impl EC_KEY {
    pub fn write_sec1_der(&self) -> Option<BioBytes> {
        write(self, i2d_ECPrivateKey_bio)
    }

    pub fn write_sec1_pem(&self, encryption: Option<KeyEncryption<'_>>) -> Option<BioBytes> {
        write_encrypted(self, encryption, PEM_write_bio_ECPrivateKey)
    }
}

/// Each fails unless the key and the operation take the option.
impl EVP_PKEY_CTX {
    pub fn set_signature_md(&self, md: &'static EVP_MD) -> bool {
        EVP_PKEY_CTX_set_signature_md(self, md) == 1
    }

    pub fn set_signature_context(&self, context: &[u8]) -> bool {
        let (context, len) = (context.as_ptr(), context.len());
        // SAFETY: it copies the `len` bytes.
        unsafe { EVP_PKEY_CTX_set1_signature_context_string(self, context, len) == 1 }
    }

    pub fn set_rsa_padding(&self, padding: c_int) -> bool {
        EVP_PKEY_CTX_set_rsa_padding(self, padding) == 1
    }

    pub fn set_rsa_pss_salt_length(&self, len: c_int) -> bool {
        EVP_PKEY_CTX_set_rsa_pss_saltlen(self, len) == 1
    }

    pub fn set_rsa_oaep_md(&self, md: &'static EVP_MD) -> bool {
        EVP_PKEY_CTX_set_rsa_oaep_md(self, md) == 1
    }

    pub fn set_rsa_mgf1_md(&self, md: &'static EVP_MD) -> bool {
        EVP_PKEY_CTX_set_rsa_mgf1_md(self, md) == 1
    }

    /// An empty label is the default.
    pub fn set_rsa_oaep_label<'a>(&self, label: impl Into<RacyBytes<'a>>) -> bool {
        let label = label.into();
        if label.is_empty() {
            return true;
        }
        // SAFETY: the copy is from `OPENSSL_malloc`. The context takes it over if it returns 1.
        unsafe {
            let copy = OPENSSL_memdup(label.as_ptr().cast(), label.len()).cast();
            let Some(owner) = OpensslBytes::from_raw(copy, label.len()) else {
                return false;
            };
            let ok = EVP_PKEY_CTX_set0_rsa_oaep_label(self, copy, label.len()) == 1;
            if ok {
                let _ = ManuallyDrop::new(owner);
            }
            ok
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum KeyOperation {
    Sign,
    VerifyRecover,
    Encrypt,
    Decrypt,
}

/// Has a key.
struct KeyContext(OwnedContext);

impl KeyContext {
    fn new(key: &EVP_PKEY, init: impl FnOnce(&EVP_PKEY_CTX) -> c_int) -> Option<Self> {
        // SAFETY: the context takes a reference to the key.
        let ctx = unsafe { EVP_PKEY_CTX_new(key, null_mut()) };
        ctx.filter(|ctx| init(ctx) == 1).map(Self)
    }
}

/// An operation that turns bytes into other bytes.
pub struct KeyTransform(KeyContext, Transform);

impl KeyTransform {
    pub fn new(key: &EVP_PKEY, operation: KeyOperation) -> Option<Self> {
        let (init, run): (extern "C" fn(&EVP_PKEY_CTX) -> c_int, Transform) = match operation {
            KeyOperation::Sign => (EVP_PKEY_sign_init, EVP_PKEY_sign),
            KeyOperation::VerifyRecover => (EVP_PKEY_verify_recover_init, EVP_PKEY_verify_recover),
            KeyOperation::Encrypt => (EVP_PKEY_encrypt_init, EVP_PKEY_encrypt),
            KeyOperation::Decrypt => (EVP_PKEY_decrypt_init, EVP_PKEY_decrypt),
        };
        Some(Self(KeyContext::new(key, init)?, run))
    }

    pub fn options(&self) -> &EVP_PKEY_CTX {
        &self.0.0
    }

    pub fn run(self, input: &[u8]) -> Option<SensitiveBytes> {
        // SAFETY: that is how they work, and the context has a key.
        unsafe {
            output::measure_and_collect(|out, len| {
                self.1(self.options(), out, len, input.as_ptr(), input.len())
            })
        }
    }
}

pub struct DigestVerifier(KeyContext);

impl DigestVerifier {
    pub fn new(key: &EVP_PKEY) -> Option<Self> {
        KeyContext::new(key, EVP_PKEY_verify_init).map(Self)
    }

    pub fn options(&self) -> &EVP_PKEY_CTX {
        &self.0.0
    }

    pub fn verify(self, signature: &[u8], digest: &[u8]) -> bool {
        let (ctx, sig, sig_len) = (self.options(), signature.as_ptr(), signature.len());
        // SAFETY: each pointer is valid for the length next to it, and the context has a key.
        unsafe { EVP_PKEY_verify(ctx, sig, sig_len, digest.as_ptr(), digest.len()) == 1 }
    }
}

/// Has a key context.
struct MessageContext(EVP_MD_CTX);

impl MessageContext {
    /// SAFETY: `init` sets the key context if it returns 1.
    unsafe fn new(init: impl FnOnce(*mut EVP_MD_CTX) -> c_int) -> Option<Self> {
        let mut this = Self(bun_core::ffi::zeroed());
        (init(&raw mut this.0) == 1).then_some(this)
    }

    fn options(&self) -> &EVP_PKEY_CTX {
        // SAFETY: it owns the key context.
        unsafe { &*self.0.pctx }
    }
}

impl Drop for MessageContext {
    fn drop(&mut self) {
        // SAFETY: it is initialized.
        unsafe { EVP_MD_CTX_cleanse(&raw mut self.0) };
    }
}

pub struct MessageSigner(MessageContext);

impl MessageSigner {
    pub fn new(key: &EVP_PKEY, md: Option<&'static EVP_MD>) -> Option<Self> {
        // SAFETY: the context takes a reference to the key.
        let ctx = unsafe {
            MessageContext::new(|ctx| EVP_DigestSignInit(ctx, null_mut(), md, null_mut(), key))
        };
        ctx.map(Self)
    }

    pub fn options(&self) -> &EVP_PKEY_CTX {
        self.0.options()
    }

    pub fn sign(mut self, message: &[u8]) -> Option<Vec<u8>> {
        // SAFETY: that is how it works.
        let signature = unsafe {
            output::measure_and_collect(|out, len| {
                EVP_DigestSign(&raw mut self.0.0, out, len, message.as_ptr(), message.len())
            })
        };
        signature.map(SensitiveBytes::into_vec)
    }
}

pub struct MessageVerifier(MessageContext);

impl MessageVerifier {
    pub fn new(key: &EVP_PKEY, md: Option<&'static EVP_MD>) -> Option<Self> {
        // SAFETY: the context takes a reference to the key.
        let ctx = unsafe {
            MessageContext::new(|ctx| EVP_DigestVerifyInit(ctx, null_mut(), md, null_mut(), key))
        };
        ctx.map(Self)
    }

    pub fn options(&self) -> &EVP_PKEY_CTX {
        self.0.options()
    }

    pub fn verify(mut self, signature: &[u8], message: &[u8]) -> bool {
        let (ctx, sig, sig_len) = (&raw mut self.0.0, signature.as_ptr(), signature.len());
        // SAFETY: each pointer is valid for the length next to it.
        unsafe { EVP_DigestVerify(ctx, sig, sig_len, message.as_ptr(), message.len()) == 1 }
    }
}

pub struct KeyGenerator(OwnedContext);

impl KeyGenerator {
    pub fn new(id: c_int) -> Option<Self> {
        // SAFETY: there is no engine.
        Self::init(unsafe { EVP_PKEY_CTX_new_id(id, null_mut())? })
    }

    fn init(ctx: OwnedContext) -> Option<Self> {
        (EVP_PKEY_keygen_init(&ctx) == 1).then_some(Self(ctx))
    }

    pub fn set_rsa_bits(&mut self, bits: c_int) -> bool {
        EVP_PKEY_CTX_set_rsa_keygen_bits(&self.0, bits) == 1
    }

    pub fn set_rsa_public_exponent(&mut self, e: BigNum) -> bool {
        // SAFETY: the context takes it over if it returns 1.
        BigNum::give([e], |[e]| unsafe {
            EVP_PKEY_CTX_set_rsa_keygen_pubexp(&self.0, e)
        })
    }

    pub fn set_curve(&mut self, nid: c_int, encoding: c_int) -> bool {
        EVP_PKEY_CTX_set_ec_paramgen_curve_nid(&self.0, nid) == 1
            && EVP_PKEY_CTX_set_ec_param_enc(&self.0, encoding) == 1
    }

    pub fn generate(self) -> Option<PKey> {
        let mut key = None;
        // SAFETY: given null, it allocates the key, and leaves null if it fails.
        unsafe { EVP_PKEY_keygen(&self.0, &mut key) };
        key
    }
}
