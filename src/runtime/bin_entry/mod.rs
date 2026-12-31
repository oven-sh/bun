//! The process entry point. `bun_runtime` is built as a staticlib
//! (`cargo build -p bun_runtime`, emitted from `scripts/build/rust.ts`) and
//! linked into the final `bun-debug` executable by the build's link step.
//! The clang++ driver supplies the
//! C runtime startup (`_start` → `main`); `main` below is the process entry.
//!
//! Init order:
//!   1. crash handler / signal masks
//!   2. allocator wiring (mimalloc as `#[global_allocator]`)
//!   3. argv / start-time capture
//!   4. `Output.Source.Stdio.init()` — stdout/stderr writers
//!   5. `StackCheck.configureThread()`
//!   6. `cli::Cli::start()`, which never returns
//!
//! ## Layout
//!
//! `main()`'s callee chain — the C-ABI leaves (`bun_initialize_process`,
//! the `__wrap_*` shims, …) plus `cli::Cli::start`
//! and everything `bun run` reaches under it — sits on the cold-start
//! critical path: each call can fault a fresh page run. A
//! `--symbol-ordering-file` 2-pass relink that clustered these onto shared
//! pages was tried and dropped (the second link wasn't worth it over the
//! monolithic `.text` lld emits by default — see the `-z
//! keep-text-section-prefix` note in `scripts/build/flags.ts`).
//!
//! What still matters at the source level: keep cold-only code off these
//! pages. Subcommand bodies never reached by `bun run` (`bun install`,
//! `bun create`, the bundler/test-runner entry points) and the panic /
//! crash-report path are tagged `#[cold]` so LLVM sinks them to the tail of
//! their translation unit's `.text` instead of interleaving with the
//! startup chain.

use core::ffi::c_int;

#[cfg(bun_bti)]
mod bti;
mod c_abi_exports;

// Force-link `bun_platform` so its `#[no_mangle]` C exports
// (`sys_epoll_pwait2`, …) reach the linker.
use bun_platform as _;

// Likewise, for the allocator, for ICU and for what its hook calls.
use bun_global_allocator as _;
use bun_icu as _;
use bun_icu_data as _;

use bun_core::CStrRef;
use bun_core::StackCheck;
use bun_core::output;

/// ASAN runtime options override. Lives in the binary crate so it is a direct
/// link input — the ASAN runtime weak-defines this symbol, and an rlib/archive
/// member that only provides it would never be extracted, so the override in
/// `bun_safety::asan` silently didn't apply (manifesting as a
/// `Thread::currentSingleton().stack().contains(this)` assert in
/// `JSGlobalObject::GlobalPropertyInfo` because `detect_stack_use_after_return`
/// puts C++ stack locals on a heap-backed fake stack JSC's conservative GC
/// can't see). Unconditional: harmless dead symbol when ASAN isn't linked.
///
/// `#[cold]`: read once by the ASAN runtime during its own init (never linked
/// in release / on the `bun run` path) — keep it off the startup `.text` pages.
#[cold]
#[inline(never)]
#[unsafe(no_mangle)]
pub(crate) extern "C" fn __asan_default_options() -> *const core::ffi::c_char {
    // detect_stack_use_after_return=0: keep stack locals on the real stack so
    //   JSC's conservative GC scan and `StackBounds::contains` see them.
    // detect_leaks=0: off by default (Linux defaults it on); CI opts in via
    //   ASAN_OPTIONS with a suppressions file.
    //
    // Do NOT add `symbolize=0`
    // here — LSAN's function-name suppression matching (`test/leaksan.supp`)
    // requires symbolized stacks; with symbolization disabled every entry like
    // `leak:uws_create_app` silently stops matching and CI reports the
    // suppressed allocations as leaks. If local debug crashes feel slow to
    // print, set `ASAN_OPTIONS=symbolize=0` in your shell instead.
    c"detect_stack_use_after_return=0:detect_leaks=0".as_ptr()
}

