//! The native threads that run the functions given to `new Thread`.
//!
//! Each has a `VirtualMachine` and an event loop, like a Worker, and the global object of the root:
//! the main thread or the Worker that started the first of them. JavaScriptCore runs many Threads
//! on each, and runs the event loop only for one that has started something on it.

use core::cell::Cell;
use core::ffi::{c_int, c_void};
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering, fence};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use bun_collections::HiveArrayFallback;
use bun_core::scoped::ScopedFlag as _;
use bun_options_types::schema::api::{DotEnvBehavior, TransformOptions};
use bun_threading::Guarded;

use super::loader::SharedLoaderSettings;
use super::seats;
use super::settings::SharedSettings;
use super::{Blocking, Owner, SharedCell};
use crate::cpp_task::CppTask;
use crate::runtime_transpiler_store::Fetch;
use crate::virtual_machine::{
    ErrorOrigin, ExceptionList, ExitHandler, InitOptions, UnhandledRejectionScope, VirtualMachine,
    VmThread, isBunTest, runtime_hooks,
};
use crate::webcore::DomContext;
use crate::{ContextId, JSGlobalObject, JSPromise, JSValue, JsResult, Ticket, VM, VmHandle};

unsafe extern "C" {
    safe fn WTF__numberOfProcessorCores() -> c_int;
    fn Bun__JSThreads__call(function: *const c_void);
    safe fn Bun__JSThreads__terminate(vm: &VM);
    safe fn Bun__JSThreads__endScriptAfterCalls(vm: &VM);
    safe fn Bun__JSThreads__areTerminating(vm: &VM) -> bool;
    safe fn Bun__JSThreads__terminateAndWait(vm: &VM);
    fn Bun__JSThreads__abandonLocks();
    safe fn Bun__JSThreads__shutDown(vm: &VM);
    safe fn Bun__JSThreads__resume(vm: &VM);
    safe fn Bun__JSThreads__willUseEventLoop();
    safe fn Bun__JSThreads__hasRejectedPromises() -> bool;
    safe fn Bun__JSThreads__excuseError(global: &JSGlobalObject, error: JSValue);
    safe fn Bun__JSThreads__isExcusedError(error: JSValue, failed_thread_id: u64) -> bool;
    safe fn Bun__JSThreads__hasTakenOverRejection(promise: JSValue) -> bool;
    safe fn Bun__JSThreads__isRejectedForThread(promise: JSValue) -> bool;
    safe fn Bun__JSThreads__currentID(vm: &VM) -> u64;
    safe fn Bun__JSThreads__sleep(vm: &VM, milliseconds: f64);
    safe fn Bun__JSThreads__waitWithLocksSetAside(vm: &VM, wait: extern "C" fn());
    safe fn Bun__JSThreads__isStillAwaiting(vm: &VM) -> bool;
    safe fn Bun__JSThreads__waitWhileDormant(vm: &VM, work: UnrefedWork, wait: extern "C" fn());
    safe fn Bun__JSThreads__endDormant(vm: &VM);
    safe fn Bun__JSThreads__hasTurnToEnd(vm: &VM) -> bool;
    safe fn Bun__JSThreads__judgeDeferredErrors(vm: &VM, runs_reactions: bool) -> bool;
    safe fn Bun__JSThreads__takeOverdueErrors(global: &JSGlobalObject, is_exit: bool) -> JSValue;
    safe fn Bun__Process__listensForError(global: &JSGlobalObject, is_rejection: bool) -> bool;
    safe fn Bun__JSThreads__warnOfDeferredErrors(vm: &VM, have_threads_ended: bool) -> bool;
    safe fn Bun__JSThreads__mayEarlierErrorCome(global: &JSGlobalObject) -> bool;
    safe fn Bun__JSThreads__isAnyErrorStillToJudge(vm: &VM) -> bool;
    safe fn Bun__JSThreads__leaveToTestRunner(
        global: &JSGlobalObject,
        error: JSValue,
        add_to_queue: extern "C" fn(&JSGlobalObject, JSValue) -> bool,
    );
    safe fn Bun__JSThreads__warnOfErrorsOfWorkers(vm: &VM) -> bool;
    safe fn Bun__JSThreads__mayBeReportingForThread(vm: &VM) -> bool;
    pub safe fn Bun__JSThreads__keepTurnsOfSenders(vm: &VM);
    safe fn Bun__JSThreads__reportAllFailures(vm: &VM);
    safe fn Bun__JSThreads__willEndLastTestFile(vm: &VM);
    safe fn Bun__JSThreads__didEndTestFile(vm: &VM, was_slow: bool, was_last: bool);
    /// See `JSC::DeferredErrors`. False if there is nothing to wait for.
    pub safe fn Bun__JSThreads__tryCallWhenErrorsAreJudged(
        global: &JSGlobalObject,
        function: extern "C" fn(&JSGlobalObject, *const c_void),
        key: *const c_void,
    ) -> bool;
    safe fn Bun__JSThreads__areAllDormant(vm: &VM) -> bool;
    safe fn Bun__JSThreads__countAwaitedImports(vm: &VM) -> u32;
    safe fn Bun__JSThreads__findDeadlockOfImports(vm: &VM, count: u32) -> bool;
    safe fn Bun__JSThreads__giveUpLatestImport(vm: &VM);
    fn Bun__JSThreads__releasePages(start: *mut c_void, length: usize);
    safe fn Bun__JSThreads__stayFor(global: &JSGlobalObject, promise: JSValue) -> JSValue;
    safe fn Bun__JSThreads__wakeWhenSettled(global: &JSGlobalObject, promise: JSValue);
    safe fn Bun__JSThreads__createTask(
        global: &JSGlobalObject,
        value: JSValue,
        run: unsafe extern "C" fn(&JSGlobalObject, JSValue, *const ()),
        function: *const (),
    ) -> CppTask;
}

/// What a root and its threads have in common. Made when the root starts its first thread.
pub struct Group {
    root: Root,
    root_handle: VmHandle,
    root_is_main_thread: bool,
    /// `--watch` and `--hot`, where an uncaught error does not end the process.
    root_outlives_errors: bool,
    root_runs_no_compiled_program: bool,
    root_skips_env_files: bool,
    seed: Guarded<Seed>,
    pub(crate) settings: SharedSettings,
    pub(super) loader: SharedLoaderSettings,
    /// The thread whose turn it is to run the `exit` listeners and to choose the exit code.
    /// Acquired like a lock, but relaxed to find its own id or to take over, where nothing was released.
    exiting: AtomicU64,
    /// The exit code for the main thread's fatal error, or zero.
    failure_of_root: AtomicU8,
    /// The same for an error with which a Thread is to end the process.
    failure_of_thread: AtomicU8,
    /// The Threads that have had one. `None` once an `exit` listener on one of them has chosen 0.
    failed_threads: Guarded<Option<Vec<u64>>>,
    /// The exit code of `bun test` so far, only while it waits for Threads between tests.
    failure_of_test_run: AtomicU8,
    time_that_tests_waited: Guarded<Duration>,
    /// Released before the threads are terminated, so that they see it and the exit code when they unwind.
    is_exit_requested: AtomicBool,
    /// Released before the root terminates its threads. A thread that waits for it polls.
    is_root_exiting: AtomicBool,
    errors_for_test_runner: Guarded<Vec<SharedError>>,
    /// Relaxed: only the root uses it.
    is_reporting_for_thread: AtomicBool,
    /// Relaxed: only the root uses it.
    extra_ticks_of_root: AtomicU8,
    /// Relaxed: only the root uses it.
    has_failed_with_realm: AtomicBool,
    /// The waits of dormant Threads that have something unref'd, which can still wake them.
    unrefd_waits_begun: AtomicU64,
    unrefd_waits_ended: AtomicU64,
    wakers_of_heirs: Arc<()>,
}

struct SharedError {
    encoded: usize,
    _protected: Option<SharedCell>,
}

// The threads get it through C++, where nothing would check this.
const _: () = {
    const fn is_shareable<T: Send + Sync>() {}
    is_shareable::<Group>();
};

struct Root(NonNull<VirtualMachine>);

// SAFETY: only the VMs of the root and its threads hold it. The root owns it, so it can have no
// `Ticket`. Instead the root's teardown waits until each thread has its own tickets back
// (`shut_down_js_threads`), and joins the threads when it destroys its `JSC::VM`, which is before
// the root is freed. It is read only as `VirtualMachine::root_vm` says.
unsafe impl Send for Root {}
// SAFETY: as above.
unsafe impl Sync for Root {}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Development,
    Production,
}

struct Seed {
    transform_options: TransformOptions,
    cli_args: Arc<TransformOptions>,
    env_loader: bun_dotenv::Loader,
    /// `Bun.serve()` reads it. The other options of the root can wait for `take_loader_settings`.
    mode: Mode,
}

