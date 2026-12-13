//! RSA keys.

use core::ffi::{c_int, c_uint, c_void};
use core::ptr::NonNull;

use crate::bio::{write_bio, write_encrypted};
use crate::{
    Asn1Format, BIGNUM, BIO, BioBytes, EVP_CIPHER, KeyEncryption, OwnedBignum, RSA, RSA_free,
    pem_password_cb,
};

pub const RSA_F4: u32 = 0x10001;
pub const RSA_PKCS1_PADDING: c_int = 1;
pub const RSA_PKCS1_OAEP_PADDING: c_int = 4;
pub const RSA_PKCS1_PSS_PADDING: c_int = 6;
pub const RSA_PSS_SALTLEN_AUTO: c_int = -2;
const OPENSSL_RSA_MAX_MODULUS_BITS: u32 = 16384;

bun_opaque::owned_handle! {
    /// It has a modulus and a public exponent once it leaves this crate.
    pub OwnedRsa(RSA) => RSA_free;
}

unsafe extern "C" {
    safe fn RSA_new() -> Option<OwnedRsa>;
    safe fn RSA_bits(rsa: &RSA) -> c_uint;
    safe fn RSA_check_key(rsa: &RSA) -> c_int;
    safe fn RSA_get0_n(rsa: &RSA) -> &BIGNUM;
    safe fn RSA_get0_e(rsa: &RSA) -> &BIGNUM;
    safe fn RSA_get0_d(rsa: &RSA) -> Option<&BIGNUM>;
    safe fn RSA_get0_p(rsa: &RSA) -> Option<&BIGNUM>;
    safe fn RSA_get0_q(rsa: &RSA) -> Option<&BIGNUM>;
    safe fn RSA_get0_dmp1(rsa: &RSA) -> Option<&BIGNUM>;
    safe fn RSA_get0_dmq1(rsa: &RSA) -> Option<&BIGNUM>;
    safe fn RSA_get0_iqmp(rsa: &RSA) -> Option<&BIGNUM>;
    fn RSA_set0_key(
        rsa: &RSA,
        n: Option<NonNull<BIGNUM>>,
        e: Option<NonNull<BIGNUM>>,
        d: Option<NonNull<BIGNUM>>,
    ) -> c_int;
    fn RSA_set0_factors(rsa: &RSA, p: NonNull<BIGNUM>, q: NonNull<BIGNUM>) -> c_int;
    fn RSA_set0_crt_params(
        rsa: &RSA,
        dmp1: NonNull<BIGNUM>,
        dmq1: NonNull<BIGNUM>,
        iqmp: NonNull<BIGNUM>,
    ) -> c_int;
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

/// What only a private key has, by the names of RFC 7518.
pub struct RsaPrivateComponents<T> {
    pub d: T,
    pub p: T,
    pub q: T,
    pub dp: T,
    pub dq: T,
    pub qi: T,
}

impl OwnedRsa {
    pub fn from_public_components(n: OwnedBignum, e: OwnedBignum) -> Option<Self> {
        let rsa = RSA_new()?;
        // SAFETY: nothing else has the key, which takes them over.
        let ok = OwnedBignum::transfer_ownership([n, e], |[n, e]| unsafe {
            RSA_set0_key(&rsa, Some(n), Some(e), None)
        });
        ok.then_some(rsa)
    }

    /// `None` unless `n` is the product of `p` and `q`, which is what the operations rely on.
    pub fn from_private_components(
        n: OwnedBignum,
        e: OwnedBignum,
        components: RsaPrivateComponents<OwnedBignum>,
    ) -> Option<Self> {
        let RsaPrivateComponents {
            d,
            p,
            q,
            dp,
            dq,
            qi,
        } = components;
        let bits = n.num_bits();
        if bits > OPENSSL_RSA_MAX_MODULUS_BITS
            || p.num_bits().max(q.num_bits()) > bits
            || p.mul(&q)?.compare(&n).is_ne()
        {
            return None;
        }
        let rsa = Self::from_public_components(n, e)?;
        // SAFETY: as in `from_public_components`.
        let ok = unsafe {
            OwnedBignum::transfer_ownership([d], |[d]| RSA_set0_key(&rsa, None, None, Some(d)))
                && OwnedBignum::transfer_ownership([p, q], |[p, q]| RSA_set0_factors(&rsa, p, q))
                && OwnedBignum::transfer_ownership([dp, dq, qi], |[dp, dq, qi]| {
                    RSA_set0_crt_params(&rsa, dp, dq, qi)
                })
        };
        ok.then_some(rsa)
    }
}

impl RSA {
    pub fn bits(&self) -> u32 {
        RSA_bits(self)
    }

    pub fn check_key(&self) -> bool {
        RSA_check_key(self) == 1
    }

    pub fn n(&self) -> &BIGNUM {
        RSA_get0_n(self)
    }

    pub fn e(&self) -> &BIGNUM {
        RSA_get0_e(self)
    }

    pub fn private_components(&self) -> Option<RsaPrivateComponents<&BIGNUM>> {
        Some(RsaPrivateComponents {
            d: RSA_get0_d(self)?,
            p: RSA_get0_p(self)?,
            q: RSA_get0_q(self)?,
            dp: RSA_get0_dmp1(self)?,
            dq: RSA_get0_dmq1(self)?,
            qi: RSA_get0_iqmp(self)?,
        })
    }

    pub fn to_pkcs1_public_key(&self, format: Asn1Format) -> Option<BioBytes> {
        match format {
            Asn1Format::Der => write_bio(self, i2d_RSAPublicKey_bio),
            Asn1Format::Pem => write_bio(self, PEM_write_bio_RSAPublicKey),
        }
    }

    pub fn to_pkcs1_private_key_der(&self) -> Option<BioBytes> {
        write_bio(self, i2d_RSAPrivateKey_bio)
    }

    pub fn to_pkcs1_private_key_pem(
        &self,
        encryption: Option<KeyEncryption<'_>>,
    ) -> Option<BioBytes> {
        // SAFETY: it is a function of that kind.
        unsafe { write_encrypted(self, encryption, PEM_write_bio_RSAPrivateKey) }
    }
}
