//! The native threads that run the functions given to `new Thread`.
//!
//! Each has a `VirtualMachine` and an event loop, like a Worker, and the global object of the root:
//! the main thread or the Worker that started the first of them. JavaScriptCore runs many Threads
//! on each, and runs the event loop only for one that has started something on it.

use core::cell::Cell;
use core::ffi::c_void;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering, fence};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bun_collections::HiveArrayFallback;
use bun_core::scoped::ScopedFlag as _;
use bun_options_types::schema::api::{DotEnvBehavior, TransformOptions};
use bun_threading::Guarded;

use super::loader::SharedLoaderSettings;
use super::seats;
use super::settings::SharedSettings;
use super::{Blocking, Owner};
use crate::cpp_task::CppTask;
use crate::virtual_machine::{
    ExceptionList, ExitHandler, InitOptions, UnhandledRejectionScope, VirtualMachine, isBunTest,
    runtime_hooks,
};
use crate::webcore::DomContext;
use crate::{ContextId, JSGlobalObject, JSPromise, JSValue, JsResult, Ticket, VM, VmHandle};

unsafe extern "C" {
    fn Bun__JSThreads__call(function: *const c_void);
    safe fn Bun__JSThreads__terminate(vm: &VM);
    safe fn Bun__JSThreads__areTerminating(vm: &VM) -> bool;
    safe fn Bun__JSThreads__waitUntilNoneRuns(vm: &VM);
    safe fn Bun__JSThreads__shutDown(vm: &VM);
    safe fn Bun__JSThreads__resume(vm: &VM);
    safe fn Bun__JSThreads__willUseEventLoop();
    safe fn Bun__JSThreads__hasRejectedPromises() -> bool;
    safe fn Bun__JSThreads__currentID(vm: &VM) -> u64;
    safe fn Bun__JSThreads__sleep(vm: &VM, milliseconds: f64);
    safe fn Bun__JSThreads__tryIgnoreTimeout(vm: &VM) -> bool;
    safe fn Bun__JSThreads__sleepUntilTerminated(vm: &VM);
    safe fn Bun__JSThreads__trySleepInExit(vm: &VM, seconds: f64) -> bool;
    safe fn Bun__SharedStandardOutput__isFull() -> bool;
    fn Bun__SharedStandardOutput__writeLastWords(bytes: *const u8, length: usize);
    fn Bun__JSThreads__setAlarm(vm: &VM, seconds: f64, ring: Option<Alarm>, group: *const c_void);
    safe fn Bun__JSThreads__defersTermination(vm: &VM) -> bool;
    safe fn Bun__JSThreads__hasAsyncHolds(root: &VM) -> bool;
    safe fn Bun__JSThreads__askRootToUnwind(vm: &VM);
    safe fn Bun__JSThreads__stopAskingRootToUnwind(vm: &VM);
    safe fn Bun__JSThreads__standInFor(vm: &VM, thread: u64);
    safe fn Bun__GlobalObject__clearExceptionsForExit(global: &JSGlobalObject);
    safe fn Process__hasExitListenersLeft(global: &JSGlobalObject) -> bool;
    safe fn Process__runExitListenersLeft(global: &JSGlobalObject, code: u8);
    safe fn Bun__JSThreads__countAwaitedImports(vm: &VM) -> u32;
    safe fn Bun__JSThreads__findDeadlockOfImports(vm: &VM, count: u32) -> bool;
    safe fn Bun__JSThreads__giveUpLatestImport(vm: &VM);
    fn Bun__JSThreads__releasePages(start: *mut c_void, length: usize);
    safe fn Bun__JSThreads__wakeWhenSettled(global: &JSGlobalObject, promise: JSValue);
    safe fn Bun__JSThreads__createTask(
        global: &JSGlobalObject,
        value: JSValue,
        run: unsafe extern "C" fn(&JSGlobalObject, JSValue, *const ()),
        function: *const (),
    ) -> CppTask;
}

/// Returns the seconds until it is to be called again, or zero.
type Alarm = unsafe extern "C" fn(*const c_void) -> f64;

