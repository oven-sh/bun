//! NIST elliptic curves.

use core::ffi::{c_char, c_int, c_long, c_uint, c_void};
use core::ptr::{null, null_mut};

use bun_core::{CStrRef, RacyBytes};

use crate::asn1::unless_undef;
use crate::bio::write_to_new_bio;
use crate::pem::write_private_key;
use crate::{
    BIGNUM, BIO, BioBytes, EVP_CIPHER, KeyEncryption, OpensslBytes, OwnedBignum, Secret, output,
    pem_password_cb, transfer_ownership,
};

bun_opaque::opaque_handle! {
    /// `struct ec_group_st`
    pub struct EC_GROUP;
    /// `struct ec_point_st`
    pub struct EC_POINT;
    /// `struct ec_key_st`. Always has a group.
    pub struct EC_KEY;
    /// `struct ecdsa_sig_st`
    pub struct ECDSA_SIG;
}

bun_opaque::owned_handle! {
    pub OwnedEcPoint(EC_POINT) => EC_POINT_free;
    pub OwnedEcKey(EC_KEY) => EC_KEY_free;
    pub OwnedEcdsaSig(ECDSA_SIG) => ECDSA_SIG_free;
}

/// `point_conversion_form_t`
#[repr(C)]
#[derive(Clone, Copy)]
pub enum PointConversionForm {
    Compressed = 2,
    Uncompressed = 4,
    Hybrid = 6,
}

