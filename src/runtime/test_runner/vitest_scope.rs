//! `VITEST` in the environment of a `bun test` run.
//!
//! A Vitest worker runs with `VITEST=true`, and code under test reads `process.env.VITEST` to know that a test runs it.
//! `bun test` sets the variable while the run has the globals of "vitest" (`VirtualMachine::has_globals_of_vitest`):
//! always under `globals = "vitest"`, or else while the test file or the preload that loads imports "vitest".
//! Outside of that the variable is what the user gave it, so a run of `bun:test` files looks like no Vitest run.
//!
//! `sync` brings the environment in step. Its callers are the places that decide `has_globals_of_vitest` for what runs
//! next: the start of the run, the transpile of the test file or of a preload, and the load of a compiled one.
//! The reset of `test_file_imports_vitest` before each test file is not one of them: the file that loads next decides,
//! so a run of files that import "vitest" stores the variable once.

use core::cell::Cell;

use bun_jsc::JSGlobalObject;
use bun_jsc::virtual_machine::VirtualMachine;

use super::jest::{self, Jest};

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
    /// The `test_isolation_generation` that `in_process_env` is of. `--isolate` makes a new `process.env` for each file,
    /// and `--isolate=modules` puts the one it has back to what it was before the first file.
    generation: Cell<u32>,
    /// In `process.env`, if the runner stored there. It differs from the map's where a preload or a test assigned the variable.
    in_process_env: Cell<Option<Option<Box<[u8]>>>>,
}

/// Call where no syntax tree is alive: the store into `process.env` can run script. On Windows it is a trap of `windowsEnv()`.
pub(crate) fn sync(vm: &VirtualMachine) {
    sync_to(vm, vm.has_globals_of_vitest());
}

/// Nothing transpiles a compiled test file, so `test_file_imports_vitest` does not say what it imports. Call after the reset for the file.
pub(crate) fn will_load_test_file(vm: &VirtualMachine) {
    if (vm.main()).is_some_and(bun_jsc::compiled_program::is_compiled_module) {
        let has_globals_of_vitest =
            vm.has_globals_of_vitest() || jest::compiled_test_file_imports_vitest(vm);
        sync_to(vm, has_globals_of_vitest);
    }
}

fn sync_to(vm: &VirtualMachine, has_globals_of_vitest: bool) {
    let Some(runner) = Jest::runner() else { return };
    let env = &runner.env_of_vitest;
    let generation = vm.test_isolation_generation.get();
    let is_other_realm = env.generation.replace(generation) != generation;
    if is_other_realm {
        env.in_process_env.set(None);
    }
    match (env.is_set.replace(has_globals_of_vitest), has_globals_of_vitest) {
        (false, true) => {
            env.set_in_map(vm);
            env.set_in_process_env(vm);
        }
        (true, true) if is_other_realm => env.set_in_process_env(vm),
        (true, false) => env.put_back(vm),
        _ => {}
    }
}

impl Env {
    fn set_in_map(&self, vm: &VirtualMachine) {
        // A thread that starts a worker copies the map under this lock.
        let _slots = vm.proxy_env_storage.lock();
        // SAFETY: until this returns, nothing reaches the loader but through `map`.
        let map = unsafe { &mut vm.transpiler.env_mut().map };
        self.in_map.set(map.get(NAME).map(Box::from));
        map.put(NAME, VALUE);
    }

    fn set_in_process_env(&self, vm: &VirtualMachine) {
        let mut previous = bun_core::String::DEAD;
        let is_stored = Bun__ProcessEnv__exchange(
            vm.global(),
            &bun_core::String::static_(NAME),
            None,
            &bun_core::String::static_(VALUE),
            Some(&mut previous),
        );
        bun_core::scoped_log!(vitest_scope, "set VITEST, process.env: {}", is_stored);
        let previous = (!previous.is_dead()).then(|| Box::from(previous.to_utf8().slice()));
        self.in_process_env.set(is_stored.then_some(previous));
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
        // A `process.env` that the runner did not store into was made from the map.
        let previous = self.in_process_env.take().unwrap_or(in_map);
        let previous = match &previous {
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
