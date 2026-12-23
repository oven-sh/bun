//! `bun test --global-setup` and `[test] globalSetup`: modules that run once per `bun test`, in a process that runs no test
//! file. So what closes a test file's leftovers never reaches what a setup function opened.
//!
//! With `--parallel` that process is the coordinator. Without, it starts `bun test` again with the same arguments, and that
//! process runs the files as it does without `--global-setup`: see `supervise`.
//!
//! The module contract is Vitest's. The default export, or else `setup`, gets `{ provide }`. What it returns, or else
//! `teardown`, runs after the last test file. A test file reads what `provide()` took with `inject()` from "vitest".

use core::cell::{Cell, OnceCell, RefCell};
use core::ptr::NonNull;
use std::collections::BTreeMap;

use bstr::BStr;
use bun_core::Output;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::event_loop::TopLevelWaitError;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    JSFunction, JSGlobalObject, JSPropertyIterator, JSValue, JsError, JsResult,
    PropertyIteratorOptions, SerializeFor, Strong, StrongCell, js_promise,
};
use bun_ptr::Interned;
use bun_removable_features::{Feature, is_removed, removable_body_behind_value};
use bun_resolver::fs::FileSystem;
use bun_sys::Fd;

use super::parallel::frame::{self, Frame};
use super::parallel::worker::{SpawnContext, Worker};
use crate::api::bun::process::Status;
use crate::generated_bindgen::jest::Bun__Jest__provide;
use crate::removed_feature::throw_for_removed_feature;
use crate::test_command::CommandLineReporter;
use crate::test_runner::bun_test;
use crate::test_runner::jest::Jest;

/// On the `TestRunner`. In the process that runs the setup modules: what they provided, and their teardown functions. In a
/// process that runs test files: the copy of the values that it was sent.
#[derive(Default)]
pub(crate) struct GlobalSetup {
    /// Per key, as `Frame` writes strings: the key in UTF-8, then the structured clone of the value.
    entries: RefCell<Vec<u8>>,
    /// How often `entries` changed in the process that runs the setup modules. Zero: nothing was provided.
    generation: Cell<u32>,
    /// By key, what `inject()` has read in the global `injected_in`, so that every call for a key gives the same value.
    injected: StrongCell,
    injected_in: Cell<Option<NonNull<JSGlobalObject>>>,
    /// Of the modules that set up, in the order of the modules.
    teardowns: RefCell<Vec<Strong>>,
    /// What the setup functions did to `process.env`: per variable its new value, or `None` if they deleted it.
    environment_changes: RefCell<Vec<(Vec<u8>, Option<Vec<u8>>)>>,
    /// This process runs the setup modules, and no test file.
    pub(crate) runs_setup: Cell<bool>,
    /// Once that process has reported the run: the exit code that the test files give the run, which is 0 if they
    /// passed. What a setup module set as `process.exitCode` is not in it. See `keep_failure`.
    code_of_run: Cell<Option<u8>>,
    /// In the process that `supervise` started: the channel to the one that ran the setup modules.
    supervisor: OnceCell<SupervisorLink>,
    /// In that process: how many of the errors in what the setup modules left running are counted here.
    errors_counted: Cell<u32>,
    /// Where the setup functions left the process, if not where `bun test` runs. The teardown functions run there.
    directory_of_setup: RefCell<Option<Box<[u8]>>>,
    /// In the process that runs the setup modules: the first test file of the run. It is `process.argv[1]` there, as it
    /// is in a preload, because that process has no main module.
    first_test_file: Cell<Option<Interned>>,
    /// In that process, with `--parallel`: the pids of the workers that run. Each leads a process group. `None` in any
    /// other process. On Windows a job ends what the workers started.
    #[cfg(unix)]
    worker_groups: RefCell<Option<Vec<i32>>>,
}

/// How a run with setup modules ended, for `GlobalSetup::finish`.
#[derive(Clone, Copy)]
pub(crate) enum Ending {
    /// The test files ran, or could not: the teardown functions run.
    Complete,
    /// A signal ended the run. As in Vitest and Jest, the teardown functions do not run then.
    Interrupted,
    /// A signal ended the process that ran every test file, and this one ends the same way.
    KilledBy(u8),
}

/// What a `Provided` frame has ahead of the values: the count of their changes and the count of errors.
const PROVIDED_HEADER_LEN: usize = 2 * size_of::<u32>();

/// The variables of `process.env`, by name.
type Environment = BTreeMap<Vec<u8>, Vec<u8>>;

fn push_str(entries: &mut Vec<u8>, bytes: &[u8]) {
    entries.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    entries.extend_from_slice(bytes);
}

impl GlobalSetup {
    /// The last value of a key replaces the earlier ones.
    fn provide(&self, global: &JSGlobalObject, key: &[u8], clone: &[u8]) -> JsResult<()> {
        let mut entries = self.entries.borrow_mut();
        let mut kept = Vec::with_capacity(entries.len() + 8 + key.len() + clone.len());
        let mut rd = frame::Reader { p: &entries };
        while !rd.p.is_empty() {
            let (earlier_key, earlier_clone) = (rd.str(), rd.str());
            if earlier_key != key {
                push_str(&mut kept, earlier_key);
                push_str(&mut kept, earlier_clone);
            }
        }
        push_str(&mut kept, key);
        push_str(&mut kept, clone);
        // They reach a process as one frame.
        if kept.len() + PROVIDED_HEADER_LEN > frame::MAX_PAYLOAD as usize {
            return Err(global.throw(format_args!(
                "Cannot provide \"{}\" because the provided values would be larger than {} MB",
                BStr::new(key),
                frame::MAX_PAYLOAD / (1024 * 1024)
            )));
        }
        *entries = kept;
        self.generation.update(|n| n.wrapping_add(1).max(1));
        // `inject()` in this process gives the new value.
        self.forget_injected();
        Ok(())
    }

    /// Sends `process` the values if it has older ones or none. `answers`: a `Ready` asked, so a frame goes out even if the
    /// process has them as they are now.
    pub(crate) fn send_to(&self, process: &Worker, frame: &mut Frame, answers: bool) {
        let generation = self.generation.get();
        let is_current = process.provided_generation.replace(generation) == generation;
        if is_current && !answers {
            return;
        }
        // The values can be large, and the frame of the caller keeps its size.
        let mut frame_of_entries = Frame::default();
        let frame = if is_current {
            frame
        } else {
            &mut frame_of_entries
        };
        frame.begin(frame::Kind::Provided);
        frame.u32(generation);
        frame.u32(Jest::runner().map_or(0, |runner| runner.unhandled_errors_between_tests.get()));
        if !is_current {
            frame.bytes(&self.entries.borrow());
        }
        process.ipc.send(frame.finish());
    }

