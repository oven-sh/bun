//! Elliptic curves.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, EC_GROUP, EVP_PKEY, NID_X9_62_prime256v1, NID_secp384r1, NID_secp521r1, OBJ_nid2sn,
    OwnedBignum, OwnedEcKey, OwnedEvpPkey, nist2nid, sn2nid,
};
use bun_core::EncodedSlice;
use strum::VariantArray as _;

/// The curves of the Web Crypto API.
#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, strum::VariantArray)]
pub enum NamedCurve {
    #[strum(serialize = "P-256")]
    P256,
    #[strum(serialize = "P-384")]
    P384,
    #[strum(serialize = "P-521")]
    P521,
}

impl NamedCurve {
    pub fn from_name(name: EncodedSlice<'_>) -> Option<Self> {
        (Self::VARIANTS.iter().copied()).find(|it| name.eq_ascii(it.name().as_bytes()))
    }

    pub(crate) fn from_group(group: &EC_GROUP) -> Option<Self> {
        let nid = group.curve_nid();
        (Self::VARIANTS.iter().copied()).find(|it| it.nid() == nid)
    }

    pub(crate) fn from_pkey(key: &EVP_PKEY) -> Option<Self> {
        Self::from_group(key.ec_key()?.group())
    }

    pub fn name(self) -> &'static str {
        self.into()
    }

    pub(crate) fn nid(self) -> c_int {
        match self {
            Self::P256 => NID_X9_62_prime256v1,
            Self::P384 => NID_secp384r1,
            Self::P521 => NID_secp521r1,
        }
    }

    /// `alg` of a JWK for ECDSA.
    pub(crate) fn jwk_alg(self) -> &'static str {
        match self {
            Self::P256 => "ES256",
            Self::P384 => "ES384",
            Self::P521 => "ES512",
        }
    }
}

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

pub fn import_raw_public(nid: c_int, point: &[u8]) -> Option<OwnedEvpPkey> {
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    let point = key.group().decode_point(point.into())?;
    if !key.set_public_key(&point) {
        return None;
    }
    OwnedEvpPkey::from_ec_key(key)
}

/// `None` unless `scalar` is as long as the order of the curve.
pub fn import_raw_private(nid: c_int, scalar: &[u8]) -> Option<OwnedEvpPkey> {
    if EC_GROUP::from_curve_nid(nid)?.order().num_bytes() != scalar.len() {
        return None;
    }
    let scalar = OwnedBignum::from_be_bytes(scalar)?;
    OwnedEvpPkey::from_ec_key(key_pair_from_scalar(nid, &scalar)?)
}

pub fn key_pair_from_scalar(nid: c_int, scalar: &BIGNUM) -> Option<OwnedEcKey> {
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    if !key.set_private_key(scalar) {
        return None;
    }
    let point = key.group().mul_generator(scalar)?;
    key.set_public_key(&point).then_some(key)
}
