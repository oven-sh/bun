//! JS testing/debugging bindings for the crash handler. Keeps
//! `src/crash_handler/` free of JSC types.

use bun_analytics as analytics;
use bun_core::String as BunString;
use bun_core::{Environment, Global};
use bun_crash_handler as crash_handler;

use crate::generated_bindgen::crash_handler_jsc::FeatureData;

pub(crate) fn get_mach_o_image_zero_offset() -> Option<f64> {
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            safe fn _dyld_get_image_header(image_index: u32) -> *const core::ffi::c_void;
            safe fn _dyld_get_image_vmaddr_slide(image_index: u32) -> isize;
        }
        let header = _dyld_get_image_header(0);
        if header.is_null() {
            return None;
        }
        let base_address = header as usize;
        let vmaddr_slide = _dyld_get_image_vmaddr_slide(0) as usize;

        Some((base_address - vmaddr_slide) as f64)
    }
}

pub(crate) fn segfault() {
    crash_handler::suppress_core_dumps_if_necessary();
    // Under ASAN the SIGSEGV handler is intentionally not installed
    // (`reset_on_posix()` early-returns so ASAN's own DEADLYSIGNAL diagnostic
    // stays in charge of real faults). A bare deref here would route to ASAN's
    // handler — no trace string, no upload — and the `segfault should report`
    // test times out waiting for a POST that never comes. Invoke the handler
    // directly with the address it *would* have received from `siginfo_t`; the
    // code path under test (`crash_handler(SegmentationFault, …)` → trace
    // string → `report()`) is exactly what `handle_segfault_posix` calls.
    if Environment::ENABLE_ASAN {
        crash_handler::crash_handler(
            crash_handler::CrashReason::SegmentationFault(0xDEADBEEF),
            crash_handler::TraceSeed::BeginAddr(crash_handler::debug::return_address()),
        );
    }
    // SAFETY: intentionally dereferencing an invalid address to trigger SIGSEGV for testing.
    unsafe {
        let ptr = 0xDEADBEEFusize as *mut u64;
        core::ptr::write_unaligned(ptr, 0xDEADBEEF);
        core::hint::black_box(ptr);
    }
}

/// Segfaults on a thread that holds WTF's thread-suspend lock, like the sampling profiler's thread
/// while it reads the stack of the JS thread.
pub(crate) fn segfault_holding_thread_suspend_lock() {
    unsafe extern "C" {
        safe fn Bun__lockThreadSuspensionForTesting();
    }
    Bun__lockThreadSuspensionForTesting();
    segfault();
}

/// Triggers a segfault with the fault PC inside a system DLL rather than
/// inside bun.exe. Exercises the Windows fault-context unwinder: the walk
/// must recover the bun frames that called into the DLL.
pub(crate) fn segfault_in_dll() {
    crash_handler::suppress_core_dumps_if_necessary();
    #[cfg(windows)]
    {
        // `RtlFillMemory` is exported by ntdll.dll, so the faulting
        // instruction is outside bun.exe's image.
        #[link(name = "ntdll")]
        unsafe extern "system" {
            fn RtlFillMemory(dest: *mut core::ffi::c_void, length: usize, fill: u8);
        }
        // SAFETY: intentionally writing to an invalid address to trigger an
        // access violation inside ntdll.dll for testing.
        unsafe { RtlFillMemory(0xDEADBEEFusize as *mut _, 8, 0) };
    }
    #[cfg(not(windows))]
    {
        // No equivalent on POSIX (the fault-context walk is fp-based and
        // doesn't care which image the fault is in); fall through to the
        // in-bun segfault so the test hook is defined everywhere.
        segfault();
    }
}

pub(crate) fn panic() {
    crash_handler::suppress_core_dumps_if_necessary();
    crash_handler::panic_impl(b"invoked crashByPanic() handler", None);
}

/// Through the hook of `std::panic`, as a failed `unwrap()` goes.
pub(crate) fn rust_panic() {
    crash_handler::suppress_core_dumps_if_necessary();
    panic!("invoked rustPanic() handler");
}

/// Native code that calls itself until it meets the guard page below the stack of its thread.
pub(crate) fn stack_overflow() {
    #[inline(never)]
    #[allow(unconditional_recursion)]
    fn deeper(depth: usize) -> usize {
        let room = core::hint::black_box([depth; 64]);
        deeper(depth + 1) + room[0]
    }
    crash_handler::suppress_core_dumps_if_necessary();
    core::hint::black_box(deeper(0));
}

pub(crate) fn abort() {
    crash_handler::suppress_core_dumps_if_necessary();
    // Under ASAN the POSIX signal handlers are not installed; invoke the
    // handler directly so the reporter test still observes the upload.
    if Environment::ENABLE_ASAN {
        crash_handler::crash_handler(
            crash_handler::CrashReason::Abort,
            crash_handler::TraceSeed::BeginAddr(crash_handler::debug::return_address()),
        );
    }
    #[cfg(unix)]
    std::process::abort();
    // As C++ code does it. `std::process::abort()` is `__fastfail` there.
    #[cfg(windows)]
    // SAFETY: it has no preconditions.
    unsafe {
        libc::abort()
    }
}

/// Dies like foreign native code, with Bun's crash handler provably out
/// of the way on both platforms: `__fastfail` on Windows (uncatchable,
/// exit code 0xC0000409, same as UCRT abort(), Rust aborts, /GS checks)
/// and a raw SIGABRT on POSIX (handlers reset first, like the
/// `raiseIgnoringPanicHandler` binding below). The `abort` binding
/// above is the opposite: it routes into the crash handler on purpose.
pub(crate) fn fastfail() {
    crash_handler::suppress_core_dumps_if_necessary();
    #[cfg(windows)]
    std::process::abort();
    #[cfg(not(windows))]
    Global::raise_ignoring_panic_handler(bun_core::SignalCode::SIGABRT);
}