impl Group {
    fn new(root: &VirtualMachine) -> Self {
        let mut env_loader = root.env_loader().clone_loaded();
        env_loader.map.map.share();
        Self {
            root: Root(NonNull::from(root)),
            root_handle: root.handle(),
            root_is_main_thread: root.is_main_thread.get(),
            root_outlives_errors: root.is_watcher_enabled(),
            root_runs_no_compiled_program: bun_core::runs_no_compiled_program(),
            root_skips_env_files: root.transpiler.skips_env_files(),
            seed: Guarded::new(Seed {
                transform_options: root.transpiler.transform_options().clone(),
                cli_args: Arc::clone(root.transpiler.cli_args()),
                env_loader,
                mode: if root.transpiler.is_production() {
                    Mode::Production
                } else {
                    Mode::Development
                },
            }),
            settings: SharedSettings::of(root),
            loader: SharedLoaderSettings::of(root),
            exiting: AtomicU64::new(NO_THREAD),
            failure_of_root: AtomicU8::new(root.code_of_fatal_error.get()),
            failure_of_thread: AtomicU8::new(0),
            failed_threads: Guarded::new(Some(Vec::new())),
            failure_of_test_run: AtomicU8::new(0),
            time_that_tests_waited: Guarded::default(),
            is_exit_requested: AtomicBool::new(false),
            is_root_exiting: AtomicBool::new(false),
            unrefd_waits_begun: AtomicU64::new(0),
            unrefd_waits_ended: AtomicU64::new(0),
            wakers_of_heirs: Arc::new(()),
            errors_for_test_runner: Guarded::default(),
            is_reporting_for_thread: AtomicBool::new(false),
            extra_ticks_of_root: AtomicU8::new(0),
            has_failed_with_realm: AtomicBool::new(false),
        }
    }

    fn failure(&self) -> u8 {
        let of_root = self.failure_of_root.load(Ordering::SeqCst);
        of_root
            .max(self.failure_of_thread.load(Ordering::SeqCst))
            .max(self.failure_of_test_run.load(Ordering::SeqCst))
    }

    pub fn root_is_main_thread(&self) -> bool {
        self.root_is_main_thread
    }
}

impl VirtualMachine {
    /// Whether this is the VM of a thread that `new Thread` started.
    #[inline]
    pub fn is_js_thread(&self) -> bool {
        self.is_js_thread
    }

    /// The errors of other threads wait for its next tick. See `JSC::DeferredErrors`.
    #[inline]
    pub fn has_turn_to_end(&self) -> bool {
        super::enabled() && Bun__JSThreads__hasTurnToEnd(self.jsc_vm())
    }

    /// `None` until the realm has started a thread.
    #[inline]
    pub fn js_thread_group(&self) -> Option<&Arc<Group>> {
        self.js_thread_group.get()
    }

    /// The VM that made the realm: this one, unless it [`is_js_thread`](Self::is_js_thread).
    ///
    /// # Safety
    /// Its own thread is running. Use only what is `Sync`, or never changes, or what every thread
    /// uses under one lock.
    #[inline]
    pub unsafe fn root_vm(&self) -> &VirtualMachine {
        match self.js_thread_group() {
            // SAFETY: the root is freed after its threads have ended.
            Some(group) => unsafe { group.root.0.as_ref() },
            None => self,
        }
    }

    /// Whether a worker of this realm loads no `.env` files.
    pub(crate) fn skips_env_files(&self) -> bool {
        match self.js_thread_group() {
            Some(group) => group.root_skips_env_files,
            None => self.transpiler.skips_env_files(),
        }
    }

    /// For what this thread's script leaves for the root to pick up.
    #[track_caller]
    pub fn ticket_of_root(&self) -> Ticket {
        (self.root_handle().try_ticket()).expect("threads end before the root waits for tickets")
    }

    pub(super) fn root_handle(&self) -> &VmHandle {
        (self.js_thread_group()).map_or_else(|| self.handle_ref(), |group| &group.root_handle)
    }

    fn send_last_messages_of_threads(&self) {
        (runtime_hooks().send_last_messages_of_threads)(self);
    }

    /// Threads are terminated one after the other, and the later ones can fail over what the earlier ones left.
    pub(crate) fn is_js_thread_being_ended(&self) -> bool {
        self.is_js_thread() && Bun__JSThreads__areTerminating(self.jsc_vm())
    }

    /// See `InternalThreads.h`.
    pub(crate) fn excuses_error(&self, error: JSValue) -> bool {
        self.is_js_thread() && Bun__JSThreads__isExcusedError(error, 0)
    }

    /// Threads share the exit code.
    pub fn set_exit_code_unless_another_thread_exits(&self, code: u8) {
        if let Some(group) = self.js_thread_group() {
            let exiting = group.exiting.load(Ordering::Acquire);
            if exiting != NO_THREAD && exiting != Bun__JSThreads__currentID(self.jsc_vm()) {
                return;
            }
        }
        self.store_exit_code(code);
    }

    /// Around a handler that may swallow the error. If the main thread prints it, it is fatal.
    pub(crate) fn report_unhandled_error(&self, global: &JSGlobalObject, error: JSValue) {
        let is_fatal = !self.is_js_thread() && !self.is_watcher_enabled();
        let _fatal = is_fatal.then(|| self.is_printing_fatal_error.raise_for_scope());
        (self.on_unhandled_rejection.get())(self, global, error);
    }

    /// If it is the main thread's fatal error, a Thread's exit no longer ends with 0.
    pub fn will_format_error(&self, exit_code: u8) {
        if !self.is_printing_fatal_error.get() || !self.is_main_thread.get() {
            return;
        }
        let exit_code = exit_code.max(self.code_of_fatal_error.get());
        self.code_of_fatal_error.set(exit_code);
        if let Some(group) = self.js_thread_group() {
            group.failure_of_root.store(exit_code, Ordering::SeqCst);
            fence(Ordering::SeqCst);
            let exiting = group.exiting.load(Ordering::SeqCst);
            if exiting != NO_THREAD && exiting != Bun__JSThreads__currentID(self.jsc_vm()) {
                self.keep_failure();
            }
        }
    }

    /// Another thread's exit no longer ends with 0. It does not wait for the message.
    fn note_failure_of_js_thread(&self, exit_code: u8) {
        if let Some(group) = self.js_thread_group()
            && self.is_js_thread()
            && group.root_is_main_thread
            && self.script_allowed()
            && !self.is_js_thread_being_ended()
            // The main thread unwinds first, and can leave things half done.
            && !group.is_exit_requested.load(Ordering::Acquire)
            && let Some(failed) = &mut *group.failed_threads.lock()
        {
            failed.push(Bun__JSThreads__currentID(self.jsc_vm()));
            (group.failure_of_thread).fetch_max(exit_code, Ordering::SeqCst);
            fence(Ordering::SeqCst);
            self.exit_handler.exit_code.set_if_zero(exit_code);
        }
    }

    /// Only a thread that has failed can turn its fatal error into success.
    #[optimize(size)]
    pub(crate) fn store_exit_code(&self, code: u8) {
        if code == 0 {
            self.code_of_fatal_error.set(0);
        }
        let Some(group) = self.js_thread_group().filter(|_| code == 0) else {
            return self.exit_handler.exit_code.set(code);
        };
        let this = Bun__JSThreads__currentID(self.jsc_vm());
        if !self.is_js_thread() {
            group.failure_of_root.store(0, Ordering::SeqCst);
        } else {
            let mut failed = group.failed_threads.lock();
            if failed.take_if(|all| all.contains(&this)).is_some() {
                group.failure_of_thread.store(0, Ordering::SeqCst);
            }
        }
        self.exit_handler.exit_code.set(group.failure());
        fence(Ordering::SeqCst);
        self.keep_failure();
    }

    fn keep_failure(&self) {
        if let Some(group) = self.js_thread_group() {
            self.exit_handler.exit_code.set_if_zero(group.failure());
        }
    }

    /// The caller exits next.
    pub fn print_fatal_error(&self, error: JSValue, exit_code: u8) {
        let _fatal = (!self.is_js_thread()).then(|| self.is_printing_fatal_error.raise_for_scope());
        self.will_format_error(exit_code);
        self.note_failure_of_js_thread(exit_code);
        self.run_error_handler(error, None);
    }

    /// True if a test run has to fail.
    fn warn_of_errors_of_workers(&self) -> bool {
        HAS_ANY_ERROR_BEEN_PUT_OFF.load(Ordering::Acquire)
            && self.is_main_thread()
            && Bun__JSThreads__warnOfErrorsOfWorkers(self.jsc_vm())
    }

    /// The root is exiting and its `exit` listeners have run.
    pub(crate) fn terminate_js_threads(&self) {
        // The process does not wait for its Workers.
        if self.warn_of_errors_of_workers() {
            self.exit_handler.exit_code.set_if_zero(1);
        }
        if let Some(group) = self.js_thread_group() {
            group.is_root_exiting.store(true, Ordering::Release);
            // Those that only await end at once, and close their databases as they do.
            if Bun__JSThreads__areAllDormant(self.jsc_vm()) && !self.jsc_vm().is_entered() {
                Bun__JSThreads__terminateAndWait(self.jsc_vm());
            }
            Bun__JSThreads__terminate(self.jsc_vm());
            self.send_last_messages_of_threads();
        }
    }

    /// After that, before the bytes of buffers are freed. See `JSC::VMGroup::endScriptAfterCalls`.
    pub fn end_script_of_js_threads(&self) {
        if self.js_thread_group().is_some() {
            Bun__JSThreads__endScriptAfterCalls(self.jsc_vm());
        }
    }

