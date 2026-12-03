//! What compiled code calls.
use crate::{cpu, threads};
use core::ffi::{CStr, c_void};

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

extern "C" fn int128_to_double(a: u64, b: u64, is_unsigned: u32) -> f64 {
    if is_unsigned != 0 {
        join(a, b) as f64
    } else {
        join(a, b) as i128 as f64
    }
}

extern "C" fn int128_to_float(a: u64, b: u64, is_unsigned: u32) -> f32 {
    if is_unsigned != 0 {
        join(a, b) as f32
    } else {
        join(a, b) as i128 as f32
    }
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

/// glibc has these in libc_nonshared.a, where dlsym() does not look: the first three always, the others before 2.33.
#[cfg(target_os = "linux")]
fn linked_statically(name: &[u8]) -> *const () {
    macro_rules! find { ($($f:ident),*) => {{
        unsafe extern "C" { $(fn $f();)* }
        $(if name == stringify!($f).as_bytes() { return $f as *const (); })*
    }} }
    find!(
        atexit,
        at_quick_exit,
        pthread_atfork,
        stat,
        fstat,
        lstat,
        fstatat,
        mknod
    );
    #[cfg(target_env = "gnu")]
    find!(stat64, fstat64, lstat64, fstatat64);
    core::ptr::null()
}

#[cfg(not(target_os = "linux"))]
fn linked_statically(_: &[u8]) -> *const () {
    core::ptr::null()
}

pub(crate) type Lookup<'a> = &'a dyn Fn(&CStr) -> *const c_void;

pub(crate) fn resolve(symbol: Lookup<'_>, name: &[u8]) -> u64 {
    let own = match name {
        b"__bun_cc_thread_local" => threads::thread_local as *const (),
        b"__bun_cc_setjmp" => cpu::builtin_setjmp as *const (),
        b"__bun_cc_longjmp" => cpu::builtin_longjmp as *const (),
        b"__bun_cc_divide128" => divide128 as *const (),
        b"__bun_cc_shift128" => shift128 as *const (),
        b"__bun_cc_int128_to_double" => int128_to_double as *const (),
        b"__bun_cc_int128_to_float" => int128_to_float as *const (),
        b"__bun_cc_double_to_int128" => double_to_int128 as *const (),
        b"__bun_cc_long_double_to_int128" => long_double_to_int128 as *const (),
        [b'_', b'_', ..] => cpu::helper(name),
        _ => threads::replacement_of(symbol, name),
    };
    if !own.is_null() {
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
        0 => linked_statically(name) as u64,
        address => address,
    }
}
