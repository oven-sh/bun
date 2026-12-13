//! Elliptic curves.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, EC_GROUP, NID_X9_62_prime256v1, NID_secp384r1, NID_secp521r1, OBJ_nid2sn, OwnedBignum,
    OwnedEcKey, OwnedEvpPkey, nid_by_nist_name,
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
    fn find(predicate: impl Fn(Self) -> bool) -> Option<Self> {
        Self::VARIANTS.iter().copied().find(|&it| predicate(it))
    }

    pub fn from_name(name: EncodedSlice<'_>) -> Option<Self> {
        Self::find(|it| name.eq_ascii(it.name().as_bytes()))
    }

    pub(crate) fn from_group(group: &EC_GROUP) -> Option<Self> {
        let nid = group.curve_nid();
        Self::find(|it| it.nid() == nid)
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

    pub(crate) fn oid(self) -> &'static [u8] {
        match self {
            Self::P256 => b"\x2a\x86\x48\xce\x3d\x03\x01\x07",
            Self::P384 => b"\x2b\x81\x04\x00\x22",
            Self::P521 => b"\x2b\x81\x04\x00\x23",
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
pub fn nid_by_name(name: &[u8]) -> Option<c_int> {
    crate::with_cstr(name, |name| {
        nid_by_nist_name(name).or_else(|| bun_boringssl_sys::nid_by_short_name(name))
    })
}

/// As [`nid_by_name`], without the names that NIST has given.
pub fn nid_by_short_name(name: &[u8]) -> Option<c_int> {
    crate::with_cstr(name, bun_boringssl_sys::nid_by_short_name)
}

pub fn short_name(group: &EC_GROUP) -> Option<&'static [u8]> {
    OBJ_nid2sn(group.curve_nid()).map(|name| name.to_cstr().to_bytes())
}

/// Whether it is in `[1, n - 1]`.
pub fn is_valid_private_key(group: &EC_GROUP, scalar: &BIGNUM) -> bool {
    !scalar.is_zero() && scalar.compare(group.order()).is_lt()
}

pub fn import_raw_public(nid: c_int, point: &[u8]) -> Option<OwnedEvpPkey> {
    let mut key = OwnedEcKey::new_by_curve_name(nid)?;
    let point = key.group().decode_point(point.into())?;
    if !key.set_public_key(&point) {
        return None;
    }
    OwnedEvpPkey::from_ec_key(key)
}

/// `None` unless `scalar` is as long as the order of the curve.
pub fn import_raw_private(nid: c_int, scalar: &[u8]) -> Option<OwnedEvpPkey> {
    if EC_GROUP::by_curve_name(nid)?.order().num_bytes() != scalar.len() {
        return None;
    }
    let scalar = OwnedBignum::from_be_bytes(scalar.into())?;
    OwnedEvpPkey::from_ec_key(key_from_scalar(nid, &scalar)?)
}

/// With the public key that goes with it.
pub fn key_from_scalar(nid: c_int, scalar: &BIGNUM) -> Option<OwnedEcKey> {
    let mut key = OwnedEcKey::new_by_curve_name(nid)?;
    if !key.set_private_key(scalar) {
        return None;
    }
    let point = key.group().multiply_generator(scalar)?;
    key.set_public_key(&point).then_some(key)
}
