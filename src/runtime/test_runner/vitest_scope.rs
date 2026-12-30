//! `VITEST` in the environment of a `bun test` run.
//!
//! A Vitest worker runs with `VITEST=true`, and code under test reads `process.env.VITEST` to know that a test runs it.
//! `bun test` sets the variable while the run has the globals of "vitest" (`VirtualMachine::has_globals_of_vitest`):
//! always under `globals = "vitest"`, or else while the test file or the preload that loads imports "vitest".
//! Outside of that the variable is what the user gave it, so a run of `bun:test` files looks like no Vitest run.
//!
//! `sync` brings the environment in step. Its callers are the places that decide `has_globals_of_vitest` for what runs
//! next: the start of the run, the import of a preload, the transpile of the test file or of a preload, the load of a
//! compiled test file, and a test file that failed to load.
//! The reset of `test_file_imports_vitest` before each test file is not one of them: the file that loads next decides,
//! so a run of files that import "vitest" stores the variable once.

use core::cell::Cell;

use bun_dotenv::map::Entry as HashTableValue;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JsResult};

use super::jest::{self, Jest};

bun_core::declare_scope!(vitest_scope, hidden);

const NAME: &[u8] = b"VITEST";
const VALUE: &[u8] = b"true";

unsafe extern "C" {
    // JSEnvironmentVariableMap.cpp
    safe fn Bun__ProcessEnv__exchange(
        global: &JSGlobalObject,
        in_its_place: bool,
        name: &bun_core::String,
        only_if: Option<&bun_core::String>,
        value: &bun_core::String,
        previous: &mut bun_core::String,
    ) -> bool;
}

/// The objects that `process.env` can name: the one that the global made, and one that a test put in its place.
const OBJECTS: [bool; 2] = [false, true];

/// What the variable was before the runner set it. `TestRunner` keeps it.
#[derive(Default)]
pub(crate) struct Env {
    is_set: Cell<bool>,
    /// In the loader's map. A `process.env` that is made later, a worker and a child process start from the map.
    in_map: Cell<Option<HashTableValue>>,
    /// The `test_isolation_generation` that `in_process_env` is of. `--isolate` makes a new `process.env` for each file,
    /// and `--isolate=modules` puts the one it has back to what it was before the first file.
    generation: Cell<u32>,
    /// In each of `OBJECTS`, if the runner stored there and knows. It differs from the map's where a preload or a test
    /// assigned the variable.
    in_process_env: [Cell<Option<Option<Box<[u8]>>>>; OBJECTS.len()],
}

/// Call where no syntax tree is alive: the store into `process.env` can run script. On Windows it is a trap of `windowsEnv()`.
/// An error is one that such script threw.
pub(crate) fn sync(vm: &VirtualMachine) -> JsResult<()> {
    sync_to(vm, vm.has_globals_of_vitest())
}

/// Nothing transpiles a compiled test file, so `test_file_imports_vitest` does not say what it imports.
fn is_compiled_test_file(vm: &VirtualMachine) -> bool {
    (vm.main()).is_some_and(bun_jsc::compiled_program::is_compiled_module)
}

fn test_file_has_globals_of_vitest(vm: &VirtualMachine) -> bool {
    vm.has_globals_of_vitest()
        || (is_compiled_test_file(vm) && jest::compiled_test_file_imports_vitest(vm))
}

/// Call after the reset for the file. A test file that is transpiled decides at its transpile.
pub(crate) fn will_load_test_file(vm: &VirtualMachine) -> JsResult<()> {
    if !is_compiled_test_file(vm) {
        return Ok(());
    }
    sync_to(vm, test_file_has_globals_of_vitest(vm))
}

/// A file that failed before its transpile was done has not said what it imports.
pub(crate) fn did_fail_to_load_test_file(vm: &VirtualMachine) -> JsResult<()> {
    sync_to(vm, test_file_has_globals_of_vitest(vm))
}

fn sync_to(vm: &VirtualMachine, has_globals_of_vitest: bool) -> JsResult<()> {
    let Some(runner) = Jest::runner() else {
        return Ok(());
    };
    let env = &runner.env_of_vitest;
    let generation = vm.test_isolation_generation.get();
    let is_other_realm = env.generation.replace(generation) != generation;
    if is_other_realm {
        for previous in &env.in_process_env {
            previous.set(None);
        }
    }
    match (env.is_set.replace(has_globals_of_vitest), has_globals_of_vitest) {
        (false, true) => {
            env.set_in_map(vm);
            env.set_in_process_env(vm, true)
        }
        // This realm's `process.env`, if it has one by now, was made from the map while that had the runner's value,
        // or `--isolate=modules` has put it back. What it has is not what the variable was.
        (true, true) if is_other_realm => env.set_in_process_env(vm, false),
        (true, false) => env.put_back(vm),
        _ => Ok(()),
    }
}

impl Env {
    fn set_in_map(&self, vm: &VirtualMachine) {
        // A thread that starts a worker copies the map under this lock.
        let _slots = vm.proxy_env_storage.lock();
        // SAFETY: until this returns, nothing reaches the loader but through `map`.
        let map = unsafe { &mut vm.transpiler.env_mut().map };
        self.in_map.set(map.map.get(NAME).cloned());
        map.put(NAME, VALUE);
    }

    fn set_in_process_env(&self, vm: &VirtualMachine, keeps_previous: bool) -> JsResult<()> {
        let global = vm.global();
        for (&object, kept) in OBJECTS.iter().zip(&self.in_process_env) {
            let mut previous = bun_core::String::DEAD;
            let is_stored = bun_jsc::from_js_host_call_generic(global, || {
                Bun__ProcessEnv__exchange(
                    global,
                    object,
                    &bun_core::String::static_(NAME),
                    None,
                    &bun_core::String::static_(VALUE),
                    &mut previous,
                )
            })?;
            bun_core::scoped_log!(vitest_scope, "set VITEST, process.env: {}", is_stored);
            let previous = (!previous.is_dead()).then(|| Box::from(previous.to_utf8().slice()));
            kept.set((is_stored && keeps_previous).then_some(previous));
        }
        Ok(())
    }

    fn put_back(&self, vm: &VirtualMachine) -> JsResult<()> {
        let in_map = self.in_map.take();
        {
            let _slots = vm.proxy_env_storage.lock();
            // SAFETY: until the block ends, nothing reaches the loader but through `map`.
            let map = unsafe { &mut vm.transpiler.env_mut().map };
            match &in_map {
                // With the files that gave the value, which `put` would forget.
                Some(value) => map.map.put(NAME, value.clone()),
                None => map.remove(NAME),
            }
        }
        let global = vm.global();
        // A `process.env` that the runner did not store into was made from the map, and an object in its place from that.
        let mut fallback = in_map.map(|it| it.value);
        for (&object, kept) in OBJECTS.iter().zip(&self.in_process_env) {
            let previous = kept.take().unwrap_or(fallback);
            let value = match &previous {
                Some(value) => bun_core::String::clone_utf8(value),
                None => bun_core::String::DEAD,
            };
            fallback = previous;
            let mut replaced = bun_core::String::DEAD;
            // Only the runner's own value goes: not one that a test or a preload has assigned since.
            let is_stored = bun_jsc::from_js_host_call_generic(global, || {
                Bun__ProcessEnv__exchange(
                    global,
                    object,
                    &bun_core::String::static_(NAME),
                    Some(&bun_core::String::static_(VALUE)),
                    &value,
                    &mut replaced,
                )
            })?;
            bun_core::scoped_log!(vitest_scope, "put VITEST back, process.env: {}", is_stored);
        }
        Ok(())
    }
}