/// `OPENSSL_EC_*_CURVE`
#[repr(C)]
#[derive(Clone, Copy)]
pub enum EcParamEncoding {
    Explicit = 0,
    Named = 1,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct EC_builtin_curve {
    nid: c_int,
    comment: *const c_char,
}

bun_opaque::assert_ffi_layout!(EC_builtin_curve, 16, 8; nid @ 0);

unsafe extern "C" {
    /// Named groups are static.
    safe fn EC_GROUP_new_by_curve_name(nid: c_int) -> Option<&'static EC_GROUP>;
    safe fn EC_GROUP_get_curve_name(group: &EC_GROUP) -> c_int;
    safe fn EC_GROUP_get_degree(group: &EC_GROUP) -> c_uint;
    safe fn EC_GROUP_get0_order(group: &EC_GROUP) -> &BIGNUM;
    pub safe fn EC_curve_nid2nist(nid: c_int) -> Option<CStrRef<'static>>;
    safe fn EC_curve_nist2nid(name: CStrRef<'_>) -> c_int;
    fn EC_get_builtin_curves(out_curves: *mut EC_builtin_curve, max_num_curves: usize) -> usize;

    safe fn EC_POINT_new(group: &EC_GROUP) -> Option<OwnedEcPoint>;
    fn EC_POINT_free(point: *mut EC_POINT);
    fn EC_POINT_oct2point(
        group: &EC_GROUP,
        point: &EC_POINT,
        buf: *const u8,
        len: usize,
        ctx: *mut c_void,
    ) -> c_int;
    fn EC_POINT_point2oct(
        group: &EC_GROUP,
        point: &EC_POINT,
        form: PointConversionForm,
        buf: *mut u8,
        max_out: usize,
        ctx: *mut c_void,
    ) -> usize;
    fn EC_POINT_mul(
        group: &EC_GROUP,
        r: &EC_POINT,
        n: &BIGNUM,
        q: Option<&EC_POINT>,
        m: Option<&BIGNUM>,
        ctx: *mut c_void,
    ) -> c_int;

    safe fn EC_KEY_new_by_curve_name(nid: c_int) -> Option<OwnedEcKey>;
    fn EC_KEY_free(key: *mut EC_KEY);
    fn EC_KEY_generate_key(key: &EC_KEY) -> c_int;
    safe fn EC_KEY_check_key(key: &EC_KEY) -> c_int;
    safe fn EC_KEY_get0_group(key: &EC_KEY) -> &EC_GROUP;
    safe fn EC_KEY_get0_private_key(key: &EC_KEY) -> Option<&BIGNUM>;
    safe fn EC_KEY_get0_public_key(key: &EC_KEY) -> Option<&EC_POINT>;
    fn EC_KEY_set_private_key(key: &EC_KEY, private: &BIGNUM) -> c_int;
    fn EC_KEY_set_public_key(key: &EC_KEY, public: &EC_POINT) -> c_int;
    fn EC_KEY_set_public_key_affine_coordinates(key: &EC_KEY, x: &BIGNUM, y: &BIGNUM) -> c_int;
    fn ECDH_compute_key(
        out: *mut c_void,
        outlen: usize,
        pub_key: &EC_POINT,
        priv_key: &EC_KEY,
        kdf: *const c_void,
    ) -> c_int;

    safe fn ECDSA_SIG_new() -> Option<OwnedEcdsaSig>;
    fn ECDSA_SIG_free(sig: *mut ECDSA_SIG);
    safe fn ECDSA_SIG_get0_r(sig: &ECDSA_SIG) -> &BIGNUM;
    safe fn ECDSA_SIG_get0_s(sig: &ECDSA_SIG) -> &BIGNUM;
    fn ECDSA_SIG_set0(sig: &ECDSA_SIG, r: &BIGNUM, s: &BIGNUM) -> c_int;
    fn d2i_ECDSA_SIG(
        out: *mut *mut ECDSA_SIG,
        inp: &mut *const u8,
        len: c_long,
    ) -> Option<OwnedEcdsaSig>;
    fn ECDSA_SIG_to_bytes(out: &mut *mut u8, out_len: &mut usize, sig: &ECDSA_SIG) -> c_int;
    safe fn i2d_ECPrivateKey_bio(bio: &BIO, eckey: &EC_KEY) -> c_int;
    fn PEM_write_bio_ECPrivateKey(
        bio: &BIO,
        key: &EC_KEY,
        enc: Option<&'static EVP_CIPHER>,
        pass: *const u8,
        pass_len: c_int,
        cb: Option<pem_password_cb>,
        userdata: *mut c_void,
    ) -> c_int;
}

pub fn builtin_curve_nids() -> impl Iterator<Item = c_int> {
    // SAFETY: it writes as many as it is told at most.
    let count = unsafe { EC_get_builtin_curves(null_mut(), 0) };
    let empty = EC_builtin_curve {
        nid: 0,
        comment: null(),
    };
    let mut curves = vec![empty; count];
    // SAFETY: as above.
    unsafe { EC_get_builtin_curves(curves.as_mut_ptr(), count) };
    curves.into_iter().map(|curve| curve.nid)
}

pub fn nist2nid(name: CStrRef<'_>) -> Option<c_int> {
    unless_undef(EC_curve_nist2nid(name))
}

impl EC_GROUP {
    pub fn from_curve_nid(nid: c_int) -> Option<&'static Self> {
        EC_GROUP_new_by_curve_name(nid)
    }

    pub fn curve_nid(&self) -> c_int {
        EC_GROUP_get_curve_name(self)
    }

    pub fn field_bytes(&self) -> usize {
        EC_GROUP_get_degree(self).div_ceil(8) as usize
    }

    pub fn order(&self) -> &BIGNUM {
        EC_GROUP_get0_order(self)
    }

    pub fn decode_point(&self, bytes: RacyBytes<'_>) -> Option<OwnedEcPoint> {
        // SAFETY: nothing else has the point. BoringSSL reads `bytes.len()` bytes at most.
        EC_POINT_new(self).filter(|point| unsafe {
            EC_POINT_oct2point(self, point, bytes.as_ptr(), bytes.len(), null_mut()) == 1
        })
    }

    pub fn encode_point(&self, point: &EC_POINT, form: PointConversionForm) -> Option<Vec<u8>> {
        // SAFETY: given null, it reports the length it needs. Otherwise it writes at most `len` bytes.
        let encoded = unsafe {
            output::query_len_and_fill(|out, len| {
                *len = EC_POINT_point2oct(self, point, form, out, *len, null_mut());
                (*len != 0).into()
            })
        };
        encoded.map(Secret::into_vec_without_zeroing)
    }

    pub fn mul_generator(&self, n: &BIGNUM) -> Option<OwnedEcPoint> {
        // SAFETY: nothing else has the point.
        EC_POINT_new(self)
            .filter(|point| unsafe { EC_POINT_mul(self, point, n, None, None, null_mut()) == 1 })
    }
}

impl OwnedEcKey {
    pub fn from_curve_nid(nid: c_int) -> Option<Self> {
        EC_KEY_new_by_curve_name(nid)
    }

