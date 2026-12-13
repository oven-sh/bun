//! What compiled code calls.
use crate::thread_local::thread_local;
use crate::{cpu, os};
use core::ffi::{CStr, c_void};
use core::sync::atomic::{AtomicBool, Ordering};

fn join(lo: u64, hi: u64) -> u128 {
    (hi as u128) << 64 | lo as u128
}

unsafe extern "C" fn divide128(out: *mut u128, a: u64, b: u64, c: u64, d: u64, op: u32) {
    let (x, y) = (join(a, b), join(c, d));
    if y == 0 {
        return cpu::divide_by_zero();
    }
    let result = match op {
        0 => (x as i128).wrapping_div(y as i128) as u128,
        1 => x / y,
        2 => (x as i128).wrapping_rem(y as i128) as u128,
        _ => x % y,
    };
    // SAFETY: a local variable of the caller.
    unsafe { out.write_unaligned(result) };
}

unsafe extern "C" fn shift128(out: *mut u128, a: u64, b: u64, n: u32, op: u32) {
    let x = join(a, b);
    let result = match op {
        0 => x.wrapping_shl(n),
        1 => x.wrapping_shr(n),
        _ => (x as i128).wrapping_shr(n) as u128,
    };
    // SAFETY: a local variable of the caller.
    unsafe { out.write_unaligned(result) };
}

/// A number that the processor rounds the same way, and by how many bits it has been shifted.
fn shortened(a: u64, b: u64, is_unsigned: u32) -> (i64, u32) {
    let sign = if is_unsigned == 0 && (b as i64) < 0 {
        u128::MAX
    } else {
        0
    };
    let x = join(a, b);
    let by = 65u32.saturating_sub((x ^ sign).leading_zeros());
    let top = ((x ^ sign) >> by ^ sign) as i64;
    (top | (x.trailing_zeros() < by) as i64, by)
}

extern "C" fn int128_to_double(a: u64, b: u64, is_unsigned: u32) -> f64 {
    let (top, by) = shortened(a, b, is_unsigned);
    top as f64 * f64::from_bits((1023 + by as u64) << 52)
}

extern "C" fn int128_to_float(a: u64, b: u64, is_unsigned: u32) -> f32 {
    let (top, by) = shortened(a, b, is_unsigned);
    top as f32 * f32::from_bits((127 + by) << 23)
}

unsafe extern "C" fn double_to_int128(out: *mut u128, x: f64) {
    let result = if x < 0.0 {
        x as i128 as u128
    } else {
        x as u128
    };
    // SAFETY: a local variable of the caller.
    unsafe { out.write_unaligned(result) };
}

#[cfg(target_os = "linux")]
fn helper_for_quads(name: &[u8]) -> Option<*const ()> {
    macro_rules! find { ($($f:ident)*) => {{
        unsafe extern "C" { $(fn $f();)* }
        $(if name == stringify!($f).as_bytes() { return Some($f as *const ()); })*
    }} }
    find!(
        __addtf3 __subtf3 __multf3 __divtf3 __eqtf2 __netf2 __lttf2 __letf2 __gttf2 __getf2 __unordtf2
        __extendsftf2 __extenddftf2 __trunctfhf2 __trunctfsf2 __trunctfdf2
        __fixtfsi __fixtfdi __fixtfti __fixunstfsi __fixunstfdi __fixunstfti
        __floatsitf __floatditf __floattitf __floatunsitf __floatunditf __floatuntitf
    );
    None
}

unsafe extern "C" fn long_double_to_int128(out: *mut u128, a: u64, b: u64) {
    let (mantissa, fraction, top) = cpu::fields_of_long_double(join(a, b));
    let shift = (top & 0x7fff) as i32 - 16383 - fraction;
    let magnitude = if shift >= 0 {
        mantissa.unbounded_shl(shift as u32)
    } else {
        mantissa.unbounded_shr(shift.unsigned_abs())
    };
    let result = if top & 0x8000 != 0 {
        magnitude.wrapping_neg()
    } else {
        magnitude
    };
    // SAFETY: a local variable of the caller.
    unsafe { out.write_unaligned(result) };
}

