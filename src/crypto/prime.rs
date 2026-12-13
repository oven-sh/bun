//! Prime numbers. The functions give up once `should_continue` returns `false`.

use core::cmp::Ordering;
use core::ffi::c_int;
use core::num::{NonZeroU16, NonZeroU32};

use bun_boringssl_sys::{
    BIGNUM, BN_R_BIGNUM_TOO_LONG, BN_R_BITS_TOO_SMALL, BN_prime_checks_for_generation,
    BN_prime_checks_for_validation, ERR_LIB_BN, OwnedBignum, PrimeKind, put_error,
};

const FOUR: NonZeroU16 = NonZeroU16::MIN.saturating_add(3);

/// About as many as BoringSSL tries.
fn small_odd_primes() -> Vec<NonZeroU16> {
    const LIMIT: u16 = 8192;
    const COUNT: usize = 1027;
    let mut primes = Vec::<NonZeroU16>::with_capacity(COUNT);
    for number in (3..LIMIT).step_by(2).filter_map(NonZeroU16::new) {
        let mut divisors = (primes.iter()).take_while(|it| it.get() * it.get() <= number.get());
        if divisors.all(|&it| number.get() % it != 0) {
            primes.push(number);
        }
    }
    primes
}

/// Zeroed, because they reveal the prime.
struct Residues(Vec<u16>);

impl Residues {
    fn new(number: &BIGNUM, primes: &[NonZeroU16]) -> Self {
        Self(primes.iter().map(|&it| number.rem_u16(it)).collect())
    }
}

impl Drop for Residues {
    fn drop(&mut self) {
        self.0.clear();
        bun_core::secure_zero_uninit(self.0.spare_capacity_mut());
    }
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
    /// So few that `step * stride` fits in 32 bits.
    const STEPS_PER_ROUND: u32 = 1 << 16;
    /// A factor `q` of `add` is at most `add`, so neither `q` nor `2 * q + 1` is more than two steps away.
    const COMMON_FACTOR_STEPS: u32 = 3;
    let is_safe = kind == PrimeKind::Safe;
    // Adding zero trims leading zero words, which BoringSSL would keep computing on.
    let zero = OwnedBignum::from_word(0)?;
    let (add, rem) = (&*add.add(&zero)?, &*rem.add(&zero)?);
    // A short candidate can be one of the small primes.
    let is_large = bits > 32;
    let primes = if is_large { small_odd_primes() } else { vec![] };
    let round_to_congruent = |number: OwnedBignum| number.sub(&*number.rem(add)?)?.add(rem);
    let advance =
        |first: &BIGNUM, steps: u32| add.mul(&*OwnedBignum::from_word(steps.into())?)?.add(first);

    let mut first = round_to_congruent(OwnedBignum::random(bits)?)?;
    let has_common_factor = has_common_factor(kind, add, rem)?;
    if has_common_factor {
        first = rem.try_clone()?;
    }
    let steps = if has_common_factor {
        COMMON_FACTOR_STEPS
    } else {
        STEPS_PER_ROUND
    };
    let mut allow_longer = has_common_factor;
    let strides = Residues::new(add, &primes);
    while should_continue() {
        let starts = Residues::new(&first, &primes);
        for step in 0..steps {
            // With a residue of 0 the prime divides the candidate, and with 1 it divides `(candidate - 1) / 2`.
            if (primes.iter().zip(&starts.0).zip(&strides.0)).any(|((&prime, &start), &stride)| {
                (u32::from(start) + step * u32::from(stride)) % NonZeroU32::from(prime)
                    <= u32::from(is_safe)
            }) {
                continue;
            }
            let candidate = advance(&first, step)?;
            match candidate.num_bits().cmp(&bits.cast_unsigned()) {
                Ordering::Less => continue,
                Ordering::Greater if !allow_longer => break,
                // A longer prime only if none has the requested length.
                Ordering::Equal | Ordering::Greater => {}
            }
            if is_safe && is_large && candidate.rem_u16(FOUR) != 3 {
                continue;
            }
            if !should_continue() {
                return None;
            }
            if candidate.is_prime(CHECKS, &mut should_continue)?
                && (!is_safe
                    || candidate
                        .rshift1()?
                        .is_prime(CHECKS, &mut should_continue)?)
            {
                return Some(candidate);
            }
        }
        if has_common_factor {
            return None;
        }
        first = advance(&first, steps)?;
        if !allow_longer && first.num_bits() > bits.cast_unsigned() {
            first = round_to_congruent(OwnedBignum::power_of_two(bits - 1)?)?;
            allow_longer = true;
        }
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