    /// A process that runs test files: the payload of a `Provided`. Returns how many errors there were so far in what the
    /// setup modules left running.
    pub(crate) fn receive(&self, rd: &mut frame::Reader) -> u32 {
        let (generation, errors) = (rd.u32(), rd.u32());
        if self.generation.replace(generation) != generation {
            rd.p.clone_into(&mut self.entries.borrow_mut());
            self.forget_injected();
        }
        errors
    }

    /// The next test file runs in another global.
    pub(crate) fn forget_injected(&self) {
        self.injected.clear();
    }

    fn inject(&self, global: &JSGlobalObject, key: JSValue) -> JsResult<JSValue> {
        let key = key.to_bun_string(global)?;
        // Another realm of the same file gets clones of its own.
        let injected = (self.injected.get())
            .filter(|_| self.injected_in.get() == Some(NonNull::from(global)))
            .unwrap_or_else(|| {
                let injected = JSValue::create_empty_object_with_null_prototype(global);
                self.injected.set(Strong::create(injected, global));
                self.injected_in.set(Some(NonNull::from(global)));
                injected
            });
        if let Some(value) = injected.get_own(global, &key)? {
            return Ok(value);
        }
        let clone = {
            let utf8 = key.to_utf8();
            let entries = self.entries.borrow();
            let mut rd = frame::Reader { p: &entries };
            let mut found = None;
            while !rd.p.is_empty() && found.is_none() {
                let (provided_key, clone) = (rd.str(), rd.str());
                found = (provided_key == utf8.slice()).then(|| clone.to_vec());
            }
            found
        };
        let Some(clone) = clone else {
            return Ok(JSValue::UNDEFINED);
        };
        throw_if_clones_are_removed(global)?;
        let value = removable_body_behind_value!(ExternalSerializedValues, {
            JSValue::deserialize(&clone, global, SerializeFor::AnotherProcess)
        })?;
        injected.put_may_be_index(global, &key, value)?;
        Ok(value)
    }

    /// The process that `supervise` started: takes its end of the channel, which is descriptor 3, and returns the test
    /// files that it is to run. The process that ran the setup modules chose them, and what the setup functions did
    /// does not change the choice. The variables that they deleted from `process.env` leave the environment here: an
    /// env file that this process has read may have set one again. `BUN_OPTIONS` gets the value that the setup functions
    /// gave it: this process started with the flags that the other one started with.
    pub(crate) fn adopt_supervisor(&'static self, vm: &VirtualMachine) -> Vec<Interned> {
        let link = self.supervisor.get_or_init(SupervisorLink::default);
        let start = vm.run_with_api_lock(|| {
            link.adopt(vm);
            link.exchange(vm, Wanted::TestFiles)
        });
        let start = start.unwrap_or_else(|| exit_without_supervisor());
        let mut rd = frame::Reader { p: &start };
        // SAFETY: the loader lives as long as the process, and nothing else borrows it here.
        let env = unsafe { &mut *vm.transpiler.get().env };
        for _ in 0..rd.u32() {
            env.map.remove(rd.str());
        }
        if rd.u32() != 0 {
            env.map.put(BUN_OPTIONS, rd.str());
        }
        let mut files = Vec::new();
        while !rd.p.is_empty() {
            let path = FileSystem::get().filename_store.append_slice(rd.str());
            files.push(Interned::from_static(bun_core::handle_oom(path)));
        }
        files
    }

    /// The process that `supervise` started, ahead of each test file and after the last: asks for the values as they are
    /// now, and for the errors in what the setup modules left running. A file keeps the values that it started with.
    pub(crate) fn ask_supervisor(&self, vm: &VirtualMachine) {
        let Some(link) = self.supervisor.get() else {
            return;
        };
        let answer = link.exchange(vm, Wanted::Provided);
        let answer = answer.unwrap_or_else(|| exit_without_supervisor());
        let errors = self.receive(&mut frame::Reader { p: &answer });
        // They fail this run, and its report is the one that says so.
        let new = errors - self.errors_counted.replace(errors);
        if let Some(runner) = Jest::runner() {
            runner.unhandled_errors_between_tests.update(|n| n + new);
        }
    }

    /// The first frame for the process that `supervise` starts to run `files`. `with_env_files` is as for
    /// `environment_of_test_process`, which leaves out what this frame sets.
    pub(crate) fn start_frame(
        &self,
        files: &[Interned],
        with_env_files: Option<&bun_dotenv::Map>,
    ) -> Frame {
        let mut frame = Frame::default();
        let changes = self.environment_changes.borrow();
        let deleted = || changes.iter().filter(|(_, value)| value.is_none());
        let flags_after_start: Option<&[u8]> = match with_env_files {
            Some(map) => map.get(BUN_OPTIONS),
            None => (changes.iter())
                .find(|(name, _)| has_flags(name))
                .and_then(|(_, value)| value.as_deref()),
        };
        frame.begin(frame::Kind::TestFiles);
        frame.u32(deleted().count() as u32);
        for (name, _) in deleted() {
            frame.str(name);
        }
        frame.u32(flags_after_start.is_some() as u32);
        if let Some(flags) = flags_after_start {
            frame.str(flags);
        }
        for file in files {
            frame.str(file.as_bytes());
        }
        frame
    }