/// What a root and its threads have in common. Made when the root starts its first thread.
pub struct Group {
    root: Root,
    root_handle: VmHandle,
    root_is_main_thread: bool,
    /// `--watch` and `--hot`, where an uncaught error does not end the process.
    root_outlives_errors: bool,
    root_runs_no_compiled_program: bool,
    seed: Guarded<Seed>,
    pub(crate) settings: SharedSettings,
    pub(super) loader: SharedLoaderSettings,
    /// The thread whose turn it is to run the `exit` listeners and to choose the exit code.
    exiting: AtomicU64,
    /// Counts the starts and ends of that thread's writes of a fatal error.
    fatal_writes: AtomicU64,
    offer: Guarded<Offer>,
    ticks_until_overdue: AtomicU8,
    code_if_overdue: AtomicU8,
    /// The exit code for the main thread's fatal error, or zero.
    failure_of_root: AtomicU8,
    is_exit_requested: AtomicBool,
    is_root_exiting: AtomicBool,
}

/// Of an exiting Thread to the main thread, to run the rest of the `exit` listeners.
#[derive(Clone, Copy, PartialEq)]
enum Offer {
    None,
    /// The Thread is running its own listeners.
    Planned,
    Open,
    Taken,
    Withdrawn,
}

pub struct FatalWrite<'a>(&'a Group);

impl Drop for FatalWrite<'_> {
    fn drop(&mut self) {
        self.0.fatal_writes.fetch_add(1, Ordering::SeqCst);
    }
}

// The threads get it through C++, where nothing would check this.
const _: () = {
    const fn is_shareable<T: Send + Sync>() {}
    is_shareable::<Group>();
};

struct Root(NonNull<VirtualMachine>);

// SAFETY: only the VMs of the root and its threads read it. The root owns it, so it can have no
// `Ticket`. Instead the root's teardown waits until each thread has its own tickets back
// (`shut_down_js_threads`), and joins the threads when it destroys its `JSC::VM`, which is before
// the root is freed. It is read only as `VirtualMachine::root_vm` says.
unsafe impl Send for Root {}
// SAFETY: as above.
unsafe impl Sync for Root {}

struct Seed {
    transform_options: TransformOptions,
    cli_args: Arc<TransformOptions>,
    env_loader: bun_dotenv::Loader,
}

impl Group {
    fn new(root: &VirtualMachine) -> Self {
        let options = &root.transpiler.get().options;
        let mut env_loader = bun_core::handle_oom(root.env_loader().clone_for_worker());
        env_loader.map.map.share();
        Self {
            root: Root(NonNull::from(root)),
            root_handle: root.handle(),
            root_is_main_thread: root.is_main_thread.get(),
            root_outlives_errors: root.is_watcher_enabled(),
            root_runs_no_compiled_program: bun_core::runs_no_compiled_program(),
            seed: Guarded::new(Seed {
                transform_options: (*options.transform_options).clone(),
                cli_args: Arc::clone(options.cli_args()),
                env_loader,
            }),
            settings: SharedSettings::of(root),
            loader: SharedLoaderSettings::of(root),
            exiting: AtomicU64::new(NO_THREAD),
            fatal_writes: AtomicU64::new(0),
            offer: Guarded::new(Offer::None),
            ticks_until_overdue: AtomicU8::new(0),
            code_if_overdue: AtomicU8::new(0),
            failure_of_root: AtomicU8::new(root.code_of_fatal_error.get()),
            is_exit_requested: AtomicBool::new(false),
            is_root_exiting: AtomicBool::new(false),
        }
    }

