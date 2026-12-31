//! RSA keys.

use core::ffi::{c_int, c_uint, c_void};

use crate::bio::write_to_new_bio;
use crate::pem::write_private_key;
use crate::{BIGNUM, BIO, BioBytes, DerOrPem, EVP_CIPHER, KeyEncryption, RSA, pem_password_cb};

pub const RSA_F4: u32 = 0x10001;
pub const RSA_PKCS1_PADDING: c_int = 1;
pub const RSA_PKCS1_OAEP_PADDING: c_int = 4;
pub const RSA_PKCS1_PSS_PADDING: c_int = 6;
pub const RSA_PSS_SALTLEN_AUTO: c_int = -2;

unsafe extern "C" {
    safe fn RSA_bits(rsa: &RSA) -> c_uint;
    safe fn RSA_get0_n(rsa: &RSA) -> &BIGNUM;
    safe fn RSA_get0_e(rsa: &RSA) -> &BIGNUM;
    safe fn i2d_RSAPublicKey_bio(bio: &BIO, rsa: &RSA) -> c_int;
    safe fn i2d_RSAPrivateKey_bio(bio: &BIO, rsa: &RSA) -> c_int;
    safe fn PEM_write_bio_RSAPublicKey(bio: &BIO, key: &RSA) -> c_int;
    fn PEM_write_bio_RSAPrivateKey(
        bio: &BIO,
        key: &RSA,
        enc: Option<&'static EVP_CIPHER>,
        pass: *const u8,
        pass_len: c_int,
        cb: Option<pem_password_cb>,
        userdata: *mut c_void,
    ) -> c_int;
}

/// Only an `EVP_PKEY` lends one, so it has `n` and `e`.
impl RSA {
    pub fn bits(&self) -> u32 {
        RSA_bits(self)
    }

    pub fn n(&self) -> &BIGNUM {
        RSA_get0_n(self)
    }

    pub fn e(&self) -> &BIGNUM {
        RSA_get0_e(self)
    }

    pub fn to_pkcs1_public_key(&self, format: DerOrPem) -> Option<BioBytes> {
        match format {
            DerOrPem::Der => write_to_new_bio(self, i2d_RSAPublicKey_bio),
            DerOrPem::Pem => write_to_new_bio(self, PEM_write_bio_RSAPublicKey),
        }
    }

    pub fn to_pkcs1_private_key_der(&self) -> Option<BioBytes> {
        write_to_new_bio(self, i2d_RSAPrivateKey_bio)
    }

    pub fn to_pkcs1_private_key_pem(&self, encryption: Option<&KeyEncryption>) -> Option<BioBytes> {
        // SAFETY: it takes its arguments like `PEM_write_bio_PrivateKey`.
        unsafe { write_private_key(self, encryption, PEM_write_bio_RSAPrivateKey) }
    }
}
