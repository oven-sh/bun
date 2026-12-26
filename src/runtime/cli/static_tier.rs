//! The entry points of `BunStaticTier.cpp`.

use core::ffi::{CStr, c_char, c_int};
use core::sync::atomic::{AtomicI32, AtomicPtr, Ordering::Relaxed};

unsafe extern "C" {
    safe fn Bun__StaticTier__isEmbedded(is_process_ready: bool) -> bool;
    safe fn Bun__StaticTier__hasNoOptions() -> bool;
    safe fn Bun__StaticTier__workingDirectory() -> *const c_char;
    fn Bun__StaticTier__runEmbedded(argc: c_int, argv: *const *const c_char, is_entry_known: bool);
    fn Bun__StaticTier__runCommand(
        argc: c_int,
        argv: *const *const c_char,
        initialize_engine: extern "C" fn(),
    );
}

static ARGC: AtomicI32 = AtomicI32::new(0);
static ARGV: AtomicPtr<*const c_char> = AtomicPtr::new(core::ptr::null_mut());

/// Returns if there is no static program, or once it needs the engine.
///
/// # Safety
/// The arguments are those of `main`.
pub(crate) unsafe fn run_embedded(argc: c_int, argv: *const *const c_char) {
    ARGC.store(argc, Relaxed);
    ARGV.store(argv.cast_mut(), Relaxed);
    run(false);
}

/// The same for a program with the system library, or one that has forked itself. Bun has parsed its options, so those
/// that native code reads are in force.
pub(crate) fn run_with_options(is_forked: bool) {
    let (mut argc, mut argv) = (ARGC.load(Relaxed), ARGV.load(Relaxed));
    if !is_wanted(true) && !is_wanted(false) {
        return;
    }
    if is_forked && argc > 1 {
        // SAFETY: these are the arguments of `main`, which end in a null pointer.
        let mut words = unsafe { core::slice::from_raw_parts(argv, argc as usize + 1) }.to_vec();
        // The program does not see `--bun-fork`.
        words.remove(1);
        (argc, argv) = (argc - 1, words.leak().as_mut_ptr());
    }
    // SAFETY: `argv` has `argc` strings, and lives as long as the process.
    unsafe { Bun__StaticTier__runEmbedded(argc, argv, true) };
}

/// With no options to parse, it need not wait for Bun to read its payload, which touches a megabyte of code.
pub(crate) fn run_without_options() {
    if !cfg!(bun_hardened) && Bun__StaticTier__hasNoOptions() && bun_core::bun_options_argc() == 0 {
        run(true);
    }
}

#[cfg(bun_hardened)]
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__denyWriteExecute() {
    bun_jsc::compiled_program::deny_write_execute_memory();
}

/// For a program that crashes before `main`. Nothing has found out yet whether stderr has colors.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__startCrashHandler() {
    bun_core::output::ENABLE_ANSI_COLORS_STDERR.store(false, Relaxed);
    bun_crash_handler::init();
}

fn is_wanted(is_process_ready: bool) -> bool {
    Bun__StaticTier__isEmbedded(is_process_ready)
        && !bun_core::env_var::feature_flag::BUN_BE_BUN::get().unwrap_or(false)
}

fn run(is_process_ready: bool) {
    if is_wanted(is_process_ready) {
        // SAFETY: `main` has called `run_embedded`, which stores its arguments.
        unsafe { Bun__StaticTier__runEmbedded(ARGC.load(Relaxed), ARGV.load(Relaxed), false) };
    }
}

/// A word of `process.execArgv`, or null past its end. `argv()` has those of `BUN_OPTIONS` last, and this has them first.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__option(n: usize) -> *const c_char {
    let argv = bun_core::argv();
    let count = argv.len().saturating_sub(ARGC.load(Relaxed) as usize);
    let built_in = count.saturating_sub(bun_core::bun_options_argc());
    (n < count)
        .then(|| argv.get(1 + (n + built_in) % count))
        .flatten()
        .map_or(core::ptr::null(), |word| word.as_ptr().cast())
}

/// That of a static program which has been running. It may have been deleted since.
pub(crate) fn working_directory() -> Option<Vec<u8>> {
    let path = Bun__StaticTier__workingDirectory();
    // SAFETY: it ends in NUL, and the static program is suspended.
    (!path.is_null()).then(|| unsafe { CStr::from_ptr(path) }.to_bytes().to_vec())
}

pub(crate) fn has_flag() -> bool {
    bun_core::argv()
        .get(1 + bun_core::bun_options_argc())
        .is_some_and(|it| it.as_bytes() == b"--static-tier")
}

/// `bun --static-tier (--describe | --assemble | <image> [arguments])`. The caller has seen the flag.
pub(crate) fn run_command() {
    extern "C" fn initialize_engine() {
        bun_jsc::initialize(bun_jsc::InitializeOptions {
            is_compiler: true,
            ..Default::default()
        });
    }
    let at = 1 + bun_core::bun_options_argc();
    let argv = bun_core::argv();
    let rest: Vec<*const c_char> = (argv.to_vec()[at + 1..].iter())
        .map(|it| it.as_ptr().cast())
        .collect();
    if !rest.is_empty() {
        // SAFETY: the strings of `rest` end in NUL and live as long as the process.
        unsafe {
            Bun__StaticTier__runCommand(rest.len() as c_int, rest.as_ptr(), initialize_engine)
        };
    }
    bun_core::pretty_errorln!(
        "<r><red>error<r>: --static-tier needs an operand, and a build of Bun that has the tier"
    );
    bun_core::Global::exit(1);
}