    fn try_take_turn_to_exit(&self, thread: u64) -> bool {
        self.exiting
            .compare_exchange(NO_THREAD, thread, Ordering::Acquire, Ordering::Relaxed)
            .map_or_else(|holder| holder == thread, |_| true)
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

    /// For what this thread's script leaves for the root to pick up.
    #[track_caller]
    pub fn ticket_of_root(&self) -> Ticket {
        (self.root_handle().try_ticket()).expect("threads end before the root waits for tickets")
    }

    pub(super) fn root_handle(&self) -> &VmHandle {
        (self.js_thread_group()).map_or_else(|| self.handle_ref(), |group| &group.root_handle)
    }

    fn send_last_messages_of_threads(&self) {
        if let Some(hooks) = runtime_hooks() {
            (hooks.send_last_messages_of_threads)(self);
        }
    }

    /// Threads are terminated one after the other, and the later ones can fail over what the earlier ones left.
    pub(crate) fn is_js_thread_being_ended(&self) -> bool {
        self.is_js_thread() && Bun__JSThreads__areTerminating(self.jsc_vm())
    }

    /// Threads share the exit code.
    pub fn set_exit_code_unless_another_thread_exits(&self, code: u8) {
        if let Some(group) = self.js_thread_group() {
            let exiting = group.exiting.load(Ordering::Acquire);
            if exiting != NO_THREAD
                && exiting != Bun__JSThreads__currentID(self.jsc_vm())
                && (self.exit_handler.exit_code.get() != 0 || *group.offer.lock() == Offer::None)
            {
                return;
            }
        }
        self.store_exit_code(code);
    }

    /// The threads that run on during an [`Offer`] can report a failure, but not change one.
    pub(crate) fn is_too_late_to_set_exit_code(&self) -> bool {
        self.js_thread_group().is_some_and(|group| {
            self.exit_handler.exit_code.get() != 0
                && *group.offer.lock() != Offer::None
                && group.exiting.load(Ordering::Acquire) != Bun__JSThreads__currentID(self.jsc_vm())
        })
    }

    /// Around a handler that may swallow the error. If the main thread prints it, it is fatal.
    pub(crate) fn report_unhandled_error(&self, global: &JSGlobalObject, error: JSValue) {
        let is_fatal = !self.is_js_thread() && !self.is_watcher_enabled();
        let _fatal = is_fatal.then(|| self.is_printing_fatal_error.raise_for_scope());
        (self.on_unhandled_rejection.get())(self, global, error);
    }

    /// If it is the main thread's fatal error, a Thread's exit no longer ends with 0.
    pub fn will_format_error(&self, exit_code: u8) {
        if !self.is_printing_fatal_error.get() || self.is_js_thread() || !self.is_main_thread.get()
        {
            return;
        }
        let exit_code = exit_code.max(self.code_of_fatal_error.get());
        self.code_of_fatal_error.set(exit_code);
        if let Some(group) = self.js_thread_group() {
            group.failure_of_root.store(exit_code, Ordering::SeqCst);
            fence(Ordering::SeqCst);
            let exiting = group.exiting.load(Ordering::SeqCst);
            if exiting != NO_THREAD && exiting != Bun__JSThreads__currentID(self.jsc_vm()) {
                self.keep_failure_of_root();
            }
        }
    }

    /// A Thread cannot turn the main thread's fatal error into success.
    pub(crate) fn store_exit_code(&self, code: u8) {
        match self.js_thread_group() {
            Some(group) if code == 0 && self.is_js_thread() => {
                (self.exit_handler.exit_code).set(group.failure_of_root.load(Ordering::SeqCst));
                fence(Ordering::SeqCst);
                self.keep_failure_of_root();
            }
            _ => self.exit_handler.exit_code.set(code),
        }
    }

    fn keep_failure_of_root(&self) {
        if let Some(group) = self.js_thread_group()
            && let code @ 1.. = group.failure_of_root.load(Ordering::SeqCst)
            && self.exit_handler.exit_code.get() == 0
        {
            self.exit_handler.exit_code.set(code);
        }
    }

    /// The caller exits next.
    pub fn print_fatal_error(&self, error: JSValue, exit_code: u8) {
        let _fatal = self.is_printing_fatal_error.raise_for_scope();
        self.will_format_error(exit_code);
        self.run_error_handler(error, None);
    }

    /// If it is a Thread's fatal error, later exits wait for as long as stderr takes. They do not
    /// wait for the formatting, since a getter can be waiting for them.
    #[must_use]
    pub fn will_write_error(&self) -> Option<FatalWrite<'_>> {
        let group = self.js_thread_group()?;
        let is_first = self.is_js_thread()
            && self.is_printing_fatal_error.get()
            && self.script_allowed()
            && group.try_take_turn_to_exit(Bun__JSThreads__currentID(self.jsc_vm()));
        is_first.then(|| {
            group.fatal_writes.fetch_add(1, Ordering::SeqCst);
            FatalWrite(group)
        })
    }

    /// The root is exiting and its `exit` listeners have run.
    pub(crate) fn terminate_js_threads(&self) {
        if let Some(group) = self.js_thread_group() {
            group.is_root_exiting.store(true, Ordering::Release);
            Bun__JSThreads__terminate(self.jsc_vm());
            self.send_last_messages_of_threads();
        }
    }

