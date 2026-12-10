//! The entry points of `BunStaticTier.cpp`.

use core::ffi::{c_char, c_int};

unsafe extern "C" {
    safe fn Bun__StaticTier__isEmbedded() -> bool;
    fn Bun__StaticTier__runEmbedded(argc: c_int, argv: *const *const c_char);
    fn Bun__StaticTier__runCommand(
        argc: c_int,
        argv: *const *const c_char,
        initialize_engine: extern "C" fn(),
    );
}

/// Returns if there is no static program, or if it falls back to the compiled one.
///
/// # Safety
/// The arguments are those of `main`.
pub(crate) unsafe fn run_embedded(argc: c_int, argv: *const *const c_char) {
    if Bun__StaticTier__isEmbedded()
        && !bun_core::env_var::feature_flag::BUN_BE_BUN::get().unwrap_or(false)
    {
        // SAFETY: the caller's contract.
        unsafe { Bun__StaticTier__runEmbedded(argc, argv) };
    }
}

/// `bun --static-tier (--describe | --assemble | <image> [arguments])`. Returns for any other command line.
pub(crate) fn run_command() {
    extern "C" fn initialize_engine() {
        bun_jsc::initialize(bun_jsc::InitializeOptions {
            is_compiler: true,
            ..Default::default()
        });
    }
    let at = 1 + bun_core::bun_options_argc();
    let argv = bun_core::argv();
    if argv
        .get(at)
        .is_none_or(|it| it.as_bytes() != b"--static-tier")
    {
        return;
    }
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
