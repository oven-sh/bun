//! Prime numbers. The functions give up once `should_continue` returns `false`.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, BN_R_BITS_TOO_SMALL, BN_prime_checks_for_validation, ERR_LIB_BN, OwnedBignum,
    PrimeKind, put_error,
};

pub fn generate(
    bits: c_int,
    kind: PrimeKind,
    add: Option<&BIGNUM>,
    rem: Option<&BIGNUM>,
    should_continue: impl FnMut() -> bool,
) -> Option<OwnedBignum> {
    // The only safe primes of 4 and 5 bits, 11 and 23, lack the second-highest bit. BoringSSL sets it, and would search forever.
    if kind == PrimeKind::Safe && add.is_none() && bits < 6 && bits != 3 {
        put_error(ERR_LIB_BN, BN_R_BITS_TOO_SMALL);
        return None;
    }
    OwnedBignum::generate_prime(bits, kind, add, rem, should_continue)
}

/// At least `BN_prime_checks_for_validation` rounds: the candidate may be adversarial.
pub fn is_prime(
    candidate: &BIGNUM,
    checks: c_int,
    should_continue: impl FnMut() -> bool,
) -> Option<bool> {
    candidate.is_prime(checks.max(BN_prime_checks_for_validation), should_continue)
}