pub(crate) fn trap() {
    crash_handler::suppress_core_dumps_if_necessary();
    if Environment::ENABLE_ASAN || cfg!(windows) {
        crash_handler::crash_handler(
            crash_handler::CrashReason::Trap(0),
            crash_handler::TraceSeed::BeginAddr(crash_handler::debug::return_address()),
        );
    }
    // int3 on x86_64 / brk on aarch64: both deliver SIGTRAP, matching the
    // instruction WTF's CRASH()/RELEASE_ASSERT emits.
    #[cfg(all(unix, target_arch = "x86_64"))]
    core::arch::breakpoint();
    #[cfg(all(unix, target_arch = "aarch64"))]
    // SAFETY: single trap instruction; no inputs/outputs. `breakpoint()` emits `brk #0xf000`.
    unsafe {
        core::arch::asm!("brk #0", options(nomem, nostack));
    }
    #[cfg(all(unix, not(any(target_arch = "x86_64", target_arch = "aarch64"))))]
    crash_handler::crash_handler(
        crash_handler::CrashReason::Trap(0),
        crash_handler::TraceSeed::BeginAddr(crash_handler::debug::return_address()),
    );
}

pub(crate) fn root_error() {
    crash_handler::handle_root_error("Unexpected");
}

pub(crate) fn out_of_memory() {
    crash_handler::suppress_core_dumps_if_necessary();
    bun_core::out_of_memory();
}

/// Calls the executable's C++ `operator new`: on Windows itself, elsewhere `mi_new` or `mi_new_nothrow`, which back it
/// where mimalloc overrides it. Only the form with `std::nothrow` may return null.
pub(crate) fn operator_new(nothrow: bool) -> Option<bool> {
    use core::hint::black_box;
    #[cfg(windows)]
    unsafe extern "C" {
        #[link_name = "??2@YAPEAX_K@Z"]
        safe fn new(size: usize) -> *mut core::ffi::c_void;
        #[link_name = "??2@YAPEAX_KAEBUnothrow_t@std@@@Z"]
        safe fn new_nothrow(size: usize, _: &u8) -> *mut core::ffi::c_void;
    }
    #[cfg(not(windows))]
    use bun_global_allocator::mi_new as new;
    #[cfg(not(windows))]
    let new_nothrow = |size: usize, _: &u8| bun_global_allocator::mi_new_nothrow(size);

    // The optimizer knows `operator new` by its name and drops a call whose block nobody uses.
    let size = black_box(usize::MAX / 2);
    if nothrow {
        let refused = black_box(new_nothrow(size, &0)).is_null();
        return Some(refused);
    }
    crash_handler::suppress_core_dumps_if_necessary();
    black_box(new(size));
    None
}

pub(crate) fn raise_ignoring_panic_handler() {
    crash_handler::suppress_core_dumps_if_necessary();
    Global::raise_ignoring_panic_handler(bun_core::SignalCode::SIGSEGV);
}

/// Whether a stack trace from below a frame with a signed return address,
/// trimmed to that address, starts there: the walk and the address to trim by
/// must both come without the signature. `None` where the test does not run.
pub(crate) fn stack_trace_starts_at_signed_return_address() -> Option<bool> {
    #[cfg(all(target_arch = "aarch64", target_os = "linux"))]
    {
        extern "C" fn capture() -> usize {
            use bun_core::debug::{frame_address, return_address_of_frame};
            let mut addresses = [0; 32];
            // SAFETY: a frame record starts with the address of the caller's,
            // which here is the signed one.
            let begin = unsafe { return_address_of_frame(*(frame_address() as *const usize)) };
            bun_core::capture_stack_trace(begin, &mut addresses);
            addresses[0]
        }
        let (return_address, first): (usize, usize);
        // SAFETY: what a function does that saves its return address signed,
        // calls `capture` and returns to `2:`. The stack pointer and x29 end as
        // they began, and `capture` follows the C calling convention.
        unsafe {
            core::arch::asm!(
                "adr x30, 2f",
                "mov x20, x30",
                "hint #25", // PACIASP
                "stp x29, x30, [sp, #-16]!",
                "mov x29, sp",
                "blr x8",
                "ldp x29, x30, [sp], #16",
                "hint #29", // AUTIASP
                "2:",
                // x20 outlives the call, and nothing writes x8 before it.
                out("x20") return_address,
                in("x8") capture as extern "C" fn() -> usize,
                lateout("x0") first,
                clobber_abi("C"),
            )
        };
        Some(first == return_address)
    }
    #[cfg(not(all(target_arch = "aarch64", target_os = "linux")))]
    {
        None
    }
}

pub(crate) fn get_feature_data() -> FeatureData {
    FeatureData {
        // Not `static_`: a feature can be named like a common string ("s3").
        features: analytics::PACKED_FEATURES_LIST
            .iter()
            .map(|feature| BunString::clone_latin1(feature.as_ref()))
            .collect(),
        version: BunString::static_(Global::package_json_version),
        is_canary: Environment::IS_CANARY,
        // This is the source of truth for the git sha.
        // Not the github ref or the git tag.
        revision: BunString::static_(Environment::GIT_SHA),
        generated_at: bun_core::time::milli_timestamp().max(0) as u64,
    }
}