    /// Loads the modules and runs their setup functions. If one fails, no test file runs: the modules that did set up are torn
    /// down and the process exits.
    ///
    /// `cwd` is where `bun test` runs. If a setup function leaves the process in another directory, it is put back, so
    /// that the reports are written where they are without setup modules. `finish` returns to that directory.
    ///
    /// The caller holds no reference to the env loader: the setup functions write to it. `files` are the test files of
    /// the run.
    #[optimize(size)]
    pub(crate) fn run(
        &self,
        vm: &VirtualMachine,
        modules: &[Box<[u8]>],
        cwd: &[u8],
        files: &[Interned],
    ) {
        self.runs_setup.set(true);
        #[cfg(unix)]
        self.worker_groups.replace(Some(Vec::new()));
        self.first_test_file.set(files.first().copied());
        vm.on_unhandled_rejection_ctx.set(None);
        vm.on_unhandled_rejection.set(on_unhandled_rejection);
        // The contract of the modules is Vitest's: an error that nothing handles goes to their `process.on()` listeners
        // first, as it does while a test from "vitest" runs.
        vm.runs_global_setup.set(true);
        // No main module ever loads here. What the setup modules import loads as the imports of one do: a file of an
        // unknown type is a file, not a script.
        if !vm.transpiler.get().options.disable_transpilation {
            vm.has_loaded.set(true);
        }

        let global = vm.global();
        let set_up = (|| -> Result<(), Failure<'_>> {
            let last = modules.last().map_or(&b""[..], |module| &**module);
            let of_environment = |thrown| Failure {
                module: last,
                thrown: Some(global.take_exception(thrown)),
            };
            let before = read_environment(global).map_err(of_environment)?;
            self.set_up(vm, modules, cwd)?;
            let after = read_environment(global).map_err(of_environment)?;
            // Only now: a setup function that sets a variable of a proxy on `process.env` writes to the loader.
            // SAFETY: the loader lives as long as the process, and nothing else borrows it here.
            let env = unsafe { &mut *vm.transpiler.get().env };
            let mut changes = self.environment_changes.borrow_mut();
            for (name, value) in &after {
                if before.get(name) != Some(value) {
                    env.map.put(name, value);
                    changes.push((name.clone(), Some(value.clone())));
                }
            }
            for name in before.keys().filter(|name| !after.contains_key(*name)) {
                env.map.remove(name);
                changes.push((name.clone(), None));
            }
            Ok(())
        })();
        if let Err(failure) = set_up {
            match failure.thrown {
                Some(thrown) => bun_test::print_error(vm, global, thrown, None),
                None => {
                    let _ = vm.log.print(Output::error_writer());
                }
            }
            bun_core::pretty_errorln!(
                "<r><red>error<r>: globalSetup {} failed, so no test file was run",
                bun_core::fmt::format_json_string_latin1(failure.module),
            );
            self.finish(vm, Ending::Complete, 1);
        }
        let left_in: Box<[u8]> = FileSystem::get().top_level_dir().into();
        if *left_in != *cwd {
            if let Err(error) = vm.set_process_cwd(&bun_core::ZBox::from_bytes(cwd)) {
                // The reports would be written where the setup functions left the process. It is still there, and so
                // are the teardown functions.
                Output::err(
                    error,
                    "globalSetup left the directory {}, and bun test could not return to it, so no test file was run",
                    (bun_core::fmt::format_json_string_latin1(cwd),),
                );
                self.finish(vm, Ending::Complete, 1);
            }
            self.directory_of_setup.replace(Some(left_in));
        }
    }

    /// The coordinator has started a worker, which leads the process group `pid`.
    #[cfg(unix)]
    pub(crate) fn worker_started(&self, pid: i32) {
        if let Some(groups) = &mut *self.worker_groups.borrow_mut() {
            groups.push(pid);
        }
    }

    /// The coordinator has reaped the worker, and has ended what a test file of it left running.
    #[cfg(unix)]
    pub(crate) fn worker_ended(&self, pid: i32) {
        if let Some(groups) = &mut *self.worker_groups.borrow_mut() {
            groups.retain(|group| *group != pid);
        }
    }

    /// `process.argv[1]` and `Bun.argv[1]` in the process that runs the setup modules.
    pub(crate) fn script_of_argv(&self) -> Option<Interned> {
        self.first_test_file.get()
    }

    /// The environment for the process that `supervise` starts: that of this process as it was started, with what the
    /// setup functions did to `process.env`. That process reads the env files itself, as it does without setup modules.
    /// If it cannot, `with_env_files` has what this process has read, and that is its environment.
    ///
    /// `BUN_OPTIONS` is as this process got it: that process is to start with the same flags. What the setup functions
    /// did to the variable reaches it with the test files.
    pub(crate) fn environment_of_test_process(
        &self,
        with_env_files: Option<&bun_dotenv::Map>,
    ) -> bun_core::CStringList {
        let changes = self.environment_changes.borrow();
        let is_changed = |name: &[u8]| {
            changes
                .iter()
                .any(|(changed, _)| is_same_name(changed, name))
        };
        let name_of = |entry: &'static [u8]| {
            bun_core::strings::split_once_char(entry, b'=').map_or(entry, |it| it.0)
        };
        let inherited = || {
            // SAFETY: nothing changes the environment while this process waits for the one that it starts with the copy.
            unsafe { bun_sys::environ() }
                .iter()
                .map(|entry| entry.to_cstr().to_bytes())
        };
        let at_start = inherited()
            .filter(|entry| has_flags(name_of(entry)))
            .map(|entry| [entry, b"", b""]);
        // The list is made in two passes, and wants to know how many there are.
        let mut entries: Vec<[&[u8]; 3]> = at_start.collect();
        match with_env_files {
            Some(map) => entries.extend(
                (map.map.iter())
                    .filter(|(name, _)| !has_flags(name))
                    .map(|(name, value)| [&**name, b"=", &*value.value]),
            ),
            None => {
                entries.extend(
                    inherited()
                        .filter(|entry| {
                            let name = name_of(entry);
                            // Descriptor 3 of that process is the channel to this one.
                            !has_flags(name)
                                && !is_changed(name)
                                && !bun_dotenv::env_loader::is_ipc_channel_key(name)
                        })
                        .map(|entry| [entry, b"", b""]),
                );
                entries.extend(
                    (changes.iter())
                        .filter(|(name, _)| !has_flags(name))
                        .filter_map(|(name, value)| Some([&**name, b"=", &**value.as_ref()?])),
                );
            }
        }
        bun_core::CStringList::from_parts(entries.iter().copied())
    }

    fn set_up<'a>(
        &self,
        vm: &VirtualMachine,
        modules: &'a [Box<[u8]>],
        cwd: &[u8],
    ) -> Result<(), Failure<'a>> {
        let global = vm.global();
        // As Vitest does: every module is loaded before the first setup function runs.
        let mut loaded = Vec::with_capacity(modules.len());
        for module in modules {
            loaded.push(load(vm, module, cwd)?);
        }
        let project = JSValue::create_empty_object(global, 1);
        let provide =
            JSFunction::create(global, "provide", Bun__Jest__provide, 2, Default::default());
        project.put(global, b"provide", provide);
        let project = Strong::create(project, global);
        for (module, Module { setup, teardown }) in modules.iter().zip(loaded) {
            let fail = |thrown| Failure {
                module,
                thrown: Some(thrown),
            };
            let returned = match setup {
                Some(setup) => {
                    let called = setup
                        .get()
                        .call(global, JSValue::UNDEFINED, &[project.get()]);
                    settle(vm, "The setup function", called).map_err(fail)?
                }
                None => JSValue::UNDEFINED,
            };
            let teardown = match teardown {
                Some(teardown) => Some(teardown),
                None if returned.is_undefined_or_null() => None,
                None if returned.is_callable() => Some(Strong::create(returned, global)),
                None => {
                    return Err(fail(global.create_type_error_instance(format_args!(
                        "invalid return value in globalSetup file {}. Must return a function",
                        BStr::new(module)
                    ))));
                }
            };
            self.teardowns.borrow_mut().extend(teardown);
        }
        Ok(())
    }

    /// Runs the teardown functions, those of the last module first. An error of one is printed and fails a run that
    /// passed, and the others still run. So does an error in what one started and did not await, if it is there by the
    /// time the function has returned.
    #[optimize(size)]
    fn tear_down(&self, vm: &VirtualMachine) {
        let global = vm.global();
        loop {
            let Some(teardown) = self.teardowns.borrow_mut().pop() else {
                break;
            };
            let called = teardown.get().call(global, JSValue::UNDEFINED, &[]);
            if let Err(thrown) = settle(vm, "The teardown function", called) {
                bun_test::print_error(vm, global, thrown, None);
                // At once: the next teardown function may end the process.
                if self.code_of_run.get() == Some(0) {
                    self.code_of_run.set(Some(1));
                }
            }
            // What the function started and did not await may have failed already. A rejection that nothing handles is
            // reported by a turn of the event loop, and `settle` turns it only while it waits.
            vm.event_loop().tick();
        }
        Output::flush();
    }

    /// Ends the process that ran the setup modules, once the run is reported. `code_of_run` is the exit code that the test
    /// files give the run: 0 if they passed.
    ///
    /// The exit code is `vm.exit_handler.exit_code`, which the setup and teardown functions can set as `process.exitCode`.
    /// A code that is not 0 from the test files replaces what a setup function set, and nothing can make that run pass.
    /// A teardown function that fails, or an error in what the setup modules left running, makes a run that passed fail.
    /// The `process.on("exit")` listeners of the setup modules run.
    ///
    /// The teardown functions and those listeners run in the directory in which the setup functions left the process:
    /// a path that is relative to it still leads to what setup started.
    pub(crate) fn finish(&self, vm: &VirtualMachine, ending: Ending, code_of_run: u8) -> ! {
        self.code_of_run.set(Some(code_of_run));
        if code_of_run != 0 {
            vm.exit_handler.exit_code.set(code_of_run);
        }
        let mut is_where_setup_left = true;
        if let Some(directory) = self.directory_of_setup.take()
            && let Err(error) = vm.set_process_cwd(&bun_core::ZBox::from_bytes(&directory))
        {
            is_where_setup_left = false;
            if let Ending::Complete = ending {
                // A relative path of a teardown function would lead to other files here.
                Output::err(
                    error,
                    "bun test could not return to the directory {}, in which globalSetup left the process, so the teardown functions did not run",
                    (bun_core::fmt::format_json_string_latin1(&directory),),
                );
                if self.code_of_run.get() == Some(0) {
                    self.code_of_run.set(Some(1));
                }
            }
        }
        if let Ending::Complete = ending
            && is_where_setup_left
        {
            vm.run_with_api_lock(|| self.tear_down(vm));
        }
        self.keep_failure(vm);
        Output::flush();
        vm.exit_handler.skip_exit_listeners.set(false);
        vm.exit_handler.requested.set(true);
        vm.run_with_api_lock(|| {
            vm.on_exit();
            self.keep_failure(vm);
            if let Ending::KilledBy(signal) = ending {
                die_of(signal);
            }
            vm.global_exit()
        })
    }

    /// In the process that runs the setup modules, where it is about to end: a run that failed does not exit with 0,
    /// whatever a teardown function or an exit listener set as `process.exitCode`. `process.exit()` comes by here too.
    /// Ahead of `finish` it ends a run whose test files have not all run, and that run has failed.
    pub(crate) fn keep_failure(&self, vm: &VirtualMachine) {
        if !self.runs_setup.get() {
            return;
        }
        let exit_code = &vm.exit_handler.exit_code;
        let Some(code_of_run) = self.code_of_run.get() else {
            // Nothing else ends them here. The kernel ends at most the workers with this process, and they are to end
            // what their test files started: a server, a browser.
            #[cfg(unix)]
            for pid in self.worker_groups.take().unwrap_or_default() {
                super::parallel::coordinator::terminate_process_group(pid);
            }
            if exit_code.get() == 0 {
                bun_core::pretty_errorln!(
                    "<r><red>error<r>: a globalSetup module ended the process with code 0 before the test run ended, so the run fails",
                );
                Output::flush();
                exit_code.set(1);
            }
            return;
        };
        let errors = Jest::runner().map_or(0, |runner| runner.unhandled_errors_between_tests.get());
        let failure = match (code_of_run, errors) {
            (0, 0) => return,
            (0, _) => 1,
            (code, _) => code,
        };
        if exit_code.get() == 0 {
            exit_code.set(failure);
        }
    }
}

