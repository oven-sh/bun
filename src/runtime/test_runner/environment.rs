//! Picks each test file's environment. src/js/internal/test/environment.ts creates the window.

use super::jest::Jest;
use bun_core::lexer::end_of_run;
use bun_core::{Output, Timespec, TimespecMockMode};
use bun_core::strings;
use bun_jsc::event_loop::TopLevelWaitError;
use bun_jsc::virtual_machine::{ErrorOrigin, VirtualMachine, runtime_hooks};
use bun_jsc::{
    JSInternalPromise, JSPromise, JSValue, JsError, JsResult,
    StringJsc as _, Strong, bun_string_jsc, js_promise,
};
use bun_options_types::context::TestEnvironment;

#[derive(Default)]
struct Pragmas<'a> {
    environment: Option<&'a [u8]>,
    options: Option<&'a [u8]>,
}

/// End of the file's leading comment, matched like jest-docblock's `/^\s*(\/\*\*?(.|\r?\n)*?\*\/)/`.
fn end_of_leading_docblock(source: &[u8]) -> usize {
    let start = end_of_run(source, 0, |c| strings::is_js_whitespace(c as u32));
    if !source[start..].starts_with(b"/*") {
        return 0;
    }
    strings::index_of(&source[start + 2..], b"*/").map_or(0, |offset| start + 2 + offset)
}

impl<'a> Pragmas<'a> {
    /// Like Vitest, takes the text's first `/@vitest-environment\s+([\w-]+)\b/` and `/@vitest-environment-options\s+(.+)/`.
    /// `@jest-` pragmas match the same way but, like Jest, only count inside the file's leading comment.
    fn find(source: &'a [u8]) -> Self {
        const ENVIRONMENT: &[u8] = b"-environment";
        const OPTIONS: &[u8] = b"-options";

        let end_of_docblock = end_of_leading_docblock(source);
        let mut found = Self::default();
        let mut at = 0;
        while let Some(offset) = strings::index_of(&source[at..], ENVIRONMENT) {
            let prefix = &source[..at + offset];
            at += offset + ENVIRONMENT.len();
            if !prefix.ends_with(b"@vitest")
                && !(prefix.ends_with(b"@jest") && at < end_of_docblock)
            {
                continue;
            }
            let is_options = source[at..].starts_with(OPTIONS);
            let first = if is_options {
                found.options
            } else {
                found.environment
            };
            if first.is_some() {
                continue;
            }
            let spaces = if is_options { at + OPTIONS.len() } else { at };
            let start = end_of_run(source, spaces, |c| strings::is_js_whitespace(c as u32));
            if start == spaces {
                continue;
            }
            if is_options {
                let line = &source[start..end_of_run(source, start, |c| !strings::is_js_line_terminator(c as u32))];
                if !line.is_empty() {
                    found.options = Some(line.strip_suffix(b"*/").unwrap_or(line));
                }
            } else {
                let end = end_of_run(source, start, |c| {
                    u8::try_from(c)
                        .is_ok_and(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
                });
                let name = strings::trim_right(&source[start..end], b"-");
                if !name.is_empty() {
                    found.environment = Some(name);
                }
            }
            if found.environment.is_some() && found.options.is_some() {
                break;
            }
        }
        found
    }
}

pub(crate) struct Environment {
    /// The environment a pragma names. `Err` holds a name `bun test` doesn't support.
    comment: Option<Result<TestEnvironment, Box<[u8]>>>,
    options: Option<Box<[u8]>>,
    project: TestEnvironment,
    stage: Stage,
}

enum Stage {
    Fresh,
    Entered { teardown: Option<Strong> },
}

impl Environment {
    pub(crate) fn of_file(path: &[u8], project: Option<TestEnvironment>) -> Self {
        let project = project.unwrap_or(TestEnvironment::Node);
        // Read errors are ignored here because the module loader reports them.
        let source = bun_sys::File::read_from(bun_sys::Fd::cwd(), path).unwrap_or_default();
        let pragmas = Pragmas::find(&source);
        Self {
            comment: pragmas
                .environment
                .map(|name| TestEnvironment::from_name(name).ok_or_else(|| name.into())),
            // Vitest does `JSON.parse(text || "null")`.
            options: pragmas
                .options
                .filter(|text| !text.is_empty())
                .map(Box::from),
            project,
            stage: Stage::Fresh,
        }
    }