    /// `bun test --isolate` is done with the realm.
    pub(crate) fn end_js_threads_of_realm(&self) {
        if self.js_thread_group().is_some() {
            Bun__JSThreads__terminate(self.jsc_vm());
            Bun__JSThreads__waitUntilNoneRuns(self.jsc_vm());
            self.send_last_messages_of_threads();
            self.take_realm_settings();
        }
    }

    /// For a loop that runs until `promise` settles, which another thread can do while this one sleeps.
    #[inline]
    pub fn wake_when_settled(&self, promise: &JSPromise) {
        if super::enabled() && promise.status() == crate::js_promise::Status::Pending {
            Bun__JSThreads__wakeWhenSettled(self.global(), promise.to_js());
        }
    }

    /// 0 if it has anything else to wait for. Otherwise it must not sleep in the poll, which may be for good.
    pub fn imports_that_alone_keep_js_thread(&self) -> u32 {
        match Bun__JSThreads__countAwaitedImports(self.jsc_vm()) {
            count if count > 0 && !self.has_work_left_besides(count) => count,
            _ => 0,
        }
    }

    /// Returns when each thread has closed what it had open.
    pub(crate) fn shut_down_js_threads(&self) {
        Bun__JSThreads__shutDown(self.jsc_vm());
    }

    /// Only the main thread can kill its children and stop its servers. False if it does not answer.
    fn offer_exit_to_root(&self, group: &Group) -> bool {
        const TIME_TO_FINISH_TASK: Duration = Duration::from_millis(50);

        plan_to_offer_exit(self);
        let is_planned = *group.offer.lock() == Offer::Planned;
        if !is_planned || Bun__JSThreads__defersTermination(self.jsc_vm()) {
            return false;
        }
        self.flush_before_exit();
        bun_core::Output::flush();
        // Flushing can run script that exits.
        if !self.script_allowed() {
            return true;
        }
        *group.offer.lock() = Offer::Open;
        let start = Instant::now();
        loop {
            group.root_handle.wake();
            // Not parked: the other Threads of this VM could keep it from asking.
            super::blocking(|| std::thread::sleep(Duration::from_millis(1)));
            let mut offer = group.offer.lock();
            if *offer == Offer::Taken {
                return true;
            }
            if start.elapsed() > PATIENCE_WITH_ROOT {
                Bun__JSThreads__stopAskingRootToUnwind(self.jsc_vm());
                *offer = Offer::Withdrawn;
                return false;
            }
            if start.elapsed() > TIME_TO_FINISH_TASK {
                Bun__JSThreads__askRootToUnwind(self.jsc_vm());
            }
        }
    }

    /// Ends the process, or the Worker, from one of its threads. The root does most of it, and
    /// this thread unwinds.
    pub fn exit_from_js_thread(&self, code: u8) {
        let group = self.js_thread_group().expect("a thread has a group");
        take_turn_to_exit(self);
        if !self.script_allowed() {
            return;
        }
        self.store_exit_code(code);
        ExitHandler::dispatch_on_exit(self);
        if Process__hasExitListenersLeft(self.global()) {
            if self.offer_exit_to_root(group) {
                Bun__JSThreads__sleepUntilTerminated(self.jsc_vm());
                return self.handle_ref().request_termination();
            }
            if Bun__JSThreads__tryIgnoreTimeout(self.jsc_vm()) {
                Process__runExitListenersLeft(self.global(), self.exit_handler.exit_code.get());
            }
        } else if !self.script_allowed() && *group.offer.lock() == Offer::Taken {
            // A listener has been here.
            return;
        }
        self.flush_before_exit();
        bun_core::Output::flush();
        self.handle_ref().request_termination();

        if let Some(worker) = self.worker_ref() {
            return worker.exit();
        }
        group.is_exit_requested.store(true, Ordering::Release);
        group.root_handle.request_termination();
        Bun__JSThreads__terminate(self.jsc_vm());

        let is_root_exiting = || group.is_root_exiting.load(Ordering::Acquire);
        if !wait_until(PATIENCE_WITH_ROOT, &is_root_exiting) {
            bun_core::Global::exit(u32::from(self.exit_handler.exit_code.get()));
        }
    }
}

const NO_THREAD: u64 = u64::MAX;
/// The main thread can be in a system call or in WebAssembly for any time.
const PATIENCE_WITH_ROOT: Duration = Duration::from_secs(1);