    /// Before an exit, where no task would get to them. See `JSC::DeferredErrors`.
    pub fn judge_deferred_errors(&self) {
        if self.js_thread_group().is_some() && self.script_allowed() && !is_any_exiting(self) {
            Bun__JSThreads__judgeDeferredErrors(self.jsc_vm(), false);
        }
    }

    /// After that, when the root has run out of work and is about to exit.
    pub fn fail_for_deferred_errors(&self) {
        take_turn_to_exit_and(self, &mut |group| _ = fail_for_overdue_errors(self, group));
    }

    /// Before a file's first test and after its last, so that no test gets the blame. True if more can follow.
    pub fn judge_deferred_errors_between_tests(&self, has_run_failed: bool) -> bool {
        self.keeping_failure_of_test_run(has_run_failed, &|| {
            let has_waited =
                Bun__JSThreads__judgeDeferredErrors(self.jsc_vm(), !self.jsc_vm().is_entered());
            report_errors_to_test_runner(self.global());
            has_waited
        })
    }

    /// After a file's last test. On one thread, these reactions would have run as its microtasks.
    pub fn finish_reactions_of_js_threads(&self, is_last: bool, has_run_failed: &dyn Fn() -> bool) {
        if self.js_thread_group().is_none() {
            return;
        }
        if is_last {
            Bun__JSThreads__willEndLastTestFile(self.jsc_vm());
        }
        let deadline = Instant::now() + Duration::from_secs(1);
        // Failures and rejections reach this thread as tasks.
        let run_tasks = || {
            self.event_loop().tick();
            Instant::now() < deadline
        };
        while self.judge_deferred_errors_between_tests(has_run_failed())
            && self.keeping_failure_of_test_run(has_run_failed(), &run_tasks)
        {}
    }

    /// The errors that are still put off fail the run.
    #[optimize(size)]
    pub fn end_test_file_for_js_threads(
        &self,
        is_last: bool,
        ends_realm: bool,
        has_run_failed: &dyn Fn() -> bool,
    ) {
        if !super::enabled() {
            return;
        }
        self.end_test_file_for_own_group(is_last, ends_realm, has_run_failed);
        if HAS_WORKER_DROPPED_ERROR.swap(false, Ordering::Acquire)
            | (is_last && self.warn_of_errors_of_workers())
        {
            let error = self.global().create_error_instance(format_args!(
                "A Worker could not report the unhandled error above"
            ));
            let _ = self.uncaught_exception(self.global(), error, ErrorOrigin::UncaughtException);
        }
    }

    fn end_test_file_for_own_group(
        &self,
        is_last: bool,
        ends_realm: bool,
        has_run_failed: &dyn Fn() -> bool,
    ) {
        let Some(group) = self.js_thread_group().filter(|_| self.script_allowed()) else {
            return;
        };
        // Errors can be put off during each wait. Threads that keep handling each other's always have one.
        for _ in 0..5 {
            self.judge_deferred_errors_between_tests(has_run_failed());
            if self.global().handle_rejected_promises().is_err()
                || !is_last
                || has_run_failed()
                || !Bun__JSThreads__isAnyErrorStillToJudge(self.jsc_vm())
            {
                break;
            }
        }
        if ends_realm {
            // `end_js_threads_of_realm` is too late for the reporters, and skips the last file.
            self.keeping_failure_of_test_run(has_run_failed(), &|| {
                Bun__JSThreads__reportAllFailures(self.jsc_vm());
                false
            });
        }
        let text = Bun__JSThreads__takeOverdueErrors(self.global(), false);
        if !text.is_undefined() {
            let _ = self.uncaught_exception(self.global(), text, ErrorOrigin::UncaughtException);
        }
        let waited = core::mem::take(&mut *group.time_that_tests_waited.lock());
        Bun__JSThreads__didEndTestFile(self.jsc_vm(), waited.as_millis() > 100, is_last);
    }

    /// Whether a test that starts now can be hit by an error of what ran before it.
    pub fn may_earlier_error_of_js_thread_come(&self) -> bool {
        self.js_thread_group().is_some() && Bun__JSThreads__mayEarlierErrorCome(self.global())
    }

    /// False if the error that is being reported has had nothing to do with another thread.
    pub fn may_be_reporting_for_js_thread(&self) -> bool {
        self.js_thread_group().is_some_and(|group| {
            group.is_reporting_for_thread.load(Ordering::Relaxed)
                || Bun__JSThreads__mayBeReportingForThread(self.jsc_vm())
        })
    }

    /// From now on a Thread's exit does not end with 0. One that a test has left running can exit at any time.
    pub fn did_fail_test_run() {
        HAS_TEST_RUN_FAILED.store(true, Ordering::SeqCst);
    }

    /// While this is set, an exit does not end with 0.
    pub fn set_failure_of_test_run(&self, has_failed: bool) {
        if let Some(group) = self.js_thread_group() {
            (group.failure_of_test_run).store(has_failed.into(), Ordering::SeqCst);
        }
    }

    /// `is_event_loop_alive` for a root that ends otherwise. The rejections of its last turn can still need a Thread.
    #[inline]
    pub fn is_root_alive(&self) -> bool {
        self.is_event_loop_alive() || (super::enabled() && self.is_revived_by_jobs())
    }

    #[cold]
    fn is_revived_by_jobs(&self) -> bool {
        while let Some(group) = self.js_thread_group()
            && self.script_allowed()
            && self.unhandled_error_counter.get() == 0
            && crate::cpp::Bun__hasJobsForCheckpoint(self.global())
            && may_take_extra_tick(group.extra_ticks_of_root.load(Ordering::Relaxed))
        {
            group.extra_ticks_of_root.fetch_add(1, Ordering::Relaxed);
            self.tick();
            if self.is_event_loop_alive() {
                return true;
            }
        }
        false
    }

    /// Script that only runs because of `wait` can call `process.exit(0)`.
    fn keeping_failure_of_test_run(&self, has_failed: bool, wait: &dyn Fn() -> bool) -> bool {
        let Some(group) = self.js_thread_group().filter(|_| self.script_allowed()) else {
            return false;
        };
        self.set_failure_of_test_run(has_failed);
        let start = Instant::now();
        let result = wait();
        *group.time_that_tests_waited.lock() += start.elapsed();
        self.set_failure_of_test_run(false);
        result
    }

    /// `bun test --isolate` is done with the realm.
    pub(crate) fn end_js_threads_of_realm(&self) {
        if let Some(group) = self.js_thread_group() {
            let errors = self.unhandled_error_counter.get();
            Bun__JSThreads__endDormant(self.jsc_vm());
            super::alarms::cancel_all(self);
            Bun__JSThreads__terminateAndWait(self.jsc_vm());
            Bun__JSThreads__warnOfDeferredErrors(self.jsc_vm(), true);
            // A Thread can have ended by itself meanwhile.
            super::alarms::cancel_all(self);
            self.send_last_messages_of_threads();
            self.take_realm_settings();
            (group.has_failed_with_realm).store(
                self.unhandled_error_counter.get() > errors,
                Ordering::Relaxed,
            );
        }
    }

    /// Whether `end_js_threads_of_realm` has printed an error. No test file was there to count it.
    pub fn take_late_failure_of_js_thread(&self) -> bool {
        (self.js_thread_group())
            .is_some_and(|group| group.has_failed_with_realm.swap(false, Ordering::Relaxed))
    }

    /// For a loop that runs until `promise` settles, which another thread can do while this one sleeps.
    #[inline]
    pub fn wake_when_settled(&self, promise: &JSPromise) {
        if super::enabled() && promise.status() == crate::js_promise::Status::Pending {
            Bun__JSThreads__wakeWhenSettled(self.global(), promise.to_js());
        }
    }

    /// On a Thread, a promise that follows `promise` and keeps the Thread alive, as an `import()` does.
    pub fn keep_js_thread_for(&self, promise: JSValue) -> JsResult<JSValue> {
        if !self.is_js_thread() || promise.as_promise().is_none() {
            return Ok(promise);
        }
        let global = self.global();
        crate::call_check_slow(global, || Bun__JSThreads__stayFor(global, promise))
    }

    /// 0 if it has anything else to wait for. Otherwise it must not sleep in the poll, which may be for good.
    pub fn imports_that_alone_keep_js_thread(&self) -> u32 {
        match Bun__JSThreads__countAwaitedImports(self.jsc_vm()) {
            count if count > 0 && !self.has_work_left_besides(count) => count,
            _ => 0,
        }
    }

    /// A thread that holds a lock does not wait for the collector, which destroying the VM must.
    ///
    /// # Safety
    /// No frame that holds a lock resumes.
    pub(crate) unsafe fn abandon_thread_locks() {
        if super::enabled() {
            // SAFETY: fn contract.
            unsafe { Bun__JSThreads__abandonLocks() };
        }
    }

    /// Returns when each thread has closed what it had open.
    pub(crate) fn shut_down_js_threads(&self) {
        Bun__JSThreads__shutDown(self.jsc_vm());
    }

