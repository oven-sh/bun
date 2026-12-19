//! Asymmetric keys.

use core::ffi::{c_int, c_long, c_void};
use core::mem::MaybeUninit;
use core::ptr::{null, null_mut};

use bun_core::{RacyBytes, SensitiveBytes};

use crate::asn1::parse_with_d2i;
use crate::bio::write_to_new_bio;
use crate::digest::EVP_MD_CTX_cleanse;
use crate::pem::{read_with_passphrase, write_private_key};
use crate::{
    BIGNUM, BIO, BioBytes, DH, DSA, DerOrPem, EC_KEY, ENGINE, EVP_CIPHER, EVP_MD, EVP_MD_CTX,
    EVP_PKEY_CTX, EcParamEncoding, KeyEncryption, MemBio, OpensslBytes, OwnedBignum, OwnedDh,
    OwnedEcKey, OwnedRsa, RSA, output, pem_password_cb, transfer_ownership,
};

pub const EVP_PKEY_RSA: c_int = 6;
pub const EVP_PKEY_DH: c_int = 28;
pub const EVP_PKEY_DSA: c_int = 116;
pub const EVP_PKEY_EC: c_int = 408;
pub const EVP_PKEY_X25519: c_int = 948;
pub const EVP_PKEY_ED25519: c_int = 949;
pub const EVP_PKEY_ED448: c_int = 960;
pub const EVP_PKEY_X448: c_int = 961;
pub const EVP_PKEY_ML_KEM_1024: c_int = 966;
pub const EVP_PKEY_ML_DSA_44: c_int = 967;
pub const EVP_PKEY_ML_DSA_65: c_int = 968;
pub const EVP_PKEY_ML_DSA_87: c_int = 969;
pub const EVP_PKEY_ML_KEM_768: c_int = 970;

pub const ED25519_PUBLIC_KEY_LEN: usize = 32;
pub const X25519_SHARED_KEY_LEN: usize = 32;
pub const MLKEM1024_CIPHERTEXT_BYTES: usize = 1568;
pub const MLKEM_SHARED_SECRET_BYTES: usize = 32;

bun_opaque::opaque_handle! {
    /// `struct evp_pkey_st`. Outside this crate it is immutable and always has a public key.
    pub struct EVP_PKEY;
    struct EVP_PKEY_ALG;
    struct PKCS8_PRIV_KEY_INFO;
}

// SAFETY: "A given object may be used concurrently on multiple threads by non-mutating functions" (evp.h).
unsafe impl Sync for EVP_PKEY {}

bun_opaque::owned_handle! {
    pub OwnedEvpPkey(EVP_PKEY) => EVP_PKEY_free;
    OwnedEvpPkeyCtx(EVP_PKEY_CTX) => EVP_PKEY_CTX_free;
    OwnedPkcs8PrivKeyInfo(PKCS8_PRIV_KEY_INFO) => PKCS8_PRIV_KEY_INFO_free;
}

// SAFETY: it is an `Arc` of what is `Sync`, and tied to no thread.
unsafe impl Send for OwnedEvpPkey {}
// SAFETY: as above.
unsafe impl Sync for OwnedEvpPkey {}

/// `struct cbs_st`
#[repr(C)]
struct CBS {
    data: *const u8,
    len: usize,
}

/// `struct cbb_st`
#[repr(C)]
struct CBB([MaybeUninit<usize>; 6]);

bun_opaque::assert_ffi_layout!(CBS, 16, 8; data @ 0, len @ 8);
bun_opaque::assert_ffi_layout!(CBB, 48, 8);

type PublicKeyCipherFn =
    unsafe extern "C" fn(&EVP_PKEY_CTX, *mut u8, &mut usize, *const u8, usize) -> c_int;

