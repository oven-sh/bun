//! Symbols that the rest of Bun provides, for this crate's `cargo test` binary. Those that `bun_paths` needs too are in its file.

#[path = "../paths/native_test_shims.rs"]
mod native_test_shims_of_paths;

#[bun_core::define_linked(bun_core)]
fn __bun_crash_handler_dump_stack_trace(
    _first_address: Option<usize>,
    _limits: bun_core::DumpStackTraceOptions,
) {
}

/// What these tests need of the start of Bun's `main`: a call on a closed CRT descriptor fails instead of ending the process, and
/// `Fd::stdout()` is open. The CRT runs this initializer before `main`.
#[cfg(windows)]
#[used]
#[unsafe(link_section = ".CRT$XCU")]
static START_AS_BUN: extern "C" fn() = {
    extern "C" fn start() {
        crate::windows::configure_error_handling();
        bun_core::output::windows_stdio::cache_standard_handles();
    }
    start
};

#[cfg(windows)]
#[bun_core::define_linked(bun_alloc)]
fn __bun_crash_handler_out_of_memory() -> ! {
    panic!("out of memory");
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memmem(
    haystack: *const u8,
    len: usize,
    needle: *const u8,
    needle_len: usize,
) -> *const u8 {
    // SAFETY: `bun_highway` passes two slices.
    let (haystack, needle) = unsafe {
        (
            core::slice::from_raw_parts(haystack, len),
            core::slice::from_raw_parts(needle, needle_len),
        )
    };
    (0..len)
        .find(|&start| haystack[start..].starts_with(needle))
        .map_or(core::ptr::null(), |start| haystack[start..].as_ptr())
}