/// For an atomic object that no instruction reads or writes at once.
struct Locked(&'static AtomicBool);

impl Locked {
    fn new(object: *const u8) -> Locked {
        static LOCKS: [AtomicBool; 256] = [const { AtomicBool::new(false) }; 256];
        let lock = &LOCKS[object.addr() / 16 % LOCKS.len()];
        while lock.swap(true, Ordering::SeqCst) {
            std::thread::yield_now();
        }
        Locked(lock)
    }
}

impl Drop for Locked {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

unsafe extern "C" fn load(size: usize, object: *const u8, to: *mut u8) {
    let _locked = Locked::new(object);
    // SAFETY: both have that size.
    unsafe { object.copy_to(to, size) };
}

unsafe extern "C" fn store(size: usize, object: *mut u8, from: *const u8) {
    let _locked = Locked::new(object);
    // SAFETY: both have that size.
    unsafe { from.copy_to(object, size) };
}

unsafe extern "C" fn exchange(size: usize, object: *mut u8, from: *const u8, to: *mut u8) {
    let _locked = Locked::new(object);
    // SAFETY: all have that size.
    unsafe {
        object.copy_to(to, size);
        from.copy_to(object, size);
    }
}

unsafe extern "C" {
    fn memcmp(a: *const c_void, b: *const c_void, size: usize) -> i32;
}

unsafe extern "C" fn compare_exchange(
    size: usize,
    object: *mut u8,
    expected: *mut u8,
    desired: *const u8,
) -> bool {
    let _locked = Locked::new(object);
    // SAFETY: all have that size.
    unsafe {
        let is_same = memcmp(object.cast(), expected.cast(), size) == 0;
        match is_same {
            true => desired.copy_to(object, size),
            false => object.copy_to(expected, size),
        }
        is_same
    }
}

/// That of the library with which other compilers guard the same objects, if it is there.
fn atomic_operation(symbol: Lookup<'_>, name: &[u8]) -> Option<*const ()> {
    let (of_library, own) = match name {
        b"__bun_cc_load" => (c"__atomic_load", load as *const ()),
        b"__bun_cc_store" => (c"__atomic_store", store as *const ()),
        b"__bun_cc_exchange" => (c"__atomic_exchange", exchange as *const ()),
        b"__bun_cc_compare_exchange" => {
            (c"__atomic_compare_exchange", compare_exchange as *const ())
        }
        _ => return None,
    };
    // All take the same locks, even if it is loaded later.
    static HAS_BEEN_MISSED: AtomicBool = AtomicBool::new(false);
    let found = symbol(of_library);
    if HAS_BEEN_MISSED.fetch_or(found.is_null(), Ordering::Relaxed) || found.is_null() {
        return Some(own);
    }
    Some(found.cast())
}

#[cfg(target_arch = "x86_64")]
unsafe extern "C" fn machine_is(name: *const core::ffi::c_char) -> bool {
    // SAFETY: a literal.
    bun_cc::this_machine_is(unsafe { CStr::from_ptr(name) }.to_bytes())
}

pub(crate) type Lookup<'a> = &'a dyn Fn(&CStr) -> *const c_void;

pub(crate) fn resolve(symbol: Lookup<'_>, name: &[u8]) -> u64 {
    #[cfg(unix)]
    let _kept = crate::loader::ErrorKept::begin();
    #[cfg(unix)]
    if let Some(name) = name.strip_prefix(bun_cc::THREAD_LOCAL) {
        let found = Some(resolve(symbol, name) as usize).filter(|&it| it != 0);
        return found.and_then(crate::loader::way_to_copies).unwrap_or(0);
    }
    #[cfg(target_os = "linux")]
    if let Some([name, version]) = bun_cc::name_and_version(name) {
        return crate::loader::with_version(resolve(symbol, name), name, version);
    }
    #[cfg(windows)]
    if let Some((name, number, library)) = bun_cc::name_and_number_and_library(name) {
        return match crate::c_library::symbol_with_number(library, number) as u64 {
            0 => resolve(symbol, name),
            address => address,
        };
    }
    // The program may use up the keys.
    #[cfg(unix)]
    if matches!(
        name,
        b"__bun_cc_thread_local" | b"pthread_key_create" | b"tss_create"
    ) {
        crate::pthreads::key();
    }
    let own = match name {
        b"__bun_cc_thread_local" => thread_local as *const (),
        b"__bun_cc_setjmp" => cpu::builtin_setjmp as *const (),
        b"__bun_cc_longjmp" => cpu::builtin_longjmp as *const (),
        b"__bun_cc_divide128" => divide128 as *const (),
        b"__bun_cc_shift128" => shift128 as *const (),
        b"__bun_cc_int128_to_double" => int128_to_double as *const (),
        b"__bun_cc_int128_to_float" => int128_to_float as *const (),
        b"__bun_cc_double_to_int128" => double_to_int128 as *const (),
        b"__bun_cc_long_double_to_int128" => long_double_to_int128 as *const (),
        b"__bun_cc_machine_has" => bun_cc::this_machine_has as *const (),
        #[cfg(target_arch = "x86_64")]
        b"__bun_cc_machine_is" => machine_is as *const (),
        b"__bun_cc_if_avx2" => return bun_cc::this_machine_has_avx2() as u64,
        b"__bun_cc_float_from_half" => bun_cc::float_from_half as *const (),
        b"__bun_cc_half_from_double" => bun_cc::half_from_double as *const (),
        b"__bun_cc_half_from_long_double" => bun_cc::half_from_long_double as *const (),
        _ if let Some(function) = atomic_operation(symbol, name) => function,
        #[cfg(target_os = "linux")]
        _ if let Some(function) = helper_for_quads(name) => function,
        _ => match cpu::helper(name) {
            own if own.is_null() => os::replacement_of(symbol, name),
            own => own,
        },
    };
    if !own.is_null() {
        crate::known::note_stand_in(own.addr());
        return own as u64;
    }
    let (mut small, large) = (
        [0u8; 128],
        if name.len() < 128 {
            Vec::new()
        } else {
            [name, b"\0"].concat()
        },
    );
    let terminated = if large.is_empty() {
        small[..name.len()].copy_from_slice(name);
        &small[..=name.len()]
    } else {
        &large
    };
    match CStr::from_bytes_with_nul(terminated).map_or(0, |name| symbol(name) as u64) {
        0 => {
            let own = os::linked_statically(symbol, name);
            crate::known::note_stand_in(own.addr());
            own as u64
        }
        address => address,
    }
}
