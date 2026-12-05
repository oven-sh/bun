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

    if let Some(mut p) = vm.log.get() {
        // SAFETY: `vm.log` is set during `VirtualMachine::init` to its creator's log and
        // remains valid for the lifetime of `vm`; nothing else uses it while this prints.
        let _ = unsafe { p.as_mut() }.print(writer);
    }
}

#[cold]
#[inline(never)]
pub(crate) fn fail_with_build_error(vm: &VirtualMachine) -> ! {
    dump_build_error(vm);
    Global::exit(1);
}