/// Sets a deadline: a listener can wait for what the exiting or the main thread is in the middle of.
// HOST_EXPORT(Bun__JSThreads__planToOfferExit, c)
pub fn plan_to_offer_exit(vm: &VirtualMachine) {
    const SECONDS_PER_TICK: f64 = 0.1;
    const TICKS: u8 = 100;

    unsafe extern "C" fn tick(group: *const c_void) -> f64 {
        // SAFETY: see below.
        let group = unsafe { &*group.cast::<Group>() };
        if *group.offer.lock() == Offer::None
            || group.is_exit_requested.load(Ordering::Acquire)
            || group.is_root_exiting.load(Ordering::Acquire)
        {
            return 0.0;
        }
        // Whoever writes: a listener can be waiting for another thread, a Worker or a child process.
        if Bun__SharedStandardOutput__isFull()
            || group.ticks_until_overdue.fetch_sub(1, Ordering::SeqCst) > 1
        {
            return SECONDS_PER_TICK;
        }
        let text = b"error: \"exit\" listeners did not finish in 10 seconds\n";
        // SAFETY: it is static.
        unsafe { Bun__SharedStandardOutput__writeLastWords(text.as_ptr(), text.len()) };
        bun_core::Global::exit(u32::from(group.code_if_overdue.load(Ordering::SeqCst)));
    }

    let group = vm.js_thread_group().expect("a thread has a group");
    if *group.offer.lock() != Offer::None {
        return;
    }
    (group.code_if_overdue).store(vm.exit_handler.exit_code.get().max(1), Ordering::SeqCst);
    group.ticks_until_overdue.store(TICKS, Ordering::SeqCst);
    *group.offer.lock() = Offer::Planned;
    let argument = Arc::as_ptr(group).cast();
    // SAFETY: the root has the group until it has destroyed its `JSC::VM`, which joins the monitor.
    unsafe { Bun__JSThreads__setAlarm(vm.jsc_vm(), SECONDS_PER_TICK, Some(tick), argument) };
}

fn wait_until(patience: Duration, is_done: &dyn Fn() -> bool) -> bool {
    let vm = VirtualMachine::get();
    let blocking = (!super::shares_vm() || !vm.script_allowed()).then(Blocking::enter);
    let start = Instant::now();
    while !is_done() {
        if start.elapsed() > patience {
            return false;
        }
        match blocking {
            Some(_) => std::thread::sleep(Duration::from_millis(1)),
            None if Bun__JSThreads__trySleepInExit(vm.jsc_vm(), 0.001) => {}
            None if vm.is_js_thread_being_ended() => vm.handle_ref().stop(),
            None => super::blocking(|| std::thread::sleep(Duration::from_millis(1))),
        }
    }
    true
}

/// Waits while another thread is exiting, until that terminates this one. False if it is this thread's turn already.
// HOST_EXPORT(Bun__JSThreads__takeTurnToExit, c)
pub fn take_turn_to_exit(vm: &VirtualMachine) -> bool {
    // An `exit` listener can be waiting for this thread.
    const PATIENCE: Duration = Duration::from_secs(5);

    let Some(group) = vm.js_thread_group() else {
        return false;
    };
    let this = Bun__JSThreads__currentID(vm.jsc_vm());
    if group.exiting.load(Ordering::Relaxed) == this {
        return false;
    }
    let may_go_on = || !vm.script_allowed() || group.try_take_turn_to_exit(this);
    let may_take_offer = !vm.is_js_thread() && !Bun__JSThreads__defersTermination(vm.jsc_vm());
    let is_offered = || may_take_offer && *group.offer.lock() == Offer::Open;
    while !may_go_on() {
        if may_take_offer {
            finish_exit_if_offered(vm);
        }
        let writes = group.fatal_writes.load(Ordering::SeqCst);
        if !wait_until(PATIENCE, &|| may_go_on() || is_offered())
            && writes == group.fatal_writes.load(Ordering::SeqCst)
            && writes.is_multiple_of(2)
            // An offer has a deadline of its own.
            && *group.offer.lock() == Offer::None
        {
            group.exiting.store(this, Ordering::Relaxed);
            break;
        }
    }
    if vm.is_js_thread() && vm.script_allowed() {
        fence(Ordering::SeqCst);
        vm.keep_failure_of_root();
    }
    true
}

