//! Elliptic curves.

use core::ffi::c_int;

use bun_boringssl_sys::*;

/// It may be the NID of something that is not a curve.
pub fn nid_by_name(name: &[u8]) -> Option<c_int> {
    crate::look_up(name, |name| match EC_curve_nist2nid(name) {
        0 => Some(OBJ_sn2nid(name)).filter(|&nid| nid != 0),
        nid => Some(nid),
    })
}

/// As [`nid_by_name`], without the names that NIST has given.
pub fn nid_by_short_name(name: &[u8]) -> Option<c_int> {
    crate::look_up(name, |name| Some(OBJ_sn2nid(name)).filter(|&nid| nid != 0))
}

pub fn short_name(group: &EC_GROUP) -> Option<&'static [u8]> {
    OBJ_nid2sn(group.curve_name()).map(|name| name.to_cstr().to_bytes())
}

/// Whether it is in `[1, n - 1]`.
pub fn is_valid_private_key(group: &EC_GROUP, scalar: &BIGNUM) -> bool {
    !scalar.is_zero() && scalar.compare(group.order()).is_lt()
}

pub fn public_key(nid: c_int, point: &[u8]) -> Option<OwnedEcKey> {
    let mut key = OwnedEcKey::by_curve_name(nid)?;
    let point = key.group().decode_point(point)?;
    key.set_public_key(&point).then_some(key)
}

/// With the public key that goes with it.
pub fn private_key(nid: c_int, scalar: &BIGNUM) -> Option<OwnedEcKey> {
    let mut key = OwnedEcKey::by_curve_name(nid)?;
    if !key.set_private_key(scalar) {
        return None;
    }
    let point = key.group().multiply_generator(scalar)?;
    key.set_public_key(&point).then_some(key)
}
