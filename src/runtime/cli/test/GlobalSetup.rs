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
use bun_spawn::ctrl_c;
use bun_sys::Fd;
use bun_uws_sys::thunk::ExtSlot;

use super::parallel::channel::Channel;
use super::parallel::frame::{self, Frame};
use super::parallel::runner::{CoordinatorLink, tick_until};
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
    /// In the process that `supervise` started: the channel to the one that ran the setup modules.
    supervisor: OnceCell<CoordinatorLink>,
    /// In that process: how many of the errors in what the setup modules left running are counted here.
    errors_counted: Cell<u32>,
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
        // They reach a process as one frame, behind the count.
        if kept.len() + size_of::<u32>() > frame::MAX_PAYLOAD as usize {
            return Err(global.throw(format_args!(
                "Cannot provide \"{}\" because the provided values would be larger than {} MB",
                BStr::new(key),
                frame::MAX_PAYLOAD / (1024 * 1024)
            )));
        }
        *entries = kept;
        self.generation.update(|n| n.wrapping_add(1).max(1));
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
    /// does not change the choice.
    pub(crate) fn adopt_supervisor(&'static self, vm: &VirtualMachine) -> Vec<Interned> {
        let link = self.supervisor.get_or_init(CoordinatorLink::default);
        let end = bun_sys::File::from_fd(Fd::from_crt(3));
        if !Channel::adopt(ExtSlot::from(&link.channel), vm, end) {
            exit_without_supervisor();
        }
        let mut files = None;
        vm.run_with_api_lock(|| {
            wait_for(link, vm, frame::Kind::TestFiles, |rd| {
                let mut paths = Vec::new();
                while !rd.p.is_empty() {
                    let path = FileSystem::get().filename_store.append_slice(rd.str());
                    paths.push(Interned::from_static(bun_core::handle_oom(path)));
                }
                files = Some(paths);
            });
        });
        files.unwrap_or_else(|| exit_without_supervisor())
    }

    /// The process that `supervise` started, ahead of each test file and after the last: asks for the values as they are
    /// now, and for the errors in what the setup modules left running. A file keeps the values that it started with.
    pub(crate) fn ask_supervisor(&self, vm: &VirtualMachine) {
        let Some(link) = self.supervisor.get() else {
            return;
        };
        link.emit(frame::Kind::Ready, |_| {});
        let mut errors = None;
        wait_for(link, vm, frame::Kind::Provided, |rd| {
            errors = Some(self.receive(rd));
        });
        let errors = errors.unwrap_or_else(|| exit_without_supervisor());
        // They fail this run, and its report is the one that says so.
        let new = errors - self.errors_counted.replace(errors);
        if let Some(runner) = Jest::runner() {
            runner.unhandled_errors_between_tests.update(|n| n + new);
        }
    }

    /// Loads the modules and runs their setup functions. If one fails, no test file runs: the modules that did set up are torn
    /// down and the process exits.
    ///
    /// `cwd` is where `bun test` runs. If a setup function leaves the process in another directory, it is put back, so
    /// that the reports are written where they are without setup modules.
    #[optimize(size)]
    pub(crate) fn run(
        &self,
        vm: &VirtualMachine,
        modules: &[Box<[u8]>],
        cwd: &[u8],
        env: &mut bun_dotenv::Loader,
    ) {
        self.runs_setup.set(true);
        vm.on_unhandled_rejection_ctx.set(None);
        vm.on_unhandled_rejection.set(on_unhandled_rejection);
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
            vm.exit_handler.exit_code.set(1);
            self.finish(vm, Ending::Complete);
        }
        if FileSystem::get().top_level_dir() != cwd {
            let _ = vm.set_process_cwd(&bun_core::ZBox::from_bytes(cwd));
        }
    }

    /// The environment for the process that `supervise` starts: that of this process as it was started, with what the
    /// setup functions did to `process.env`. That process reads the env files itself, as it does without setup modules.
    pub(crate) fn environment_of_test_process(&self) -> bun_core::CStringList {
        let changes = self.environment_changes.borrow();
        let is_changed = |name: &[u8]| {
            (changes.iter()).any(|(changed, _)| match cfg!(windows) {
                true => changed.eq_ignore_ascii_case(name),
                false => changed == name,
            })
        };
        // SAFETY: nothing changes the environment while this process waits for the one that it starts with the copy.
        let inherited = unsafe { bun_sys::environ() }
            .iter()
            .map(|entry| entry.to_cstr().to_bytes())
            .filter(|entry| {
                let name =
                    bun_core::strings::split_once_char(entry, b'=').map_or(*entry, |it| it.0);
                // Descriptor 3 of that process is the channel to this one.
                !is_changed(name) && !bun_dotenv::env_loader::is_ipc_channel_key(name)
            })
            .map(|entry| [entry, b"", b""]);
        let set =
            (changes.iter()).filter_map(|(name, value)| Some([&**name, b"=", &**value.as_ref()?]));
        // The list is made in two passes, and wants to know how many there are.
        let mut entries: Vec<[&[u8]; 3]> = inherited.collect();
        entries.extend(set);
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

    /// Runs the teardown functions, those of the last module first. An error of one is printed, and the others still
    /// run. Returns whether one failed.
    #[optimize(size)]
    fn tear_down(&self, vm: &VirtualMachine) -> bool {
        let global = vm.global();
        let mut has_failed = false;
        loop {
            let Some(teardown) = self.teardowns.borrow_mut().pop() else {
                break;
            };
            let called = teardown.get().call(global, JSValue::UNDEFINED, &[]);
            if let Err(thrown) = settle(vm, "The teardown function", called) {
                bun_test::print_error(vm, global, thrown, None);
                has_failed = true;
            }
        }
        Output::flush();
        has_failed
    }

    /// Ends the process that ran the setup modules, once the run is reported. Every end of such a run comes by here.
    ///
    /// The exit code is `vm.exit_handler.exit_code`, which the setup and teardown functions can set as `process.exitCode`.
    /// They cannot make a run that failed pass. A teardown function that fails, or an error in what the setup modules left
    /// running, makes a run that passed fail. The `process.on("exit")` listeners of the setup modules run.
    pub(crate) fn finish(&self, vm: &VirtualMachine, ending: Ending) -> ! {
        let exit_code = &vm.exit_handler.exit_code;
        if let Ending::Complete = ending {
            let of_run = exit_code.get();
            let has_failed = vm.run_with_api_lock(|| self.tear_down(vm));
            let errors =
                Jest::runner().map_or(0, |runner| runner.unhandled_errors_between_tests.get());
            if exit_code.get() == 0 {
                exit_code.set(if of_run == 0 && (has_failed || errors > 0) {
                    1
                } else {
                    of_run
                });
            }
        }
        Output::flush();
        vm.exit_handler.skip_exit_listeners.set(false);
        vm.exit_handler.requested.set(true);
        vm.run_with_api_lock(|| {
            vm.on_exit();
            if let Ending::KilledBy(signal) = ending {
                die_of(signal);
            }
            vm.global_exit()
        })
    }
}