    /// Ends the process, or the Worker, from one of its threads. The `exit` listeners run here,
    /// unless they have run. The root does the rest, and this thread unwinds.
    #[optimize(size)]
    pub fn exit_from_js_thread(&self) {
        // The main thread can be in a system call or in WebAssembly for any time.
        const PATIENCE: Duration = Duration::from_secs(1);

        let group = self.js_thread_group().expect("a thread has a group");
        take_turn_to_exit(self);
        if !self.script_allowed() {
            return;
        }
        ExitHandler::dispatch_on_exit(self);
        self.flush_before_exit();
        bun_core::Output::flush();
        self.handle_ref().request_termination();

        if let Some(worker) = self.worker_ref() {
            return exit_worker(self, worker);
        }
        if HAS_TEST_RUN_FAILED.load(Ordering::SeqCst) {
            group.failure_of_thread.fetch_max(1, Ordering::SeqCst);
            self.keep_failure();
        }
        group.is_exit_requested.store(true, Ordering::Release);
        group.root_handle.request_termination();
        Bun__JSThreads__terminate(self.jsc_vm());

        if !wait_until(PATIENCE, &|| group.is_root_exiting.load(Ordering::Acquire)) {
            bun_core::Global::exit(u32::from(self.exit_handler.exit_code.get()));
        }
    }
}

fn exit_worker(vm: &VirtualMachine, worker: &crate::web_worker::WebWorker) {
    worker.exit();
    // Before this Thread closes what it has open, which the others would notice.
    if vm.is_js_thread() {
        Bun__JSThreads__terminate(vm.jsc_vm());
    }
}

const NO_THREAD: u64 = u64::MAX;

/// Keeps a program without threads out of `JSC::DeferredErrors`, whose locks order the errors themselves.
static HAS_ANY_ERROR_BEEN_PUT_OFF: AtomicBool = AtomicBool::new(false);

/// Not in the `Group`, since a test can fail before the first Thread starts.
static HAS_TEST_RUN_FAILED: AtomicBool = AtomicBool::new(false);

/// For `bun test`. It has ended after the warning of an error.
/// It publishes nothing else, and is set before the Worker's parent hears of its exit.
static HAS_WORKER_DROPPED_ERROR: AtomicBool = AtomicBool::new(false);

fn wait_until(patience: Duration, is_done: &dyn Fn() -> bool) -> bool {
    extern "C" fn let_others_run() {
        seats::let_others_run(VirtualMachine::get());
    }

    let vm = VirtualMachine::get();
    let blocking = (!super::shares_vm() || !vm.script_allowed()).then(Blocking::enter);
    let start = Instant::now();
    while !is_done() {
        if start.elapsed() > patience {
            return false;
        }
        match blocking {
            Some(_) => std::thread::sleep(Duration::from_millis(1)),
            None => Bun__JSThreads__waitWithLocksSetAside(vm.jsc_vm(), let_others_run),
        }
    }
    true
}

fn report_at_exit(vm: &VirtualMachine, report: &dyn Fn()) {
    let errors = vm.unhandled_error_counter.get();
    report_as_thread(vm, report);
    // The test runner gets no more say in the exit code.
    if isBunTest.load(Ordering::Relaxed)
        && vm.is_main_thread()
        && vm.unhandled_error_counter.get() > errors
    {
        vm.set_failure_of_test_run(true);
        vm.keep_failure();
    }
}

/// For `process.exit()`, which errors that have been put off for other threads get ahead of.
// HOST_EXPORT(Bun__JSThreads__takeTurnToExit, c)
#[optimize(size)]
pub fn take_turn_to_exit_on_request(vm: &VirtualMachine) -> bool {
    if vm.js_thread_group().is_some() && !vm.is_handling_uncaught_exception.get() {
        report_at_exit(vm, &|| vm.judge_deferred_errors());
    }
    let mut has_failed = false;
    let did_take = take_turn_to_exit_and(vm, &mut |group| {
        has_failed = fail_for_overdue_errors(vm, group)
    });
    // The caller could still throw or return.
    if has_failed && vm.script_allowed() {
        if vm.worker_ref().is_some() {
            ExitHandler::dispatch_on_exit(vm);
        }
        (runtime_hooks().process_exit)(vm.global(), 1);
    }
    did_take
}

/// The other threads have gone on meanwhile, and this one's waiting callbacks might have handled their errors.
// HOST_EXPORT(Bun__JSThreads__didRunExitListeners, c)
pub fn did_run_exit_listeners(vm: &VirtualMachine) {
    if vm.js_thread_group().is_some() {
        warn_before_exit(vm);
    }
}

fn warn_before_exit(vm: &VirtualMachine) {
    let fails_tests = Bun__JSThreads__warnOfDeferredErrors(vm.jsc_vm(), false);
    if fails_tests && vm.worker_ref().is_some() {
        HAS_WORKER_DROPPED_ERROR.store(true, Ordering::Release);
    } else if fails_tests {
        vm.set_failure_of_test_run(true);
        vm.keep_failure();
    }
}

/// Waits while another thread is exiting, until that terminates this one. False if it is this thread's turn already.
pub fn take_turn_to_exit(vm: &VirtualMachine) -> bool {
    take_turn_to_exit_and(vm, &mut |_| {})
}

fn take_turn_to_exit_and(vm: &VirtualMachine, then: &mut dyn FnMut(&Group)) -> bool {
    // An `exit` listener can be waiting for this thread.
    const PATIENCE: Duration = Duration::from_secs(5);

    let Some(group @ Group { exiting, .. }) = vm.js_thread_group().map(Arc::as_ref) else {
        return false;
    };
    let this = Bun__JSThreads__currentID(vm.jsc_vm());
    if exiting.load(Ordering::Relaxed) == this {
        return false;
    }
    let may_go_on = || {
        !vm.script_allowed()
            || (exiting.compare_exchange(NO_THREAD, this, Ordering::Acquire, Ordering::Relaxed))
                .is_ok()
    };
    if !may_go_on() && !wait_until(PATIENCE, &may_go_on) {
        exiting.store(this, Ordering::Relaxed);
    }
    if vm.script_allowed() {
        then(group);
    }
    warn_before_exit(vm);
    (vm.exit_handler.exit_code).set_if_zero(group.failure_of_test_run.load(Ordering::SeqCst));
    if vm.is_js_thread() && vm.script_allowed() {
        fence(Ordering::SeqCst);
        vm.keep_failure();
    }
    true
}

// HOST_EXPORT(Bun__JSThreads__isAnyExiting, c)
pub fn is_any_exiting(vm: &VirtualMachine) -> bool {
    (vm.js_thread_group()).is_some_and(|group| group.exiting.load(Ordering::Acquire) != NO_THREAD)
}

/// `process.exit()` is returning. Script goes on if it threw, or if `process.reallyExit` was replaced.
// HOST_EXPORT(Bun__JSThreads__didNotExit, c)
pub fn did_not_exit(vm: &VirtualMachine) {
    if let Some(group) = vm.js_thread_group()
        && vm.script_allowed()
    {
        (group.exiting).store(NO_THREAD, Ordering::Release);
    }
}

/// This thread has unwound from a termination.
// HOST_EXPORT(Bun__JSThreads__didStopRunningScript, c)
pub fn did_stop_running_script(vm: &VirtualMachine) {
    if vm.is_js_thread() {
        vm.handle_ref().stop();
    }
    exit_if_requested(vm);
}

fn exit_if_requested(vm: &VirtualMachine) {
    if let Some(group) = vm.js_thread_group()
        && group.is_exit_requested.load(Ordering::Acquire)
        && !vm.is_js_thread()
        && !group.is_root_exiting.swap(true, Ordering::AcqRel)
    {
        vm.exit_handler.requested.set(true);
        vm.on_exit();
        vm.global_exit();
    }
}

/// False if what other threads have posted has to wait.
#[cold]
pub(crate) fn will_run_tasks(vm: &VirtualMachine) -> bool {
    if vm.is_js_thread() && !vm.is_shutting_down() {
        // `close_what_is_left` would close what such a task starts, so it returns for one. It cannot while a listener waits.
        if is_ending(vm) && !vm.jsc_vm().is_entered() {
            vm.event_loop().apply_concurrent_ref_delta();
            return false;
        }
        vm.is_idle_js_thread.store(true, Ordering::SeqCst);
        seats::take_news(vm);
    }
    exit_if_requested(vm);
    if !vm.jsc_vm().is_entered() {
        vm.take_realm_settings();
    }
    true
}

/// Returns the group, which lives as long as the root.
// HOST_EXPORT(Bun__JSThreads__willStartThread, c)
pub fn will_start_thread(vm: &VirtualMachine) -> *const c_void {
    let group = vm.js_thread_group.get_or_init(|| Arc::new(Group::new(vm)));
    group.root_handle.add_keep_alive(1);
    core::ptr::from_ref(group).cast()
}

/// # Safety
/// `group` is what `will_start_thread` returned.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__didFinishThread(group: *const c_void) {
    // SAFETY: fn contract.
    let group = unsafe { &*group.cast::<Arc<Group>>() };
    group.root_handle.add_keep_alive(-1);
}

/// # Safety
/// `group` is what `will_start_thread` returned.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__didWakeDormantThreads(group: *const c_void) {
    // SAFETY: fn contract.
    let group = unsafe { &*group.cast::<Arc<Group>>() };
    group.root_handle.add_keep_alive(1);
}

fn huge_pages_are_off() -> bool {
    let says = |path: &[u8], text: &[u8]| {
        bun_sys::File::read_from(bun_sys::Fd::cwd(), path)
            .is_ok_and(|it| bun_core::strings::contains(&it, text))
    };
    cfg!(target_os = "linux")
        && (says(b"/sys/kernel/mm/transparent_hugepage/enabled", b"[never]")
            || says(b"/proc/self/status", b"THP_enabled:\t0"))
}