/// Ends this process as `signal` ended the one that it waited for, so that what started it sees the same.
fn die_of(signal: u8) -> ! {
    #[cfg(unix)]
    bun_core::Global::raise_ignoring_panic_handler_raw(signal.into());
    #[cfg(not(unix))]
    {
        let _ = signal;
        bun_spawn::ctrl_c::exit_like_child()
    }
}

#[cold]
fn exit_without_supervisor() -> ! {
    // Where the kernel does not end this process with that one, this is how it learns that nothing waits for it. A test
    // file that closed descriptor 3 comes here too.
    Output::err_generic(
        "lost the channel to the process that ran the globalSetup modules, which is file descriptor 3",
        (),
    );
    bun_core::Global::exit(1)
}

/// What the process that `supervise` started reads from its channel.
#[derive(Clone, Copy)]
enum Wanted {
    /// The first frame. The other process sends it by itself.
    TestFiles,
    /// The answer to a `Ready`.
    Provided,
}

impl Wanted {
    /// The frame to send first, and the frame to wait for.
    fn frames(self) -> (Option<frame::Kind>, frame::Kind) {
        match self {
            Wanted::TestFiles => (None, frame::Kind::TestFiles),
            Wanted::Provided => (Some(frame::Kind::Ready), frame::Kind::Provided),
        }
    }
}

/// In the process that `supervise` started: its end of the channel to the process that ran the setup modules.
///
/// It is read and written without the event loop. Between two test files nothing runs of what a test file left behind,
/// as nothing runs there without setup modules.
#[cfg(unix)]
#[derive(Default)]
struct SupervisorLink;