/// LSAN built-in suppressions, merged with whatever `LSAN_OPTIONS=suppressions=`
/// the CI runner passes (`test/leaksan.supp`). LSAN matches by *substring on a
/// symbolized frame*; baking the Rust symbol spellings into the binary keeps
/// `leaksan.supp` as the C/C++/JSC list and lets the Rust list ride with the
/// code that produces the symbols.
///
/// Also covers one Rust-only false positive:
/// `std::thread::Builder::spawn` allocates an `Arc<thread::Inner>` that the
/// detached thread holds in TLS for its lifetime; LSAN does not scan other
/// threads' TLS roots at exit, so every long-lived detached thread (HTTP
/// client, debugger, FSEvents) reports a 48-byte "leak".
///
/// Weak-defined by the ASAN runtime, so this strong definition wins. Harmless
/// dead symbol when ASAN isn't linked (same linkage story as
/// `__asan_default_options` above).
///
/// `#[cold]`: read once by the LSAN runtime during its own init (never linked
/// in release / on the `bun run` path) — keep it off the startup `.text` pages.
#[cold]
#[inline(never)]
#[unsafe(no_mangle)]
pub(crate) extern "C" fn __lsan_default_suppressions() -> *const core::ffi::c_char {
    // One rule per line. Substring match on any frame in the allocation stack.
    //
    // Every entry below is a structural / process-lifetime allocation that has
    // been investigated and is intentionally suppressed — not a leak. New
    // entries here require a comment naming the owner and why it cannot be
    // freed before exit. Do NOT add a suppression to silence a CI flake; fix
    // the lifecycle instead.
    concat!(
        // Rust std false positive — a detached thread's `Arc<thread::Inner>`
        // is held by the OS thread's TLS, which LSan does not scan as a root.
        "leak:std::thread::thread::Thread>::new\n",
        // macOS-only `dlopen("CoreFoundation")` / `dlopen("CoreServices")`
        // and the per-process `FSEventStream` / `CFRunLoop` they require.
        // These are platform singletons by design (CF objects are not safely
        // disposable while the dylib remains loaded).
        "leak:bun_runtime::node::fs_events::init_core_foundation\n",
        "leak:bun_runtime::node::fs_events::init_core_services\n",
        "leak:bun_runtime::node::fs_events::FSEventsLoop\n",
        "\0",
    )
    .as_ptr()
    .cast()
}

/// Process entry point. `extern "C"` so the linker resolves crt1.o's
/// undefined `main` against this symbol.
///
/// `argc`/`argv` are forwarded to `bun_core::init_argv` immediately: on
/// glibc/macOS/Windows libstd also captures them via a `.init_array` hook /
/// `_NSGetArgv` / `GetCommandLineW`, but on **musl** static builds that hook
/// receives no arguments (musl's `__libc_start_main` does not pass
/// `(argc,argv,envp)` to constructors), so `std::env::args_os()` returns
/// empty and the binary would see argc=0. Capturing the C-runtime-provided
/// pair here is the only portable source.
///
/// # Safety
/// `argv` must point to `argc` valid NUL-terminated C strings that live for
/// the entire process — guaranteed by the C runtime that calls this symbol.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn main(argc: c_int, argv: *const CStrRef<'static>) -> c_int {
    // Before the first allocation. With glibc that one comes before `main`, and so does this call.
    #[cfg(any(
        target_os = "android",
        all(target_os = "linux", not(target_env = "gnu"))
    ))]
    {
        unsafe extern "C" {
            fn Bun__askForAddressSpaceToStart(argc: c_int, argv: *const CStrRef<'static>);
        }
        // SAFETY: they come from the C runtime.
        unsafe { Bun__askForAddressSpaceToStart(argc, argv) };
    }

    #[cfg(windows)]
    bun_sys::windows::configure_error_handling();

    // 0. Capture argv FIRST — before the crash handler, whose panic path
    //    dumps the command line via `bun_core::argv()`.
    //    SAFETY: `argc`/`argv` come from the C runtime; the argv block lives
    //    for the entire process.
    unsafe { bun_core::init_argv(argc, argv) };

    #[cfg(unix)]
    if !bun_core::env_var::is_trusted() {
        harden_against_untrusted_caller();
    }

    // Everything below calls into simdutf, including the crash handler.
    if !bun_simdutf_sys::simdutf::has_any_implementation() {
        unsafe extern "C" {
            safe fn bun_abort_missing_simd() -> !;
        }
        bun_abort_missing_simd();
    }

    // 1. Crash handler first so anything below gets a usable trace.
    bun_crash_handler::init();

    // SIGPIPE/SIGXFSZ → SIG_IGN.
    // SAFETY: `SIGPIPE`/`SIGXFSZ` are valid signal numbers and `SIG_IGN` is a
    // valid disposition; called once on the main thread before any other
    // thread is spawned, so there is no concurrent sigaction.
    #[cfg(unix)]
    unsafe {
        libc::signal(libc::SIGPIPE, libc::SIG_IGN);
        libc::signal(libc::SIGXFSZ, libc::SIG_IGN);
    }

    // Windows-only startup. Must run before anything reads
    // `Bun.env`/`process.env` (env conversion).
    #[cfg(windows)]
    {
        // `bun.handleOom(convertEnvToWTF8())` — converts the OS UTF-16 env
        // block to WTF-8 and publishes it via `bun_core::os::set_environ()`.
        // Without this, `Bun.env`/`process.env` see only `.env`-file vars.
        // SAFETY: no thread has been spawned yet.
        bun_core::handle_oom(unsafe { bun_sys::windows::env::convert_env_to_wtf8() });
    }

    // 2/3. Allocator is static above; argv was captured at step 0; start_time
    //      is lazy in `bun_core::start_time()`.

    // 4. Stdio. `bun_core::__bun_sys_*` is link-time provided
    //    by `bun_sys`; `stdio::init()` calls C's `bun_initialize_process()` and
    //    wires stdout/stderr `Source`s.
    output::stdio::init();
    let _flush = output::flush_guard();
    // After stdio::init, which opens any missing standard handle.
    #[cfg(windows)]
    bun_sys::windows::disable_stdio_inheritance();
    // After stdio::init (fd 0 is open even if we were exec'd with it closed), before any thread.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pregrow_fd_table();
    // After stdio::init: it may open a file.
    #[cfg(bun_bti)]
    bti::enable();

    // 5. Per-thread stack-limit cache for the JS recursion guard.
    StackCheck::configure_thread();
    bun_io::ParentDeathWatchdog::install();

    // 7. CLI dispatch.
    crate::cli::Cli::start()
}