    pub(crate) fn has_window(&self) -> bool {
        match &self.comment {
            None => self.project != TestEnvironment::Node,
            Some(Ok(kind)) => *kind != TestEnvironment::Node,
            Some(Err(_)) => false,
        }
    }

    pub(crate) fn load_entry_point<'a>(
        &mut self,
        vm: &'a VirtualMachine,
        path: &[u8],
    ) -> crate::Result<&'a JSInternalPromise> {
        if let Stage::Fresh = self.stage {
            self.stage = Stage::Entered { teardown: None };
            if let Some(rejected) = self.enter(vm, path)? {
                return Ok(rejected);
            }
        } else if let Stage::Entered { teardown: Some(function) } = &self.stage {
            // --rerun-each loads the file again. It only needs a new environment if the window was closed.
            let is_closed = match function
                .get()
                .call(vm.global(), JSValue::UNDEFINED, &[JSValue::TRUE])
            {
                Ok(is_closed) => is_closed.to_boolean(),
                Err(err) => return rejected(vm, err),
            };
            if is_closed {
                self.teardown(vm);
                if let Some(rejected) = self.enter(vm, path)? {
                    return Ok(rejected);
                }
            }
        }
        Ok(vm.load_entry_point_for_test_runner(path)?)
    }

    /// An unsupported pragma only warns, so files with pragmas that older `bun test` versions ignored keep running.
    #[optimize(size)]
    fn enter<'a>(
        &mut self,
        vm: &'a VirtualMachine,
        path: &[u8],
    ) -> crate::Result<Option<&'a JSInternalPromise>> {
        let kind = match &self.comment {
            None => self.project,
            Some(Ok(kind)) => *kind,
            Some(Err(name)) => {
                print_file_name();
                bun_core::warn!(
                    "The {} test environment requested by {} is not supported",
                    bun_core::fmt::quote(name),
                    bun_core::fmt::quote(path),
                );
                bun_core::note!(
                    "the supported environments are \"node\", \"jsdom\" and \"happy-dom\""
                );
                Output::flush();
                TestEnvironment::Node
            }
        };

        // Without --isolate preloads run only once, so run them in the project's environment, not the first file's.
        if !vm.test_isolation_enabled.get()
            && !vm.preload.get().is_empty()
            && (kind != self.project || self.options.is_some())
        {
            let project = match setup(vm, self.project, None, path, false) {
                Ok(project) => project,
                Err(err) => return rejected(vm, err).map(Some),
            };
            vm.set_main(Some(path));
            vm.ensure_debugger(true);
            let hooks = runtime_hooks();
            let load = (hooks.load_preloads)(vm, bun_jsc::virtual_machine::AfterPreloads::Nothing)?;
            let load = vm.wait_for_test_runner_load(path).unwrap_or(load);
            if let Some(project) = project {
                teardown(vm, &project);
            }
            if load.status() == js_promise::Status::Rejected {
                return Ok(Some(load));
            }
        }

        let options = self.options.as_deref();
        self.stage = match setup(vm, kind, options, path, self.comment.is_some()) {
            Ok(teardown) => Stage::Entered { teardown },
            Err(err) => return rejected(vm, err).map(Some),
        };
        Ok(None)
    }

    #[optimize(size)]
    pub(crate) fn teardown(&mut self, vm: &VirtualMachine) {
        if let Stage::Entered { teardown: function } = &mut self.stage
            && let Some(function) = function.take()
        {
            teardown(vm, &function);
        }
    }
}

pub(crate) fn is_in_preload() -> bool {
    VirtualMachine::get().is_in_preload.get()
}

fn rejected(vm: &VirtualMachine, err: JsError) -> crate::Result<&JSInternalPromise> {
    let promise = JSPromise::rejected_promise_with_caught_exception(vm.global(), err)?;
    promise.set_handled();
    Ok(promise)
}

/// The reporter prints the file name lazily, so force it out before printing a warning about the file.
fn print_file_name() {
    if let Some(runner) = Jest::runner() {
        runner.bun_test_root.on_before_print();
    }
}