#[cfg(unix)]
impl SupervisorLink {
    const END: Fd = Fd::from_native(3);

    fn adopt(&self, _: &VirtualMachine) {}

    /// Returns the payload of the next frame that is `wanted`, after it has asked for it. `None`: the channel is gone.
    fn exchange(&self, _: &VirtualMachine, wanted: Wanted) -> Option<Vec<u8>> {
        let (send, want) = wanted.frames();
        // A test file may have closed the descriptor, and what it opened next has the number.
        let is_socket = bun_sys::fstat(Self::END)
            .is_ok_and(|stat| stat.st_mode as u32 & libc::S_IFMT as u32 == libc::S_IFSOCK as u32);
        if !is_socket {
            return None;
        }
        if let Some(kind) = send {
            let mut frame = Frame::default();
            frame.begin(kind);
            bun_sys::write_all_to_stdio(Self::END, frame.finish()).ok()?;
        }
        loop {
            let mut header = [0u8; frame::HEADER_LEN];
            Self::read_exact(&mut header)?;
            let (len, kind) = header.split_at(size_of::<u32>());
            let len = u32::from_le_bytes(len.try_into().ok()?);
            if len > frame::MAX_PAYLOAD {
                return None;
            }
            let mut payload = vec![0u8; len as usize];
            Self::read_exact(&mut payload)?;
            if frame::Kind::try_from(kind[0]) == Ok(want) {
                return Some(payload);
            }
        }
    }

    fn read_exact(mut buffer: &mut [u8]) -> Option<()> {
        while !buffer.is_empty() {
            match bun_sys::read(Self::END, buffer) {
                Ok(0) => return None,
                Ok(count) => buffer = &mut buffer[count..],
                Err(error) if error.get_errno() == bun_sys::E::EAGAIN => {
                    let mut readable = [bun_sys::posix::PollFd {
                        fd: Self::END.native(),
                        events: bun_sys::posix::POLL_IN,
                        revents: 0,
                    }];
                    bun_sys::posix::poll(&mut readable, -1).ok()?;
                }
                Err(_) => return None,
            }
        }
        Some(())
    }
}

/// On Windows the end of the channel is a pipe on the event loop, as it is in a worker of `--parallel`.
#[cfg(windows)]
#[derive(Default)]
struct SupervisorLink(super::parallel::runner::CoordinatorLink);

#[cfg(windows)]
impl SupervisorLink {
    fn adopt(&'static self, vm: &VirtualMachine) {
        use super::parallel::channel::Channel;
        let end = bun_sys::File::from_fd(Fd::from_crt(3));
        if !Channel::adopt(bun_uws_sys::thunk::ExtSlot::from(&self.0.channel), vm, end) {
            exit_without_supervisor();
        }
    }

    fn exchange(&self, vm: &VirtualMachine, wanted: Wanted) -> Option<Vec<u8>> {
        let (send, want) = wanted.frames();
        let channel = &self.0.channel;
        if let Some(kind) = send {
            self.0.emit(kind, |_| {});
        }
        let mut payload = None;
        // The channel holds no reference on the loop, and a loop that nothing holds polls without sleeping.
        let _waits = bun_io::JsKeepAlive::active();
        // What a test file left behind runs in this wait, with no test file to take its errors. They count for the run.
        let handler = vm.on_unhandled_rejection.replace(on_unhandled_rejection);
        super::parallel::runner::tick_until(vm, || {
            if let Some(mut incoming) = channel.take_incoming() {
                while let Some((kind, rd)) = incoming.next_frame() {
                    if kind == want {
                        payload = Some(rd.p.to_vec());
                    }
                }
                channel.restore_incoming(incoming);
            }
            payload.is_some() || channel.done.get()
        });
        vm.on_unhandled_rejection.set(handler);
        payload
    }
}

/// `process.env` as scripts see it now. They may have replaced the object.
fn read_environment(global: &JSGlobalObject) -> JsResult<Environment> {
    let mut variables = Environment::new();
    let Some(process) = global.to_js_value().get(global, "process")? else {
        return Ok(variables);
    };
    let Some(env) = process.get(global, "env")? else {
        return Ok(variables);
    };
    let Some(object) = env.get_object() else {
        return Ok(variables);
    };
    let options = PropertyIteratorOptions {
        skip_empty_name: true,
        include_value: true,
    };
    let own = JSPropertyIterator::init(global, object, options)?;
    while let Some((name, value)) = own.next()? {
        if !value.is_undefined() {
            let value = value.to_bun_string(global)?;
            variables.insert(name.to_utf8().to_vec(), value.to_utf8().to_vec());
        }
    }
    // On Windows the object does not list these, and reads them.
    for name in [
        "TZ",
        "NODE_TLS_REJECT_UNAUTHORIZED",
        "BUN_CONFIG_VERBOSE_FETCH",
    ] {
        if !variables.contains_key(name.as_bytes())
            && let Some(value) = env.get(global, name)?
        {
            let value = value.to_bun_string(global)?;
            variables.insert(name.into(), value.to_utf8().to_vec());
        }
    }
    Ok(variables)
}

fn throw_if_clones_are_removed(global: &JSGlobalObject) -> JsResult<()> {
    if is_removed(Feature::ExternalSerializedValues) {
        return Err(throw_for_removed_feature(
            global,
            Feature::ExternalSerializedValues,
        ));
    }
    Ok(())
}

/// `provide(key, value)` of the object that a setup function gets.
pub(crate) fn provide(cx: &mut JsScope<'_>, key: JsLocal<'_>, value: JsLocal<'_>) -> JsResult<()> {
    let global = cx.global();
    let Some(runner) = Jest::runner() else {
        return Ok(());
    };
    let key = key.to_js().to_bun_string(global)?;
    let key = key.to_utf8();
    throw_if_clones_are_removed(global)?;
    let clone = removable_body_behind_value!(ExternalSerializedValues, {
        value
            .to_js()
            .serialize(global, SerializeFor::AnotherProcess)
    });
    let clone = match clone {
        Ok(clone) => clone,
        // The message is Vitest's, and so is the reason as the `cause`.
        Err(reason @ JsError::Thrown) => {
            let reason = global.take_exception(reason).to_error();
            let error = global.create_error_instance(format_args!(
                "Cannot provide \"{}\" because it's not serializable.",
                BStr::new(key.slice())
            ));
            error.put_non_enumerable(global, "cause", reason.unwrap_or(JSValue::UNDEFINED));
            return Err(global.throw_value(error));
        }
        Err(other) => return Err(other),
    };
    runner.global_setup.provide(global, key.slice(), &clone)
}