#[cfg(unix)]
#[cold]
#[inline(never)]
fn harden_against_untrusted_caller() {
    // Exit rather than ignore these variables: a program that starts itself with one, as `fork()` of a file does, would
    // respawn forever.
    if bun_core::env_var::feature_flag::BUN_BE_BUN::get() == Some(true) {
        exit_with_raw_error(b"error: BUN_BE_BUN can't be used under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set\n");
    }
    if bun_core::env_var::has_elevated_privileges() {
        #[cfg(target_os = "macos")]
        if bun_core::env_var::BUN_INTERNAL_WEBVIEW_HOST::get().is_some() {
            exit_with_raw_error(b"error: Bun.WebView doesn't run with setuid or setgid\n");
        }
        reject_untrusted_ipc_channel();
        // SAFETY: the only other thread can be the allocator's scavenger, which reads no variable.
        unsafe { bun_core::env_var::remove_unsafe_variables() };
    }
    // `HOME` picks the folder of this cache, and its entries are code.
    bun_jsc::runtime_transpiler_cache::IS_DISABLED
        .store(true, core::sync::atomic::Ordering::Relaxed);
}

/// Anybody can pass a socket and claim that it is the channel of `fork()` or `node:cluster`. Exits rather than ignores it: a
/// program that forks itself when it has no channel would respawn forever.
#[cfg(unix)]
fn reject_untrusted_ipc_channel() {
    let Some(fd) = bun_core::env_var::NODE_CHANNEL_FD::get() else {
        return;
    };
    let creator = (bun_core::fmt::parse_int::<i32>(fd, 10).ok())
        .filter(|fd| *fd >= 0)
        .and_then(|fd| bun_sys::net::socketpair_creator_ids(bun_sys::Fd::from_native(fd)));
    // SAFETY: no precondition.
    let (own, caller) = unsafe { ((libc::geteuid(), libc::getegid()), libc::getuid()) };
    // That root made the pair says nothing about who has its other end now, so root has to be the caller too.
    if !creator.is_some_and(|it| it == own || (it.0 == 0 && caller == 0)) {
        exit_with_raw_error(b"error: a program with setuid, setgid or file capabilities accepts an IPC channel only from a parent with the same effective user and group, unless root starts it as root\n");
    }
}

/// `Output` may not be set up yet.
#[cfg(unix)]
fn exit_with_raw_error(message: &[u8]) -> ! {
    // Without stderr, the exit code is the report.
    #[cfg_attr(mordant, allow(failed_write_let_go))]
    let _ = bun_sys::write(bun_sys::Fd::stderr(), message);
    // SAFETY: no precondition.
    unsafe { libc::_exit(1) }
}

/// Linux's `expand_fdtable()` waits for an RCU grace period (tens of ms on a
/// many-core machine) each time the fd table doubles past 64 once a second
/// thread exists. Single-threaded it is a memcpy and the table never shrinks,
/// so grow it to 1024 now. Fails with EINVAL (and does nothing) past RLIMIT_NOFILE.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn pregrow_fd_table() {
    let _ = bun_sys::dup_at_least(bun_sys::Fd::stdin(), 1023).map(bun_sys::CloseOnDrop::new);
}
