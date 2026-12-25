//! Entry point for `bun run <file>` / standalone executables.
//!
//! Hosts `fail_with_build_error`; the
//! `Run` VM driver itself lives in `crate::cli::run_command`.

use bun_core::{Global, Output};
use bun_jsc::virtual_machine::VirtualMachine;

#[cold]
#[inline(never)]
fn dump_build_error(vm: &VirtualMachine) {
    Output::flush();

    let writer = Output::error_writer_buffered();
    // `defer Output.flush()` — RAII guard flushes buffered stderr on every exit path.
    let _flush = Output::flush_guard();

    let _ = vm.log.print(writer);
}

#[cold]
#[inline(never)]
pub(crate) fn fail_with_build_error(vm: &VirtualMachine) -> ! {
    dump_build_error(vm);
    Global::exit(1);
}
