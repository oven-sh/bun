//! Diffie-Hellman.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, ClearErrorOnReturn, DH, DH_CHECK_PUBKEY_TOO_LARGE, DH_CHECK_PUBKEY_TOO_SMALL, EVP_PKEY,
    OwnedBignum, Rfc3526Prime,
};
use bun_core::SensitiveBytes;

use crate::DhPublicKeyError;

pub const STANDARD_GENERATOR: u64 = 2;

const GROUPS: [(&[u8], Rfc3526Prime); 6] = [
    (b"modp5", Rfc3526Prime::Bits1536),
    (b"modp14", Rfc3526Prime::Bits2048),
    (b"modp15", Rfc3526Prime::Bits3072),
    (b"modp16", Rfc3526Prime::Bits4096),
    (b"modp17", Rfc3526Prime::Bits6144),
    (b"modp18", Rfc3526Prime::Bits8192),
];

pub fn find_group(name: &[u8]) -> Option<Rfc3526Prime> {
    let group = GROUPS.iter().find(|it| it.0.eq_ignore_ascii_case(name));
    group.map(|it| it.1)
}

fn is_known_group(dh: &DH) -> bool {
    dh.g().to_word() == Some(STANDARD_GENERATOR)
        && (GROUPS.iter().find(|it| it.1 as u32 == dh.p().num_bits()))
            .and_then(|it| OwnedBignum::rfc3526_prime(it.1))
            .is_some_and(|prime| prime.cmp(dh.p()).is_eq())
}

/// `DH_CHECK_*`
pub fn verify_error(dh: &DH) -> Option<c_int> {
    let _clear = ClearErrorOnReturn::new();
    // https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/deps/ncrypto/ncrypto.cc#L2619
    if is_known_group(dh) {
        return Some(0);
    }
    dh.check()
}

pub fn check_public_key(dh: &DH, key: &BIGNUM) -> Result<(), DhPublicKeyError> {
    let _clear = ClearErrorOnReturn::new();
    match dh.check_public_key(key) {
        Some(0) => Ok(()),
        Some(flags) if flags & DH_CHECK_PUBKEY_TOO_SMALL != 0 => Err(DhPublicKeyError::TooSmall),
        Some(flags) if flags & DH_CHECK_PUBKEY_TOO_LARGE != 0 => Err(DhPublicKeyError::TooLarge),
        Some(_) => Err(DhPublicKeyError::Invalid),
        None => Err(DhPublicKeyError::CheckFailed),
    }
}

/// For DH, EC and X25519 keys. Restores the leading zeros that `EVP_PKEY_derive` drops.
pub fn derive_shared_secret(
    private_key: &EVP_PKEY,
    public_key: &EVP_PKEY,
) -> Option<SensitiveBytes> {
    let (secret, len) = private_key.derive(public_key)?;
    let padding = len - secret.len();
    if padding == 0 {
        return Some(secret);
    }
    let mut padded = SensitiveBytes::try_zeroed(len).ok()?;
    padded.get_mut(padding..)?.copy_from_slice(&secret);
    Some(padded)
}
