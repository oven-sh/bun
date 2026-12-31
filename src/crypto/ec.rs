//! Elliptic curves.

use core::ffi::c_int;

use bun_boringssl::pkey::PKey;
use bun_boringssl_sys::{
    BIGNUM, EC_GROUP, OBJ_nid2sn, OwnedBignum, OwnedEcKey, OwnedEvpPkey, nist2nid, sn2nid,
};

/// It may be the NID of something that is not a curve.
pub fn curve_nid_from_name(name: &[u8]) -> Option<c_int> {
    crate::with_cstr(name, |name| nist2nid(name).or_else(|| sn2nid(name)))
}

/// As [`curve_nid_from_name`], without NIST names.
pub fn curve_nid_from_short_name(name: &[u8]) -> Option<c_int> {
    crate::with_cstr(name, sn2nid)
}

pub fn curve_short_name(group: &EC_GROUP) -> Option<&'static [u8]> {
    OBJ_nid2sn(group.curve_nid()).map(|name| name.to_cstr().to_bytes())
}

/// Whether it is in `[1, n - 1]`.
pub fn is_key_valid_for_curve(group: &EC_GROUP, scalar: &BIGNUM) -> bool {
    !scalar.is_zero() && scalar.cmp(group.order()).is_lt()
}

pub fn import_raw_public(nid: c_int, point: &[u8]) -> Option<PKey> {
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    let point = key.group().decode_point(point.into())?;
    if !key.set_public_key(&point) {
        return None;
    }
    OwnedEvpPkey::from_ec_key(key).map(PKey::from)
}

/// `None` unless `scalar` is as long as the order of the curve.
pub fn import_raw_private(nid: c_int, scalar: &[u8]) -> Option<PKey> {
    if EC_GROUP::from_curve_nid(nid)?.order().num_bytes() != scalar.len() {
        return None;
    }
    let scalar = OwnedBignum::from_be_bytes(scalar)?;
    OwnedEvpPkey::from_ec_key(key_pair_from_scalar(nid, &scalar)?).map(PKey::from)
}

pub fn key_pair_from_scalar(nid: c_int, scalar: &BIGNUM) -> Option<OwnedEcKey> {
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    if !key.set_private_key(scalar) {
        return None;
    }
    let point = key.group().mul_generator(scalar)?;
    key.set_public_key(&point).then_some(key)
}