/// Vitest's `inject(key)`. `undefined` where no setup module provided the key, and in a run without `--global-setup`.
pub(crate) fn inject(cx: &mut JsScope<'_>, key: JsLocal<'_>) -> JsResult<JSValue> {
    match Jest::runner() {
        Some(runner) if runner.global_setup.generation.get() != 0 => {
            runner.global_setup.inject(cx.global(), key.to_js())
        }
        _ => Ok(JSValue::UNDEFINED),
    }
}

/// A setup module that did not get as far as the test files.
struct Failure<'a> {
    module: &'a [u8],
    /// `None`: the log has it.
    thrown: Option<JSValue>,
}

struct Module {
    setup: Option<Strong>,
    teardown: Option<Strong>,
}

fn load<'a>(vm: &VirtualMachine, module: &'a [u8], cwd: &[u8]) -> Result<Module, Failure<'a>> {
    let global = vm.global();
    let fail = |thrown| Failure {
        module,
        thrown: Some(thrown),
    };
    // An executable whose trimming removed the resolver refuses setup modules, as it refuses preloads.
    let promise = bun_removable_features::call_removable!(
        FileResolution,
        Abort,
        crate::jsc_hooks::import_global_setup,
        vm,
        module,
        cwd,
    )
    .map_err(|_| Failure {
        module,
        thrown: global.try_take_exception(),
    })?;
    promise.set_handled();
    let _ = vm
        .event_loop()
        .wait_at_top_level(|| promise.status() != js_promise::Status::Pending);
    let namespace = match promise.status() {
        js_promise::Status::Fulfilled => promise.result(global.vm()),
        js_promise::Status::Rejected => return Err(fail(promise.result(global.vm()))),
        js_promise::Status::Pending => {
            return Err(fail(global.create_error_instance(format_args!(
                "The globalSetup file {} never finished loading",
                BStr::new(module)
            ))));
        }
    };

    const EXPORTS: [&str; 3] = ["default", "setup", "teardown"];
    let mut exports = [None, None, None];
    for (export, name) in exports.iter_mut().zip(EXPORTS) {
        *export = namespace
            .get(global, name)
            .map_err(|thrown| fail(global.take_exception(thrown)))?
            .filter(|value| !value.is_undefined_or_null());
    }
    // A CommonJS module has its `exports` object as the default export, beside the names of that object. Then the names
    // count. (Vitest refuses such a module.)
    if let [Some(default), setup, teardown] = exports
        && !default.is_callable()
        && default.is_object()
        && (setup.is_some() || teardown.is_some())
    {
        let is_same = |name, export: Option<JSValue>| -> JsResult<bool> {
            let of_default = default.get(global, name)?;
            Ok(of_default.filter(|value| !value.is_undefined_or_null()) == export)
        };
        let is_exports_object =
            (|| Ok(is_same("setup", setup)? && is_same("teardown", teardown)?))()
                .map_err(|thrown: JsError| fail(global.take_exception(thrown)))?;
        if is_exports_object {
            exports[0] = None;
        }
    }
    for (export, name) in exports.iter().zip(EXPORTS) {
        if export.is_some_and(|value| !value.is_callable()) {
            return Err(fail(global.create_error_instance(format_args!(
                "invalid export in globalSetup file {}: {name} must be a function",
                BStr::new(module)
            ))));
        }
    }
    let hold = |export: Option<JSValue>| export.map(|value| Strong::create(value, global));
    match exports {
        [None, None, None] => Err(fail(global.create_error_instance(format_args!(
            "invalid globalSetup file {}. Must export setup, teardown or have a default export",
            BStr::new(module)
        )))),
        [default @ Some(_), ..] => Ok(Module {
            setup: hold(default),
            teardown: None,
        }),
        [None, setup, teardown] => Ok(Module {
            setup: hold(setup),
            teardown: hold(teardown),
        }),
    }
}

/// What `called` returned, once it has settled as `await` settles it. `Err` has what was thrown.
fn settle(vm: &VirtualMachine, what: &str, called: JsResult<JSValue>) -> Result<JSValue, JSValue> {
    let global = vm.global();
    let returned = called.map_err(|thrown| global.take_exception(thrown))?;
    let _protected = returned.protected();
    // Some thenables start their work in `then()`: a Bun Shell command, a `Bun.sql` query.
    let awaited = crate::test_runner::Expect::promise_to_await(global, &returned)
        .map_err(|thrown| global.take_exception(thrown))?;
    let Some(promise) = awaited else {
        return Ok(returned);
    };
    let _protected = promise.as_value().protected();
    let waited = vm
        .event_loop()
        .wait_at_top_level(|| promise.status() != js_promise::Status::Pending);
    match promise.status() {
        js_promise::Status::Fulfilled => Ok(promise.result(global.vm())),
        js_promise::Status::Rejected => Err(promise.result(global.vm())),
        js_promise::Status::Pending => Err(match waited {
            Err(nothing_left @ TopLevelWaitError::NothingLeft) => global.create_error_instance(
                format_args!("{what} of globalSetup never finished\nnote: {nothing_left}"),
            ),
            _ => global.create_error_instance(format_args!("{what} of globalSetup never finished")),
        }),
    }
}

/// Names of environment variables are the same in any case on Windows.
fn is_same_name(a: &[u8], b: &[u8]) -> bool {
    match cfg!(windows) {
        true => a.eq_ignore_ascii_case(b),
        false => a == b,
    }
}

/// The variable has flags, which Bun reads when it starts.
const BUN_OPTIONS: &[u8] = b"BUN_OPTIONS";

fn has_flags(name: &[u8]) -> bool {
    is_same_name(name, BUN_OPTIONS)
}

/// Whether one of the `--env-file` values names what this process alone can read: a pipe, which can be read once, a
/// descriptor that the process it starts does not get, or a path that is gone since `env` read variables from it. That
/// process then gets the variables that this one has read. A value is a list, as the loader reads it, and a path that
/// never led anywhere gives no variable to hand over.
///
/// Asked after the setup functions, just before that process starts: they can take minutes, and can remove the file.
pub(crate) fn is_env_file_of_this_process_alone<'p>(
    values: impl IntoIterator<Item = &'p [u8]>,
    env: &bun_dotenv::Loader,
) -> bool {
    let names_descriptor = |path: &[u8]| {
        [&b"/dev/fd/"[..], b"/proc/self/fd/", b"/dev/std"]
            .iter()
            .any(|prefix| path.starts_with(prefix))
    };
    let gave_variable = |path: &[u8]| {
        let path = bun_paths::Path::resolve(&[bun_core::top_level_dir(), path]).to_vec();
        (env.map.map.keys().iter())
            .flat_map(|name| env.files_of_variable(name).iter())
            .any(|file| **file == *path)
    };
    let is_read_once = |path: &[u8]| {
        // Only POSIX has a pipe with a path.
        #[cfg(unix)]
        if let Ok(stat) = bun_sys::stat(&bun_core::ZBox::from_bytes(path)) {
            return !matches!(
                bun_sys::kind_from_mode(stat.st_mode as _),
                bun_sys::FileKind::File | bun_sys::FileKind::Directory
            );
        }
        !bun_sys::exists(path) && gave_variable(path)
    };
    values
        .into_iter()
        .flat_map(|value| bun_core::strings::split(bun_core::strings::trim(value, b" "), b","))
        .any(|path| names_descriptor(path) || is_read_once(path))
}