// HOST_EXPORT(Bun__JSThreads__idIfItMayOfferExit, c)
pub fn id_if_it_may_offer_exit(global: &JSGlobalObject) -> u64 {
    let vm = global.bun_vm();
    if let Some(group) = vm.js_thread_group()
        && group.root_is_main_thread
        && core::ptr::eq(global, vm.global())
        && !isBunTest.load(Ordering::Relaxed)
        && !Bun__JSThreads__defersTermination(vm.jsc_vm())
    {
        return Bun__JSThreads__currentID(vm.jsc_vm());
    }
    0
}

fn finish_exit_if_offered(vm: &VirtualMachine) {
    let Some(group) = vm.js_thread_group() else {
        return;
    };
    if vm.is_js_thread() || group.exiting.load(Ordering::Acquire) == NO_THREAD {
        return;
    }
    let mut offer = group.offer.lock();
    if *offer != Offer::Open {
        return;
    }
    *offer = Offer::Taken;
    drop(offer);
    let thread = (group.exiting).swap(Bun__JSThreads__currentID(vm.jsc_vm()), Ordering::SeqCst);
    Bun__JSThreads__standInFor(vm.jsc_vm(), thread);
    Bun__GlobalObject__clearExceptionsForExit(vm.global());
    Process__runExitListenersLeft(vm.global(), vm.exit_handler.exit_code.get());
    finish_exit(vm, group);
}

fn finish_exit(vm: &VirtualMachine, group: &Group) {
    if !group.is_root_exiting.swap(true, Ordering::AcqRel) {
        vm.exit_handler.requested.set(true);
        vm.on_exit();
        vm.global_exit();
    }
}

/// A termination has left the outermost script. Does not return if it came with an [`Offer`].
// HOST_EXPORT(Bun__JSThreads__didUnwind, c)
pub fn did_unwind(vm: &VirtualMachine) {
    finish_exit_if_offered(vm);
    if let Some(group) = vm.js_thread_group().filter(|_| !vm.is_js_thread()) {
        let is_too_late = *group.offer.lock() == Offer::Withdrawn;
        if is_too_late && vm.script_allowed() {
            take_turn_to_exit(vm);
            finish_exit(vm, group);
        }
    }
}

