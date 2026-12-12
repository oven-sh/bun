//! RSA and DSA keys.

use core::ffi::{c_int, c_uint};
use core::ptr::NonNull;

use crate::{BIGNUM, BigNum, RSA, RSA_free};

pub const RSA_PKCS1_PADDING: c_int = 1;
pub const RSA_PKCS1_PSS_PADDING: c_int = 6;
pub const RSA_PSS_SALTLEN_AUTO: c_int = -2;
const OPENSSL_RSA_MAX_MODULUS_BITS: u32 = 16384;

bun_opaque::opaque_handle! {
    /// `struct dsa_st`. There is none without parameters.
    pub struct DSA;
}

bun_opaque::owned_handle! {
    /// It has a modulus and a public exponent once it leaves this module.
    pub OwnedRsa(RSA) => RSA_free;
}

type Taken = Option<NonNull<BIGNUM>>;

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
    fn RSA_set0_key(rsa: &RSA, n: Taken, e: Taken, d: Taken) -> c_int;
    fn RSA_set0_factors(rsa: &RSA, p: NonNull<BIGNUM>, q: NonNull<BIGNUM>) -> c_int;
    fn RSA_set0_crt_params(
        rsa: &RSA,
        dmp1: NonNull<BIGNUM>,
        dmq1: NonNull<BIGNUM>,
        iqmp: NonNull<BIGNUM>,
    ) -> c_int;
    safe fn DSA_get0_p(dsa: &DSA) -> &BIGNUM;
    safe fn DSA_get0_q(dsa: &DSA) -> &BIGNUM;
}

/// What only a private key has, by the names of RFC 7518.
pub struct RsaPrivateParts<T> {
    pub d: T,
    pub p: T,
    pub q: T,
    pub dp: T,
    pub dq: T,
    pub qi: T,
}

impl OwnedRsa {
    pub fn new_public(n: BigNum, e: BigNum) -> Option<Self> {
        let rsa = RSA_new()?;
        // SAFETY: nothing else has the key, which takes them over.
        let ok = BigNum::give([n, e], |[n, e]| unsafe {
            RSA_set0_key(&rsa, Some(n), Some(e), None)
        });
        ok.then_some(rsa)
    }

    /// `None` unless `n` is the product of `p` and `q`, which is what the operations rely on.
    pub fn new_private(n: BigNum, e: BigNum, parts: RsaPrivateParts<BigNum>) -> Option<Self> {
        let RsaPrivateParts {
            d,
            p,
            q,
            dp,
            dq,
            qi,
        } = parts;
        let bits = n.num_bits();
        if bits > OPENSSL_RSA_MAX_MODULUS_BITS
            || p.num_bits().max(q.num_bits()) > bits
            || p.mul(&q)?.compare(&n).is_ne()
        {
            return None;
        }
        let rsa = Self::new_public(n, e)?;
        // SAFETY: as in `new_public`.
        let ok = unsafe {
            BigNum::give([d], |[d]| RSA_set0_key(&rsa, None, None, Some(d)))
                && BigNum::give([p, q], |[p, q]| RSA_set0_factors(&rsa, p, q))
                && BigNum::give([dp, dq, qi], |[dp, dq, qi]| {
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

    pub fn check(&self) -> bool {
        RSA_check_key(self) == 1
    }

    pub fn n(&self) -> &BIGNUM {
        RSA_get0_n(self)
    }

    pub fn e(&self) -> &BIGNUM {
        RSA_get0_e(self)
    }

    pub fn private_parts(&self) -> Option<RsaPrivateParts<&BIGNUM>> {
        Some(RsaPrivateParts {
            d: RSA_get0_d(self)?,
            p: RSA_get0_p(self)?,
            q: RSA_get0_q(self)?,
            dp: RSA_get0_dmp1(self)?,
            dq: RSA_get0_dmq1(self)?,
            qi: RSA_get0_iqmp(self)?,
        })
    }
}

impl DSA {
    pub fn p(&self) -> &BIGNUM {
        DSA_get0_p(self)
    }

    pub fn q(&self) -> &BIGNUM {
        DSA_get0_q(self)
    }
}
