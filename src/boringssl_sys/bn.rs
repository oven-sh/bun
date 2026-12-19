//! Big numbers.

use core::cmp::Ordering;
use core::ffi::{CStr, c_char, c_int, c_uint, c_void};
use core::ptr::{NonNull, null_mut};

use bun_core::vec::BorrowedCursor;
use bun_core::{RacyBytes, SensitiveBytes};

use crate::{OpensslBytes, output};

bun_opaque::opaque_handle! {
    /// `struct bignum_st`. Immutable outside this crate.
    pub struct BIGNUM;
    struct BN_CTX;
}

bun_opaque::owned_handle! {
    pub OwnedBignum(BIGNUM) => BN_clear_free;
    OwnedBnCtx(BN_CTX) => BN_CTX_free;
}

// SAFETY: it is the only owner of the number, which is tied to no thread.
unsafe impl Send for OwnedBignum {}

pub const BN_prime_checks_for_validation: c_int = 64;

#[repr(C)]
struct BN_GENCB {
    arg: *mut c_void,
    callback: unsafe extern "C" fn(c_int, c_int, *mut BN_GENCB) -> c_int,
}

bun_opaque::assert_ffi_layout!(BN_GENCB, 16, 8; arg @ 0, callback @ 8);

unsafe extern "C" {
    safe fn BN_new() -> Option<OwnedBignum>;
    fn BN_clear_free(bn: *mut BIGNUM);
    fn BN_bin2bn(input: *const u8, len: usize, ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_lebin2bn(input: *const u8, len: usize, ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_bn2le_padded(out: *mut u8, len: usize, input: &BIGNUM) -> c_int;
    fn BN_bn2bin_padded(out: *mut u8, len: usize, input: &BIGNUM) -> c_int;
    safe fn BN_bn2hex(bn: &BIGNUM) -> *mut c_char;
    safe fn BN_cmp(a: &BIGNUM, b: &BIGNUM) -> c_int;
    safe fn BN_get_u64(bn: &BIGNUM, out: &mut u64) -> c_int;
    fn BN_set_u64(bn: &BIGNUM, value: u64) -> c_int;
    safe fn BN_num_bits(bn: &BIGNUM) -> c_uint;
    safe fn BN_num_bytes(bn: &BIGNUM) -> c_uint;
    safe fn BN_is_zero(bn: &BIGNUM) -> c_int;
    fn BN_mul(r: &BIGNUM, a: &BIGNUM, b: &BIGNUM, ctx: &BN_CTX) -> c_int;
    safe fn BN_CTX_new() -> Option<OwnedBnCtx>;
    fn BN_CTX_free(ctx: *mut BN_CTX);
    fn BN_generate_prime_ex(
        ret: &BIGNUM,
        bits: c_int,
        safe: c_int,
        add: Option<&BIGNUM>,
        rem: Option<&BIGNUM>,
        cb: &mut BN_GENCB,
    ) -> c_int;
    fn BN_is_prime_ex(candidate: &BIGNUM, checks: c_int, ctx: &BN_CTX, cb: &mut BN_GENCB) -> c_int;
    fn BN_get_rfc3526_prime_1536(ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_get_rfc3526_prime_2048(ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_get_rfc3526_prime_3072(ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_get_rfc3526_prime_4096(ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_get_rfc3526_prime_6144(ret: *mut BIGNUM) -> Option<OwnedBignum>;
    fn BN_get_rfc3526_prime_8192(ret: *mut BIGNUM) -> Option<OwnedBignum>;
}

/// `call` must not keep the callback.
fn with_gencb<F: FnMut() -> bool, R>(
    mut should_continue: F,
    call: impl FnOnce(&mut BN_GENCB) -> R,
) -> R {
    unsafe extern "C" fn callback<F: FnMut() -> bool>(
        _: c_int,
        _: c_int,
        cb: *mut BN_GENCB,
    ) -> c_int {
        // SAFETY: `cb` is the one below, and nothing else uses `should_continue` while `call` runs.
        c_int::from(unsafe { (*(*cb).arg.cast::<F>())() })
    }
    call(&mut BN_GENCB {
        arg: (&raw mut should_continue).cast(),
        callback: callback::<F>,
    })
}

/// The MODP groups of RFC 3526, by the bits of their primes.
#[derive(Clone, Copy)]
pub enum Rfc3526Prime {
    Bits1536 = 1536,
    Bits2048 = 2048,
    Bits3072 = 3072,
    Bits4096 = 4096,
    Bits6144 = 6144,
    Bits8192 = 8192,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PrimeKind {
    Any,
    /// `(p - 1) / 2` is prime too.
    Safe,
}

impl OwnedBignum {
    pub(crate) fn zero() -> Option<Self> {
        BN_new()
    }

    /// As wide as `bytes`, so that the time of a modular exponentiation does not depend on the value.
    pub fn from_be_bytes<'a>(bytes: impl Into<RacyBytes<'a>>) -> Option<Self> {
        let bytes = bytes.into();
        // SAFETY: BoringSSL reads `bytes.len()` bytes, whatever they are.
        unsafe { BN_bin2bn(bytes.as_ptr(), bytes.len(), null_mut()) }
    }

    pub fn from_le_bytes(bytes: &[u8]) -> Option<Self> {
        // SAFETY: BoringSSL reads `bytes.len()` bytes.
        unsafe { BN_lebin2bn(bytes.as_ptr(), bytes.len(), null_mut()) }
    }

    pub fn from_u64(value: u64) -> Option<Self> {
        // SAFETY: nothing else has the number.
        BN_new().filter(|bn| unsafe { BN_set_u64(bn, value) } == 1)
    }

    pub fn rfc3526_prime(prime: Rfc3526Prime) -> Option<Self> {
        let get = match prime {
            Rfc3526Prime::Bits1536 => BN_get_rfc3526_prime_1536,
            Rfc3526Prime::Bits2048 => BN_get_rfc3526_prime_2048,
            Rfc3526Prime::Bits3072 => BN_get_rfc3526_prime_3072,
            Rfc3526Prime::Bits4096 => BN_get_rfc3526_prime_4096,
            Rfc3526Prime::Bits6144 => BN_get_rfc3526_prime_6144,
            Rfc3526Prime::Bits8192 => BN_get_rfc3526_prime_8192,
        };
        // SAFETY: given null, it allocates the result.
        unsafe { get(null_mut()) }
    }

    /// Gives up once `should_continue` returns `false`.
    pub fn generate_prime(
        bits: c_int,
        kind: PrimeKind,
        add: Option<&BIGNUM>,
        rem: Option<&BIGNUM>,
        should_continue: impl FnMut() -> bool,
    ) -> Option<Self> {
        let prime = BN_new()?;
        let safe = kind == PrimeKind::Safe;
        // SAFETY: nothing else has `prime`, and the callback is not kept.
        let ok = with_gencb(should_continue, |cb| unsafe {
            BN_generate_prime_ex(&prime, bits, safe.into(), add, rem, cb)
        });
        (ok == 1).then_some(prime)
    }
}

impl BIGNUM {
    pub fn num_bits(&self) -> u32 {
        BN_num_bits(self)
    }

    pub fn num_bytes(&self) -> usize {
        BN_num_bytes(self) as usize
    }

    pub fn is_zero(&self) -> bool {
        BN_is_zero(self) == 1
    }

    /// The absolute value, if it fits.
    pub fn to_u64(&self) -> Option<u64> {
        let mut value = 0;
        (BN_get_u64(self, &mut value) == 1).then_some(value)
    }

    pub fn cmp(&self, other: &Self) -> Ordering {
        BN_cmp(self, other).cmp(&0)
    }

    pub(crate) fn mul(&self, other: &Self) -> Option<OwnedBignum> {
        let ctx = BN_CTX_new()?;
        // SAFETY: nothing else has the product.
        BN_new().filter(|product| unsafe { BN_mul(product, self, other, &ctx) } == 1)
    }

    /// Fills all of `out` with the absolute value, unless that does not fit.
    pub fn write_be_bytes(&self, out: BorrowedCursor<'_, u8>) -> bool {
        // SAFETY: it writes `len` bytes, or fails.
        unsafe {
            output::fill(out, |out, len| {
                (BN_bn2bin_padded(out, len, self) == 1).then_some(len)
            })
        }
    }

    pub fn to_be_bytes(&self) -> Option<SensitiveBytes> {
        self.to_be_bytes_padded(0)
    }

    /// At least `len` bytes.
    pub fn to_be_bytes_padded(&self, len: usize) -> Option<SensitiveBytes> {
        let len = len.max(self.num_bytes());
        SensitiveBytes::try_new_with(len, |out| self.write_be_bytes(out))
    }

    /// `None` if the absolute value does not fit in `len` bytes.
    pub fn to_le_bytes_padded(&self, len: usize) -> Option<SensitiveBytes> {
        // SAFETY: it writes `len` bytes, or fails.
        SensitiveBytes::try_new_with(len, |out| unsafe {
            output::fill(out, |out, len| {
                (BN_bn2le_padded(out, len, self) == 1).then_some(len)
            })
        })
    }

    /// Lower case, two digits for each byte, after a `-` if it is negative. Zero is `0`.
    pub fn to_hex(&self) -> Option<OpensslBytes> {
        let hex = NonNull::new(BN_bn2hex(self))?.as_ptr();
        // SAFETY: it is a new string from `OPENSSL_malloc`.
        unsafe { OpensslBytes::from_raw(hex.cast(), CStr::from_ptr(hex).count_bytes()) }
    }

    /// `None` on failure, or once `should_continue` returns `false`.
    pub fn is_prime(&self, checks: c_int, should_continue: impl FnMut() -> bool) -> Option<bool> {
        let ctx = BN_CTX_new()?;
        // SAFETY: the callback is not kept.
        let result = with_gencb(should_continue, |cb| unsafe {
            BN_is_prime_ex(self, checks, &ctx, cb)
        });
        (result >= 0).then_some(result > 0)
    }
}