    pub fn generate_key(&mut self) -> bool {
        // SAFETY: nothing borrows what it replaces.
        unsafe { EC_KEY_generate_key(self) == 1 }
    }

    pub fn set_public_key(&mut self, point: &EC_POINT) -> bool {
        // SAFETY: nothing borrows what it replaces, and it copies the point.
        unsafe { EC_KEY_set_public_key(self, point) == 1 }
    }

    pub fn set_public_key_affine_coordinates(&mut self, x: &BIGNUM, y: &BIGNUM) -> bool {
        // SAFETY: nothing borrows what it replaces, and it copies the numbers.
        unsafe { EC_KEY_set_public_key_affine_coordinates(self, x, y) == 1 }
    }

    pub fn set_private_key(&mut self, scalar: &BIGNUM) -> bool {
        // SAFETY: nothing borrows what it replaces, and it copies the number.
        unsafe { EC_KEY_set_private_key(self, scalar) == 1 }
    }
}

impl EC_KEY {
    pub fn group(&self) -> &EC_GROUP {
        EC_KEY_get0_group(self)
    }

    pub fn public_key(&self) -> Option<&EC_POINT> {
        EC_KEY_get0_public_key(self)
    }

    pub fn private_key(&self) -> Option<&BIGNUM> {
        EC_KEY_get0_private_key(self)
    }

    pub fn check_key(&self) -> bool {
        EC_KEY_check_key(self) == 1
    }

    /// ECDH
    pub fn compute_key(&self, peer: &EC_POINT) -> Option<Secret> {
        // SAFETY: it writes at most `capacity` bytes.
        unsafe {
            output::alloc_and_fill(self.group().field_bytes(), |out, capacity| {
                let written = ECDH_compute_key(out.cast(), capacity, peer, self, null());
                usize::try_from(written).ok().filter(|&len| len == capacity)
            })
        }
    }

    pub fn to_sec1_der(&self) -> Option<BioBytes> {
        write_to_new_bio(self, i2d_ECPrivateKey_bio)
    }

    pub fn to_sec1_pem(&self, encryption: Option<&KeyEncryption>) -> Option<BioBytes> {
        // SAFETY: it takes its arguments like `PEM_write_bio_PrivateKey`.
        unsafe { write_private_key(self, encryption, PEM_write_bio_ECPrivateKey) }
    }
}

impl OwnedEcdsaSig {
    pub fn new(r: OwnedBignum, s: OwnedBignum) -> Option<Self> {
        let sig = ECDSA_SIG_new()?;
        // SAFETY: nothing else has the signature, which takes them over.
        let ok = transfer_ownership([r, s], |[r, s]| unsafe { ECDSA_SIG_set0(&sig, r, s) });
        ok.then_some(sig)
    }

    pub fn from_der(der: &[u8]) -> Option<Self> {
        let len = c_long::try_from(der.len()).ok()?;
        // SAFETY: BoringSSL reads `len` bytes at most.
        unsafe { d2i_ECDSA_SIG(null_mut(), &mut der.as_ptr(), len) }
    }
}

impl ECDSA_SIG {
    pub fn r(&self) -> &BIGNUM {
        ECDSA_SIG_get0_r(self)
    }

    pub fn s(&self) -> &BIGNUM {
        ECDSA_SIG_get0_s(self)
    }

    pub fn to_der(&self) -> Option<OpensslBytes> {
        let (mut der, mut len) = (null_mut(), 0);
        // SAFETY: it allocates `len` bytes, or leaves `der` as it is.
        unsafe {
            ECDSA_SIG_to_bytes(&mut der, &mut len, self);
            OpensslBytes::from_raw(der, len)
        }
    }
}