/// Ends this process as `signal` ended the one that it waited for, so that what started it sees the same.
fn die_of(signal: u8) -> ! {
    #[cfg(unix)]
    if i32::from(signal) != libc::SIGINT {
        bun_core::Global::raise_ignoring_panic_handler_raw(signal.into());
    }
    let _ = signal;
    ctrl_c::exit_like_child()
}

#[cold]
fn exit_without_supervisor() -> ! {
    // Where the kernel does not end this process with that one, this is how it learns that nothing waits for it.
    Output::err_generic("the process that ran the globalSetup modules is gone", ());
    bun_core::Global::exit(1)
}

/// In the process that `supervise` started: runs the event loop until a frame of `kind` has come, and hands it to `read`,
/// or until the channel has closed.
fn wait_for(
    link: &CoordinatorLink,
    vm: &VirtualMachine,
    kind: frame::Kind,
    mut read: impl FnMut(&mut frame::Reader),
) {
    let mut has_come = false;
    // The channel holds no reference on the loop, and a loop that nothing holds polls without sleeping.
    let _waits = bun_io::JsKeepAlive::active();
    tick_until(vm, || {
        if let Some(mut incoming) = link.channel.take_incoming() {
            while let Some((incoming_kind, mut rd)) = incoming.next_frame() {
                if incoming_kind == kind {
                    read(&mut rd);
                    has_come = true;
                }
            }
            link.channel.restore_incoming(incoming);
        }
        has_come || link.channel.done.get()
    });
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
        let value = namespace
            .get(global, name)
            .map_err(|thrown| fail(global.take_exception(thrown)))?;
        let Some(value) = value.filter(|value| !value.is_undefined_or_null()) else {
            continue;
        };
        if !value.is_callable() {
            return Err(fail(global.create_error_instance(format_args!(
                "invalid export in globalSetup file {}: {name} must be a function",
                BStr::new(module)
            ))));
        }
        *export = Some(Strong::create(value, global));
    }
    match exports {
        [None, None, None] => Err(fail(global.create_error_instance(format_args!(
            "invalid globalSetup file {}. Must export setup, teardown or have a default export",
            BStr::new(module)
        )))),
        [Some(default), ..] => Ok(Module {
            setup: Some(default),
            teardown: None,
        }),
        [None, setup, teardown] => Ok(Module { setup, teardown }),
    }
}