/// Returns without calling `body` if the thread cannot have an event loop.
///
/// # Safety
/// `group` is what `will_start_thread` returned, and `body` a `ScopedLambda<void()>` that creates
/// and destroys this thread's `JSC::VM`.
#[unsafe(no_mangle)]
#[optimize(size)]
unsafe extern "C" fn Bun__JSThreads__runNativeThread(group: *const c_void, body: *const c_void) {
    // SAFETY: fn contract.
    let group = unsafe { &*group.cast::<Arc<Group>>() };
    bun_core::output::Source::configure_named_thread(bun_core::zstr!("JS Thread"));
    // Threads that fault in neighboring small pages wait for one lock of the kernel.
    // A smaller heap reuses its blocks, and the pages in front of it would be much of its memory.
    const HUGE_PAGES_FROM_KIB: isize = 64 << 10;
    // With small pages the scavenger only moves the faults, which takes another core to pay.
    static PAYS: LazyLock<bool> =
        LazyLock::new(|| WTF__numberOfProcessorCores() > 1 || !huge_pages_are_off());
    if *PAYS {
        bun_alloc::mimalloc::Opt::HugePagesFrom.set_default(HUGE_PAGES_FROM_KIB);
    }
    if group.root_runs_no_compiled_program {
        bun_core::run_no_compiled_program_on_this_thread();
    }
    if bun_uws::Loop::try_get().is_err() {
        return;
    }

    let seed = group.seed.lock();
    let mut env_loader = seed.env_loader.clone_loaded();
    let options = InitOptions {
        transform_options: seed.transform_options.clone(),
        cli_args: Some(Arc::clone(&seed.cli_args)),
        env_loader: Some(NonNull::from(&mut env_loader)),
        graph: crate::virtual_machine::standalone_module_graph(),
        thread: VmThread::JsThreads {
            group: Arc::clone(group),
            context_id: DomContext::generate_identifier().cast_signed(),
        },
        ..Default::default()
    };
    let mode = seed.mode;
    drop(seed);

    let log = bun_ast::Log::default();
    // SAFETY: the VM is freed below.
    let log = unsafe { bun_ptr::detach_lifetime_ref(&log) };
    let Ok(vm) = VirtualMachine::init(log, options) else {
        // SAFETY: nothing is on the loop.
        return unsafe { bun_uws::free_thread_loop() };
    };
    configure(vm, mode);
    seats::create(vm);

    // SAFETY: fn contract. `body` has been through `will_destroy_vm` when it returns.
    unsafe {
        Bun__JSThreads__call(body);
        VirtualMachine::free_js_thread(VirtualMachine::get_mut_ptr());
        seats::destroy();
    }
}

impl Group {
    /// # Safety
    /// As `VirtualMachine::root_vm`.
    pub(crate) unsafe fn root(&self) -> &VirtualMachine {
        // SAFETY: the root is freed after its threads have ended.
        unsafe { self.root.0.as_ref() }
    }
}

fn configure(vm: &VirtualMachine, mode: Mode) {
    // SAFETY: these are set before the root runs JavaScript.
    let root = unsafe { vm.root_vm() };
    if let Some(worker) = root.worker.get() {
        let _ = vm.worker.set(Arc::clone(worker));
    }
    vm.hot_reload.set(root.hot_reload.get());
    (vm.may_have_retired_realms).set(root.may_have_retired_realms.get());
    vm.dns_result_order.set(root.dns_result_order.get());
    let (from, to) = (&root.module_loader, &vm.module_loader);
    (to.interactive_eval_script).set(from.interactive_eval_script.get());
    if let Some(source) = from.eval_source.get() {
        let _ = to.eval_source.set(source.clone());
    }

    vm.on_unhandled_rejection.set(on_unhandled_error);
    // A collection is of every thread's heap, so the root's timers do for all.
    vm.gc_controller.disabled.set(true);

    let graph = vm.standalone_module_graph;
    vm.transpiler.configure(move |transpiler| {
        transpiler.resolver.env_loader = NonNull::new(transpiler.env);
        transpiler.options.production = mode == Mode::Production;
        transpiler.options.env.behavior = DotEnvBehavior::LoadAllWithoutInlining;
        if let Some(graph) = graph {
            transpiler.resolver.standalone_module_graph = Some(graph);
            bun_standalone_graph::StandaloneModuleGraph::apply_standalone_runtime_flags(
                transpiler, graph,
            );
        }
    });
    vm.load_extra_env();
}

// HOST_EXPORT(Bun__JSThreads__contextIdentifier, c)
pub fn context_identifier(vm: &VirtualMachine) -> u32 {
    vm.initial_script_execution_context_identifier
        .cast_unsigned()
}

// HOST_EXPORT(Bun__JSThreads__attachGlobal, c)
pub fn attach_global(vm: &VirtualMachine, global: &JSGlobalObject) {
    vm.attach_global(core::ptr::from_ref(global).cast_mut());
    // As the root does in `swap_global_for_test_isolation`.
    if let Some(rare) = vm.rare_data.get() {
        rare.node_quic_callbacks.clear();
    }
}

// HOST_EXPORT(Bun__JSThreads__didCreateVM, c)
pub fn did_create_vm(vm: &VirtualMachine) {
    // Outside of its event loop the VM counts as entered, so that a Thread's function needs no scope.
    vm.event_loop().enter();
    vm.is_idle_js_thread.store(true, Ordering::Release);
}

// HOST_EXPORT(Bun__JSThreads__willRunThread, c)
pub fn will_run_thread(vm: &VirtualMachine) {
    vm.take_realm_settings();
}

/// The Thread has opened something that is closed when it ends, and that `state_of_event_loop` does not show.
#[inline]
pub fn will_use_event_loop() {
    if super::enabled() {
        Bun__JSThreads__willUseEventLoop();
    }
}

pub(crate) fn current_id(vm: &VirtualMachine) -> u64 {
    Bun__JSThreads__currentID(vm.jsc_vm())
}

/// Lets the other Threads of this VM run meanwhile.
pub fn sleep(vm: &VirtualMachine, milliseconds: f64) -> JsResult<()> {
    crate::call_check_slow(vm.global(), || {
        Bun__JSThreads__sleep(vm.jsc_vm(), milliseconds)
    })
}

/// Changes when script starts something. Each count has its own bits to start from, so that two changes do not cancel out.
// HOST_EXPORT(Bun__JSThreads__stateOfEventLoop, c)
pub fn state_of_event_loop(vm: &VirtualMachine) -> u64 {
    // Every switch asks this, and none sets the thread-locals of an `ASTMemoryAllocator` aside.
    debug_assert!(!bun_ast::ast_memory_allocator::has_node_arena());
    let event_loop = vm.event_loop();
    let (polls, refs) = (vm.uws_loop().poll_count(), vm.uws_loop().active_count());
    // Relaxed: a thread sees its own changes to `concurrent_ref`, and others wake the loop after theirs.
    let tasks = event_loop.queued_task_count()
        + event_loop.immediate_task_count()
        + usize::from(event_loop.has_yield_tasks())
        + event_loop
            .concurrent_ref
            .load(Ordering::Relaxed)
            .cast_unsigned() as usize
        + seats::count_news()
        + seats::count_idle_polls()
        + usize::from(event_loop.deferred_tasks.may_have_unrun_tasks())
        + vm.active_tasks.get();
    let owners = usize::from(!vm.child_workers.get().is_empty()) + vm.graph_contexts.get().len();
    let timers = (runtime_hooks().epoch_of_program_timers)();
    (polls as u64)
        ^ (u64::from(refs) << 12)
        ^ ((tasks as u64) << 24)
        ^ ((owners as u64) << 36)
        ^ (u64::from(timers) << 44)
        ^ vm.root_context.address_of_newest_handle() as u64
}

/// Its microtasks have run.
// HOST_EXPORT(Bun__JSThreads__didEndJob, c)
pub fn did_end_job() {
    super::job::did_end();
}

// HOST_EXPORT(Bun__JSThreads__performCheckpoint, c)
pub fn perform_checkpoint(vm: &VirtualMachine) {
    let global = vm.global();
    if let Err(termination) = crate::call_check_slow(global, || ()) {
        let _ = crate::task::report_error_or_terminate(global, termination);
    }
    while vm.event_loop().drain_microtasks().is_ok()
        && vm.is_js_thread()
        && Bun__JSThreads__hasRejectedPromises()
        && global.handle_rejected_promises().is_ok()
    {}
}

/// # Safety
/// `function` is a `ScopedLambda<void()>`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__setThreadAside(function: *const c_void) {
    // SAFETY: fn contract.
    with_thread_set_aside(VirtualMachine::get(), || unsafe {
        Bun__JSThreads__call(function)
    });
}

pub(super) fn with_thread_set_aside<R>(vm: &VirtualMachine, f: impl FnOnce() -> R) -> R {
    let state = StateSetAside::take(vm);
    let result = f();
    state.put_back(vm);
    result
}

