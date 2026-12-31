#![feature(register_tool)]
#![register_tool(mordant)]
#![allow(non_snake_case, non_camel_case_types, non_upper_case_globals)]
// FFI signatures with non-repr(C) types are silent ABI corruption — promote to
// hard errors. Opaque-pointer round-trips (C++ stores `void*`, never derefs)
// are individually `#[allow]`ed at the extern block with a justification.
#![deny(improper_ctypes, improper_ctypes_definitions)]
#![feature(thread_local)]
#![feature(adt_const_params)]
#![feature(arbitrary_self_types)]
#![feature(ascii_char)]
#![feature(core_io_borrowed_buf, borrowed_buf_init)]
#![feature(vec_fallible_shrink)]
#![cfg_attr(all(unix, target_arch = "x86_64"), feature(breakpoint))]
// The unit-test harness leaves out `bin_entry` (below), the root that keeps
// this crate's `pub(crate)` items alive, so in a test build most of the crate
// reads as dead code. `dead_code` is checked by the crate's own build.
#![cfg_attr(test, allow(dead_code))]
// `#[optimize(size)]` is for what runs once per process, test file or archive, or only words a message.

pub(crate) mod error;
pub(crate) use error::{Error, Result};

/// The process entry point (`main`) and the handful of C-ABI symbols that must
/// be direct link inputs of the final binary. This crate is built as the
/// staticlib the native build links against; the unit-test harness brings its
/// own `main` and allocator.
#[cfg(not(test))]
mod bin_entry;

/// `crate::jsc` is now a thin re-export of the real `bun_jsc` crate. Draft
/// modules that imported `crate::jsc::…` (instead of `bun_jsc::…`) continue to
/// resolve unchanged.
pub(crate) mod jsc {
    pub(crate) use bun_jsc::*;
}

// ─── runtime submodules ──────────────────────────────────────────────────
pub(crate) mod crypto;
pub(crate) mod ffi;
#[path = "node.rs"]
pub(crate) mod node;
pub(crate) mod server;
pub(crate) mod socket;
#[path = "webcore.rs"]
pub(crate) mod webcore;

pub(crate) mod bake;
pub(crate) mod cli;
pub(crate) mod shell;
// `Run::boot` / `Run::boot_standalone`. Mounted here
// (not as a separate crate) because every dependency it has is already a dep of
// `bun_runtime`, and the CLI dispatch in `cli/` needs to call it directly. The
// original "higher-tier crate" split was speculative; folding it in breaks the
// cycle the `bun_bun_js` shims were papering over.
#[path = "api.rs"]
pub(crate) mod api;
pub(crate) mod checker_queries_testing;
pub(crate) mod code_resolver_testing;
pub(crate) mod dispatch;
pub(crate) mod hw_exports;
#[cfg(debug_assertions)]
pub(crate) mod imported_class_test;
pub(crate) mod ipc;
pub(crate) mod ipc_host;
pub(crate) mod jsc_hooks;
#[path = "JSONLineBuffer.rs"]
pub(crate) mod json_line_buffer;
pub(crate) mod linear_fifo_testing;
pub(crate) mod napi;
pub(crate) mod read_ahead;
pub(crate) mod removed_feature;
#[path = "../bun.js.rs"]
pub(crate) mod run_main;
pub(crate) mod timer;
pub(crate) mod typescript_front;

// In the crate graph for the functions generated C++ calls.
use {bun_css_jsc as _, bun_install_jsc as _, bun_patch_jsc as _, bun_semver_jsc as _};
pub(crate) mod generated_bindgen; // include!()s ${BUN_CODEGEN_DIR}/generated_bindgen_bun_runtime.rs
pub(crate) mod generated_host_exports; // include!()s ${BUN_CODEGEN_DIR}/generated_host_exports.rs

pub(crate) mod dns_jsc;
pub(crate) mod image;
pub(crate) mod test_runner;
pub(crate) mod valkey_jsc;

// ─── crate-root re-exports for `cli/` submodules ────────────────────────────
// Modules under `src/runtime/cli/**` use crate-root paths
// (`crate::Command`, `crate::test_command`, `crate::run_command`, …).
// Surface those names here
// so `*_command.rs` and `test/parallel/*.rs` files resolve their
// `use crate::…` lines without per-file edits.
pub(crate) use cli::{
    Command, build_command, command, filter_arg, package_manager_command, run_command,
    shell_completions, test_command,
};

pub(crate) mod webview;
