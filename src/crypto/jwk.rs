//! Keys from the decoded members of a JSON Web Key (RFC 7517).

use core::ffi::c_int;

use bun_boringssl::pkey::{PKey, Raw, RsaPrivate};
use bun_boringssl_sys::{
    MarkPopErrorOnReturn, OwnedBignum, OwnedEcKey, OwnedEvpPkey, Secret, constant_time_eq,
};

use crate::key::{AsymmetricKeyType, KeyObjectData};

pub fn import_rsa(
    n: &[u8],
    e: &[u8],
    private: Option<&RsaPrivate<Secret>>,
) -> Option<KeyObjectData> {
    let _pop = MarkPopErrorOnReturn::new();
    let key = PKey::from_rsa_numbers(n, e, private)?;
    Some(match private {
        Some(_) => KeyObjectData::Private(key),
        None => KeyObjectData::Public(key),
    })
}

pub fn import_ec(nid: c_int, x: &[u8], y: &[u8], d: Option<&[u8]>) -> Option<KeyObjectData> {
    let _pop = MarkPopErrorOnReturn::new();
    let mut key = OwnedEcKey::from_curve_nid(nid)?;
    let (x, y) = (
        OwnedBignum::from_be_bytes(x)?,
        OwnedBignum::from_be_bytes(y)?,
    );
    if !key.set_public_key_affine_coordinates(&x, &y) {
        return None;
    }
    let Some(d) = d else {
        return OwnedEvpPkey::from_ec_key(key).map(|it| KeyObjectData::Public(it.into()));
    };
    if !key.set_private_key(&*OwnedBignum::from_be_bytes(d)?) || !key.check_key() {
        return None;
    }
    OwnedEvpPkey::from_ec_key(key).map(|it| KeyObjectData::Private(it.into()))
}

pub fn import_okp_or_akp(
    asymmetric_key_type: AsymmetricKeyType,
    public: &[u8],
    private: Option<&[u8]>,
) -> Option<KeyObjectData> {
    let _pop = MarkPopErrorOnReturn::new();
    let Some(private) = private else {
        return asymmetric_key_type
            .import_raw_public(public)
            .map(KeyObjectData::Public);
    };
    let key = asymmetric_key_type.import_raw_private_or_seed(private)?;
    constant_time_eq(&key.to_raw(Raw::Public)?, public).then_some(KeyObjectData::Private(key))
}