/// Only called in a build with assertions.
// HOST_EXPORT(Bun__JSThreads__assertIsAtRest, c)
pub fn assert_is_at_rest(vm: &VirtualMachine) {
    let state = StateSetAside::take(vm);
    // `deferred_task_called_js` and `had_errors` are also set outside of any scope.
    assert!(
        matches!(state.flags, [false, _, false, false, false, false, _]),
        "{:?}",
        state.flags
    );
    assert!(state.entered_context.is_none());
    assert_eq!(state.entered_event_loop_count, 1);
    assert!(state.error_handler.ctx.is_none());
    assert!(state.exception_list.is_none());
    assert!(state.matcher_pass.is_null());
    assert!(state.fetches.is_empty());
    state.put_back(vm);
}

/// What the running Thread has in the `VirtualMachine` that it shares with others.
struct StateSetAside {
    flags: [bool; 7],
    entered_context: Option<ContextId>,
    entered_event_loop_count: isize,
    shell_depth: Option<usize>,
    error_handler: UnhandledRejectionScope,
    exception_list: Option<NonNull<ExceptionList>>,
    matcher_pass: *const (),
    fetches: Vec<Fetch>,
}

impl StateSetAside {
    fn flags_of(vm: &VirtualMachine) -> [&Cell<bool>; 7] {
        [
            &vm.is_inside_deferred_task_queue,
            &vm.deferred_task_called_js,
            &vm.suppress_microtask_drain,
            &vm.is_handling_uncaught_exception,
            &vm.is_in_on_resolve,
            &vm.is_ending_js_thread,
            &vm.had_errors,
        ]
    }

    fn replace_matcher_pass(pass: *const ()) -> *const () {
        (runtime_hooks().replace_matcher_pass)(pass)
    }

    fn take(vm: &VirtualMachine) -> Self {
        Self {
            flags: Self::flags_of(vm).map(Cell::take),
            entered_context: vm.entered_context.take(),
            entered_event_loop_count: vm.event_loop().entered_event_loop_count.replace(1),
            shell_depth: cfg!(debug_assertions).then(|| super::DEBUG_SHELL_DEPTH.take()),
            error_handler: UnhandledRejectionScope {
                ctx: vm.on_unhandled_rejection_ctx.take(),
                on_unhandled_rejection: vm.on_unhandled_rejection.replace(on_unhandled_error),
                count: vm.unhandled_error_counter.take(),
            },
            exception_list: vm.on_unhandled_rejection_exception_list.take(),
            matcher_pass: Self::replace_matcher_pass(core::ptr::null()),
            fetches: vm.transpiler_store.fetches.take(),
        }
    }

    fn put_back(self, vm: &VirtualMachine) {
        vm.transpiler_store.fetches.replace(self.fetches);
        Self::replace_matcher_pass(self.matcher_pass);
        vm.on_unhandled_rejection_exception_list
            .set(self.exception_list);
        self.error_handler.apply(vm);
        if let Some(depth) = self.shell_depth {
            super::DEBUG_SHELL_DEPTH.set(depth);
        }
        vm.event_loop()
            .entered_event_loop_count
            .set(self.entered_event_loop_count);
        vm.entered_context.set(self.entered_context);
        for (flag, value) in Self::flags_of(vm).into_iter().zip(self.flags) {
            flag.set(value);
        }
    }
}

// HOST_EXPORT(Bun__JSThreads__runEventLoop, c)
pub fn run_until_thread_ends(vm: &VirtualMachine) {
    vm.event_loop().entered_event_loop_count.set(0);
    loop {
        run_event_loop(vm);
        if threads_end_without_closing(vm) {
            // Each counts in this seat, and the teardown of the VM only has the first.
            (runtime_hooks().cancel_timers)(vm, None);
            break;
        }
        close_what_is_left(vm, ROUNDS_FOR_UNREFD);
        if vm.script_allowed() && seats::may_have_file_polls() {
            // A loop without polls skips its tick, and a wakeup that is left in it would start one heir after another.
            let loop_ = vm.uws_loop();
            loop_.inc();
            vm.auto_tick_active();
            loop_.dec();
            run_event_loop(vm);
            close_what_is_left(vm, ROUNDS_FOR_UNREFD);
        }
        // Twice, since a write that is stopped has listeners too.
        for _ in 0..2 {
            stop_handles_of_last_round(vm);
        }
        if !vm.script_allowed() {
            break;
        }
        #[cfg(windows)]
        if seats::has_delayed_requests() {
            seats::let_others_run(vm);
            continue;
        }
        let owner = seats::owner();
        if try_become_idle(vm) && seats::try_release(false) {
            // The next Thread would run them.
            debug_assert!(vm.event_loop().deferred_tasks.is_empty());
            #[cfg(not(windows))]
            seats::release_poller_if_empty(vm);
            seats::leave_file_polls_to_heir(vm, owner);
            #[cfg(not(windows))]
            seats::age_buffers_now_and_then();
            break;
        }
    }
    if !vm.script_allowed() {
        vm.event_loop().release_pending_immediates();
    }
    seats::try_release(true);
    // Nothing may park after the release: an heir could start, and this Thread may yet get mail.
    vm.close_sqlite_databases_for_exit();
    bun_core::Output::flush();
    vm.event_loop().entered_event_loop_count.set(1);
}

fn threads_end_without_closing(vm: &VirtualMachine) -> bool {
    let group = vm.js_thread_group().expect("a thread has a group");
    // A Worker waits for all its threads, and one can be blocked on what this one has open.
    group.is_exit_requested.load(Ordering::Acquire)
        || (group.root_is_main_thread && group.is_root_exiting.load(Ordering::Acquire))
}

/// Limited, because a listener can open and unref another one each time.
const ROUNDS_FOR_UNREFD: u32 = 16;

fn has_work_to_end(vm: &VirtualMachine) -> bool {
    vm.is_event_loop_alive_despite_errors() || Bun__JSThreads__hasRejectedPromises()
}

/// It was unref'd, and must not go on as part of the next thread. Nor must what its `close`
/// listeners start, which is often a timer to connect again.
fn close_what_is_left(vm: &VirtualMachine, rounds_for_unrefd: u32) {
    let _ending = vm.is_ending_js_thread.raise_for_scope();
    let _counted = seats::count_as_ending();
    let steps: [fn(&VirtualMachine); 3] = [
        VirtualMachine::tick,
        // node:net emits `close` from one. The next step would wait for the timer of a listener.
        |vm| vm.event_loop().tick_immediate_tasks(),
        VirtualMachine::auto_tick_active,
    ];
    let mut rounds_for_unrefd = 0..rounds_for_unrefd;
    for step in steps.iter().cycle() {
        #[cfg(unix)]
        if vm.script_allowed() {
            super::closing_sockets::take_from_loop(vm.uws_loop());
        }
        vm.close_what_js_thread_left_open();
        if !vm.script_allowed()
            || !(has_work_to_end(vm)
                || (vm.has_js_thread_left_anything_open() && rounds_for_unrefd.next().is_some()))
            || vm.event_loop().has_concurrent_tasks()
            || seats::has_news()
        {
            return;
        }
        step(vm);
    }
}

/// `close_what_is_left` can run out of rounds, and a server must not be left to the next Thread.
fn stop_handles_of_last_round(vm: &VirtualMachine) {
    if !vm.script_allowed()
        || vm.event_loop().has_concurrent_tasks()
        || seats::has_news()
        || !vm.root_context.has_handles_of_thread()
    {
        return;
    }
    {
        let _ending = vm.is_ending_js_thread.raise_for_scope();
        let _counted = seats::count_as_ending();
        let scope = vm.event_loop().enter_scope();
        vm.root_context.stop_handles_of_thread();
        drop(scope);
        // What has been stopped is released by a task.
        vm.tick();
        (runtime_hooks().cancel_timers)(vm, None);
    }
    if has_work_to_end(vm) {
        close_what_is_left(vm, 0);
    }
}

// HOST_EXPORT(Bun__JSThreads__isEnding, c)
pub fn is_ending(vm: &VirtualMachine) -> bool {
    vm.is_ending_js_thread.get()
}

struct EndListener {
    callback: crate::Strong,
    abort_handle: crate::AbortHandleOf<Self>,
}

crate::impl_abort_handle_owner!(EndListener, abort_handle, |this, _cause| {
    // SAFETY: the box of `call_when_ending`. Its handle has been unlinked, so this is the only call.
    let listener = unsafe { bun_core::heap::take(this) };
    let vm = VirtualMachine::get();
    if is_ending(vm) {
        vm.event_loop().run_callback(
            vm.root_context.id(),
            listener.callback.get(),
            vm.global(),
            JSValue::UNDEFINED,
            &[],
        );
    }
});

// HOST_EXPORT(Bun__JSThreads__callWhenEnding, c)
pub fn call_when_ending(vm: &VirtualMachine, callback: JSValue) {
    let listener = Box::new(EndListener {
        callback: crate::Strong::create(callback, vm.global()),
        abort_handle: crate::AbortHandle::for_owner::<EndListener>(),
    });
    listener.abort_handle.set_only_waits_to_be_closed();
    // SAFETY: only `on_abort` frees it.
    unsafe { crate::AbortHandle::arm_owner(bun_core::heap::into_raw(listener), &vm.root_context) };
}

pub(crate) fn excuse_error_if_ending(error: JSValue) {
    let vm = VirtualMachine::get();
    if is_ending(vm) {
        Bun__JSThreads__excuseError(vm.global(), error);
    }
}