/// What a setup module left running failed while the test files ran. It counts like an error between tests.
fn on_unhandled_rejection(vm: &VirtualMachine, global: &JSGlobalObject, rejection: JSValue) {
    // SAFETY: the VM owns the list, and nothing else borrows it on this thread while the handler runs.
    let exception_list =
        (vm.on_unhandled_rejection_exception_list.get()).map(|list| unsafe { &mut *list.as_ptr() });
    bun_test::print_error(vm, global, rejection, exception_list);
    if let Some(runner) = Jest::runner() {
        runner.unhandled_errors_between_tests.update(|n| n + 1);
    }
}

/// The signals that ask a process to end, in the process that `supervise` runs in, while the other process runs the test
/// files. That one is to end the run as it does without setup modules, so a signal that names this process alone is
/// passed on to it, and this one waits for it.
#[cfg(unix)]
mod signals {
    use core::ffi::{c_int, c_void};
    use core::sync::atomic::{AtomicBool, Ordering};

    pub(super) const PASSED_ON: [c_int; 4] =
        [libc::SIGINT, libc::SIGTERM, libc::SIGHUP, libc::SIGQUIT];
    static RECEIVED: [AtomicBool; 4] = [const { AtomicBool::new(false) }; 4];
    static TO_PASS_ON: [AtomicBool; 4] = [const { AtomicBool::new(false) }; 4];

    extern "C" fn note(signal: c_int, info: *const libc::siginfo_t, _: *const c_void) {
        let Some(index) = PASSED_ON.iter().position(|passed_on| *passed_on == signal) else {
            return;
        };
        RECEIVED[index].store(true, Ordering::SeqCst);
        // From the terminal (Ctrl+C, Ctrl+\): the other process has it too. Only Linux says who sent a signal. A hangup
        // of the terminal is passed on: the kernel sends it to the leader of the session alone.
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if signal != libc::SIGHUP && !info.is_null() {
            // SAFETY: with `SA_SIGINFO` the kernel passes a valid `siginfo_t`.
            let code = unsafe { (*info).si_code };
            if code == libc::SI_KERNEL {
                return;
            }
        }
        let _ = info;
        TO_PASS_ON[index].store(true, Ordering::SeqCst);
        // It is passed on at once: the wait of `supervise` ends, as it does for a signal that has a listener.
        if let Some(vm) = bun_jsc::virtual_machine::VirtualMachine::get_main_thread_vm() {
            // SAFETY: the VM and its event loop live as long as the process, and this reads only the loop pointer, which
            // is written once. Waking the loop is what `Bun__onPosixSignal` does in a handler: an atomic add, then one
            // system call that takes no lock of this process. That call is `write` to an eventfd on Linux, `mach_msg`
            // with a zero timeout on macOS, and `kevent64` with `NOTE_TRIGGER` on FreeBSD.
            unsafe { (*vm).event_loop() }.wakeup();
        }
    }

    /// Puts back what was there before, when dropped.
    pub(super) struct Guard(Vec<(c_int, libc::sigaction)>);

    /// `ignored` are the signals that this process was started to ignore. They are passed on too: a test file may listen
    /// for one. A setup module that had a listener for one left the default action, and the guard puts back `SIG_IGN`.
    pub(super) fn install(ignored: &[c_int]) -> Guard {
        let mut previous = Vec::with_capacity(PASSED_ON.len());
        for signal in PASSED_ON {
            let mut act: libc::sigaction = bun_core::ffi::zeroed();
            act.sa_sigaction = note as *const () as usize;
            act.sa_flags = libc::SA_SIGINFO;
            let mut before: libc::sigaction = bun_core::ffi::zeroed();
            // SAFETY: `note` has the signature that `SA_SIGINFO` asks for. It stores to atomics and wakes the event loop,
            // which is safe in a signal handler: see there.
            unsafe {
                libc::sigemptyset(&raw mut act.sa_mask);
                libc::sigaction(signal, &raw const act, &raw mut before);
            }
            if ignored.contains(&signal) && before.sa_sigaction == libc::SIG_DFL {
                before.sa_sigaction = libc::SIG_IGN;
            }
            previous.push((signal, before));
        }
        Guard(previous)
    }

    impl Drop for Guard {
        fn drop(&mut self) {
            for (signal, before) in &self.0 {
                // SAFETY: `install` got `before` from `sigaction` for this signal, or made it `SIG_IGN`.
                unsafe { libc::sigaction(*signal, before, core::ptr::null_mut()) };
            }
        }
    }

    /// The signals that came since the last call and that the other process has not got.
    pub(super) fn take_to_pass_on() -> impl Iterator<Item = c_int> {
        (PASSED_ON.into_iter().zip(&TO_PASS_ON))
            .filter(|(_, flag)| flag.swap(false, Ordering::SeqCst))
            .map(|(signal, _)| signal)
    }

    pub(super) fn was_received(signal: c_int) -> bool {
        (PASSED_ON.into_iter().zip(&RECEIVED))
            .any(|(passed_on, flag)| passed_on == signal && flag.load(Ordering::SeqCst))
    }
}

/// Of the signals that ask a process to end, those that this process ignores now. Asked before a setup module runs,
/// they are the ones that this process was started to ignore, as with `nohup`.
pub(crate) fn ignored_signals() -> impl Iterator<Item = i32> {
    #[cfg(unix)]
    return signals::PASSED_ON.into_iter().filter(|signal| {
        let mut action: libc::sigaction = bun_core::ffi::zeroed();
        // SAFETY: only reads the action of a valid signal into `action`.
        unsafe { libc::sigaction(*signal, core::ptr::null(), &raw mut action) };
        action.sa_sigaction == libc::SIG_IGN
    });
    #[cfg(not(unix))]
    core::iter::empty()
}

