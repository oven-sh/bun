//! `VITEST` in the environment of a `bun test` run.
//!
//! A Vitest worker runs with `VITEST=true`, and code under test reads `process.env.VITEST` to know that a test runs it.
//! `bun test` sets the variable while the run has the globals of "vitest" (`VirtualMachine::has_globals_of_vitest`):
//! always under `globals = "vitest"`, or else while the test file or the preload that loads imports "vitest".
//! Outside of that the variable is what the user gave it, so a run of `bun:test` files looks like no Vitest run.

use core::cell::Cell;

use bun_jsc::JSGlobalObject;
use bun_jsc::virtual_machine::VirtualMachine;

use super::jest::Jest;

bun_core::declare_scope!(vitest_scope, hidden);

const NAME: &[u8] = b"VITEST";
const VALUE: &[u8] = b"true";

unsafe extern "C" {
    // JSEnvironmentVariableMap.cpp
    safe fn Bun__ProcessEnv__exchange(
        global: &JSGlobalObject,
        name: &bun_core::String,
        only_if: Option<&bun_core::String>,
        value: &bun_core::String,
        previous: Option<&mut bun_core::String>,
    ) -> bool;
}

/// What the variable was before the runner set it. `TestRunner` keeps it.
#[derive(Default)]
pub(crate) struct Env {
    is_set: Cell<bool>,
    /// In the loader's map. A `process.env` that is made later, a worker and a child process start from the map.
    in_map: Cell<Option<Box<[u8]>>>,
    /// In `process.env`, if a script had read it by then, with the `test_isolation_generation` of its global.
    /// It differs from the map's where a preload or a test assigned the variable.
    in_process_env: Cell<Option<(u32, Option<Box<[u8]>>)>>,
}

/// The one place under `bun test` that stores `test_file_imports_vitest`, so that the environment follows it.
pub(crate) fn set_file_imports_vitest(vm: &VirtualMachine, imports_vitest: bool) {
    // SAFETY: a field write on the JS thread. Nothing up the stack borrows the options.
    unsafe { (*vm.transpiler.as_ptr()).options.test_file_imports_vitest = imports_vitest };
    sync(vm, vm.has_globals_of_vitest());
}

/// `globals = "vitest"` holds from the start. Call once the environment is loaded, and before a preload, a worker or
/// the process of a compiled run gets it.
pub(crate) fn did_load_env(vm: &VirtualMachine) {
    sync(vm, vm.has_globals_of_vitest());
}

/// Nothing transpiles a compiled test file, so no option says what it imports. Call after the reset for the file.
pub(crate) fn will_load_test_file(vm: &VirtualMachine) {
    if !vm.has_globals_of_vitest()
        && (vm.main()).is_some_and(bun_jsc::compiled_program::is_compiled_module)
        && super::jest::compiled_test_file_imports_vitest(vm)
    {
        sync(vm, true);
    }
}

fn sync(vm: &VirtualMachine, has_globals_of_vitest: bool) {
    let Some(runner) = Jest::runner() else { return };
    let env = &runner.env_of_vitest;
    if env.is_set.replace(has_globals_of_vitest) == has_globals_of_vitest {
        return;
    }
    if has_globals_of_vitest {
        env.set(vm);
    } else {
        env.put_back(vm);
    }
}

impl Env {
    fn set(&self, vm: &VirtualMachine) {
        {
            // A thread that starts a worker copies the map under this lock.
            let _slots = vm.proxy_env_storage.lock();
            // SAFETY: until the block ends, nothing reaches the loader but through `map`.
            let map = unsafe { &mut vm.transpiler.env_mut().map };
            self.in_map.set(map.get(NAME).map(Box::from));
            map.put(NAME, VALUE);
        }
        let mut previous = bun_core::String::DEAD;
        let is_stored = Bun__ProcessEnv__exchange(
            vm.global(),
            &bun_core::String::static_(NAME),
            None,
            &bun_core::String::static_(VALUE),
            Some(&mut previous),
        );
        bun_core::scoped_log!(vitest_scope, "set VITEST, process.env: {}", is_stored);
        self.in_process_env.set(is_stored.then(|| {
            let previous = (!previous.is_dead()).then(|| Box::from(previous.to_utf8().slice()));
            (vm.test_isolation_generation.get(), previous)
        }));
    }

    fn put_back(&self, vm: &VirtualMachine) {
        let in_map = self.in_map.take();
        {
            let _slots = vm.proxy_env_storage.lock();
            // SAFETY: until the block ends, nothing reaches the loader but through `map`.
            let map = unsafe { &mut vm.transpiler.env_mut().map };
            match &in_map {
                Some(value) => map.put(NAME, value),
                None => map.remove(NAME),
            }
        }
        // The `process.env` of a global that came since then was made from the map.
        let in_process_env = (self.in_process_env.take())
            .filter(|(generation, _)| *generation == vm.test_isolation_generation.get());
        let previous = match &in_process_env {
            Some((_, previous)) => previous,
            None => &in_map,
        };
        let previous = match previous {
            Some(value) => bun_core::String::clone_utf8(value),
            None => bun_core::String::DEAD,
        };
        // Only the runner's own value goes: not one that a test or a preload has assigned since.
        let is_stored = Bun__ProcessEnv__exchange(
            vm.global(),
            &bun_core::String::static_(NAME),
            Some(&bun_core::String::static_(VALUE)),
            &previous,
            None,
        );
        bun_core::scoped_log!(vitest_scope, "put VITEST back, process.env: {}", is_stored);
    }
}