#[optimize(size)]
fn setup(
    vm: &VirtualMachine,
    kind: TestEnvironment,
    options: Option<&[u8]>,
    path: &[u8],
    is_from_comment: bool,
) -> JsResult<Option<Strong>> {
    let is_left = Jest::runner().is_some_and(|runner| runner.environment_is_left.take());
    if kind == TestEnvironment::Node && !is_left && !vm.test_isolation_state.shares_global.get() {
        return Ok(None);
    }
    let global = vm.global();
    let teardown = bun_jsc::cpp::Bun__TestEnvironment__setupFunction(global)?.call(
        global,
        JSValue::UNDEFINED,
        &[
            bun_core::String::static_(kind.name()).to_js(global)?,
            match options {
                Some(options) => bun_string_jsc::create_utf8_for_js(global, options)?,
                None => JSValue::UNDEFINED,
            },
            bun_string_jsc::create_utf8_for_js(global, path)?,
            JSValue::from(!vm.test_isolation_enabled.get()),
            JSValue::from(is_from_comment),
            JSValue::from(vm.test_isolation_state.shares_global.get()),
        ],
    )?;
    if teardown.is_string() {
        print_file_name();
        bun_core::warn!("{}", teardown.to_bun_string(global)?);
        Output::flush();
        return Ok(None);
    }
    Ok(teardown
        .is_callable()
        .then(|| Strong::create(teardown, global)))
}

/// How much longer than the time limit a turn may take while a window closes.
const CLOSE_GRACE_MS: u32 = 1000;

#[optimize(size)]
fn teardown(vm: &VirtualMachine, function: &Strong) {
    let global = vm.global();
    let error = match function
        .get()
        .call(global, JSValue::UNDEFINED, &[JSValue::FALSE])
    {
        Ok(result) => {
            let Some(promise) = result.as_any_promise() else {
                if let (true, Some(runner)) = (result == JSValue::TRUE, Jest::runner()) {
                    runner.environment_is_left.set(true);
                }
                return;
            };
            let _protected = result.protected();
            promise.set_handled(global.vm());
            // Same time limit as a hook. No timer is armed for it, so it's only checked when the event loop wakes up, or
            // when it has ended a turn that would never end. Not under a debugger, which can pause the turn. A window that
            // closes a little later than the limit, with nothing to wake the loop up before, is closed in time.
            let timeout = Jest::runner().map_or(0, |runner| runner.default_timeout_ms);
            let ends_turn = timeout != 0 && !vm.is_inspector_enabled();
            let timeout_with_grace = timeout.saturating_add(CLOSE_GRACE_MS);
            // Before the limit starts, so that this time is over whenever the limit has ended a turn.
            let deadline_with_grace =
                Timespec::ms_from_now(TimespecMockMode::ForceRealTime, timeout_with_grace.into());
            if ends_turn {
                bun_jsc::cpp::Bun__TestEnvironment__startCloseLimit(global, timeout_with_grace);
            }
            // After the limit has started, which can take longer than a short time limit on a busy machine.
            let deadline = Timespec::ms_from_now(TimespecMockMode::ForceRealTime, timeout.into());
            // The first turn always runs, and may take as long as the limit lets it. The limit ends what the file left
            // behind there, which would go on in the next file otherwise.
            let mut turns = 0u32;
            let waited = vm.event_loop().wait_at_top_level(|| {
                let end = match turns {
                    0 => None,
                    1 => Some(&deadline_with_grace),
                    _ => Some(&deadline),
                };
                turns = turns.saturating_add(1);
                promise.status() != js_promise::Status::Pending
                    || (timeout != 0
                        && end.is_some_and(|end| {
                            Timespec::now(TimespecMockMode::ForceRealTime).greater(end)
                        }))
            });
            let has_ended_turn =
                ends_turn && bun_jsc::cpp::Bun__TestEnvironment__endCloseLimit(global);
            if has_ended_turn || waited.is_ok() && promise.status() == js_promise::Status::Pending {
                global.create_error_instance(format_args!(
                    "The test environment did not finish closing within {timeout}ms"
                ))
            } else if let Err(nothing_left @ TopLevelWaitError::NothingLeft) = waited {
                global.create_error_instance(format_args!(
                    "The test environment never finished closing\nnote: {nothing_left}"
                ))
            } else if promise.status() == js_promise::Status::Rejected {
                promise.result(global.vm())
            } else {
                return;
            }
        }
        Err(err) => global.take_exception(err),
    };
    let _ = vm.uncaught_exception(global, error, ErrorOrigin::UncaughtException);
}
