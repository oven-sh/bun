//! Prime numbers. The functions give up once `go_on` returns `false`.

use core::cmp::Ordering;
use core::ffi::c_int;
use core::num::{NonZeroU16, NonZeroU32};

use bun_boringssl_sys::*;

const FOUR: NonZeroU16 = NonZeroU16::new(4).unwrap();

fn small_odd_primes() -> Vec<NonZeroU16> {
    let mut primes = Vec::<NonZeroU16>::with_capacity(1027);
    for number in (3..8192).step_by(2).filter_map(NonZeroU16::new) {
        let mut divisors = (primes.iter()).take_while(|it| it.get() * it.get() <= number.get());
        if divisors.all(|&it| number.get() % it != 0) {
            primes.push(number);
        }
    }
    primes
}

/// They tell the number that leaves them.
struct Residues(Vec<u16>);

impl Residues {
    fn of(number: &BIGNUM, primes: &[NonZeroU16]) -> Self {
        Self(primes.iter().map(|&it| number.rem_word(it)).collect())
    }
}

impl Drop for Residues {
    fn drop(&mut self) {
        self.0.clear();
        bun_core::secure_zero_uninit(self.0.spare_capacity_mut());
    }
}

/// If so, only the factor itself can be prime.
fn all_share_a_factor(safe: bool, add: &BIGNUM, rem: &BIGNUM) -> Option<bool> {
    if add.gcd(rem)?.word() != Some(1) {
        return Some(true);
    }
    let twice_the_half = rem.add(add)?.sub(&*BigNum::from_word(1)?)?;
    Some(safe && !matches!(add.gcd(&twice_the_half)?.word(), Some(1 | 2)))
}

/// BoringSSL's search does not end, or ends elsewhere, for an `add` that shares a factor with `rem - 1` or is odd.
fn generate_congruent(
    bits: c_int,
    safe: bool,
    add: &BIGNUM,
    rem: &BIGNUM,
    mut go_on: impl FnMut() -> bool,
) -> Option<BigNum> {
    const CHECKS: c_int = BN_prime_checks_for_generation;
    // A sum has no leading zeros, which BoringSSL would compute with.
    let zero = BigNum::from_word(0)?;
    let (add, rem) = (&*add.add(&zero)?, &*rem.add(&zero)?);
    // A short candidate can be one of them.
    let is_long = bits > 32;
    let primes = if is_long { small_odd_primes() } else { vec![] };
    let close_to = |number: BigNum| number.sub(&*number.rem(add)?)?.add(rem);
    let after =
        |first: &BIGNUM, steps: u32| add.mul(&*BigNum::from_word(steps.into())?)?.add(first);

    let mut first = close_to(BigNum::random(bits)?)?;
    let are_few = all_share_a_factor(safe, add, rem)?;
    if are_few {
        first = rem.try_clone()?;
    }
    let steps = if are_few { 3 } else { 1 << 16 };
    let mut started_at_lowest = are_few;
    let strides = Residues::of(add, &primes);
    while go_on() {
        let starts = Residues::of(&first, &primes);
        for step in 0..steps {
            // What leaves 1 is one more than twice a multiple.
            if (primes.iter().zip(&starts.0).zip(&strides.0)).any(|((&prime, &start), &stride)| {
                (u32::from(start) + step * u32::from(stride)) % NonZeroU32::from(prime)
                    <= u32::from(safe)
            }) {
                continue;
            }
            let candidate = after(&first, step)?;
            match candidate.num_bits().cmp(&bits.cast_unsigned()) {
                Ordering::Less => continue,
                Ordering::Greater if !started_at_lowest => break,
                // A longer one only if none is as long as asked for.
                Ordering::Equal | Ordering::Greater => {}
            }
            if safe && is_long && candidate.rem_word(FOUR) != 3 {
                continue;
            }
            if !go_on() {
                return None;
            }
            if candidate.is_prime(CHECKS, &mut go_on)?
                && (!safe || candidate.half()?.is_prime(CHECKS, &mut go_on)?)
            {
                return Some(candidate);
            }
        }
        if are_few {
            return None;
        }
        first = after(&first, steps)?;
        if !started_at_lowest && first.num_bits() > bits.cast_unsigned() {
            first = close_to(BigNum::power_of_two(bits - 1)?)?;
            started_at_lowest = true;
        }
    }
    None
}

pub fn generate(
    bits: c_int,
    safe: bool,
    add: Option<&BIGNUM>,
    rem: Option<&BIGNUM>,
    go_on: impl FnMut() -> bool,
) -> Option<BigNum> {
    const LONGEST_THAT_CAN_BE_TESTED: c_int = 16384;
    if bits > LONGEST_THAT_CAN_BE_TESTED {
        put_error(ERR_LIB_BN, BN_R_BIGNUM_TOO_LONG);
        return None;
    }
    let exists = match (safe, add) {
        (false, _) => bits >= 2,
        (true, Some(_)) => bits >= 3,
        // BoringSSL sets the two highest bits.
        (true, None) => bits == 3 || bits >= 6,
    };
    if !exists {
        put_error(ERR_LIB_BN, BN_R_BITS_TOO_SMALL);
        return None;
    }
    match (add, rem) {
        (None, _) => BigNum::generate_prime(bits, safe, go_on),
        (Some(add), Some(rem)) => generate_congruent(bits, safe, add, rem, go_on),
        (Some(add), None) => {
            let rem = BigNum::from_word(if safe { 3 } else { 1 })?;
            generate_congruent(bits, safe, add, &rem, go_on)
        }
    }
}

pub fn check(candidate: &BIGNUM, checks: c_int, go_on: impl FnMut() -> bool) -> Option<bool> {
    candidate.is_prime(checks.max(BN_prime_checks_for_validation), go_on)
}
