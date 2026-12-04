//! `FUZZ_CPU=no-aes|no-bf16` hides what qemu cannot turn off.

use std::ffi::{CStr, c_ulong};

unsafe extern "C" {
    safe fn __getauxval(kind: c_ulong) -> c_ulong;
}

#[unsafe(no_mangle)]
extern "C" fn getauxval(kind: c_ulong) -> c_ulong {
    const HWCAP2_BF16: c_ulong = 1 << 14;
    // SAFETY: nothing changes the environment.
    let cpu = unsafe {
        libc::getenv(c"FUZZ_CPU".as_ptr())
            .as_ref()
            .map(|it| CStr::from_ptr(it).to_bytes())
    };
    let (of, hidden) = match cpu {
        None | Some(b"native") => (kind, 0),
        Some(b"no-aes") => (libc::AT_HWCAP, libc::HWCAP_AES | libc::HWCAP_PMULL),
        Some(b"no-bf16") => (libc::AT_HWCAP2, HWCAP2_BF16),
        _ => std::process::abort(),
    };
    __getauxval(kind) & !if kind == of { hidden } else { 0 }
}