unsafe extern "C" {
    safe fn EVP_PKEY_new() -> Option<OwnedEvpPkey>;
    fn EVP_PKEY_free(pkey: *mut EVP_PKEY);
    safe fn EVP_PKEY_dup_ref(pkey: &EVP_PKEY) -> OwnedEvpPkey;
    safe fn EVP_PKEY_id(pkey: &EVP_PKEY) -> c_int;
    safe fn EVP_PKEY_size(pkey: &EVP_PKEY) -> c_int;
    safe fn EVP_PKEY_eq(a: &EVP_PKEY, b: &EVP_PKEY) -> c_int;
    safe fn EVP_PKEY_copy_public(pkey: &EVP_PKEY) -> Option<OwnedEvpPkey>;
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
    ) -> Option<OwnedEvpPkey>;
    fn EVP_PKEY_new_raw_private_key(
        r#type: c_int,
        unused: *mut ENGINE,
        input: *const u8,
        len: usize,
    ) -> Option<OwnedEvpPkey>;
    fn EVP_PKEY_from_private_seed(
        alg: &EVP_PKEY_ALG,
        input: *const u8,
        len: usize,
    ) -> Option<OwnedEvpPkey>;
    fn EVP_PKEY_get_raw_public_key(pkey: &EVP_PKEY, out: *mut u8, out_len: &mut usize) -> c_int;
    fn EVP_PKEY_get_raw_private_key(pkey: &EVP_PKEY, out: *mut u8, out_len: &mut usize) -> c_int;
    fn EVP_PKEY_get_private_seed(pkey: &EVP_PKEY, out: *mut u8, out_len: &mut usize) -> c_int;
    safe fn EVP_pkey_ml_dsa_44() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_dsa_65() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_dsa_87() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_kem_768() -> &'static EVP_PKEY_ALG;
    safe fn EVP_pkey_ml_kem_1024() -> &'static EVP_PKEY_ALG;

    fn EVP_parse_public_key(cbs: &mut CBS) -> Option<OwnedEvpPkey>;
    fn EVP_parse_private_key(cbs: &mut CBS) -> Option<OwnedEvpPkey>;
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
    ) -> Option<OwnedEvpPkey>;
    fn d2i_PrivateKey(
        r#type: c_int,
        out: *mut *mut EVP_PKEY,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<OwnedEvpPkey>;
    fn d2i_PrivateKey_bio(bio: *mut BIO, out: *mut *mut EVP_PKEY) -> Option<OwnedEvpPkey>;
    fn d2i_PKCS8PrivateKey_bio(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<OwnedEvpPkey>;
    fn d2i_PKCS8_PRIV_KEY_INFO(
        out: *mut *mut PKCS8_PRIV_KEY_INFO,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<OwnedPkcs8PrivKeyInfo>;
    fn d2i_PKCS8_PRIV_KEY_INFO_bio(
        bio: *mut BIO,
        out: *mut *mut PKCS8_PRIV_KEY_INFO,
    ) -> Option<OwnedPkcs8PrivKeyInfo>;
    fn PKCS8_PRIV_KEY_INFO_free(key: *mut PKCS8_PRIV_KEY_INFO);
    safe fn EVP_PKCS82PKEY(p8: &PKCS8_PRIV_KEY_INFO) -> Option<OwnedEvpPkey>;
    fn PEM_read_bio_PrivateKey(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<OwnedEvpPkey>;
    fn PEM_read_bio_PUBKEY(
        bio: *mut BIO,
        out: *mut *mut EVP_PKEY,
        cb: pem_password_cb,
        userdata: *mut c_void,
    ) -> Option<OwnedEvpPkey>;

    safe fn i2d_PUBKEY_bio(bio: &BIO, pkey: &EVP_PKEY) -> c_int;
    fn i2d_PKCS8PrivateKey_bio(
        bio: &BIO,
        key: &EVP_PKEY,
        enc: Option<&'static EVP_CIPHER>,
        pass: *const u8,
        pass_len: c_int,
        cb: Option<pem_password_cb>,
        userdata: *mut c_void,
    ) -> c_int;
    safe fn PEM_write_bio_PUBKEY(bio: &BIO, key: &EVP_PKEY) -> c_int;
    fn PEM_write_bio_PKCS8PrivateKey(
        bio: &BIO,
        key: &EVP_PKEY,
        enc: Option<&'static EVP_CIPHER>,
        pass: *const u8,
        pass_len: c_int,
        cb: Option<pem_password_cb>,
        userdata: *mut c_void,
    ) -> c_int;

    fn EVP_PKEY_CTX_new(pkey: &EVP_PKEY, e: *mut ENGINE) -> Option<OwnedEvpPkeyCtx>;
    fn EVP_PKEY_CTX_new_id(id: c_int, e: *mut ENGINE) -> Option<OwnedEvpPkeyCtx>;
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
    fn EVP_PKEY_keygen(ctx: &EVP_PKEY_CTX, out_pkey: &mut Option<OwnedEvpPkey>) -> c_int;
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
    fn EVP_PKEY_CTX_set_rsa_keygen_pubexp(ctx: &EVP_PKEY_CTX, e: &BIGNUM) -> c_int;
    safe fn EVP_PKEY_CTX_set_ec_paramgen_curve_nid(ctx: &EVP_PKEY_CTX, nid: c_int) -> c_int;
    safe fn EVP_PKEY_CTX_set_ec_param_enc(ctx: &EVP_PKEY_CTX, encoding: EcParamEncoding) -> c_int;
    safe fn EVP_PKEY_CTX_set_dh_pad(ctx: &EVP_PKEY_CTX, pad: c_int) -> c_int;
    fn OPENSSL_memdup(data: *const c_void, size: usize) -> *mut c_void;

    fn EVP_MD_CTX_pkey_ctx(ctx: &EVP_MD_CTX) -> &EVP_PKEY_CTX;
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

impl Clone for OwnedEvpPkey {
    fn clone(&self) -> Self {
        Self::retain(self)
    }
}

/// Leaves what follows the key in `der`.
fn parse_with_cbs(
    der: &mut &[u8],
    parse: unsafe extern "C" fn(&mut CBS) -> Option<OwnedEvpPkey>,
) -> Option<OwnedEvpPkey> {
    let mut cbs = CBS {
        data: der.as_ptr(),
        len: der.len(),
    };
    // SAFETY: `parse` only reads what `cbs` spans, and advances it within that.
    let key = unsafe { parse(&mut cbs) };
    *der = &der[der.len() - cbs.len..];
    key
}

impl OwnedEvpPkey {
    pub fn retain(key: &EVP_PKEY) -> Self {
        EVP_PKEY_dup_ref(key)
    }

    /// `assign` takes ownership of `key` if it returns 1.
    fn adopt<K>(key: K, assign: impl FnOnce(&EVP_PKEY, &K) -> c_int) -> Option<Self> {
        EVP_PKEY_new().filter(|pkey| transfer_ownership(key, |key| assign(pkey, key)))
    }

    pub fn from_rsa(rsa: OwnedRsa) -> Option<Self> {
        // SAFETY: nothing else has `pkey`, which takes the key over.
        Self::adopt(rsa, |pkey, rsa| unsafe { EVP_PKEY_assign_RSA(pkey, rsa) })
    }

    /// `None` without a public key.
    pub fn from_ec_key(key: OwnedEcKey) -> Option<Self> {
        key.public_key()?;
        // SAFETY: as in `from_rsa`.
        Self::adopt(key, |pkey, key| unsafe {
            EVP_PKEY_assign_EC_KEY(pkey, key)
        })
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
        parse_with_cbs(der, EVP_parse_public_key)
    }

    /// `EVP_parse_private_key`. Leaves what follows the key in `der`.
    pub fn parse_pkcs8(der: &mut &[u8]) -> Option<Self> {
        parse_with_cbs(der, EVP_parse_private_key)
    }

    /// `d2i_PKCS8_PRIV_KEY_INFO`, which checks the attributes too. Leaves what follows the key in `der`.
    pub fn parse_pkcs8_checking_attributes(der: &mut &[u8]) -> Option<Self> {
        // SAFETY: it allocates the structure, which `info` frees.
        let info = unsafe { parse_with_d2i(der, d2i_PKCS8_PRIV_KEY_INFO)? };
        EVP_PKCS82PKEY(&info)
    }

    /// `d2i_PKCS8_PRIV_KEY_INFO_bio`, for its errors and its limit of 100 KiB.
    pub fn from_pkcs8_der(der: RacyBytes<'_>) -> Option<Self> {
        let bio = MemBio::new(der)?;
        // SAFETY: it reads from `bio`.
        let info = unsafe { d2i_PKCS8_PRIV_KEY_INFO_bio(bio.as_ptr(), null_mut())? };
        EVP_PKCS82PKEY(&info)
    }

    pub fn from_encrypted_pkcs8_der(der: RacyBytes<'_>, passphrase: Option<&[u8]>) -> Option<Self> {
        // SAFETY: it takes its arguments like `PEM_read_bio_PrivateKey`.
        unsafe { read_with_passphrase(der, passphrase, d2i_PKCS8PrivateKey_bio) }
    }

    pub fn from_pkcs1_public_key_der(der: &[u8]) -> Option<Self> {
        let len = c_long::try_from(der.len()).ok()?;
        // SAFETY: BoringSSL reads `len` bytes at most.
        unsafe { d2i_PublicKey(EVP_PKEY_RSA, null_mut(), &mut der.as_ptr(), len) }
    }

    /// `d2i_PrivateKey`, which takes SEC1 and PKCS #8.
    pub fn from_ec_private_key_der(der: &[u8]) -> Option<Self> {
        let len = c_long::try_from(der.len()).ok()?;
        // SAFETY: BoringSSL reads `len` bytes at most.
        unsafe { d2i_PrivateKey(EVP_PKEY_EC, null_mut(), &mut der.as_ptr(), len) }
    }

    /// `d2i_PrivateKey_bio`, which guesses the encoding.
    pub fn from_private_key_der(der: RacyBytes<'_>) -> Option<Self> {
        let bio = MemBio::new(der)?;
        // SAFETY: it reads from `bio`.
        unsafe { d2i_PrivateKey_bio(bio.as_ptr(), null_mut()) }
    }

    pub fn from_private_key_pem(pem: RacyBytes<'_>, passphrase: Option<&[u8]>) -> Option<Self> {
        // SAFETY: it takes its arguments like `PEM_read_bio_PrivateKey`.
        unsafe { read_with_passphrase(pem, passphrase, PEM_read_bio_PrivateKey) }
    }

    pub fn from_spki_pem(pem: RacyBytes<'_>) -> Option<Self> {
        // SAFETY: it takes its arguments like `PEM_read_bio_PrivateKey`.
        unsafe { read_with_passphrase(pem, None, PEM_read_bio_PUBKEY) }
    }
}

impl EVP_PKEY {
    pub fn id(&self) -> c_int {
        EVP_PKEY_id(self)
    }

    /// The length of the longest signature in bytes. For RSA, that of the modulus.
    pub fn size(&self) -> usize {
        EVP_PKEY_size(self) as usize
    }

    pub fn public_eq(&self, other: &Self) -> bool {
        EVP_PKEY_eq(self, other) == 1
    }

    pub fn copy_public(&self) -> Option<OwnedEvpPkey> {
        EVP_PKEY_copy_public(self)
    }

    // `EVP_PKEY_get0_*` adds to the error queue for a key of another type.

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
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes.
        let key = unsafe {
            output::query_len_and_fill(|out, len| EVP_PKEY_get_raw_public_key(self, out, len))
        };
        key.map(SensitiveBytes::into_vec_without_zeroing)
    }

    pub fn raw_private_key(&self) -> Option<SensitiveBytes> {
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes.
        unsafe {
            output::query_len_and_fill(|out, len| EVP_PKEY_get_raw_private_key(self, out, len))
        }
    }

    pub fn private_seed(&self) -> Option<SensitiveBytes> {
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes.
        unsafe { output::query_len_and_fill(|out, len| EVP_PKEY_get_private_seed(self, out, len)) }
    }

    /// As [`to_spki`](Self::to_spki), without a `BIO`.
    pub fn marshal_spki(&self) -> Option<OpensslBytes> {
        let mut der = null_mut();
        // SAFETY: given null, it allocates `len` bytes, or leaves it null.
        unsafe {
            let len = i2d_PUBKEY(self, &mut der);
            OpensslBytes::from_raw(der, len as usize)
        }
    }

    /// As [`to_pkcs8`](Self::to_pkcs8), without a `BIO`.
    pub fn marshal_pkcs8(&self) -> Option<OpensslBytes> {
        const P256_PKCS8_LEN: usize = 138;
        let mut cbb = CBB([MaybeUninit::uninit(); _]);
        let (mut der, mut len) = (null_mut(), 0);
        // SAFETY: `CBB_init` zeroes it first. `CBB_finish` gives up `len` bytes from `OPENSSL_malloc`, and cleans up.
        unsafe {
            if CBB_init(&mut cbb, P256_PKCS8_LEN) != 1
                || EVP_marshal_private_key(&mut cbb, self) != 1
                || CBB_finish(&mut cbb, &mut der, &mut len) != 1
            {
                CBB_cleanup(&mut cbb);
                return None;
            }
            OpensslBytes::from_raw(der, len)
        }
    }

    pub fn to_spki(&self, format: DerOrPem) -> Option<BioBytes> {
        match format {
            DerOrPem::Der => write_to_new_bio(self, i2d_PUBKEY_bio),
            DerOrPem::Pem => write_to_new_bio(self, PEM_write_bio_PUBKEY),
        }
    }

    pub fn to_pkcs8(
        &self,
        format: DerOrPem,
        encryption: Option<&KeyEncryption>,
    ) -> Option<BioBytes> {
        let write = match format {
            DerOrPem::Der => i2d_PKCS8PrivateKey_bio,
            DerOrPem::Pem => PEM_write_bio_PKCS8PrivateKey,
        };
        // SAFETY: both take their arguments like `PEM_write_bio_PrivateKey`.
        unsafe { write_private_key(self, encryption, write) }
    }

    /// Keeps the leading zeros.
    pub fn derive(&self, peer: &Self) -> Option<SensitiveBytes> {
        let ctx = OwnedEvpPkeyCtx::new(self, EVP_PKEY_derive_init)?;
        if EVP_PKEY_derive_set_peer(&ctx, peer) != 1
            || (self.id() == EVP_PKEY_DH && EVP_PKEY_CTX_set_dh_pad(&ctx, 1) != 1)
        {
            return None;
        }
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes. Both have a public key.
        unsafe { output::query_len_and_fill(|out, len| EVP_PKEY_derive(&ctx, out, len)) }
    }

    /// The ciphertext and the shared secret.
    pub fn encapsulate(&self) -> Option<(Vec<u8>, SensitiveBytes)> {
        let (mut ciphertext_len, mut secret_len) = (0, 0);
        // SAFETY: given null, it reports the lengths it needs. Otherwise it writes at most the lengths it is given.
        unsafe {
            let ctx = OwnedEvpPkeyCtx::new(self, |ctx| EVP_PKEY_encapsulate_init(ctx, null()))?;
            if EVP_PKEY_encapsulate(
                &ctx,
                null_mut(),
                &mut ciphertext_len,
                null_mut(),
                &mut secret_len,
            ) != 1
            {
                return None;
            }
            let mut ciphertext = SensitiveBytes::try_zeroed(ciphertext_len).ok()?;
            let mut secret = SensitiveBytes::try_zeroed(secret_len).ok()?;
            if EVP_PKEY_encapsulate(
                &ctx,
                ciphertext.as_mut_ptr(),
                &mut ciphertext_len,
                secret.as_mut_ptr(),
                &mut secret_len,
            ) != 1
            {
                return None;
            }
            ciphertext.truncate(ciphertext_len);
            secret.truncate(secret_len);
            Some((ciphertext.into_vec_without_zeroing(), secret))
        }
    }

    pub fn decapsulate(&self, ciphertext: &[u8]) -> Option<SensitiveBytes> {
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes.
        unsafe {
            let ctx = OwnedEvpPkeyCtx::new(self, |ctx| EVP_PKEY_decapsulate_init(ctx, null()))?;
            output::query_len_and_fill(|out, len| {
                EVP_PKEY_decapsulate(&ctx, out, len, ciphertext.as_ptr(), ciphertext.len())
            })
        }
    }
}

/// Each fails unless the key and the operation support the option.
impl EVP_PKEY_CTX {
    pub fn set_signature_md(&self, md: &'static EVP_MD) -> bool {
        EVP_PKEY_CTX_set_signature_md(self, md) == 1
    }

    pub fn set_signature_context_string(&self, context: &[u8]) -> bool {
        let (context, len) = (context.as_ptr(), context.len());
        // SAFETY: it copies the `len` bytes.
        unsafe { EVP_PKEY_CTX_set1_signature_context_string(self, context, len) == 1 }
    }

    pub fn set_rsa_padding(&self, padding: c_int) -> bool {
        EVP_PKEY_CTX_set_rsa_padding(self, padding) == 1
    }

    pub fn set_rsa_pss_saltlen(&self, len: c_int) -> bool {
        EVP_PKEY_CTX_set_rsa_pss_saltlen(self, len) == 1
    }

    pub fn set_rsa_oaep_md(&self, md: &'static EVP_MD) -> bool {
        EVP_PKEY_CTX_set_rsa_oaep_md(self, md) == 1
    }

    pub fn set_rsa_mgf1_md(&self, md: &'static EVP_MD) -> bool {
        EVP_PKEY_CTX_set_rsa_mgf1_md(self, md) == 1
    }

    /// An empty label is the default.
    pub fn set_rsa_oaep_label(&self, label: RacyBytes<'_>) -> bool {
        if label.is_empty() {
            return true;
        }
        // SAFETY: the copy is from `OPENSSL_malloc`. The context takes it over if it returns 1.
        unsafe {
            let copy = OPENSSL_memdup(label.as_ptr().cast(), label.len()).cast();
            OpensslBytes::from_raw(copy, label.len()).is_some_and(|owner| {
                transfer_ownership(owner, |_| {
                    EVP_PKEY_CTX_set0_rsa_oaep_label(self, copy, label.len())
                })
            })
        }
    }
}

#[derive(Clone, Copy)]
pub enum PkeyOperation {
    Sign,
    VerifyRecover,
    Encrypt,
    Decrypt,
}

impl OwnedEvpPkeyCtx {
    /// Always has a key.
    fn new(key: &EVP_PKEY, init: impl FnOnce(&EVP_PKEY_CTX) -> c_int) -> Option<Self> {
        // SAFETY: the context takes a reference to the key.
        unsafe { EVP_PKEY_CTX_new(key, null_mut()) }.filter(|ctx| init(ctx) == 1)
    }
}

/// `EVP_PKEY_{sign,verify_recover,encrypt,decrypt}`
pub struct PublicKeyCipher {
    ctx: OwnedEvpPkeyCtx,
    cipher: PublicKeyCipherFn,
}

impl PublicKeyCipher {
    pub fn new(key: &EVP_PKEY, operation: PkeyOperation) -> Option<Self> {
        let (init, cipher): (extern "C" fn(&EVP_PKEY_CTX) -> c_int, PublicKeyCipherFn) =
            match operation {
                PkeyOperation::Sign => (EVP_PKEY_sign_init, EVP_PKEY_sign),
                PkeyOperation::VerifyRecover => {
                    (EVP_PKEY_verify_recover_init, EVP_PKEY_verify_recover)
                }
                PkeyOperation::Encrypt => (EVP_PKEY_encrypt_init, EVP_PKEY_encrypt),
                PkeyOperation::Decrypt => (EVP_PKEY_decrypt_init, EVP_PKEY_decrypt),
            };
        let ctx = OwnedEvpPkeyCtx::new(key, init)?;
        Some(Self { ctx, cipher })
    }

    pub fn pkey_ctx(&self) -> &EVP_PKEY_CTX {
        &self.ctx
    }

    pub fn cipher(self, input: &[u8]) -> Option<SensitiveBytes> {
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes. The context has a key.
        unsafe {
            output::query_len_and_fill(|out, len| {
                (self.cipher)(&self.ctx, out, len, input.as_ptr(), input.len())
            })
        }
    }
}

/// `EVP_PKEY_sign`
pub struct PrehashSigner(PublicKeyCipher);

impl PrehashSigner {
    pub fn new(key: &EVP_PKEY) -> Option<Self> {
        PublicKeyCipher::new(key, PkeyOperation::Sign).map(Self)
    }

    pub fn pkey_ctx(&self) -> &EVP_PKEY_CTX {
        self.0.pkey_ctx()
    }

    pub fn sign(self, digest: &[u8]) -> Option<Vec<u8>> {
        self.0
            .cipher(digest)
            .map(SensitiveBytes::into_vec_without_zeroing)
    }
}

/// `EVP_PKEY_verify`
pub struct PrehashVerifier(OwnedEvpPkeyCtx);

impl PrehashVerifier {
    pub fn new(key: &EVP_PKEY) -> Option<Self> {
        OwnedEvpPkeyCtx::new(key, EVP_PKEY_verify_init).map(Self)
    }

    pub fn pkey_ctx(&self) -> &EVP_PKEY_CTX {
        &self.0
    }

    pub fn verify(self, signature: &[u8], digest: &[u8]) -> bool {
        let (sig, sig_len) = (signature.as_ptr(), signature.len());
        // SAFETY: each pointer is valid for the length next to it, and the context has a key.
        unsafe { EVP_PKEY_verify(&self.0, sig, sig_len, digest.as_ptr(), digest.len()) == 1 }
    }
}

/// Has an `EVP_PKEY_CTX` once `new` has returned it.
struct DigestSignCtx(EVP_MD_CTX);

impl DigestSignCtx {
    /// SAFETY: `init` calls `EVP_DigestSignInit` or `EVP_DigestVerifyInit`, and returns the result.
    unsafe fn new(init: impl FnOnce(*mut EVP_MD_CTX) -> c_int) -> Option<Self> {
        let mut this = Self(bun_core::ffi::zeroed());
        (init(&raw mut this.0) == 1).then_some(this)
    }

    fn pkey_ctx(&self) -> &EVP_PKEY_CTX {
        // SAFETY: `EVP_Digest*Init` has set it, and it is freed with `self`.
        unsafe { EVP_MD_CTX_pkey_ctx(&self.0) }
    }
}

impl Drop for DigestSignCtx {
    fn drop(&mut self) {
        // SAFETY: it is all zeros, as after `EVP_MD_CTX_init`, or what `EVP_Digest*Init` has made of that.
        unsafe { EVP_MD_CTX_cleanse(&raw mut self.0) };
    }
}

/// `EVP_DigestSign`
pub struct MessageSigner(DigestSignCtx);

impl MessageSigner {
    pub fn new(key: &EVP_PKEY, md: Option<&'static EVP_MD>) -> Option<Self> {
        // SAFETY: the context is new, and takes a reference to the key.
        unsafe {
            DigestSignCtx::new(|ctx| EVP_DigestSignInit(ctx, null_mut(), md, null_mut(), key))
        }
        .map(Self)
    }

    pub fn pkey_ctx(&self) -> &EVP_PKEY_CTX {
        self.0.pkey_ctx()
    }

    pub fn sign(mut self, message: &[u8]) -> Option<Vec<u8>> {
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes.
        let signature = unsafe {
            output::query_len_and_fill(|out, len| {
                EVP_DigestSign(&raw mut self.0.0, out, len, message.as_ptr(), message.len())
            })
        };
        signature.map(SensitiveBytes::into_vec_without_zeroing)
    }
}

/// `EVP_DigestVerify`
pub struct MessageVerifier(DigestSignCtx);

impl MessageVerifier {
    pub fn new(key: &EVP_PKEY, md: Option<&'static EVP_MD>) -> Option<Self> {
        // SAFETY: the context is new, and takes a reference to the key.
        unsafe {
            DigestSignCtx::new(|ctx| EVP_DigestVerifyInit(ctx, null_mut(), md, null_mut(), key))
        }
        .map(Self)
    }

    pub fn pkey_ctx(&self) -> &EVP_PKEY_CTX {
        self.0.pkey_ctx()
    }

    pub fn verify(mut self, signature: &[u8], message: &[u8]) -> bool {
        let ctx = &raw mut self.0.0;
        let (sig, sig_len) = (signature.as_ptr(), signature.len());
        // SAFETY: each pointer is valid for the length next to it.
        unsafe { EVP_DigestVerify(ctx, sig, sig_len, message.as_ptr(), message.len()) == 1 }
    }
}

/// `EVP_PKEY_keygen`
pub struct KeyGenerator(OwnedEvpPkeyCtx);

impl KeyGenerator {
    pub fn new(id: c_int) -> Option<Self> {
        // SAFETY: there is no engine.
        Self::from_ctx(unsafe { EVP_PKEY_CTX_new_id(id, null_mut())? })
    }

    pub fn from_dh_parameters(parameters: OwnedDh) -> Option<Self> {
        // SAFETY: as in `OwnedEvpPkey::from_rsa`. Key generation does not read the public key, which `parameters` lacks.
        unsafe {
            let parameters =
                OwnedEvpPkey::adopt(parameters, |pkey, dh| EVP_PKEY_assign_DH(pkey, dh))?;
            Self::from_ctx(EVP_PKEY_CTX_new(&parameters, null_mut())?)
        }
    }

    fn from_ctx(ctx: OwnedEvpPkeyCtx) -> Option<Self> {
        (EVP_PKEY_keygen_init(&ctx) == 1).then_some(Self(ctx))
    }

    pub fn set_rsa_keygen_bits(&mut self, bits: c_int) -> bool {
        EVP_PKEY_CTX_set_rsa_keygen_bits(&self.0, bits) == 1
    }

    pub fn set_rsa_keygen_pubexp(&mut self, e: OwnedBignum) -> bool {
        // SAFETY: the context takes it over if it returns 1.
        transfer_ownership(e, |e| unsafe {
            EVP_PKEY_CTX_set_rsa_keygen_pubexp(&self.0, e)
        })
    }

    pub fn set_ec_parameters(&mut self, nid: c_int, param_encoding: EcParamEncoding) -> bool {
        EVP_PKEY_CTX_set_ec_paramgen_curve_nid(&self.0, nid) == 1
            && EVP_PKEY_CTX_set_ec_param_enc(&self.0, param_encoding) == 1
    }

    pub fn generate(self) -> Option<OwnedEvpPkey> {
        let mut key = None;
        // SAFETY: given null, it allocates the key, and leaves null if it fails.
        unsafe { EVP_PKEY_keygen(&self.0, &mut key) };
        key
    }
}