/// `process.exit()` is returning. Script goes on if it threw, or if `process.reallyExit` was replaced.
// HOST_EXPORT(Bun__JSThreads__didNotExit, c)
pub fn did_not_exit(vm: &VirtualMachine) {
    if let Some(group) = vm.js_thread_group()
        && vm.script_allowed()
        && group.exiting.load(Ordering::Acquire) == Bun__JSThreads__currentID(vm.jsc_vm())
    {
        // SAFETY: nothing is called.
        unsafe { Bun__JSThreads__setAlarm(vm.jsc_vm(), f64::INFINITY, None, core::ptr::null()) };
        *group.offer.lock() = Offer::None;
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
    {
        finish_exit(vm, group);
    }
}

#[cold]
pub(crate) fn will_run_tasks(vm: &VirtualMachine) {
    if vm.is_js_thread() && !vm.is_shutting_down.get() {
        vm.is_idle_js_thread.store(true, Ordering::SeqCst);
        seats::take_news(vm);
    }
    exit_if_requested(vm);
    if !vm.jsc_vm().is_entered() {
        if !Bun__JSThreads__hasAsyncHolds(vm.jsc_vm()) {
            finish_exit_if_offered(vm);
        }
        vm.take_realm_settings();
    }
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

/// Returns without calling `body` if the thread cannot have an event loop.
///
/// # Safety
/// `group` is what `will_start_thread` returned, and `body` a `ScopedLambda<void()>` that creates
/// and destroys this thread's `JSC::VM`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__runNativeThread(group: *const c_void, body: *const c_void) {
    // SAFETY: fn contract.
    let group = unsafe { &*group.cast::<Arc<Group>>() };
    bun_core::output::Source::configure_named_thread(bun_core::zstr!("JS Thread"));
    // Threads that fault in neighboring small pages wait for one lock of the kernel.
    // A smaller heap reuses its blocks, and the pages in front of it would be much of its memory.
    const HUGE_PAGES_FROM_KIB: isize = 64 << 10;
    bun_alloc::mimalloc::Opt::HugePagesFrom.set_default(HUGE_PAGES_FROM_KIB);
    if group.root_runs_no_compiled_program {
        bun_core::run_no_compiled_program_on_this_thread();
    }
    if bun_uws::Loop::try_get().is_err() {
        return;
    }

    let seed = group.seed.lock();
    let mut env_loader = bun_core::handle_oom(seed.env_loader.clone_for_worker());
    let options = InitOptions {
        transform_options: seed.transform_options.clone(),
        cli_args: Some(Arc::clone(&seed.cli_args)),
        env_loader: Some(NonNull::from(&mut env_loader)),
        graph: crate::virtual_machine::standalone_module_graph(),
        context_id: Some(DomContext::generate_identifier().cast_signed()),
        js_thread_of: Some(Arc::clone(group)),
        ..Default::default()
    };
    drop(seed);

    let log = bun_ast::Log::default();
    // SAFETY: the VM is freed below.
    let log = unsafe { bun_ptr::detach_lifetime_ref(&log) };
    let Ok(vm) = VirtualMachine::init(log, options) else {
        // SAFETY: nothing is on the loop.
        return unsafe { bun_uws::free_thread_loop() };
    };
    configure(vm);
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

fn configure(vm: &VirtualMachine) {
    // SAFETY: these are set before the root runs JavaScript.
    let root = unsafe { vm.root_vm() };
    if let Some(worker) = root.worker.get() {
        let _ = vm.worker.set(Arc::clone(worker));
    }
    vm.hot_reload.set(root.hot_reload.get());
    vm.dns_result_order.set(root.dns_result_order.get());
    let (from, to) = (&root.module_loader, &vm.module_loader);
    (to.interactive_eval_script).set(from.interactive_eval_script.get());
    if let Some(source) = from.eval_source.get() {
        let _ = to.eval_source.set(source.clone());
    }

    vm.on_unhandled_rejection.set(on_unhandled_error);
    // A collection is of every thread's heap, so the root's timers do for all.
    vm.gc_controller.disabled.set(true);

    vm.transpiler.with_mut(|transpiler| {
        transpiler.resolver.env_loader = NonNull::new(transpiler.env);
        transpiler.options.env.behavior = DotEnvBehavior::LoadAllWithoutInlining;
        if let Some(graph) = vm.standalone_module_graph {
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
    debug_assert!(bun_ast::stmt::data::Store::memory_allocator().is_null());
    let event_loop = vm.event_loop();
    let (polls, refs) =
        (vm.event_loop_handle.get()).map_or((0, 0), |it| (it.poll_count(), it.active_count()));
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
    let timers = runtime_hooks().map_or(0, |hooks| (hooks.epoch_of_program_timers)());
    (polls as u64)
        ^ (u64::from(refs) << 12)
        ^ ((tasks as u64) << 24)
        ^ ((owners as u64) << 36)
        ^ (u64::from(timers) << 44)
        ^ vm.root_context.address_of_newest_handle() as u64
}

// HOST_EXPORT(Bun__JSThreads__performCheckpoint, c)
pub fn perform_checkpoint(vm: &VirtualMachine) {
    let global = vm.global();
    if let Err(termination) = crate::call_check_slow(global, || ()) {
        let _ = crate::task::report_error_or_terminate(global, termination);
    }
    while vm.event_loop().drain_microtasks().is_ok()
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

/// What the running Thread has in the `VirtualMachine` that it shares with others.
struct StateSetAside {
    flags: [bool; 8],
    entered_context: Option<ContextId>,
    entered_event_loop_count: isize,
    shell_depth: Option<usize>,
    error_handler: UnhandledRejectionScope,
    exception_list: Option<NonNull<ExceptionList>>,
    matcher_pass: *const (),
}

impl StateSetAside {
    fn flags_of(vm: &VirtualMachine) -> [&Cell<bool>; 8] {
        [
            &vm.is_inside_deferred_task_queue,
            &vm.deferred_task_called_js,
            &vm.suppress_microtask_drain,
            &vm.is_handling_uncaught_exception,
            &vm.is_in_on_resolve,
            &vm.is_ending_js_thread,
            &vm.is_printing_fatal_error,
            &vm.had_errors,
        ]
    }

    fn replace_matcher_pass(pass: *const ()) -> *const () {
        runtime_hooks().map_or(pass, |it| (it.replace_matcher_pass)(pass))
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
        }
    }

    fn put_back(self, vm: &VirtualMachine) {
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
    let group = vm.js_thread_group().expect("a thread has a group");
    loop {
        run_event_loop(vm);
        // A Worker waits for all its threads, and one can be blocked on what this one has open.
        if group.is_exit_requested.load(Ordering::Acquire)
            || (group.root_is_main_thread && group.is_root_exiting.load(Ordering::Acquire))
        {
            // Each counts in this seat, and the teardown of the VM only has the first.
            if let Some(hooks) = runtime_hooks() {
                (hooks.cancel_timers)(vm, None);
            }
            break;
        }
        close_what_is_left(vm);
        if vm.script_allowed() && seats::may_have_file_polls() {
            vm.auto_tick_active();
            run_event_loop(vm);
            close_what_is_left(vm);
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
            seats::leave_file_polls_to_heir(vm, owner);
            break;
        }
    }
    if !vm.script_allowed() {
        vm.event_loop().release_pending_immediates();
    }
    seats::try_release(true);
    vm.close_sqlite_databases_for_exit();
    bun_core::Output::flush();
    vm.event_loop().entered_event_loop_count.set(1);
}

/// It was unref'd, and must not go on as part of the next thread. Nor must what its `close`
/// listeners start, which is often a timer to connect again.
fn close_what_is_left(vm: &VirtualMachine) {
    let _ending = vm.is_ending_js_thread.raise_for_scope();
    for step in [VirtualMachine::tick, VirtualMachine::auto_tick_active]
        .iter()
        .cycle()
    {
        vm.close_what_js_thread_left_open();
        if !vm.script_allowed()
            || !vm.is_event_loop_alive_despite_errors()
            || vm.event_loop().has_concurrent_tasks()
            || seats::has_news()
        {
            return;
        }
        step(vm);
    }
}

/// False if a task has come whose sender did not see that.
fn try_become_idle(vm: &VirtualMachine) -> bool {
    vm.is_idle_js_thread.store(true, Ordering::Release);
    fence(Ordering::SeqCst);
    !(vm.event_loop().has_concurrent_tasks() && vm.is_idle_js_thread.swap(false, Ordering::AcqRel))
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

fn run_event_loop(vm: &VirtualMachine) {
    while vm.script_allowed() {
        vm.tick();
        if !vm.script_allowed() || !(vm.is_event_loop_alive_despite_errors() || seats::has_news()) {
            break;
        }
        match vm.imports_that_alone_keep_js_thread() {
            0 => vm.auto_tick_active(),
            count => wait_for_imports(vm, count),
        }
    }
}

/// See `JSC::AwaitedImports`.
fn wait_for_imports(vm: &VirtualMachine, count: u32) {
    let find_deadlock = || Bun__JSThreads__findDeadlockOfImports(vm.jsc_vm(), count);
    match crate::call_check_slow(vm.global(), find_deadlock) {
        Ok(true) if !vm.has_work_left_besides(count) => {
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
pub fn will_destroy_vm(vm: &VirtualMachine) {
    vm.event_loop().entered_event_loop_count.set(0);
    seats::will_destroy_vm(vm);
    vm.stop_js_thread();
}

/// An error of a task or an unhandled rejection that no listener of `process` took. As on the
/// root's own thread, it ends the process or the Worker.
fn on_unhandled_error(vm: &VirtualMachine, global: &JSGlobalObject, error: JSValue) {
    let group = vm.js_thread_group().expect("a thread has a group");
    // Where it is not fatal, it does not stop this event loop either.
    vm.unhandled_error_counter.set(0);
    if let Some(worker) = vm.worker_ref() {
        crate::web_worker::on_unhandled_rejection(vm, global, error);
        return worker.exit();
    }
    if isBunTest.load(Ordering::Relaxed) {
        return post_to_root(global, error, |global, error| {
            let _ = global.bun_vm().uncaught_exception(global, error, false);
            Ok(())
        });
    }
    if group.root_outlives_errors {
        return vm.run_error_handler(error, None);
    }
    vm.print_fatal_error(error, 1);
    if vm.script_allowed() {
        vm.set_exit_code_unless_another_thread_exits(1);
        vm.exit_from_js_thread(1);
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
