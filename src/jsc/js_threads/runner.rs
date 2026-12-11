//! The native threads that run the functions given to `new Thread`.
//!
//! Each has a `VirtualMachine` and an event loop, like a Worker, and the global object of the root:
//! the main thread or the Worker that started the first of them. JavaScriptCore keeps a native
//! thread for the next `new Thread` until the root is destroyed.

use core::ffi::c_void;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicPtr, Ordering, fence};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bun_collections::HiveArrayFallback;
use bun_core::scoped::ScopedFlag as _;
use bun_options_types::schema::api::{DotEnvBehavior, TransformOptions};
use bun_threading::Guarded;

use super::Blocking;
use super::loader::SharedLoaderSettings;
use super::settings::SharedSettings;
use crate::cpp_task::CppTask;
use crate::virtual_machine::{ExitHandler, InitOptions, VirtualMachine, isBunTest, runtime_hooks};
use crate::webcore::DomContext;
use crate::{JSGlobalObject, JSPromise, JSValue, JsResult, Ticket, VM, VmHandle};

unsafe extern "C" {
    fn Bun__JSThreads__call(function: *const c_void);
    safe fn Bun__JSThreads__terminate(vm: &VM);
    safe fn Bun__JSThreads__waitUntilNoneRuns(vm: &VM);
    safe fn Bun__JSThreads__shutDown(vm: &VM);
    safe fn Bun__JSThreads__resume(vm: &VM);
    safe fn Bun__JSThreads__countAwaitedImports(vm: &VM) -> u32;
    safe fn Bun__JSThreads__findDeadlockOfImports(vm: &VM, count: u32) -> bool;
    safe fn Bun__JSThreads__giveUpLatestImport(vm: &VM);
    fn Bun__JSThreads__releasePages(start: *mut c_void, length: usize);
    safe fn Bun__JSThreads__wakeWhenSettled(global: &JSGlobalObject, promise: JSValue);
    safe fn Bun__JSThreads__runsNoHooks(vm: &VM) -> bool;
    safe fn Bun__JSThreads__copyOfFailure(
        global: &JSGlobalObject,
        failure: JSValue,
        has_prototype: bool,
    ) -> JSValue;
    safe fn Bun__JSThreads__reportToRoot(
        vm: &VM,
        value: JSValue,
        function: extern "C" fn(&JSGlobalObject, JSValue),
    );
    safe fn Bun__JSThreads__hasReportsForRoot(vm: &VM) -> bool;
    safe fn Process__hasHooksForFatalError(global: &JSGlobalObject) -> bool;
    safe fn Bun__JSThreads__ownerOf(cell: JSValue) -> NonNull<c_void>;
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
    seed: Guarded<Seed>,
    pub(crate) settings: SharedSettings,
    pub(super) loader: SharedLoaderSettings,
    /// The thread whose turn it is to run the `exit` listeners and to choose the exit code.
    exiting: AtomicPtr<VirtualMachine>,
    is_exit_requested: AtomicBool,
    is_root_exiting: AtomicBool,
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
            exiting: AtomicPtr::default(),
            is_exit_requested: AtomicBool::new(false),
            is_root_exiting: AtomicBool::new(false),
        }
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

    /// Ends the process, or the Worker, from one of its threads. The `exit` listeners run here,
    /// unless they have run. The root does the rest, and this thread unwinds.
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
            return worker.exit();
        }
        group.is_exit_requested.store(true, Ordering::Release);
        group.root_handle.request_termination();
        Bun__JSThreads__terminate(self.jsc_vm());

        if !wait_until(PATIENCE, &|| group.is_root_exiting.load(Ordering::Acquire)) {
            bun_core::Global::exit(u32::from(self.exit_handler.exit_code.get()));
        }
    }
}

