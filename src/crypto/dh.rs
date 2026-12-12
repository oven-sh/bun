//! Diffie-Hellman.

use core::ffi::c_int;

use bun_boringssl_sys::*;
use bun_core::SensitiveBytes;

pub const STANDARD_GENERATOR: u64 = 2;

const GROUPS: [(&[u8], u32, Rfc3526Prime); 6] = [
    (b"modp5", 1536, Rfc3526Prime::Bits1536),
    (b"modp14", 2048, Rfc3526Prime::Bits2048),
    (b"modp15", 3072, Rfc3526Prime::Bits3072),
    (b"modp16", 4096, Rfc3526Prime::Bits4096),
    (b"modp17", 6144, Rfc3526Prime::Bits6144),
    (b"modp18", 8192, Rfc3526Prime::Bits8192),
];

pub fn find_group(name: &[u8]) -> Option<Rfc3526Prime> {
    let group = GROUPS.iter().find(|it| it.0.eq_ignore_ascii_case(name));
    group.map(|it| it.2)
}

fn is_group(dh: &DH) -> bool {
    dh.g().word() == Some(STANDARD_GENERATOR)
        && (GROUPS.iter().find(|it| it.1 == dh.p().num_bits()))
            .and_then(|it| BigNum::rfc3526_prime(it.2))
            .is_some_and(|prime| prime.compare(dh.p()).is_eq())
}

/// `DH_CHECK_*`
pub fn verify_error(dh: &DH) -> Option<c_int> {
    let _clear = ClearErrorOnReturn::enter();
    match is_group(dh) {
        true => Some(0),
        false => dh.check(),
    }
}

pub enum PublicKeyError {
    TooSmall,
    TooLarge,
    Invalid,
    CheckFailed,
}

pub fn check_public_key(dh: &DH, key: &BIGNUM) -> Result<(), PublicKeyError> {
    let _clear = ClearErrorOnReturn::enter();
    match dh.check_public_key(key) {
        Some(0) => Ok(()),
        Some(flags) if flags & DH_CHECK_PUBKEY_TOO_SMALL != 0 => Err(PublicKeyError::TooSmall),
        Some(flags) if flags & DH_CHECK_PUBKEY_TOO_LARGE != 0 => Err(PublicKeyError::TooLarge),
        Some(_) => Err(PublicKeyError::Invalid),
        None => Err(PublicKeyError::CheckFailed),
    }
}

/// For keys of any type that can.
pub fn agree(ours: &EVP_PKEY, theirs: &EVP_PKEY) -> Option<SensitiveBytes> {
    let (secret, size) = ours.derive(theirs)?;
    let padding = size - secret.len();
    if padding == 0 {
        return Some(secret);
    }
    let mut padded = SensitiveBytes::from(bun_core::vec::try_zeroed(size).ok()?);
    padded[padding..].copy_from_slice(&secret);
    Some(padded)
}