/// What `called` returned, once it has settled if it is a promise. `Err` has what was thrown.
fn settle(vm: &VirtualMachine, what: &str, called: JsResult<JSValue>) -> Result<JSValue, JSValue> {
    let global = vm.global();
    let returned = called.map_err(|thrown| global.take_exception(thrown))?;
    let Some(promise) = returned.as_any_promise() else {
        return Ok(returned);
    };
    let _protected = returned.protected();
    promise.set_handled(global.vm());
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

/// SIGTERM for the process that `supervise` waits for. A terminal sends its signals to both processes, and anything else
/// names this one alone.
#[cfg(unix)]
mod sigterm {
    use core::sync::atomic::{AtomicBool, AtomicI32, Ordering};

    static CHILD: AtomicI32 = AtomicI32::new(0);
    static WAS_PASSED_ON: AtomicBool = AtomicBool::new(false);

    extern "C" fn pass_on(signal: core::ffi::c_int) {
        match CHILD.load(Ordering::SeqCst) {
            0 => bun_core::Global::raise_default_action(signal),
            child => {
                WAS_PASSED_ON.store(true, Ordering::SeqCst);
                let _ = bun_spawn::ffi::kill(child, signal);
            }
        }
    }

    fn set_action(action: usize) {
        let mut act: libc::sigaction = bun_core::ffi::zeroed();
        act.sa_sigaction = action;
        act.sa_flags = libc::SA_RESTART;
        // SAFETY: `act` is a valid disposition, and `pass_on` only reads and writes atomics and calls `kill`.
        unsafe {
            libc::sigemptyset(&raw mut act.sa_mask);
            libc::sigaction(libc::SIGTERM, &raw const act, core::ptr::null_mut());
        }
    }

    pub(super) fn pass_on_to(child: libc::pid_t) {
        CHILD.store(child, Ordering::SeqCst);
        set_action(pass_on as *const () as usize);
    }

    /// From here on the signal ends this process. Returns whether it was passed on.
    pub(super) fn stop_passing_on() -> bool {
        set_action(libc::SIG_DFL);
        CHILD.store(0, Ordering::SeqCst);
        WAS_PASSED_ON.load(Ordering::SeqCst)
    }
}

/// `--global-setup` where one process runs every test file: without `--parallel`, or where that has nothing to share out.
/// This process has run the setup modules and has chosen `files`. It starts `bun test` again with the same arguments, on its
/// own terminal, and that process runs the files and reports as it does without `--global-setup`. This one answers what that
/// one asks, waits for it, and ends as that one ended.
///
/// As for `bun run` and its script, Ctrl+C is the other process's: the terminal sends it to both.
#[optimize(size)]
pub(crate) fn supervise(
    reporter: &CommandLineReporter,
    vm: &VirtualMachine,
    spawn: &SpawnContext<'_>,
    files: &[Interned],
) -> ! {
    let global_setup = &reporter.jest.global_setup;
    let mut process = Worker::new(vm, 0);
    Output::flush();
    ctrl_c::install();
    let in_foreground = ctrl_c::Child::enter();
    let status = vm.run_with_api_lock(|| {
        if let Err(error) = process.start(spawn) {
            let what = "failed to start the process that runs the test files";
            Output::err(error, what, ());
            return None;
        }
        #[cfg(unix)]
        if let Some(child) = &process.process {
            sigterm::pass_on_to(child.pid);
        }
        let mut frame = Frame::default();
        frame.begin(frame::Kind::TestFiles);
        for file in files {
            frame.str(file.as_bytes());
        }
        process.ipc.send(frame.finish());
        loop {
            vm.event_loop().tick();
            if let Some(mut incoming) = process.ipc.take_incoming() {
                while let Some((kind, _)) = incoming.next_frame() {
                    if kind == frame::Kind::Ready {
                        global_setup.send_to(&process, &mut frame, true);
                    }
                }
                process.ipc.restore_incoming(incoming);
            }
            // Something in that process wrote to descriptor 3. It would wait for an answer that cannot come.
            if process.ipc.kill_pending.take()
                && let Some(child) = &process.process
            {
                let _ = child.kill(9);
            }
            if let Some(status) = process.process.as_ref().and_then(|child| child.status()) {
                break Some(status.clone());
            }
            let longest_wait_ms = Some(crate::jsc_hooks::MS_BETWEEN_SIGNAL_CHECKS);
            crate::jsc_hooks::auto_tick_within(vm, longest_wait_ms);
        }
    });
    // From here on a signal ends this process, also in a teardown function that does not return.
    #[cfg(unix)]
    let was_terminated = sigterm::stop_passing_on()
        && matches!(&status, Some(Status::Signaled(signal)) if i32::from(*signal) == libc::SIGTERM);
    #[cfg(not(unix))]
    let was_terminated = false;
    let was_interrupted = status.as_ref().is_some_and(ctrl_c::child_died_of_it);
    drop(in_foreground);

    let exit_code = &vm.exit_handler.exit_code;
    match &status {
        Some(Status::Exited(exited)) if exited.code == 0 => {}
        Some(Status::Exited(exited)) => exit_code.set(exited.code),
        Some(Status::Signaled(signal)) => {
            exit_code.set(bun_sys::SignalCode(*signal).to_exit_code());
        }
        Some(Status::Err(_) | Status::Running) | None => exit_code.set(1),
    }
    if process.ipc.corrupt_frame.get() {
        bun_core::pretty_errorln!(
            "<r><red>error<r>: something wrote to file descriptor 3 of the process that runs the test files, which is its channel to the process that ran the globalSetup modules",
        );
        exit_code.set(1);
    }
    global_setup.finish(
        vm,
        match (was_interrupted, was_terminated) {
            (true, _) => Ending::KilledBy(libc::SIGINT as u8),
            (false, true) => Ending::KilledBy(libc::SIGTERM as u8),
            (false, false) => Ending::Complete,
        },
    )
}