fn wait_until(patience: Duration, is_done: &dyn Fn() -> bool) -> bool {
    let _blocking = Blocking::enter();
    let start = Instant::now();
    while !is_done() {
        if start.elapsed() > patience {
            return false;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    true
}

/// Waits while another thread is exiting, until that terminates this one. False if it is this thread's turn already.
// HOST_EXPORT(Bun__JSThreads__takeTurnToExit, c)
pub fn take_turn_to_exit(vm: &VirtualMachine) -> bool {
    // An `exit` listener can be waiting for this thread.
    const PATIENCE: Duration = Duration::from_secs(5);

    let Some(Group { exiting, .. }) = vm.js_thread_group().map(Arc::as_ref) else {
        return false;
    };
    let (nobody, this) = (core::ptr::null_mut(), core::ptr::from_ref(vm).cast_mut());
    if exiting.load(Ordering::Relaxed) == this {
        return false;
    }
    let may_go_on = || {
        !vm.script_allowed()
            || (exiting.compare_exchange(nobody, this, Ordering::Acquire, Ordering::Relaxed))
                .is_ok()
    };
    if !may_go_on() && !wait_until(PATIENCE, &may_go_on) {
        exiting.store(this, Ordering::Relaxed);
    }
    true
}

/// `process.exit()` is returning. Script goes on if it threw, or if `process.reallyExit` was replaced.
// HOST_EXPORT(Bun__JSThreads__didNotExit, c)
pub fn did_not_exit(vm: &VirtualMachine) {
    if let Some(group) = vm.js_thread_group()
        && vm.script_allowed()
    {
        (group.exiting).store(core::ptr::null_mut(), Ordering::Release);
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

#[cold]
pub(crate) fn will_run_tasks(vm: &VirtualMachine) {
    exit_if_requested(vm);
    if !vm.jsc_vm().is_entered() {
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

    // SAFETY: fn contract. `body` has been through `will_destroy_vm` when it returns.
    unsafe {
        Bun__JSThreads__call(body);
        VirtualMachine::free_js_thread(VirtualMachine::get_mut_ptr());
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

/// # Safety
/// `call_function` is a `ScopedLambda<void()>`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__runThread(call_function: *const c_void) {
    let vm = VirtualMachine::get();
    vm.is_idle_js_thread.store(false, Ordering::Relaxed);
    vm.take_realm_settings();
    {
        let _scope = vm.event_loop().enter_scope();
        // SAFETY: fn contract.
        let call = || unsafe { Bun__JSThreads__call(call_function) };
        if let Err(termination) = crate::call_check_slow(vm.global(), call) {
            let _ = crate::task::report_error_or_terminate(vm.global(), termination);
        }
    }

    let group = vm.js_thread_group().expect("a thread has a group");
    loop {
        run_event_loop(vm);
        // A Worker waits for all its threads, and one can be blocked on what this one has open.
        if group.is_exit_requested.load(Ordering::Acquire)
            || (group.root_is_main_thread && group.is_root_exiting.load(Ordering::Acquire))
        {
            break;
        }
        close_what_is_left(vm);
        if !vm.script_allowed() || try_become_idle(vm) {
            break;
        }
    }
    vm.close_sqlite_databases_for_exit();
    bun_core::Output::flush();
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
        if !vm.script_allowed() || !vm.is_event_loop_alive_despite_errors() {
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
    vm.stop_js_thread();
}

/// An error of a task or an unhandled rejection that no listener of `process` took. As on the
/// root's own thread, it ends the process or the Worker.
fn on_unhandled_error(vm: &VirtualMachine, global: &JSGlobalObject, error: JSValue) {
    let group = vm.js_thread_group().expect("a thread has a group");
    // Where it is not fatal, it does not stop this event loop either.
    vm.unhandled_error_counter.set(0);
    if Bun__JSThreads__runsNoHooks(vm.jsc_vm()) {
        return fail_without_hooks(vm, global, error);
    }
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
    vm.run_error_handler(error, None);
    if group.root_outlives_errors {
        return;
    }
    exit_with_failure(vm);
}

fn fail_without_hooks(vm: &VirtualMachine, global: &JSGlobalObject, error: JSValue) {
    extern "C" fn report(global: &JSGlobalObject, error: JSValue) {
        let _ = global.bun_vm().uncaught_exception(global, error, false);
    }

    let thrown = error.to_error().unwrap_or(error);
    let copy = |has_prototype| {
        if thrown.is_object() {
            Bun__JSThreads__copyOfFailure(global, thrown, has_prototype)
        } else {
            error
        }
    };
    let is_test = isBunTest.load(Ordering::Relaxed);
    let is_in_worker = vm.worker_ref().is_some();
    if is_test || is_in_worker {
        Bun__JSThreads__reportToRoot(vm.jsc_vm(), copy(true), report);
        if !is_in_worker || wait_until_root_has_reports(vm) {
            return;
        }
    }
    // Printing would ask its prototypes.
    vm.run_error_handler(copy(false), None);
    if !is_in_worker && Process__hasHooksForFatalError(global) {
        Bun__JSThreads__reportToRoot(vm.jsc_vm(), JSValue::UNDEFINED, exit_root_with_failure);
        wait_until(PATIENCE_WITH_ROOT, &|| !vm.script_allowed());
    }
    exit_with_failure(vm);
}

/// The root can be waiting for the thread that has something for it.
const PATIENCE_WITH_ROOT: Duration = Duration::from_secs(1);

/// False if it has not taken them in time.
fn wait_until_root_has_reports(vm: &VirtualMachine) -> bool {
    wait_until(PATIENCE_WITH_ROOT, &|| {
        !vm.script_allowed() || !Bun__JSThreads__hasReportsForRoot(vm.jsc_vm())
    })
}

/// On the root, for an error that its thread has printed and left to a listener.
// HOST_EXPORT(Bun__JSThreads__reportUncaught, c)
pub fn report_uncaught(global: &JSGlobalObject, error: JSValue, is_rejection: bool) {
    let vm = global.bun_vm();
    // The listener has called `process.exit()` for an earlier one.
    if vm.is_handling_uncaught_exception.get() {
        return;
    }
    let is_handled = vm.uncaught_exception(global, error, is_rejection);
    if !is_handled && vm.worker_ref().is_none() && !isBunTest.load(Ordering::Relaxed) {
        exit_root_with_failure(global, error);
    }
}

extern "C" fn exit_root_with_failure(global: &JSGlobalObject, _: JSValue) {
    let hooks = runtime_hooks().expect("RuntimeHooks not installed");
    take_turn_to_exit(global.bun_vm());
    (hooks.process_exit)(global, 1);
}

fn exit_with_failure(vm: &VirtualMachine) {
    take_turn_to_exit(vm);
    if vm.script_allowed() {
        vm.exit_handler.exit_code.set(1);
        vm.exit_from_js_thread();
    }
}

pub type PostedFunction = fn(&JSGlobalObject, JSValue) -> JsResult<()>;

/// Calls `function` with `value` in a task of `to`, which is a thread of the same realm.
pub fn post(to: &VmHandle, global: &JSGlobalObject, value: JSValue, function: PostedFunction) {
    unsafe extern "C" fn run(global: &JSGlobalObject, value: JSValue, function: *const ()) {
        // SAFETY: it is the argument of `post`.
        let function = unsafe { core::mem::transmute::<*const (), PostedFunction>(function) };
        // `CppTask::run` finds the exception.
        let _ = crate::host_fn::to_js_host_call(global, || {
            function(global, value).map(|()| JSValue::UNDEFINED)
        });
    }
    let task = Bun__JSThreads__createTask(global, value, run, function as *const ());
    drop(to.post::<CppTask>(task));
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

/// The native thread that allocated `cell`.
pub fn owner_of(cell: JSValue) -> VmHandle {
    let owner = Bun__JSThreads__ownerOf(cell).cast::<VirtualMachine>();
    // SAFETY: a VM outlives its cells. The handle is for other threads.
    unsafe { owner.as_ref() }.handle_ref().clone()
}

/// Calls `function` with `cell` in a task of the native thread that allocated it. If the `Thread`
/// that did has ended, the task is part of a later one.
pub fn post_to_owner(global: &JSGlobalObject, cell: JSValue, function: PostedFunction) {
    post(&owner_of(cell), global, cell, function);
}

/// Calls `function` with `value` in a task of the thread that made the realm.
pub fn post_to_root(global: &JSGlobalObject, value: JSValue, function: PostedFunction) {
    post(global.bun_vm().root_handle(), global, value, function);
}