/// False if a task has come, even if its sender resumes the VM: it can have cut `close_what_is_left` short.
fn try_become_idle(vm: &VirtualMachine) -> bool {
    vm.is_idle_js_thread.store(true, Ordering::Release);
    fence(Ordering::SeqCst);
    !vm.event_loop().has_concurrent_tasks()
}

/// A task has been posted to `vm`. If its thread has ended, nothing is running its event loop.
///
/// # Safety
/// `vm` is alive. Any thread.
#[cold]
pub(crate) unsafe fn did_post_task(vm: *const VirtualMachine) {
    // SAFETY: fn contract. The fields that are read here are atomic, or do not change once it has been idle.
    unsafe {
        let is_idle = &(*vm).is_idle_js_thread;
        fence(Ordering::SeqCst);
        if is_idle.load(Ordering::Relaxed) && is_idle.swap(false, Ordering::AcqRel) {
            let group = (*vm).js_thread_group.get().expect("a thread has a group");
            group.root_handle.add_keep_alive(1);
            Bun__JSThreads__resume(&*(*vm).jsc_vm.get());
        }
    }
}

/// How often the jobs that rejections leave get a tick in an event loop that has run out of work.
/// Unref'd work or a listener can keep rejecting.
const MOST_EXTRA_TICKS: u8 = 16;

#[cold]
fn may_take_extra_tick(taken: u8) -> bool {
    /// Relaxed: the swap only picks the thread that warns.
    static HAS_WARNED: AtomicBool = AtomicBool::new(false);

    if taken >= MOST_EXTRA_TICKS && !HAS_WARNED.swap(true, Ordering::Relaxed) {
        bun_core::pretty_errorln!(
            "<r><yellow>warn<r><d>:<r> A thread that only unhandled rejections keep running is ending. What their listeners have started may not finish"
        );
        bun_core::Output::flush();
    }
    taken < MOST_EXTRA_TICKS
}

fn run_event_loop(vm: &VirtualMachine) {
    let mut extra_ticks = 0;
    while vm.script_allowed() {
        vm.tick();
        if !vm.script_allowed() {
            break;
        }
        if !vm.is_event_loop_alive_despite_errors() && !seats::has_news() {
            if Bun__JSThreads__isStillAwaiting(vm.jsc_vm()) {
                wait_while_dormant(vm);
            } else if crate::cpp::Bun__hasJobsForCheckpoint(vm.global())
                && may_take_extra_tick(extra_ticks)
            {
                extra_ticks += 1;
            } else if !seats::has_news() {
                // Not even the callbacks of the promise that has just settled.
                break;
            }
            continue;
        }
        match vm.imports_that_alone_keep_js_thread() {
            0 => vm.auto_tick_active(),
            _ if crate::cpp::Bun__hasJobsForCheckpoint(vm.global()) => {}
            count => wait_for_imports(vm, count),
        }
    }
}

/// `JSC::ThreadScheduler::UnrefedWork`
#[repr(u8)]
enum UnrefedWork {
    None,
    Some,
    OpenHandles,
}

fn wait_while_dormant(vm: &VirtualMachine) {
    extern "C" fn wait() {
        let vm = VirtualMachine::get();
        // A loop that nothing keeps alive does not sleep.
        vm.uws_loop().ref_();
        vm.auto_tick_active();
        vm.uws_loop().unref();
    }
    // A tick ends with the listeners for rejections, and leaves the jobs that they have queued.
    perform_checkpoint(vm);
    if !vm.script_allowed()
        || vm.is_event_loop_alive_despite_errors()
        || !Bun__JSThreads__isStillAwaiting(vm.jsc_vm())
    {
        return;
    }
    seats::give_up_poller_if_empty(vm);
    // `has_work_left` takes the idle polls of all Threads of the VM off this loop's count.
    let has_handles = vm.uws_loop().poll_count() > 0 || vm.has_handles_off_the_loop();
    let work = if has_handles {
        UnrefedWork::OpenHandles
    } else if vm.has_work_left() || crate::cpp::Bun__FFI__hasThreadsafeCallbacks() {
        UnrefedWork::Some
    } else {
        return Bun__JSThreads__waitWhileDormant(vm.jsc_vm(), UnrefedWork::None, wait);
    };
    let group = vm.js_thread_group().expect("a thread has a group");
    group.unrefd_waits_begun.fetch_add(1, Ordering::SeqCst);
    Bun__JSThreads__waitWhileDormant(vm.jsc_vm(), work, wait);
    group.unrefd_waits_ended.fetch_add(1, Ordering::SeqCst);
}

/// For the root it also counts what is unref'd on a Thread that is awaiting.
pub(crate) fn has_queued_work_or_wakeable_thread(vm: &VirtualMachine) -> bool {
    let Some(group) = vm.js_thread_group().filter(|_| !vm.is_js_thread()) else {
        return vm.has_queued_work();
    };
    // Between two waits the Thread refs this loop, so in this order one of the two is seen.
    let ended = group.unrefd_waits_ended.load(Ordering::SeqCst);
    vm.has_queued_work() || group.unrefd_waits_begun.load(Ordering::SeqCst) != ended
}

/// To be kept with a timer or I/O that a Thread leaves behind, until the heir has been requested.
pub(super) fn count_waker_of_heir(vm: &VirtualMachine) -> Arc<()> {
    Arc::clone(
        &vm.js_thread_group()
            .expect("a thread has a group")
            .wakers_of_heirs,
    )
}

// HOST_EXPORT(Bun__JSThreads__mayWakeThread, c)
pub fn may_wake_thread(root: &VirtualMachine) -> bool {
    let group = root.js_thread_group().expect("it has started a thread");
    let count = Arc::strong_count(&group.wakers_of_heirs);
    fence(Ordering::SeqCst);
    #[cfg(unix)]
    if bun_spawn::process::WaiterThread::is_watching() {
        return true;
    }
    // An unref'd channel is nobody's work, and a Worker can post to it.
    count > 1
        || crate::webcore::BroadcastChannel::is_any_open()
        || crate::cpp::Bun__FFI__hasThreadsafeCallbacks()
}

// HOST_EXPORT(Bun__JSThreads__onlyWaitsForThreads, c)
pub fn only_waits_for_threads(root: &VirtualMachine, async_joins: u32) -> bool {
    root.is_driven_by_event_loop_alone.get()
        && !root.is_inspector_enabled()
        && !crate::cpp::Bun__hasJobsForCheckpoint(root.global())
        // All Threads together have one reference.
        && !root.has_work_left_besides(1 + async_joins)
}

/// See `JSC::AwaitedImports`.
fn wait_for_imports(vm: &VirtualMachine, count: u32) {
    let find_deadlock = || Bun__JSThreads__findDeadlockOfImports(vm.jsc_vm(), count);
    match crate::call_check_slow(vm.global(), find_deadlock) {
        Ok(true) if !seats::has_news() && !vm.has_work_left_besides(count) => {
            Bun__JSThreads__giveUpLatestImport(vm.jsc_vm());
        }
        Ok(_) => {}
        Err(termination) => {
            let _ = crate::task::report_error_or_terminate(vm.global(), termination);
        }
    }
}

/// # Safety
/// `vm` is the `VirtualMachine` of a native thread that has not been through `will_destroy_vm`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__didRequestTermination(vm: *const VirtualMachine) {
    // SAFETY: fn contract. The handle is for other threads.
    unsafe { (*vm).handle_ref() }.request_termination();
}

/// # Safety
/// `pool` is all that its `Box` has.
pub unsafe fn release_pages_if_empty<T, const CAPACITY: usize>(
    pool: &HiveArrayFallback<T, CAPACITY>,
) {
    if !pool.is_in_use() {
        let start = core::ptr::from_ref(pool).cast_mut().cast();
        // SAFETY: fn contract. An empty pool is uninitialized slots and bits that are zero, all in cells.
        unsafe {
            Bun__JSThreads__releasePages(start, bun_alloc::default_alloc::usable_size(start))
        };
    }
}

// HOST_EXPORT(Bun__JSThreads__willDestroyVM, c)
#[optimize(size)]
pub fn will_destroy_vm(vm: &VirtualMachine) {
    vm.event_loop().entered_event_loop_count.set(0);
    // If its Threads have ended by themselves during the exit, no termination has done this.
    if !vm.script_allowed() || threads_end_without_closing(vm) {
        vm.forbid_script();
    }
    seats::will_destroy_vm(vm);
    vm.stop_js_thread();
}

