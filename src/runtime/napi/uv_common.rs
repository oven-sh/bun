//! The `uv_*` functions that need no loop and have one implementation for all platforms.

use core::ffi::{c_char, c_int, c_uint, c_void};
use core::mem::MaybeUninit;
use core::net::IpAddr;

use bun_core::ip_address::{IpText, parse_uv_inet_pton};
use bun_core::time::{NS_PER_S, NS_PER_US};
use bun_core::{CStrRef, Timespec, TimespecMockMode};
use bun_sys::UV_E;
#[cfg(windows)]
use bun_sys::windows::ws2_32::{AF_INET, AF_INET6};
#[cfg(unix)]
use libc::{AF_INET, AF_INET6};

/// SAFETY: `buffer` points to `text.len() + 1` writable bytes.
pub(super) unsafe fn write_with_nul(buffer: *mut c_char, text: &[u8]) {
    // SAFETY: fn contract.
    unsafe {
        core::ptr::copy_nonoverlapping(text.as_ptr(), buffer.cast(), text.len());
        buffer.add(text.len()).write(0);
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Addresses
// ──────────────────────────────────────────────────────────────────────────

/// SAFETY: `src` points to an `in_addr` or `in6_addr`, as `af` says. `dst` points to `size` writable bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_inet_ntop(
    af: c_int,
    src: *const c_void,
    dst: *mut c_char,
    size: usize,
) -> c_int {
    let text = IpText::new(match af {
        // SAFETY: fn contract.
        AF_INET => IpAddr::from(unsafe { src.cast::<[u8; 4]>().read() }),
        // SAFETY: fn contract.
        AF_INET6 => IpAddr::from(unsafe { src.cast::<[u8; 16]>().read() }),
        _ => return -UV_E::AFNOSUPPORT,
    });
    if text.len() >= size {
        return -UV_E::NOSPC;
    }
    // SAFETY: fn contract, and the check above.
    unsafe { write_with_nul(dst, &text) };
    0
}

/// SAFETY: `dst` is null or points to an `in_addr` or `in6_addr`, as `af` says.
#[unsafe(no_mangle)]
unsafe extern "C" fn uv_inet_pton(af: c_int, src: Option<CStrRef<'_>>, dst: *mut c_void) -> c_int {
    let Some(src) = src.filter(|_| !dst.is_null()) else {
        return -UV_E::INVAL;
    };
    match (af, parse_uv_inet_pton(src.to_cstr().to_bytes())) {
        // SAFETY: fn contract.
        (AF_INET, Some(IpAddr::V4(ip))) => unsafe { dst.cast::<[u8; 4]>().write(ip.octets()) },
        // SAFETY: fn contract.
        (AF_INET6, Some(IpAddr::V6(ip))) => unsafe { dst.cast::<[u8; 16]>().write(ip.octets()) },
        (AF_INET | AF_INET6, _) => return -UV_E::INVAL,
        _ => return -UV_E::AFNOSUPPORT,
    }
    0
}

// ──────────────────────────────────────────────────────────────────────────
// Time
// ──────────────────────────────────────────────────────────────────────────

const UV_CLOCK_MONOTONIC: c_uint = 0;
const UV_CLOCK_REALTIME: c_uint = 1;

/// Matches `uv_timespec64_t` and `uv_timeval64_t`.
#[repr(C)]
struct UvTime64 {
    seconds: i64,
    fraction: i32,
}

const _: () = assert!(core::mem::offset_of!(UvTime64, fraction) == 8);
const _: () = assert!(size_of::<UvTime64>() == 16);

impl UvTime64 {
    fn since_unix_epoch(ns_per_fraction: u64) -> UvTime64 {
        let ns = bun_core::time::nano_timestamp();
        UvTime64 {
            seconds: ns.div_euclid(NS_PER_S.into()) as i64,
            fraction: (ns.rem_euclid(NS_PER_S.into()) / i128::from(ns_per_fraction)) as i32,
        }
    }
}

#[unsafe(no_mangle)]
extern "C" fn uv_clock_gettime(clock_id: c_uint, ts: Option<&mut MaybeUninit<UvTime64>>) -> c_int {
    let Some(ts) = ts else {
        return -UV_E::FAULT;
    };
    ts.write(match clock_id {
        UV_CLOCK_MONOTONIC => {
            let now = Timespec::now(TimespecMockMode::ForceRealTime);
            UvTime64 {
                seconds: now.sec,
                fraction: now.nsec as i32,
            }
        }
        UV_CLOCK_REALTIME => UvTime64::since_unix_epoch(1),
        _ => return -UV_E::INVAL,
    });
    0
}

#[unsafe(no_mangle)]
extern "C" fn uv_gettimeofday(tv: Option<&mut MaybeUninit<UvTime64>>) -> c_int {
    let Some(tv) = tv else {
        return -UV_E::INVAL;
    };
    tv.write(UvTime64::since_unix_epoch(NS_PER_US));
    0
}

// ──────────────────────────────────────────────────────────────────────────
// Memory
// ──────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
extern "C" fn uv_get_free_memory() -> u64 {
    crate::node::os::freemem()
}

pub(super) fn fix_dead_code_elimination() {
    bun_core::keep_symbols!(
        uv_clock_gettime,
        uv_get_free_memory,
        uv_gettimeofday,
        uv_inet_ntop,
        uv_inet_pton,
    );
}