/// In the process that `supervise` started: ignores the signals that the process with the setup modules was started to
/// ignore. With `nohup`, a run without setup modules goes on when the terminal closes, and so does this one. That
/// process passes such a signal on all the same, and it has an effect here only if a test file listens for it.
pub(crate) fn ignore_signals(signals: u32) {
    #[cfg(unix)]
    for signal in (1..32).filter(|signal| signals & (1 << signal) != 0) {
        // SAFETY: `SIG_IGN` is a valid action for any signal number, and an invalid number only fails.
        unsafe { libc::signal(signal, libc::SIG_IGN) };
    }
    #[cfg(not(unix))]
    let _ = signals;
}

/// How long `supervise` waits at most before it looks for a signal to pass on, if the handler could not end the wait. A
/// signal by itself does not end it: the poll retries on `EINTR`.
const MS_BETWEEN_SIGNAL_CHECKS_OF_SUPERVISOR: i64 = 100;

/// `--global-setup` where one process runs every test file: without `--parallel`, or where that has nothing to share out.
/// This process has run the setup modules and has chosen `files`. It starts `bun test` again with the same arguments, on its
/// own terminal, and that process runs the files and reports as it does without `--global-setup`. This one answers what that
/// one asks, waits for it, and ends as that one ended. `frame` is the `start_frame`. `ignored_signals` are those that this
/// process was started to ignore, as with `nohup`: none of them ends this process or keeps the teardown functions from
/// running. This process holds no reference to the env loader while it waits: what the setup modules left running writes
/// to it.
#[optimize(size)]
pub(crate) fn supervise(
    reporter: &CommandLineReporter,
    vm: &VirtualMachine,
    spawn: &SpawnContext<'_>,
    mut frame: Frame,
    ignored_signals: &[i32],
) -> ! {
    let global_setup = &reporter.jest.global_setup;
    let mut process = Worker::new(vm, 0);
    Output::flush();
    // Ctrl+C on Windows reaches every process of the console, and nothing else sends a signal there.
    #[cfg(windows)]
    let in_foreground = {
        bun_spawn::ctrl_c::install();
        bun_spawn::ctrl_c::Child::enter()
    };
    let started = vm.run_with_api_lock(|| process.start(spawn));
    #[cfg(unix)]
    let passing_on = signals::install(ignored_signals);
    let status = vm.run_with_api_lock(|| {
        if let Err(error) = started {
            let what = "failed to start the process that runs the test files";
            Output::err(error, what, ());
            return None;
        }
        process.ipc.send(frame.finish());
        // That process starts with the default action for every signal, and ignores those of `ignored_signals` once it
        // has read its arguments. It has when it asks for the first time, and one of them that comes earlier waits.
        #[cfg(unix)]
        let (mut has_asked, mut held_back) = (false, Vec::new());
        loop {
            // Only while it has not been reaped: its pid may be another process's afterwards.
            if let Some(status) = process.process.as_ref().and_then(|child| child.status()) {
                break Some(status.clone());
            }
            #[cfg(unix)]
            for signal in signals::take_to_pass_on() {
                if !has_asked && ignored_signals.contains(&signal) {
                    held_back.push(signal);
                } else if let Some(child) = &process.process {
                    let _ = child.kill(signal as u8);
                }
            }
            vm.event_loop().tick();
            if let Some(mut incoming) = process.ipc.take_incoming() {
                while let Some((kind, _)) = incoming.next_frame() {
                    if kind == frame::Kind::Ready {
                        global_setup.send_to(&process, &mut frame, true);
                        #[cfg(unix)]
                        {
                            has_asked = true;
                        }
                    }
                }
                process.ipc.restore_incoming(incoming);
            }
            #[cfg(unix)]
            if has_asked && let Some(child) = &process.process {
                for signal in held_back.drain(..) {
                    let _ = child.kill(signal as u8);
                }
            }
            // Something in that process wrote to descriptor 3. It would wait for an answer that cannot come.
            if process.ipc.kill_pending.take()
                && let Some(child) = &process.process
            {
                let _ = child.kill(9);
            }
            if process
                .process
                .as_ref()
                .is_some_and(|child| child.has_exited())
            {
                continue;
            }
            crate::jsc_hooks::auto_tick_within(vm, Some(MS_BETWEEN_SIGNAL_CHECKS_OF_SUPERVISOR));
        }
    });

    let mut code_of_run = match &status {
        Some(Status::Exited(exited)) => exited.code,
        Some(Status::Signaled(signal)) => bun_sys::SignalCode(*signal).to_exit_code(),
        Some(Status::Err(_) | Status::Running) | None => 1,
    };
    let ends_this_process = |signal: u8| !ignored_signals.contains(&i32::from(signal));
    // A signal that reached this process too ends the run as it does without setup modules, unless this process ignores
    // it. Any other signal, or a wait for that process that failed, is a crash that it could not report.
    let crashed_alone = match &status {
        Some(Status::Signaled(signal)) => {
            #[cfg(unix)]
            let reached_this_process = signals::was_received((*signal).into());
            #[cfg(not(unix))]
            let reached_this_process = false;
            !(reached_this_process && ends_this_process(*signal))
        }
        Some(Status::Err(_)) => true,
        _ => false,
    };
    if crashed_alone && let Some(status) = &status {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: the process that runs the test files crashed: {}",
            super::parallel::coordinator::describe_status(status),
        );
    }
    if process.ipc.corrupt_frame.get() {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: something wrote to file descriptor 3 of the process that runs the test files, which is its channel to the process that ran the globalSetup modules",
        );
        code_of_run = 1;
    }

    // From here on a signal ends this process, also in a teardown function that does not return.
    #[cfg(unix)]
    let killed_by = {
        drop(passing_on);
        let of_child = match &status {
            Some(Status::Signaled(signal)) if signals::was_received((*signal).into()) => {
                Some(*signal)
            }
            _ => None,
        };
        // One that came after the other process had ended is this one's.
        let came_late = || signals::take_to_pass_on().map(|signal| signal as u8);
        of_child
            .filter(|signal| ends_this_process(*signal))
            .or_else(|| came_late().find(|signal| ends_this_process(*signal)))
    };
    #[cfg(windows)]
    let killed_by = {
        let was_interrupted = status
            .as_ref()
            .is_some_and(bun_spawn::ctrl_c::child_died_of_it);
        drop(in_foreground);
        was_interrupted.then_some(libc::SIGINT as u8)
    };
    global_setup.finish(
        vm,
        killed_by.map_or(Ending::Complete, Ending::KilledBy),
        code_of_run,
    )
}