/// An error of a task or an unhandled rejection that no listener of `process` took. As on the
/// root's own thread, it ends the process or the Worker.
#[optimize(size)]
fn on_unhandled_error(vm: &VirtualMachine, global: &JSGlobalObject, error: JSValue) {
    let group = vm.js_thread_group().expect("a thread has a group");
    // Where it is not fatal, it does not stop this event loop either.
    vm.unhandled_error_counter.set(0);
    if let Some(worker) = vm.worker_ref() {
        take_turn_to_exit(vm);
        if vm.script_allowed() {
            vm.exit_handler.exit_code.set(1);
        }
        crate::web_worker::on_unhandled_rejection(vm, global, error);
        return exit_worker(vm, worker);
    }
    if isBunTest.load(Ordering::Relaxed) {
        extern "C" fn add_to_queue(global: &JSGlobalObject, error: JSValue) -> bool {
            let vm = global.bun_vm();
            let error = SharedError {
                encoded: error.encoded(),
                _protected: error.is_cell().then(|| SharedCell::new(vm, error)),
            };
            let group = vm.js_thread_group().expect("a thread has a group");
            let mut queue = group.errors_for_test_runner.lock();
            queue.push(error);
            queue.len() == 1
        }
        Bun__JSThreads__leaveToTestRunner(global, error, add_to_queue);
        return post_to_root(global, JSValue::UNDEFINED, |global, _| {
            report_errors_to_test_runner(global);
            Ok(())
        });
    }
    if group.root_outlives_errors {
        return vm.run_error_handler(error, None);
    }
    vm.print_fatal_error(error, 1);
    take_turn_to_exit(vm);
    if vm.script_allowed() {
        vm.exit_handler.exit_code.set(1);
        (runtime_hooks().process_exit)(vm.global(), 1);
    }
}

/// On the root. As on a Thread, an error that no listener takes meanwhile is fatal at once, or only printed under a watcher.
fn report_as_thread(vm: &VirtualMachine, report: &dyn Fn()) {
    if vm.worker_ref().is_none() && isBunTest.load(Ordering::Relaxed) {
        return report();
    }
    let own_errors = vm.unhandled_error_counter.get();
    let handler = vm.on_unhandled_rejection.replace(on_unhandled_error);
    report();
    if vm.script_allowed() {
        vm.on_unhandled_rejection.set(handler);
        vm.unhandled_error_counter.set(own_errors);
    }
}

/// For rejections that were put off. `is_of_reaction` if their turn ran what a Thread has settled: a top-level `await` can be waiting for that code.
///
/// # Safety
/// `function` is a `ScopedLambda<void()>`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__reportDeferred(function: *const c_void, is_of_reaction: bool) {
    // SAFETY: fn contract.
    let report = || unsafe { Bun__JSThreads__call(function) };
    match VirtualMachine::get() {
        vm if vm.is_js_thread() => report(),
        vm => while_reporting_for_thread(vm, &|| {
            if is_of_reaction && puts_off_exit(vm) {
                report_as_thread(vm, &report)
            } else {
                report()
            }
        }),
    }
}

fn while_reporting_for_thread(root: &VirtualMachine, report: &dyn Fn()) {
    let group = root.js_thread_group().expect("it has started a thread");
    let was = group.is_reporting_for_thread.swap(true, Ordering::Relaxed);
    report();
    group.is_reporting_for_thread.store(was, Ordering::Relaxed);
}

/// Its main thread blocks at the prompt, and outlives its errors.
/// Relaxed, like `isBunTest`: set before any script runs.
pub static IS_REPL: AtomicBool = AtomicBool::new(false);

/// As `unhandled_rejection_owned` and `uncaught_exception` would find.
// HOST_EXPORT(Bun__JSThreads__wouldErrorBeFatal, c)
pub fn would_error_be_fatal(vm: &VirtualMachine, is_rejection: bool) -> bool {
    use bun_options_types::schema::api::UnhandledRejections as Mode;

    HAS_ANY_ERROR_BEEN_PUT_OFF.store(true, Ordering::Release);
    let group = vm.js_thread_group().expect("it has started a thread");
    if isBunTest.load(Ordering::Relaxed) {
        return vm.worker_ref().is_some();
    }
    if vm.worker_ref().is_none() && (group.root_outlives_errors || IS_REPL.load(Ordering::Relaxed))
    {
        return false;
    }
    let is_unheard = |as_rejection| !Bun__Process__listensForError(vm.global(), as_rejection);
    match is_rejection.then(|| vm.unhandled_rejections_mode()) {
        None | Some(Mode::Strict) => is_unheard(false),
        Some(Mode::Bun | Mode::WarnWithErrorCode) => is_unheard(true),
        Some(Mode::Throw) => is_unheard(true) && is_unheard(false),
        Some(Mode::None | Mode::Warn) => false,
    }
}

// HOST_EXPORT(Bun__JSThreads__rejectionsOnlySetExitCode, c)
pub fn rejections_only_set_exit_code(vm: &VirtualMachine) -> bool {
    use bun_options_types::schema::api::UnhandledRejections as Mode;

    !isBunTest.load(Ordering::Relaxed)
        && matches!(vm.unhandled_rejections_mode(), Mode::WarnWithErrorCode)
}

/// This thread is exiting, and their own threads have not got to them. See `JSC::DeferredErrors`.
#[optimize(size)]
fn fail_for_overdue_errors(vm: &VirtualMachine, group: &Group) -> bool {
    let text = Bun__JSThreads__takeOverdueErrors(vm.global(), true);
    if text.is_undefined() {
        return false;
    }
    group.failure_of_thread.fetch_max(1, Ordering::SeqCst);
    vm.keep_failure();
    let Ok(text) = text.to_bun_string(vm.global()) else {
        return true;
    };
    match vm.worker_ref() {
        Some(worker) => worker.report_text_of_error(&text),
        None => {
            bun_core::pretty_errorln!("<r><red>error<r><d>:<r> {}", text);
            bun_core::Output::flush();
        }
    }
    true
}

/// # Safety
/// `group` is what `will_start_thread` returned.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__hasErrorsForTestRunner(group: *const c_void) -> bool {
    // SAFETY: fn contract.
    let group = unsafe { &*group.cast::<Arc<Group>>() };
    !group.errors_for_test_runner.lock().is_empty()
}

/// For its own errors, until the end of a top-level `await`. That can be waiting for the Thread that has failed.
fn puts_off_exit(vm: &VirtualMachine) -> bool {
    !vm.is_watcher_enabled()
        && (vm.pending_internal_promise())
            .is_some_and(|it| it.status() == crate::js_promise::Status::Pending)
}

// HOST_EXPORT(Bun__JSThreads__reportUnjoined, c)
pub fn report_unjoined(global: &JSGlobalObject, exception: JSValue) {
    let vm = global.bun_vm();
    let report = || {
        let _ = vm.uncaught_exception(global, exception, ErrorOrigin::UncaughtException);
    };
    if puts_off_exit(vm) {
        return report_as_thread(vm, &report);
    }
    report();
}

#[inline(never)]
pub(crate) fn report_rejection(
    global: &JSGlobalObject,
    reason: JSValue,
    promise: JSValue,
    owner: JSValue,
) {
    let vm = global.bun_vm();
    let report = || vm.unhandled_rejection_owned(global, reason, promise, owner);
    if !vm.is_js_thread()
        && vm.js_thread_group().is_some()
        && (Bun__JSThreads__hasTakenOverRejection(promise)
            || ((vm.worker_ref().is_some() || puts_off_exit(vm))
                && Bun__JSThreads__isRejectedForThread(promise)))
    {
        return report_as_thread(vm, &report);
    }
    report();
}

/// Also before a test or a hook ends: it can have joined the Thread with no turn of the event loop.
#[inline(never)]
pub fn report_errors_to_test_runner(global: &JSGlobalObject) {
    let vm = global.bun_vm();
    let Some(group) = vm.js_thread_group() else {
        return;
    };
    let errors = core::mem::take(&mut *group.errors_for_test_runner.lock());
    for error in errors {
        let value = JSValue::from_encoded(error.encoded);
        while_reporting_for_thread(vm, &|| {
            let _ = vm.uncaught_exception(global, value, ErrorOrigin::UncaughtException);
        });
    }
}

pub type PostedFunction = fn(&JSGlobalObject, JSValue) -> JsResult<()>;

/// Calls `function` with `value` in a task of `to`, which is a thread of the same realm.
pub fn post(to: &Owner, global: &JSGlobalObject, value: JSValue, function: PostedFunction) {
    unsafe extern "C" fn run(global: &JSGlobalObject, value: JSValue, function: *const ()) {
        // SAFETY: it is the argument of `post`.
        let function = unsafe { core::mem::transmute::<*const (), PostedFunction>(function) };
        // `CppTask::run` finds the exception.
        let _ = crate::host_fn::to_js_host_call(global, || {
            function(global, value).map(|()| JSValue::UNDEFINED)
        });
    }
    let task = Bun__JSThreads__createTask(global, value, run, function as *const ());
    to.post::<CppTask>(task);
}

/// Wakes the event loop of `vm`, unless it is the caller's.
///
/// # Safety
/// `vm` is alive. Any thread.
#[cold]
pub unsafe fn wake_if_elsewhere(vm: NonNull<VirtualMachine>) {
    if VirtualMachine::get_or_null().map(NonNull::from) != Some(vm) {
        // SAFETY: fn contract. The handle is for other threads.
        unsafe { vm.as_ref() }.handle_ref().wake();
    }
}

/// Calls `function` with `cell` in a task of the Thread that it belongs to.
pub fn post_to_owner(global: &JSGlobalObject, cell: JSValue, function: PostedFunction) {
    post(&Owner::of(cell), global, cell, function);
}

/// Calls `function` with `value` in a task of the thread that made the realm.
pub fn post_to_root(global: &JSGlobalObject, value: JSValue, function: PostedFunction) {
    let vm = global.bun_vm().root_handle().clone();
    post(&Owner { vm, id: 0 }, global, value, function);
}
