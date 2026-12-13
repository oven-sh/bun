//! Prime numbers. The functions give up once `should_continue` returns `false`.

use core::ffi::c_int;

use bun_boringssl_sys::{
    BIGNUM, BN_R_BIGNUM_TOO_LONG, BN_R_BITS_TOO_SMALL, BN_prime_checks_for_generation,
    BN_prime_checks_for_validation, ERR_LIB_BN, OwnedBignum, PrimeKind, put_error,
};

struct SmallPrime {
    value: u64,
    /// `2^64 / value`, rounded up.
    reciprocal: u64,
}

impl SmallPrime {
    /// In constant time, which neither `BN_mod_word` nor `%` is. The quotient is exact, since `dividend * value < 2^64`.
    fn residue(&self, big_endian: &[[u8; 4]]) -> u64 {
        big_endian.iter().fold(0, |residue, &word| {
            let dividend = residue << 32 | u64::from(u32::from_be_bytes(word));
            let quotient = (u128::from(dividend) * u128::from(self.reciprocal)) >> 64;
            dividend - quotient as u64 * self.value
        })
    }
}

/// About as many as BoringSSL tries.
fn small_odd_primes() -> Vec<SmallPrime> {
    const LIMIT: u64 = 8192;
    const COUNT: usize = 1027;
    let mut primes = Vec::<SmallPrime>::with_capacity(COUNT);
    for value in (3..LIMIT).step_by(2) {
        let mut divisors = (primes.iter()).take_while(|it| it.value * it.value <= value);
        if divisors.all(|it| value % it.value != 0) {
            let reciprocal = u64::MAX / value + 1;
            primes.push(SmallPrime { value, reciprocal });
        }
    }
    primes
}

/// Whether `candidate`, or `(candidate - 1) / 2` for safe primes, is divisible by two or one of `primes`.
fn has_small_factor(kind: PrimeKind, candidate: &BIGNUM, primes: &[SmallPrime]) -> Option<bool> {
    let (low_bits, highest_bad_residue) = match kind {
        PrimeKind::Any => (0b1, 0),
        PrimeKind::Safe => (0b11, 1),
    };
    let bytes = candidate.to_be_bytes_padded(candidate.num_bytes().next_multiple_of(4))?;
    let words = bytes.as_chunks().0;
    Some(
        bytes.last()? & low_bits != low_bits
            || (primes.iter()).any(|it| it.residue(words) <= highest_bad_residue),
    )
}

/// Whether every `rem + k * add`, or every `(p - 1) / 2` for safe primes, has a common factor.
fn has_common_factor(kind: PrimeKind, add: &BIGNUM, rem: &BIGNUM) -> Option<bool> {
    if add.gcd(rem)?.to_word() != Some(1) {
        return Some(true);
    }
    let candidate_minus_one = rem.add(add)?.sub(&*OwnedBignum::from_word(1)?)?;
    Some(
        kind == PrimeKind::Safe && !matches!(add.gcd(&candidate_minus_one)?.to_word(), Some(1 | 2)),
    )
}

/// `BN_generate_prime_ex` hangs or returns the wrong residue if `add` is odd or shares a factor with `rem - 1`.
fn generate_congruent(
    bits: c_int,
    kind: PrimeKind,
    add: &BIGNUM,
    rem: &BIGNUM,
    mut should_continue: impl FnMut() -> bool,
) -> Option<OwnedBignum> {
    const CHECKS: c_int = BN_prime_checks_for_generation;
    /// A factor `q` of `add` is at most `add`, so neither `q` nor `2 * q + 1` is more than two steps away.
    const COMMON_FACTOR_STEPS: u64 = 3;
    /// Among `2^63` candidates there are primes.
    const ENOUGH_FREE_BITS: u32 = 64;
    // A short candidate can be one of the small primes.
    let primes = (bits > 32).then(small_odd_primes);
    let round_to_congruent = |number: OwnedBignum| number.sub(&*number.rem(add)?)?.add(rem);

    let mut candidate = round_to_congruent(OwnedBignum::random(bits)?)?;
    let has_common_factor = has_common_factor(kind, add, rem)?;
    if has_common_factor {
        candidate = rem.try_clone()?;
    }
    let steps = if has_common_factor {
        COMMON_FACTOR_STEPS
    } else {
        u64::MAX
    };
    // The tests take variable time on what they reject, so that must say nothing about the result.
    let draws_independently =
        !has_common_factor && add.num_bits() + ENOUGH_FREE_BITS <= bits.cast_unsigned();
    let mut allow_longer = has_common_factor;
    for _ in 0..steps {
        if !should_continue() {
            return None;
        }
        let length = candidate.num_bits().cmp(&bits.cast_unsigned());
        if (length.is_eq() || length.is_gt() && allow_longer)
            && !(primes.as_ref())
                .map_or(Some(false), |it| has_small_factor(kind, &candidate, it))?
            && candidate.is_prime(CHECKS, &mut should_continue)?
            && (kind == PrimeKind::Any
                || candidate
                    .rshift1()?
                    .is_prime(CHECKS, &mut should_continue)?)
        {
            return Some(candidate);
        }
        candidate = if draws_independently {
            round_to_congruent(OwnedBignum::random(bits)?)?
        } else if length.is_gt() && !allow_longer {
            // A longer prime only if none has the requested length.
            allow_longer = true;
            round_to_congruent(OwnedBignum::power_of_two(bits - 1)?)?
        } else {
            candidate.add(add)?
        };
    }
    None
}

pub fn generate(
    bits: c_int,
    kind: PrimeKind,
    add: Option<&BIGNUM>,
    rem: Option<&BIGNUM>,
    should_continue: impl FnMut() -> bool,
) -> Option<OwnedBignum> {
    /// `BN_MONTGOMERY_MAX_WORDS`, beyond which BoringSSL cannot test a candidate.
    const MAX_BITS: c_int = 16384;
    if bits > MAX_BITS {
        put_error(ERR_LIB_BN, BN_R_BIGNUM_TOO_LONG);
        return None;
    }
    // https://github.com/nodejs/node/blob/v26.12.1/deps/openssl/openssl/crypto/bn/bn_prime.c#L137-L145
    let has_enough_bits = match (kind, add) {
        (PrimeKind::Any, _) => bits >= 2,
        (PrimeKind::Safe, Some(_)) => bits >= 3,
        // BoringSSL sets the two highest bits, which 11 and 23 do not have, and would search forever.
        (PrimeKind::Safe, None) => bits == 3 || bits >= 6,
    };
    if !has_enough_bits {
        put_error(ERR_LIB_BN, BN_R_BITS_TOO_SMALL);
        return None;
    }
    match (add, rem) {
        (None, _) => OwnedBignum::generate_prime(bits, kind, should_continue),
        (Some(add), Some(rem)) => generate_congruent(bits, kind, add, rem, should_continue),
        (Some(add), None) => {
            let rem = OwnedBignum::from_word(match kind {
                PrimeKind::Any => 1,
                PrimeKind::Safe => 3,
            })?;
            generate_congruent(bits, kind, add, &rem, should_continue)
        }
    }
}

/// At least `BN_prime_checks_for_validation` rounds: the candidate may be adversarial.
pub fn check(
    candidate: &BIGNUM,
    checks: c_int,
    should_continue: impl FnMut() -> bool,
) -> Option<bool> {
    candidate.is_prime(checks.max(BN_prime_checks_for_validation), should_continue)
}
