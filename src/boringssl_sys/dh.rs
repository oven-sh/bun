//! Diffie-Hellman over a prime field.

use core::ffi::{c_int, c_void};
use core::ptr::{NonNull, null_mut};

use bun_core::SensitiveBytes;

use crate::{BIGNUM, OwnedBignum, output};

pub const DH_CHECK_PUBKEY_TOO_SMALL: c_int = 0x1;
pub const DH_CHECK_PUBKEY_TOO_LARGE: c_int = 0x2;

bun_opaque::opaque_handle! {
    /// `struct dh_st`
    pub struct DH;
}

bun_opaque::owned_handle! {
    /// It has a prime and a generator once it leaves this crate.
    pub OwnedDh(DH) => DH_free;
}

unsafe extern "C" {
    safe fn DH_new() -> Option<OwnedDh>;
    fn DH_free(dh: *mut DH);
    fn DH_set0_pqg(
        dh: &DH,
        p: Option<NonNull<BIGNUM>>,
        q: Option<NonNull<BIGNUM>>,
        g: Option<NonNull<BIGNUM>>,
    ) -> c_int;
    fn DH_set0_key(
        dh: &DH,
        pub_key: Option<NonNull<BIGNUM>>,
        priv_key: Option<NonNull<BIGNUM>>,
    ) -> c_int;
    safe fn DH_get0_p(dh: &DH) -> &BIGNUM;
    safe fn DH_get0_g(dh: &DH) -> &BIGNUM;
    safe fn DH_get0_pub_key(dh: &DH) -> Option<&BIGNUM>;
    safe fn DH_get0_priv_key(dh: &DH) -> Option<&BIGNUM>;
    fn DH_generate_parameters_ex(
        dh: &DH,
        prime_bits: c_int,
        generator: c_int,
        cb: *mut c_void,
    ) -> c_int;
    fn DH_generate_key(dh: &DH) -> c_int;
    safe fn DH_check(dh: &DH, out_flags: &mut c_int) -> c_int;
    safe fn DH_check_pub_key(dh: &DH, pub_key: &BIGNUM, out_flags: &mut c_int) -> c_int;
    fn DH_compute_key_padded(out: *mut u8, peers_key: &BIGNUM, dh: &DH) -> c_int;
}

impl OwnedDh {
    pub fn new(p: OwnedBignum, g: OwnedBignum) -> Option<Self> {
        let dh = DH_new()?;
        // SAFETY: nothing else has `dh`, which takes them over.
        let ok = OwnedBignum::transfer_ownership([p, g], |[p, g]| unsafe {
            DH_set0_pqg(&dh, Some(p), None, Some(g))
        });
        ok.then_some(dh)
    }

    pub fn generate_parameters(prime_bits: c_int, generator: c_int) -> Option<Self> {
        // SAFETY: nothing else has `dh`.
        DH_new().filter(|dh| unsafe {
            DH_generate_parameters_ex(dh, prime_bits, generator, null_mut()) == 1
        })
    }

    /// Keeps the private key if there is one.
    pub fn generate_key(&mut self) -> bool {
        // SAFETY: nothing borrows the key that it replaces.
        unsafe { DH_generate_key(self) == 1 }
    }

    pub fn set_public_key(&mut self, key: OwnedBignum) -> bool {
        // SAFETY: nothing borrows the key that it replaces, and it takes this one over.
        OwnedBignum::transfer_ownership([key], |[key]| unsafe {
            DH_set0_key(self, Some(key), None)
        })
    }

    pub fn set_private_key(&mut self, key: OwnedBignum) -> bool {
        // SAFETY: as in `set_public_key`.
        OwnedBignum::transfer_ownership([key], |[key]| unsafe {
            DH_set0_key(self, None, Some(key))
        })
    }
}

impl DH {
    pub fn p(&self) -> &BIGNUM {
        DH_get0_p(self)
    }

    pub fn g(&self) -> &BIGNUM {
        DH_get0_g(self)
    }

    pub fn public_key(&self) -> Option<&BIGNUM> {
        DH_get0_pub_key(self)
    }

    pub fn private_key(&self) -> Option<&BIGNUM> {
        DH_get0_priv_key(self)
    }

    /// `DH_CHECK_*` flags.
    pub fn check(&self) -> Option<c_int> {
        let mut flags = 0;
        (DH_check(self, &mut flags) == 1).then_some(flags)
    }

    /// `DH_CHECK_PUBKEY_*` flags.
    pub fn check_public_key(&self, key: &BIGNUM) -> Option<c_int> {
        let mut flags = 0;
        (DH_check_pub_key(self, key, &mut flags) == 1).then_some(flags)
    }

    /// As long as the prime.
    pub fn compute_key(&self, peer: &BIGNUM) -> Option<SensitiveBytes> {
        // SAFETY: it writes as many bytes as the prime has.
        unsafe {
            output::collect(self.p().num_bytes(), |out, _| {
                DH_compute_key_padded(out, peer, self).try_into().ok()
            })
        }
    }
}
