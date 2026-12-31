//! The thread that runs a Worker's global scope.
//!
//! One `WebWorker` per worker thread, which the thread shares with its parent.
//! Everything either wants to tell the other goes through its `mailbox`. What only
//! the parent touches is in the `WorkerThread`, which the `Worker` object owns.
//!
//! Thread lifecycle (`thread_main` → `run`):
//!   1. `start_vm()`  — env snapshot, `VirtualMachine`, publish its handle (`vm_handle`).
//!   2. `spin()`      — 'online', load the entry point, `global_scope_started`, run the
//!                      event loop until it drains or termination is requested,
//!                      `beforeExit` on a natural drain.
//!   3. `shutdown()`  — 'exit' handlers, stop phase, join own children, JSC VM
//!                      teardown, free per-thread state; `thread_main` then posts `global_scope_destroyed`.
//!   Then the thread returns; the parent joins it.
//!
//! Children: every worker created on a thread is registered on that thread's
//! `VirtualMachine.child_workers` (parent thread only). When a thread exits —
//! the main thread in `global_exit`, a worker in `shutdown()` — its stop phase
//! has already asked each child to terminate; it then joins each child and
//! performs the parent-side release itself (`parent_will_be_destroyed`). This
//! is Node's `stop_sub_worker_contexts()`; there is no process-global list.
//!
//! Room: a compiled program within a limit on its address space may have none
//! for a new thread while a sibling that is ending still holds some. `create()`
//! never waits for that sibling: the worker is registered without a thread, and
//! the parent starts it when it releases the sibling (`start_waiting_children`).
//! A sibling whose thread waits for nothing more on its way out is joined on the spot.
//! No more workers wait than siblings are ending: each gives back the room of one.
//!
//! Threads: everything the worker thread needs from its parent VM (transform
//! options, an env snapshot, the standalone graph) is copied on the parent
//! thread in `create()`, and the thread holds a `Ticket` on the parent for its
//! whole life, so the parent cannot be destroyed under it. The parent (or an
//! exiting ancestor) reaches the worker's VM only through `vm_handle` — the
//! worker VM's uncounted handle, published once the VM exists — never through
//! a pointer to it.

#![forbid(unsafe_code)]

use core::cell::{Cell, OnceCell};
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::rc::Rc;
use std::sync::Arc;
use std::thread::JoinHandle;

use bun_collections::ArrayHashMap;
use bun_core::{EncodedSlice, SharedString, String as BunString, WTFStringImplExt as _};
use bun_io::KeepAlive;
use bun_options_types::schema::api::TransformOptions;
use bun_ptr::CellExt as _;
use bun_resolver::StandaloneModuleGraph as _;
use bun_threading::Guarded;
use bun_watcher::dependencies::{Notice, notify};

use crate::bindgen::{JsLocal, JsScope};
use crate::bun_cpu_profiler::CPUProfilerConfig;
use crate::bun_heap_profiler::HeapProfilerConfig;
use crate::compiled_program::ReservedPages;
use crate::process_env::SharedEnvStore;
use crate::virtual_machine::{
    self, ErrorOrigin, NodeWorkerTiming, VirtualMachine, WorkerLimits, runtime_hooks,
};
use crate::webcore::{ErrorReport, GlobalScope, Mailbox, Worker};
use crate::worker_room_timer::ArmedRoomTimer;
use crate::{self as jsc, EncodedSliceJsc as _, JSGlobalObject, JSValue, JsError, LogJsc};

bun_core::define_scoped_log!(log, Worker, hidden);

/// Which constructor made it.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum WorkerKind {
    #[default]
    Web = 1,
    /// It loads `node:worker_threads` before preloads and the entry point.
    Node,
}

#[derive(Default)]
pub(crate) struct Options {
    pub(crate) kind: WorkerKind,
    /// Not empty.
    pub(crate) name: Option<SharedString>,
    pub(crate) mini: bool,
    pub(crate) eval_mode: bool,
    pub(crate) argv: Vec<SharedString>,
    /// `None`: that of the parent.
    pub(crate) exec_argv: Option<Vec<SharedString>>,
    pub(crate) resource_limits: ResourceLimits,
    /// The hooks of `module.register()` run on it.
    pub(crate) is_module_hooks_thread: bool,
    /// `--experimental-web-worker`: `internal/worker/web` runs its script, in place of the loader.
    pub(crate) is_experimental_web_worker: bool,
}

/// `Bun::WorkerResourceLimits`, in megabytes. What is not above zero is not set.
#[repr(C)]
#[derive(Default)]
pub(crate) struct ResourceLimits {
    pub(crate) max_old_generation_size: f64,
    pub(crate) max_young_generation_size: f64,
    pub(crate) stack_size: f64,
}

pub(crate) enum ProcessEnv {
    /// As its `env_loader` has it.
    OfParent,
    Given(Vec<[SharedString; 2]>),
    Shared(SharedEnvStore),
}

impl ProcessEnv {
    /// Empty if the variables that were given lack it.
    fn given(&self, name: &[u8]) -> Option<Vec<u8>> {
        let Self::Given(variables) = self else {
            return None;
        };
        let found = (variables.iter()).find(|[key, _]| key.to_utf8().slice() == name);
        Some(found.map_or_else(Vec::new, |[_, value]| value.to_utf8().slice().to_vec()))
    }
}

pub(crate) struct Plan<'a> {
    pub(crate) id: u32,
    pub(crate) specifier: &'a BunString,
    pub(crate) preloads: &'a [BunString],
    pub(crate) options: Options,
    pub(crate) env: ProcessEnv,
    /// `env` is the option of a `node:worker_threads` worker, so its `NODE_OPTIONS` count.
    pub(crate) has_own_node_options: bool,
    pub(crate) mailbox: Mailbox,
    pub(crate) is_unrefed: bool,
}

pub(crate) enum StartError {
    /// The message of `ERR_WORKER_INVALID_EXEC_ARGV`.
    InvalidOptions(Vec<u8>),
    Other(BunString),
}

impl StartError {
    fn invalid_exec_argv(flag: &[u8]) -> Self {
        Self::InvalidOptions([b"Initiated Worker with invalid execArgv flags: ", flag].concat())
    }
}

/// By the identifier of their execution context.
pub(crate) type Children = ArrayHashMap<u32, Rc<Worker>>;

/// That of the main thread is 0.
pub(crate) fn thread_id_for(execution_context_id: u32) -> u32 {
    execution_context_id - 1
}

pub struct WebWorker {
    // ---- Immutable after `create()` (any thread) ----------------------------
    /// The parent's `--hot` / `--watch` mode, inherited by the worker VM.
    hot_reload: crate::virtual_machine::HotReload,
    /// Whether the worker VM arms `bun_jsc::vm_handle`'s test gate (debug
    /// builds, `BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE`, first-level workers only:
    /// a nested worker parked on a post to its worker parent would keep that
    /// parent from ever reaching its own wait).
    arm_test_gate: bool,
    execution_context_id: u32,
    pub(crate) options: Options,
    /// That of the nearest ancestor that was given one, unless this worker was.
    inherited_exec_argv: Option<Vec<SharedString>>,
    /// The `NODE_OPTIONS` that hold here in place of the process's.
    node_options: Option<Box<[u8]>>,
    pub(crate) limits: WorkerLimits,
    cpu_profiler: Option<CPUProfilerConfig>,
    heap_profiler: Option<HeapProfilerConfig>,
    node_timing: Option<NodeWorkerTiming>,
    unresolved_specifier: Box<[u8]>,
    /// The specifier is a `data:` or `blob:` URL, or a file on disk, that the build has not seen: the Worker runs it and nothing of the compiled program.
    runs_apart_from_compiled_program: bool,
    preloads: Vec<Box<[u8]>>,

    // ---- Cross-thread ----------------------------------------------------------
    pub(crate) mailbox: Mailbox,
    /// What the thread takes when it starts.
    thread_start: Guarded<Option<ThreadStart>>,
    /// Set by the parent (`request_termination`), by an exiting ancestor, or by
    /// the worker itself (`process.exit()`); polled by the worker loop between
    /// ticks and turned into a JSC TerminationException for running script.
    requested_terminate: AtomicBool,
    /// `shutdown()` has begun.
    is_shutting_down: AtomicBool,
    /// What `--watch` was told last.
    is_settled: AtomicBool,
    /// The thread runs no more script and waits for nothing more: it frees what it holds,
    /// reports to the parent and returns.
    is_returning: AtomicBool,
    /// The worker VM's uncounted handle: how the parent (or an exiting
    /// ancestor) asks it to terminate. `None` before `start_vm()` publishes it
    /// and after `shutdown()` unpublishes it.
    vm_handle: Guarded<Option<crate::VmHandle>>,
    /// `process.exit(code)` ran; later error paths must not overwrite its code.
    exit_called: AtomicBool,
    /// The parent asked this thread to stop (`worker.terminate()` or an exiting
    /// parent) while its VM was live — as opposed to the thread stopping itself,
    /// or being stopped before it started. Written under the `vm_handle` lock.
    terminated_by_parent: AtomicBool,
    /// Also once the worker is ending on its own.
    parent_requested_stop: AtomicBool,
    /// `trackUnmanagedFds`: what the thread closes when it ends.
    pub(crate) unmanaged_fds: Guarded<ArrayHashMap<u32, ()>>,
}

/// The parent's side of a [`WebWorker`].
pub(crate) struct WorkerThread {
    worker: Arc<WebWorker>,
    /// Keep-alive on the parent's event loop: taken in `create()`, toggled by
    /// `.ref()`/`.unref()`, released when the parent releases the thread.
    parent_poll_ref: KeepAlive,
    join_handle: Cell<Option<JoinHandle<()>>>,
    waits_for_room: Cell<bool>,
    room_timer: Cell<Option<ArmedRoomTimer>>,
    /// How many times `room_timer` has found the thread of a sibling returning and no room yet.
    room_timer_rounds: Cell<u8>,
}

impl core::ops::Deref for WorkerThread {
    type Target = WebWorker;
    #[inline]
    fn deref(&self) -> &WebWorker {
        &self.worker
    }
}

/// Copied from the parent VM on its thread at `new Worker()`; consumed by
/// `run()` on the worker thread.
struct WorkerVmInit {
    transform_options: TransformOptions,
    cli_args: Arc<TransformOptions>,
    env_loader: bun_dotenv::Loader,
    proxy_env_slots: jsc::rare_data::ProxyEnvSlots,
    process_env: ProcessEnv,
}

/// What the worker thread is handed: the parent's snapshot, and a ticket on the parent VM.
struct ThreadStart {
    init: WorkerVmInit,
    _parent_ticket: crate::Ticket,
}

enum StartOutcome {
    Started,
    /// The address space of a compiled program is limited, and too little is left.
    NoRoom,
    Failed,
}

/// Workers of all threads that are registered without a thread.
static WORKERS_WAITING_FOR_ROOM: AtomicU32 = AtomicU32::new(0);
/// A sibling that was asked to end may be blocked in a native call for ever, so a worker
/// that waits for room is also tried again this long after it began to wait.
const ROOM_TIMER_MS: i64 = 1000;
/// How many more times it waits that long while the thread of a sibling is returning.
const ROOM_TIMER_MAX_ROUNDS: u8 = 10;

enum EntryOutcome {
    Continue,
    /// The entry module rejected, and either no handler caught it or the handler stopped the worker.
    Stop,
}

/// Node's `stop_sub_worker_contexts()`: the calling thread is exiting and its
/// stop phase has already asked every child to terminate. Join each one and do
/// the parent-side release the child's `global_scope_destroyed` task would
/// have done (that task can no longer run: this context refuses new tasks).
/// Children created by a child are handled by that child's own `shutdown()`
/// before it can be joined, so this is transitively complete.
/// `children` is what was left in the VM's `child_workers`: each release re-enters and reads that field.
pub(crate) fn join_child_workers(children: &Children) {
    for child in children.values() {
        child.parent_will_be_destroyed();
    }
}

pub(crate) fn stop_and_join_child_workers(children: &Children) {
    children.values().iter().for_each(|child| child.terminate());
    join_child_workers(children);
}

/// The children of `parent` that have not reported their end.
pub(crate) fn for_each_running_child(parent: &VirtualMachine, f: &dyn Fn(&WorkerThread)) {
    for child in parent.child_workers.get().values() {
        child.with_running_thread(f);
    }
}

/// The heap of the thread that `vm` runs on is full, and the RangeError has found
/// no place where compiled code can be handed it. A worker ends alone, as by an
/// uncaught error: 'error' on the parent, exit code 1. The main thread goes on.
/// So does one that has reached `resourceLimits` or `--max-old-space-size`.
/// Called inside an allocation: nothing here touches the JS heap or runs script.
pub(crate) fn end_for_exhausted_heap(vm: &VirtualMachine, report: ErrorReport) {
    let Some(worker) = vm.worker_ref() else {
        return;
    };
    if worker.has_requested_terminate() {
        return;
    }
    vm.exit_handler.exit_code.set(1);
    worker.mailbox.report(report);
    worker.exit();
}

/// `fd` is being closed or has another owner now, so `trackUnmanagedFds` leaves it alone at the end of the thread.
pub fn forget_unmanaged_fd(vm: &VirtualMachine, fd: i32) {
    if let (Some(worker), Ok(fd)) = (vm.worker_ref(), u32::try_from(fd)) {
        worker.unmanaged_fds.lock().swap_remove(&fd);
    }
}

impl Drop for WorkerThread {
    fn drop(&mut self) {
        log!("[{}] destroy", self.execution_context_id);
        debug_assert!(
            self.join_handle.get_mut().is_none(),
            "worker thread was never joined"
        );
        debug_assert!(!self.waits_for_room.get());
    }
}

impl WebWorker {
    pub(crate) fn has_requested_terminate(&self) -> bool {
        self.requested_terminate.load(Ordering::Acquire)
    }

    /// Whether this worker was started in eval mode (entry source is a
    /// string, not a file).
    #[inline]
    pub fn eval_mode(&self) -> bool {
        self.options.eval_mode
    }

    #[inline]
    pub fn argv(&self) -> &[SharedString] {
        &self.options.argv
    }

    /// The `execArgv` of the nearest Worker, from this one up, that was given one. `None` for the process's.
    #[inline]
    pub fn exec_argv(&self) -> Option<&[SharedString]> {
        (self.options.exec_argv.as_deref()).or(self.inherited_exec_argv.as_deref())
    }

    pub fn node_options(&self) -> Option<&[u8]> {
        self.node_options.as_deref()
    }

    pub(crate) fn node_timing(&self) -> Option<NodeWorkerTiming> {
        self.node_timing.clone()
    }

    /// In milliseconds. `None` unless its event loop is running.
    pub(crate) fn idle_and_active_time(&self) -> Option<(f64, f64)> {
        let timing = self.node_timing.as_ref()?;
        timing.utilization.idle_and_active_ms(timing.origin_timer)
    }

    pub(crate) fn has_parent_requested_stop(&self) -> bool {
        self.parent_requested_stop.load(Ordering::Relaxed)
    }

    pub(crate) fn request_interrupt(&self) {
        if let Some(handle) = &*self.vm_handle.lock() {
            handle.request_interrupt();
        }
    }

    pub(crate) fn thread_id(&self) -> u32 {
        thread_id_for(self.execution_context_id)
    }

    /// Worker thread: its teardown has joined its own children, and what it had on other threads is back.
    pub(crate) fn will_wait_for_nothing_more(&self) {
        self.is_returning.store(true, Ordering::Release);
    }

    fn set_requested_terminate(&self) -> bool {
        self.requested_terminate.swap(true, Ordering::Release)
    }

    // =========================================================================
    // Construction (parent thread)
    // =========================================================================

    /// Take a keep-alive on the parent event loop and spawn the thread, now or once a
    /// sibling has ended (see "Room" above). The caller registers it as a child of `parent`.
    pub(crate) fn create(
        parent: &VirtualMachine,
        plan: Plan<'_>,
    ) -> Result<WorkerThread, StartError> {
        jsc::mark_binding();
        log!("[{}] create", plan.id);

        let spec_slice = plan.specifier.to_utf8();
        let temp_log = parent.log.set_for_scope(bun_ast::Log::default());

        let mut preloads: Vec<Box<[u8]>> = Vec::with_capacity(plan.preloads.len());
        for module in plan.preloads {
            let utf8_slice = module.to_utf8();
            // node: builtin specifiers skip the file resolver — the worker-side
            // module loader resolves them.
            if utf8_slice.slice().starts_with(b"node:") {
                preloads.push(utf8_slice.slice().to_vec().into_boxed_slice());
                continue;
            }
            let dot_slash = OnceCell::new();
            let unresolved =
                match resolve_entry_point_specifier(parent, utf8_slice.slice(), &dot_slash) {
                    Ok(preload) => {
                        preloads.push(preload.to_vec().into_boxed_slice());
                        continue;
                    }
                    Err(unresolved) => unresolved,
                };
            return Err(StartError::Other(match unresolved {
                Unresolved::Because(text) => BunString::static_(text),
                Unresolved::Logged => {
                    let (global, log) = (parent.global(), temp_log.end());
                    let out: jsc::JsResult<BunString> = (|| {
                        let out =
                            log.to_js(global, format_args!("Error resolving Worker entry point"))?;
                        out.to_bun_string(global)
                    })();
                    match out {
                        Ok(out) => out,
                        Err(JsError::OutOfMemory) => bun_core::out_of_memory(),
                        Err(JsError::Thrown | JsError::Terminated) => {
                            BunString::static_("unexpected exception")
                        }
                    }
                }
            }));
        }
        drop(temp_log);

        // The VM of the Worker is created for a program. The Worker resolves the specifier again and reports what is wrong with it.
        let specifier = spec_slice.slice();
        let is_text = specifier.starts_with(b"data:") || specifier.starts_with(b"blob:");
        let runs_apart = match is_text {
            true => crate::compiled_program::runs_worker_of_text_apart(),
            false => crate::compiled_program::runs_worker_from_disk_apart(),
        };
        let runs_apart_from_compiled_program = runs_apart && {
            let dot_slash = OnceCell::new();
            let path = resolve_entry_point_specifier_quietly(parent, specifier, &dot_slash);
            // A text that the build knew is compiled, and so is a file of the executable.
            let is_uncompiled = path.is_none_or(|path| {
                crate::compiled_program::find_entry_point_by_source_path(path).is_none()
                    && !bun_options_types::standalone_path::is_bun_standalone_file_path(path)
                    && !crate::compiled_program::is_compiled_module(path)
            });
            if is_uncompiled
                && !is_text
                && let Some(path) = path
            {
                crate::compiled_program::record_worker_run_from_source(parent.global(), path);
            }
            is_uncompiled
        };

        // Everything the worker thread needs from this VM is copied here, on
        // its own thread; the worker never dereferences `parent`.
        let mut transform_options = parent.transpiler.transform_options().clone();
        // A compiled program that found no `.env` file at start doesn't load one later.
        transform_options.disable_default_env_files = parent.transpiler.skips_env_files();
        let hooks = runtime_hooks();
        let is_node_worker = plan.options.kind == WorkerKind::Node;
        let own_exec_argv = plan.options.exec_argv.as_deref();
        let has_own_options = plan.has_own_node_options || own_exec_argv.is_some();
        let parent_worker = parent.worker_ref();
        let parent_node_options = parent_worker.and_then(WebWorker::node_options);
        let own_node_options = (plan.has_own_node_options)
            .then(|| plan.env.given(b"NODE_OPTIONS"))
            .flatten()
            .filter(|_| {
                parent.standalone_module_graph.is_none()
                    && bun_core::env_var::node_trusts_environment()
            })
            .filter(|text| {
                let process_options = || {
                    bun_core::getenv_z(bun_core::env_var::NODE_OPTIONS.key()).unwrap_or_default()
                };
                text != parent_node_options.unwrap_or_else(process_options)
            })
            .and_then(strip_dotenv_node_options)
            .map(Vec::into_boxed_slice);
        if is_node_worker
            && (own_node_options.is_some() || own_exec_argv.is_some())
            && let Some(message) = (hooks.check_node_worker_options)(
                own_node_options.as_deref(),
                own_exec_argv.unwrap_or_default(),
            )
        {
            return Err(StartError::InvalidOptions(message));
        }
        let node_options = own_node_options.or_else(|| parent_node_options.map(Box::from));
        let (mut cpu_profiler, mut heap_profiler) = (None, None);
        if own_exec_argv.is_none() && is_node_worker {
            // Without a folder, the profile would go to the working directory.
            let can_write_to =
                |dir: &[u8]| bun_core::env_var::is_trusted() || bun_paths::is_absolute(dir);
            // Under the name that the parent was given, one profile would overwrite the other.
            let parent_cpu_profiler = parent.cpu_profiler_config.take();
            cpu_profiler = (parent_cpu_profiler.clone())
                .filter(|config| can_write_to(&config.dir))
                .map(|config| CPUProfilerConfig {
                    name: Box::default(),
                    ..config
                });
            parent.cpu_profiler_config.set(parent_cpu_profiler);
            let parent_heap_profiler = parent.heap_profiler_config.take();
            heap_profiler = (parent_heap_profiler.clone())
                .filter(|config| config.sampling_interval.is_some() && can_write_to(&config.dir))
                .map(|config| HeapProfilerConfig {
                    name: Box::default(),
                    ..config
                });
            parent.heap_profiler_config.set(parent_heap_profiler);
        }
        if let Some(flags) = own_exec_argv.and_then(hooks.parse_worker_exec_argv_flags) {
            if let Some(arg) = flags.invalid {
                return Err(StartError::invalid_exec_argv(arg.as_bytes()));
            }
            let parent_allows_addons = transform_options.allow_addons.unwrap_or(true);
            transform_options.allow_addons = Some(parent_allows_addons && flags.allow_addons);
            let parent_allows_ffi_cc = transform_options.allow_ffi_cc.unwrap_or(true);
            transform_options.allow_ffi_cc = Some(parent_allows_ffi_cc && flags.allow_ffi_cc);
            // As in Node, an `execArgv` stands in for the parent's flag: one without it turns the switch off.
            transform_options.enable_source_maps = flags.enable_source_maps;
            (cpu_profiler, heap_profiler) = (flags.cpu_profiler, flags.heap_profiler);
        }
        let inherited_exec_argv = (parent_worker.filter(|_| own_exec_argv.is_none()))
            .and_then(WebWorker::exec_argv)
            .map(<[_]>::to_vec);
        let mut limits = parent_worker.map_or_else(WorkerLimits::default, |it| it.limits);
        if has_own_options {
            let exec_argv = own_exec_argv.or(inherited_exec_argv.as_deref());
            limits = (hooks.worker_limits)(node_options.as_deref(), exec_argv);
            let is_enabled_in_env = match plan.env.given(b"NODE_USE_SYSTEM_CA") {
                Some(value) => bun_core::env_var::string_is_truthy(&value),
                None => bun_core::env_var::NODE_USE_SYSTEM_CA.get() == Some(true),
            };
            if is_enabled_in_env || !bun_core::Global::default_ca_store_differs(true) {
                limits.uses_system_ca.get_or_insert(is_enabled_in_env);
            }
            if limits.freezes_intrinsics
                && !crate::compiled_program::can_load_unused_library_modules()
            {
                return Err(StartError::invalid_exec_argv(b"--frozen-intrinsics"));
            }
            if limits.disallows_addons {
                transform_options.allow_addons = Some(false);
            }
        }
        // The worker's `process.env` starts as a copy of the parent's now (as in
        // Node). Proxy-env values may be RefCountedEnvValue bytes owned by the
        // parent's proxy_env_storage: snapshot slots + map under its lock so
        // every slice copied is backed by a ref the snapshot holds.
        let mut proxy_env_slots = jsc::rare_data::ProxyEnvSlots::default();
        let mut env_loader = {
            let parent_slots = parent.proxy_env_storage.lock();
            proxy_env_slots.clone_from(&parent_slots);
            parent.env_loader().clone_for_worker()
        };
        proxy_env_slots.sync_into(&mut env_loader.map);
        let init = WorkerVmInit {
            transform_options,
            cli_args: Arc::clone(parent.transpiler.cli_args()),
            env_loader,
            proxy_env_slots,
            process_env: plan.env,
        };

        let worker = Arc::new(WebWorker {
            hot_reload: parent.hot_reload.get(),
            arm_test_gate: cfg!(debug_assertions)
                && parent.is_main_thread()
                && bun_core::env_var::feature_flag::BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE::get()
                    .unwrap_or(false),
            execution_context_id: plan.id,
            options: plan.options,
            inherited_exec_argv,
            node_options,
            limits,
            cpu_profiler,
            heap_profiler,
            node_timing: is_node_worker.then(|| NodeWorkerTiming {
                origin_timer: parent.origin_timer,
                origin_timestamp: parent.origin_timestamp,
                utilization: Default::default(),
            }),
            unresolved_specifier: spec_slice.slice().to_vec().into_boxed_slice(),
            runs_apart_from_compiled_program,
            preloads,
            mailbox: plan.mailbox,
            // The thread is something of this VM's on another thread for as long as
            // it runs: the parent joins it before its own teardown's wait, which
            // this ticket would otherwise hold.
            thread_start: Guarded::new(Some(ThreadStart {
                init,
                _parent_ticket: parent.ticket(),
            })),
            requested_terminate: AtomicBool::new(false),
            is_shutting_down: AtomicBool::new(false),
            is_settled: AtomicBool::new(true),
            is_returning: AtomicBool::new(false),
            vm_handle: Guarded::new(None),
            exit_called: AtomicBool::new(false),
            terminated_by_parent: AtomicBool::new(false),
            parent_requested_stop: AtomicBool::new(false),
            unmanaged_fds: Guarded::default(),
        });
        let thread = WorkerThread {
            worker,
            parent_poll_ref: KeepAlive::init(),
            join_handle: Cell::new(None),
            waits_for_room: Cell::new(false),
            room_timer: Cell::new(None),
            room_timer_rounds: Cell::new(0),
        };

        let mut outcome = thread.try_start(has_room_to_wait_for(parent));
        if matches!(outcome, StartOutcome::NoRoom) && join_returning_children(parent) {
            outcome = thread.try_start(has_room_to_wait_for(parent));
        }
        match outcome {
            StartOutcome::Started => {}
            StartOutcome::NoRoom if has_room_to_wait_for(parent) => {
                log!("[{}] waits for room", plan.id);
                WORKERS_WAITING_FOR_ROOM.fetch_add(1, Ordering::Relaxed);
                thread.waits_for_room.set(true);
                thread.arm_room_timer(parent);
            }
            StartOutcome::NoRoom | StartOutcome::Failed => {
                let message = BunString::static_("Failed to spawn worker thread");
                return Err(StartError::Other(message));
            }
        }
        // Keep the parent's event loop alive until the parent releases this
        // thread, unless the user opted out with `{ ref: false }`.
        thread.set_ref(!plan.is_unrefed);
        Ok(thread)
    }

    fn notify_watcher(&self, notice: Notice) {
        let settles = matches!(notice, Notice::Settled);
        let was_settled = self.is_settled.swap(settles, Ordering::Relaxed);
        if !settles {
            notify(notice);
        }
        if !was_settled {
            notify(Notice::Settled);
        }
    }
}

impl WorkerThread {
    pub(crate) fn worker(&self) -> &Arc<WebWorker> {
        &self.worker
    }

    /// Spawn the thread, which takes `thread_start`.
    /// A worker that `can_wait` for the room of workers that are ending does not take the last of the room.
    fn try_start(&self, can_wait: bool) -> StartOutcome {
        let Some(table_pages) = ReservedPages::try_new(can_wait) else {
            return StartOutcome::NoRoom;
        };
        self.notify_watcher(Notice::Starting);
        let needs_room = !table_pages.is_empty();
        let worker = Arc::clone(&self.worker);
        let stack_size = (bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize)
            .max((self.options.resource_limits.stack_size * 1024.0 * 1024.0) as usize);
        let spawn = std::thread::Builder::new()
            .stack_size(stack_size)
            .spawn(move || {
                let start = worker.thread_start.lock().take().expect("not started");
                let _pages = table_pages.adopt();
                worker.thread_main(start.init);
                // The parent ticket drops here.
            });
        match spawn {
            Ok(handle) => {
                self.join_handle.set(Some(handle));
                StartOutcome::Started
            }
            Err(_) if needs_room => StartOutcome::NoRoom,
            Err(_) => StartOutcome::Failed,
        }
    }

    fn has_thread(&self) -> bool {
        self.join_handle.with_taken(|handle| handle.is_some())
    }

    /// Whether the thread was asked to terminate, or is shutting down on its own: the
    /// parent will release it and what it holds.
    fn is_ending(&self) -> bool {
        (self.has_requested_terminate() || self.is_shutting_down.load(Ordering::Acquire))
            && self.has_thread()
    }

    fn is_returning(&self) -> bool {
        self.is_returning.load(Ordering::Acquire) && self.has_thread()
    }

    fn arm_room_timer(&self, parent: &VirtualMachine) {
        let timer = ArmedRoomTimer::new(parent, self.execution_context_id, ROOM_TIMER_MS);
        self.room_timer.set(Some(timer));
    }

    fn stop_waiting_for_room(&self) {
        WORKERS_WAITING_FOR_ROOM.fetch_sub(1, Ordering::Relaxed);
        self.waits_for_room.set(false);
        self.room_timer.set(None);
    }

    /// The worker takes what room there is, or gets 'error'.
    /// Only the thread of a sibling that is returning is waited for any longer.
    fn on_room_timer(&self, parent: &VirtualMachine) {
        let can_wait = self.room_timer_rounds.get() < ROOM_TIMER_MAX_ROUNDS
            && any_child(parent, Self::is_returning);
        match self.try_start(can_wait) {
            StartOutcome::Started => self.stop_waiting_for_room(),
            StartOutcome::NoRoom if can_wait => {
                self.room_timer_rounds.set(self.room_timer_rounds.get() + 1);
                self.arm_room_timer(parent);
            }
            StartOutcome::NoRoom | StartOutcome::Failed => self.fail_to_start(),
        }
    }

    fn fail_to_start(&self) {
        self.mailbox.report(ErrorReport::FailedToStart);
        self.end_without_thread(1);
    }

    /// Reports the end of a worker that waits for room, as its thread would have.
    fn end_without_thread(&self, exit_code: i32) {
        log!("[{}] ends without a thread", self.execution_context_id);
        self.stop_waiting_for_room();
        drop(self.thread_start.lock().take());
        self.mailbox.global_scope_destroyed(exit_code, false);
    }

    /// Drop the keep-alive on the parent's loop, forget the child, and block until the OS
    /// thread has returned. The worker has either reported `global_scope_destroyed` or been
    /// asked to terminate by an exiting parent. Termination interrupts script, not a native
    /// call the worker is blocked in, so this waits as long as that call does (as Node's
    /// JoinThread does).
    pub(crate) fn release(self, parent: &VirtualMachine) {
        self.set_ref(false);
        let id = self.execution_context_id;
        drop((parent.child_workers).with_mut(|children| children.fetch_swap_remove(&id)));
        self.join_thread();
        // Until the thread has returned, it can still send `Notice::Ending`.
        self.notify_watcher(Notice::Settled);
        bun_removable_features::removable_body!(WorkerConstructor, ReturnDefault, {
            start_waiting_children(parent)
        });
    }

    /// Returns whether there was a thread to join.
    fn join_thread(&self) -> bool {
        let Some(handle) = self.join_handle.take() else {
            return false;
        };
        log!("[{}] join", self.execution_context_id);
        // A panic on the worker thread has already been reported by the panic
        // hook; the join result carries nothing further.
        let _ = handle.join();
        true
    }

    /// worker.ref()/.unref().
    pub(crate) fn set_ref(&self, value: bool) {
        if value {
            self.parent_poll_ref.ref_(bun_io::js_vm_ctx());
        } else {
            self.parent_poll_ref.unref(bun_io::js_vm_ctx());
        }
    }

    pub(crate) fn has_ref(&self) -> bool {
        self.parent_poll_ref.is_active()
    }

    /// Ask the thread to stop: set `requested_terminate`, raise a
    /// TerminationException in its VM at the next safepoint, wake its loop.
    pub(crate) fn request_termination(&self) {
        self.parent_requested_stop.store(true, Ordering::Relaxed);
        // The handle's lock is taken *before* the flag is published: a worker
        // that breaks out of its loop because it saw the flag then blocks in
        // shutdown() (unpublish) until `terminated_by_parent` and the stop are
        // set here, instead of racing past with neither.
        let handle = self.vm_handle.lock();
        if self.set_requested_terminate() {
            return;
        }
        log!("[{}] requestTermination", self.execution_context_id);
        if let Some(handle) = &*handle {
            // Node: being stopped only counts (exit code 1) once the environment
            // exists and before the thread starts tearing it down on its own.
            self.terminated_by_parent.store(true, Ordering::Relaxed);
            // From now on the worker's native code enters no script and settles
            // no promises (Node's `ExitEnv` → `is_stopping`), even before its
            // thread notices; a TerminationException is raised at its next
            // safepoint and its loop woken.
            handle.request_termination();
        }
        drop(handle);
        if self.waits_for_room.get() {
            self.end_without_thread(0);
        }
    }
}

fn count_children(parent: &VirtualMachine, test: fn(&WorkerThread) -> bool) -> usize {
    let children = parent.child_workers.get().values().iter();
    (children.filter(|child| child.with_thread(test) == Some(true))).count()
}

fn any_child(parent: &VirtualMachine, test: fn(&WorkerThread) -> bool) -> bool {
    count_children(parent, test) > 0
}

/// Whether more of `parent`'s children are ending than wait for room.
fn has_room_to_wait_for(parent: &VirtualMachine) -> bool {
    count_children(parent, |child| child.waits_for_room.get())
        < count_children(parent, WorkerThread::is_ending)
}

/// Join the threads of `parent`'s children that wait for nothing more on their way out.
/// Returns whether there were any.
fn join_returning_children(parent: &VirtualMachine) -> bool {
    any_child(parent, |child| child.is_returning() && child.join_thread())
}

/// `parent` has released a child. Its children that wait for room start, oldest
/// first. Once no child is left that is ending, those that find none get 'error'.
/// A parent that is ending starts none: its stop phase ends them.
fn start_waiting_children(parent: &VirtualMachine) {
    while WORKERS_WAITING_FOR_ROOM.load(Ordering::Relaxed) != 0 {
        if parent.is_shutting_down() || !parent.script_allowed() {
            return;
        }
        // Nothing below changes the list.
        let oldest = (parent.child_workers.get().iter())
            .filter(|(_, child)| child.with_thread(|it| it.waits_for_room.get()) == Some(true))
            .min_by_key(|(id, _)| **id);
        let Some((_, child)) = oldest else { return };
        let goes_on_waiting = child.with_thread(|thread| {
            match thread.try_start(any_child(parent, WorkerThread::is_ending)) {
                StartOutcome::Started => thread.stop_waiting_for_room(),
                StartOutcome::NoRoom if any_child(parent, WorkerThread::is_ending) => return true,
                StartOutcome::NoRoom | StartOutcome::Failed => thread.fail_to_start(),
            }
            false
        });
        if goes_on_waiting == Some(true) {
            return;
        }
    }
}

pub(crate) fn on_room_timer(parent: &VirtualMachine, id: u32) {
    if parent.is_shutting_down() || !parent.script_allowed() {
        return;
    }
    if let Some(child) = parent.child_workers.get().get(&id) {
        child.with_thread(|thread| thread.on_room_timer(parent));
    }
}

impl WebWorker {
    #[inline]
    pub(crate) fn hot_reload(&self) -> crate::virtual_machine::HotReload {
        self.hot_reload
    }

    #[inline]
    pub(crate) fn arm_test_gate(&self) -> bool {
        self.arm_test_gate
    }

    #[inline]
    pub(crate) fn execution_context_id(&self) -> u32 {
        self.execution_context_id
    }

    // =========================================================================
    // Worker thread
    // =========================================================================

    fn thread_main(self: &Arc<Self>, init: WorkerVmInit) {
        bun_analytics::features::workers_spawned.fetch_add(1, Ordering::Relaxed);

        let name = (self.options.name.as_ref()).map(|name| name.to_owned_slice_z());
        bun_core::output::Source::configure_named_thread(match &name {
            Some(name) => name.as_zstr(),
            None => bun_core::zstr!("Worker"),
        });

        let exit_code = self.run(init);

        let unmanaged_fds = core::mem::take(&mut *self.unmanaged_fds.lock());
        for &fd in unmanaged_fds.keys() {
            crate::webcore_types::serializable::close_descriptor(fd.into(), false);
        }

        // Last: the parent joins this thread from the task that this posts.
        self.will_wait_for_nothing_more();
        (self.mailbox).global_scope_destroyed(exit_code, self.stopped_by_parent());
    }

    /// Returns the exit code.
    fn run(self: &Arc<Self>, init: WorkerVmInit) -> i32 {
        if self.has_requested_terminate() {
            self.shutdown();
            return 0;
        }
        if let Err(err) = bun_uws::Loop::try_get() {
            self.mailbox.report(ErrorReport::InitFailed(err.into()));
            self.shutdown();
            // Node reports 0 for a worker that never had an environment.
            return i32::from(self.options.kind != WorkerKind::Node);
        }
        if self.runs_apart_from_compiled_program {
            crate::compiled_program::use_no_image_on_this_thread(&self.unresolved_specifier);
        }
        let options = virtual_machine::Options {
            args: init.transform_options,
            cli_args: Some(init.cli_args),
            ..Default::default()
        };
        let dot_slash = OnceCell::new();
        let exit_code = VirtualMachine::run_worker(self, init.env_loader, options, |vm| {
            self.start_vm(vm, init.proxy_env_slots, init.process_env);
            vm.global().expose_gc_to_worker();
            if let Some(config) = &self.cpu_profiler {
                vm.start_cpu_profiler(config.clone());
            }
            if let Some(config) = &self.heap_profiler {
                vm.start_heap_profiler(config.clone());
            }
            self.spin(vm, &dot_slash);
            self.shutdown();
        });
        // Back to the OS ahead of 'exit', not whenever the allocator's purge delay has passed.
        // `rss` is the physical footprint there. Elsewhere the next Worker reuses the pages.
        #[cfg(target_os = "macos")]
        bun_core::Global::mimalloc_cleanup(true);
        log!(
            "[{}] shutdown: VirtualMachine destroyed",
            self.execution_context_id
        );
        match exit_code {
            Ok(exit_code) => exit_code.into(),
            Err(err) => bun_core::output::panic(format_args!(
                "An unhandled error occurred while starting a worker: {}\n",
                err.name()
            )),
        }
    }

    /// Phase 1: set the worker's VirtualMachine up and publish its handle.
    fn start_vm(
        &self,
        vm: &VirtualMachine,
        proxy_env_slots: jsc::rare_data::ProxyEnvSlots,
        process_env: ProcessEnv,
    ) {
        (vm.global()).apply_resource_limits(&self.options.resource_limits);
        JsScope::of(vm.global(), |cx| match process_env {
            ProcessEnv::OfParent => {}
            ProcessEnv::Given(variables) => cx.create_process_env_from(&variables),
            ProcessEnv::Shared(store) => store.join(&cx.heap),
        });
        *vm.proxy_env_storage.lock() = proxy_env_slots;
        VirtualMachine::set_is_main_thread_vm(false);
        vm.on_unhandled_rejection.set(on_unhandled_rejection);

        // From now on a concurrent request_termination() (parent, or an exiting ancestor)
        // can wake us once JS starts running.
        *self.vm_handle.lock() = Some(vm.handle());

        // Making the VM took the bulk of startup time;
        // if terminate arrived during it, skip configureDefines() (which
        // walks the resolver's global dir_cache) and entry-point loading.
        // spin() will observe the flag.
        if self.has_requested_terminate() {
            return;
        }

        let graph = crate::virtual_machine::standalone_module_graph();
        let skips_env_files = (vm.transpiler.transform_options()).disable_default_env_files;
        let defines_ok = (vm.transpiler).configure_with_defines(skips_env_files, move |b| {
            b.resolver.env_loader = NonNull::new(b.env);
            b.options.env.behavior =
                bun_options_types::schema::api::DotEnvBehavior::LoadAllWithoutInlining;

            if let Some(graph) = graph {
                let skips_env_files = b.options.env.disable_default_env_files;
                bun_standalone_graph::StandaloneModuleGraph::apply_standalone_runtime_flags(
                    b, graph,
                );
                b.options.env.disable_default_env_files |= skips_env_files;
            }
        });
        if !defines_ok {
            // `spin()` sees this at once; `vm.log` has the error.
            vm.exit_handler.exit_code.set(1);
            let _ = self.set_requested_terminate();
            return;
        }

        if (self.node_options().is_some() || self.exec_argv().is_some())
            && crate::virtual_machine::standalone_module_graph().is_none()
        {
            let hooks = runtime_hooks();
            (hooks.apply_worker_builtin_gates)(vm);
        }
        vm.load_extra_env();
    }

    /// Phase 2: post 'online', load the entry point, run the event loop.
    /// `dot_slash` outlives the VM, whose `main` may point into it.
    fn spin(&self, vm: &VirtualMachine, dot_slash: &OnceCell<Vec<u8>>) {
        log!("[{}] spin start", self.execution_context_id);

        // Terminated during `start_vm()`, or it failed to configure the defines.
        if self.has_requested_terminate() {
            self.flush_logs(vm);
            return;
        }

        // 'online' before the entry runs, as in node: it precedes anything the entry posts.
        self.mailbox.thread_started();

        vm.preload
            .with_mut(|preload| preload.clone_from(&self.preloads));

        // The parent only stored the raw specifier.
        let resolved = match self.options.is_experimental_web_worker {
            true => Ok(&*self.unresolved_specifier),
            false => resolve_entry_point_specifier(vm, &self.unresolved_specifier, dot_slash),
        };
        let path = match resolved {
            Ok(p) => p,
            Err(unresolved) => {
                vm.exit_handler.exit_code.set(1);
                if !vm.log.has_errors()
                    && let Unresolved::Because(text) = unresolved
                {
                    vm.log.add_error(None, bun_ast::Loc::EMPTY, text);
                }
                self.flush_logs(vm);
                return;
            }
        };

        if crate::compiled_program::refuses_start_of_worker_at(path) {
            vm.exit_handler.exit_code.set(1);
            let message = [
                &b"Cannot start a Worker at '"[..],
                path,
                b"': this executable loads code from disk, so a Worker starts only at the files that the build saw a Worker start at. Pass the file to bun compile as another entry point.",
            ]
            .concat();
            vm.log.add_error(None, bun_ast::Loc::EMPTY, message);
            self.flush_logs(vm);
            return;
        }

        // Terminated while resolving — exit code 0, no error.
        if self.has_requested_terminate() {
            self.flush_logs(vm);
            return;
        }

        // Node runs its worker bootstrap (parentPort, stdio, process overrides)
        // ahead of user code; ours is node:worker_threads' module body.
        if self.options.kind == WorkerKind::Node {
            let global = vm.global();
            let loaded = JsScope::of(global, |cx| {
                let hook = cx.load_node_worker_threads(self.options.is_module_hooks_thread)?;
                hook.inspect(|&it| GlobalScope::set_entry_evaluated_hook(&cx.heap, it));
                jsc::JsResult::Ok(())
            });
            if let Err(err) = loaded {
                let exception = global.take_exception(err);
                let _ = vm.uncaught_exception(global, exception, ErrorOrigin::UncaughtException);
                if !self.exit_called.load(Ordering::Relaxed) {
                    vm.exit_handler.exit_code.set(1);
                }
                self.flush_logs(vm);
                entry_settled(vm);
                return;
            }
            crate::debugger::worker_will_load_entry_point(vm, self, path);
        }

        // `path` borrows the resolver's process-lifetime string store, the
        // standalone module graph, `self.unresolved_specifier` or `dot_slash` — all of
        // which outlive the worker VM. `vm.main` stores it as a raw BACKREF
        // (see `VirtualMachine::set_main`); no lifetime extension needed.
        let promise = match vm.load_entry_point_for_web_worker(path) {
            Ok(p) => p,
            Err(_) => {
                // process.exit() or the listeners of 'exit' may have run during load; don't clobber their code.
                if !self.exit_called.load(Ordering::Relaxed)
                    && vm.unhandled_error_counter.get() == 0
                {
                    vm.exit_handler.exit_code.set(1);
                }
                self.flush_logs(vm);
                entry_settled(vm);
                return;
            }
        };

        // Fire (and clear) the entryEvaluated hook on EVERY post-evaluation path
        // so buffered postMessageToThread deliveries drain and the sender's
        // Atomics.waitAsync settles.
        entry_settled(vm);
        crate::compiled_program::did_start_thread();
        // The hook runs JS, which can request termination. If it did, stop before the start sequence's GC.
        if self.has_requested_terminate() {
            self.flush_logs(vm);
            return;
        }

        // The entry's evaluation outcome is checked once now and then after every
        // loop turn: a rejection (immediate, or a top-level await rejecting
        // later) is the entry's uncaught error at that moment — the worker stops
        // unless a handler took it — and is reported exactly once. The loader
        // marks this promise handled, so nothing else would report it.
        let mut entry_rejection_seen = false;
        let mut observe_entry = |vm: &VirtualMachine| -> EntryOutcome {
            if entry_rejection_seen || promise.status() != jsc::js_promise::Status::Rejected {
                return EntryOutcome::Continue;
            }
            entry_rejection_seen = true;
            let handled =
                vm.entry_point_uncaught_exception(vm.global(), promise.result(vm.jsc_vm()));
            if handled && !self.has_requested_terminate() {
                EntryOutcome::Continue
            } else {
                EntryOutcome::Stop
            }
        };
        if let EntryOutcome::Stop = observe_entry(vm) {
            // exit_code is already set (1, or the handler's process.exit() code). Setting it again
            // here would clobber a process.on('exit') change to process.exitCode.
            return;
        }
        // A still-pending entry promise is an unsettled top-level await: as in
        // Node the worker counts as started once its module graph is executing,
        // and the await continues in the normal event loop below — messages,
        // timers and I/O keep flowing meanwhile. Rooted for the loop's duration.
        let entry_promise = crate::Strong::create(promise.to_js(), vm.global());

        log!("[{}] event loop start", self.execution_context_id);
        // Messages and requests queued while the entry loaded are delivered. The loop below sees a stop.
        let _ = self.mailbox.global_scope_started(vm);

        // don't run the GC if we don't actually need to
        if vm.standalone_module_graph.is_none()
            && (vm.is_event_loop_alive() || vm.event_loop().tick_concurrent_with_count() > 0)
        {
            vm.global().vm().release_weak_refs();
            let _ = vm.global().vm().run_gc(false);
        }

        // Always do a first tick so that what `global_scope_started` queued runs without delay.
        vm.tick();
        let mut stopped_by_entry = matches!(observe_entry(vm), EntryOutcome::Stop);

        if !stopped_by_entry && vm.is_event_loop_alive() {
            self.notify_watcher(Notice::Settled);
        }
        while !stopped_by_entry && vm.is_event_loop_alive() {
            vm.tick();
            if self.has_requested_terminate() {
                break;
            }
            if let EntryOutcome::Stop = observe_entry(vm) {
                stopped_by_entry = true;
                break;
            }
            vm.auto_tick_active();
            if self.has_requested_terminate() {
                break;
            }
            if let EntryOutcome::Stop = observe_entry(vm) {
                stopped_by_entry = true;
            }
        }

        log!(
            "[{}] before exit {}",
            self.execution_context_id,
            if self.has_requested_terminate() {
                "(terminated)"
            } else if stopped_by_entry {
                "(entry rejected)"
            } else {
                "(event loop dead)"
            }
        );

        if !self.has_requested_terminate() && !stopped_by_entry {
            // Only emit 'beforeExit' on a natural drain, not on terminate().
            // TODO: is this able to allow the event loop to continue?
            vm.on_before_exit();
            // Drained with the entry still pending: an unsettled top-level await,
            // Node's exit 13 (unless the user chose a nonzero exit code).
            if promise.status() == jsc::js_promise::Status::Pending
                && vm.exit_handler.exit_code.get() == 0
            {
                vm.exit_handler.exit_code.set(13);
            }
        }
        drop(entry_promise);
    }

    /// Phase 3: unpublish the VM's handle (a racing `request_termination` now finds
    /// none). [`VirtualMachine::run_worker`] does the rest.
    fn shutdown(&self) {
        jsc::mark_binding();
        self.is_shutting_down.store(true, Ordering::Release);
        self.notify_watcher(Notice::Ending);
        bun_analytics::features::workers_terminated.fetch_add(1, Ordering::Relaxed);
        log!("[{}] shutdown", self.execution_context_id);
        drop(self.vm_handle.lock().take());
    }

    /// worker.terminate() from the parent, and the worker did not also exit on
    /// its own (process.exit / uncaught error) — Node's "stopped" case: no exit
    /// handlers run and the exit code was not the worker's choice.
    pub fn stopped_by_parent(&self) -> bool {
        self.terminated_by_parent.load(Ordering::Relaxed)
            && !self.exit_called.load(Ordering::Relaxed)
    }

    /// process.exit() inside the worker. Worker-thread only.
    pub fn exit(&self) {
        self.exit_called.store(true, Ordering::Relaxed);
        let _ = self.set_requested_terminate();
        // Stop subsequent JS at the next safepoint. `shutdown()` has taken the handle before
        // `vm.on_exit()`, so process.exit() from an exit handler does not re-arm the trap.
        if let Some(handle) = &*self.vm_handle.lock() {
            // From an immediate this runs before the turn's poll; the wake is what ends it.
            handle.request_termination();
        }
    }

    // =========================================================================
    // Helpers (worker thread)
    // =========================================================================

    /// Dispatches `error` at the global scope and returns the report for the parent.
    /// Leaves no exception pending. Both callers see a stop by themselves.
    fn dispatch_error(
        &self,
        global: &JSGlobalObject,
        message: BunString,
        error: JSValue,
    ) -> ErrorReport {
        JsScope::of(global, |cx| {
            let error = JsLocal::new(&cx.heap, error);
            ErrorReport::uncaught(cx, self.options.kind, message, error).0
        })
    }

    /// Report the VM log (entry resolution / load errors) to the parent as the
    /// worker's 'error' event. Nothing is reported once the worker is being
    /// stopped: the parent asked for exactly that, and building the error
    /// object would run into the pending termination.
    fn flush_logs(&self, vm: &VirtualMachine) {
        jsc::mark_binding();
        if vm.log.msgs.is_empty() || !vm.script_allowed() {
            return;
        }
        let global = vm.global();
        let result: jsc::JsResult<(JSValue, BunString)> = (|| {
            let err = vm.log.to_js(global, format_args!("Error in worker"))?;
            let str = err.to_bun_string(global)?.thread_isolated_copy();
            Ok((err, str))
        })();
        let (err, str) = match result {
            Ok(pair) => pair,
            Err(JsError::OutOfMemory) => bun_core::out_of_memory(),
            Err(err) => {
                // The worker's start sequence is its outermost frame: building the error from the
                // log threw, and that is reported here instead (a termination just stands down).
                let _ = crate::task::report_error_or_terminate(global, err);
                return;
            }
        };
        self.mailbox.report(self.dispatch_error(global, str, err));
    }
}

/// `spin()` sees a stop by itself.
fn entry_settled(vm: &VirtualMachine) {
    let _ = JsScope::of(vm.global(), GlobalScope::entry_settled);
}

/// `None` if the worker was terminated meanwhile.
fn format_and_dispatch_error(
    worker: &WebWorker,
    global_object: &JSGlobalObject,
    mut error_instance: JSValue,
) -> Option<ErrorReport> {
    let mut array: Vec<u8> = Vec::new();

    let format_result = jsc::console_object::format2(
        jsc::console_object::MessageLevel::Debug,
        global_object,
        &[error_instance],
        &mut array,
        jsc::console_object::FormatOptions {
            enable_colors: false,
            add_newline: false,
            flush: false,
            max_depth: 32,
            ..Default::default()
        },
    );
    if let Err(err) = format_result {
        error_instance = global_object.take_error(err);
    }
    // Formatting ran script; if this worker was terminated meanwhile there is no error to dispatch.
    if error_instance.is_termination_exception() {
        return None;
    }
    jsc::mark_binding();
    Some(worker.dispatch_error(global_object, BunString::clone_utf8(&array), error_instance))
}

fn on_unhandled_rejection(
    vm: &VirtualMachine,
    _: &JSGlobalObject,
    error_instance_or_exception: JSValue,
) {
    // Prevent recursion
    vm.on_unhandled_rejection
        .set(VirtualMachine::on_quiet_unhandled_rejection_handler);

    // The stop was already requested (terminate(), or the worker's own exit):
    // whatever rejects or throws from here on is a consequence of stopping —
    // a cancelled lookup, an aborted request — and is not the worker's error
    // to report. Node: terminate() wins; no 'error' event.
    if !vm.script_allowed() {
        return;
    }

    vm.exit_handler.exit_code.set(1);

    // The realm that raised the error may be a node:vm context.
    let global_object = vm.global();

    let mut error_instance = (vm.unreported_entry_point_error(error_instance_or_exception))
        .or_else(|| error_instance_or_exception.to_error())
        .unwrap_or(error_instance_or_exception);

    // A parse failure rejects with a BuildMessage, which doesn't survive structured
    // clone. Node reports a SyntaxError; build a real one from the formatted parse
    // error so the subtype reaches the parent intact.
    if let Some(syntax_error) = error_instance
        .as_class_ref::<crate::BuildMessage>()
        .map(|bm| EncodedSlice::utf8(&bm.msg.data.text).to_syntax_error_instance(global_object))
    {
        error_instance = syntax_error;
    }

    let worker = vm.worker_ref().expect("Assertion failure: no worker");

    let is_posted = JsScope::of(global_object, |cx| {
        GlobalScope::report_like_node(cx, JsLocal::new(&cx.heap, error_instance))
    });
    let report = match is_posted {
        Ok(true) => ErrorReport::Posted,
        Ok(false) => match format_and_dispatch_error(worker, global_object, error_instance) {
            Some(report) => report,
            None => return,
        },
        // A getter of the error has ended the worker.
        Err(stopped) => {
            let _ = stopped.throw(global_object);
            return;
        }
    };
    // node reports it after the 'exit' handlers: the parent may end the process or this worker when it gets the error.
    let after_exit = if matches!(worker.options.kind, WorkerKind::Node) {
        Some(report)
    } else {
        worker.mailbox.report(report);
        None
    };
    // node runs the worker's process 'exit' handlers on an uncaught exception (code 1;
    // they may change process.exitCode). Run them before arming termination — a pending
    // termination exception makes dispatchExitInternal skip 'exit' (as terminate() should),
    // and its processIsExiting guard stops shutdown() from running them twice.
    virtual_machine::ExitHandler::dispatch_on_exit(vm);
    if let Some(report) = after_exit
        && !worker.stopped_by_parent()
    {
        worker.mailbox.report(report);
    }
    let _ = worker.set_requested_terminate();
    // Request the stop as `exit()` does, and unwind to `run()`.
    vm.handle_ref().request_termination();
}

/// What a program compiled ahead of time asks where a Worker is created, ahead of the Worker's own resolve, which reports what is wrong
/// with the name. What the resolver says to this question is nobody's: it goes into a log that ends with the question.
fn resolve_entry_point_specifier_quietly<'s>(
    parent: &VirtualMachine,
    str: &'s [u8],
    dot_slash: &'s OnceCell<Vec<u8>>,
) -> Option<&'s [u8]> {
    let _unread_log = parent.log.set_for_scope(bun_ast::Log::default());
    resolve_entry_point_specifier(parent, str, dot_slash).ok()
}

/// Why [`resolve_entry_point_specifier`] has no path.
enum Unresolved {
    Because(&'static str),
    /// The transpiler's log has the resolver's error.
    Logged,
}

/// The `NODE_OPTIONS` of a `.env` file apply to child processes only. Arguments that the program prepended or appended are kept.
fn strip_dotenv_node_options(text: Vec<u8>) -> Option<Vec<u8>> {
    let dotenv_options = bun_dotenv::env_loader::DOTENV_NODE_OPTIONS.get();
    let Some(dotenv_options) = dotenv_options.filter(|it| !it.is_empty()) else {
        return Some(text);
    };
    // As `process.env` decodes it.
    let dotenv_options = BunString::clone_utf8(dotenv_options).to_owned_slice();
    if !bun_core::strings::contains(&text, &dotenv_options) {
        return Some(text);
    }
    let after = (text.strip_prefix(&dotenv_options[..])).and_then(|it| it.strip_prefix(b" "));
    let own = after.or_else(|| text.strip_suffix(&dotenv_options[..])?.strip_suffix(b" "))?;
    if own.trim_ascii().is_empty() || bun_core::strings::contains(own, &dotenv_options) {
        return None;
    }
    // What no Worker takes was added for other programs too.
    let refusal = (runtime_hooks().check_node_worker_options)(Some(own), &[]);
    refusal.is_none().then(|| own.to_vec())
}

/// The module of this executable that a Worker or `fork()` starts with `specifier`.
pub fn find_module_in_executable(vm: &VirtualMachine, specifier: &[u8]) -> Option<&'static [u8]> {
    // A program compiled ahead of time whose build ran below the embedded root: a relative specifier names what lay in
    // that folder, as under `bun run`, before it names what the root holds.
    let module = match vm.transpiler.get_if_made() {
        Some(transpiler) => {
            (transpiler.resolver).resolve_embedded_entry_point_from_working_directory(specifier)
        }
        None => (vm.standalone_module_graph).and_then(|graph| {
            bun_resolver::resolver::entry_point_from_working_directory(graph, specifier)
        }),
    };
    if let Some(module) = module
        && let Some(entry) = crate::compiled_program::find_entry_point_by_module_path(module)
    {
        return Some(crate::compiled_program::module_key(entry));
    }
    // In a `bun build --compile` executable, a relative specifier names an embedded entry point (relative to the
    // embedded root) before it names a file on disk, and an absolute one may be an embedded path in either syntax
    // (`new URL("./w.ts", import.meta.url)`).
    if let Some(graph) = vm.standalone_module_graph
        && let Some(name) = graph.resolve(graph.base_public_path_with_default_suffix(), specifier)
    {
        return Some(name);
    }
    // The file of the first entry point has the name of the executable, and its module the name of its source.
    let module = (vm.transpiler.get().resolver).resolve_embedded_entry_point(specifier)?;
    let entry = crate::compiled_program::find_entry_point_by_module_path(module)?;
    Some(crate::compiled_program::module_key(entry))
}

/// Resolve a worker entry-point specifier to a path the module loader can
/// consume. The returned slice is BORROWED — it aliases `str`, `dot_slash`, the
/// standalone module graph, or the resolver's arena; the caller must NOT
/// free it.
fn resolve_entry_point_specifier<'s>(
    parent: &VirtualMachine,
    str: &'s [u8],
    dot_slash: &'s OnceCell<Vec<u8>>,
) -> Result<&'s [u8], Unresolved> {
    // A `data:` URL is the module itself (the loader decodes it); it never names
    // a path, so it must not go through path resolution (long ones would fail
    // with ENAMETOOLONG there).
    if str.starts_with(b"data:") {
        // A URL that the program writes out is an entry point of a program compiled ahead of time.
        let entry = crate::compiled_program::find_entry_point_by_source_path(str);
        return Ok(match entry.filter(|entry| entry.source_path == str) {
            Some(entry) => crate::compiled_program::module_key(entry),
            None => str,
        });
    }

    // The disk does not have it. The Worker mounts what `--vfs-load` names before it imports the file.
    if bun_resolve_builtins::Gate::Vfs.is_open()
        && bun_paths::ancestors(str).any(crate::resolver_jsc::is_vfs_root)
    {
        return Ok(str);
    }

    if let Some(module) = find_module_in_executable(parent, str) {
        return Ok(module);
    }
    let resolver = &parent.transpiler.get().resolver;

    // The disk does not answer to `a\b` for what the executable holds as `a/b`. A compiled program does as `bun run`.
    if let Some(graph) = parent.standalone_module_graph
        && let std::borrow::Cow::Owned(converted) = bun_paths::from_portable(str)
    {
        let file = graph.resolve(graph.base_public_path_with_default_suffix(), &converted);
        if graph.compiled_program().is_none()
            && let Some(file) = file
        {
            return Ok(file);
        }
        if file.is_some()
            || resolver.resolve_embedded_entry_point(&converted).is_some()
            || (resolver.resolve_embedded_entry_point_from_working_directory(&converted)).is_some()
        {
            return Err(Unresolved::Because(
                "A backslash does not separate names on this platform",
            ));
        }
    }

    // Spec `bun.webcore.ObjectURLRegistry.isBlobURL(str)` — prefix `"blob:"`
    // AND `len >= specifier_len` (`"blob:".len + UUID.stringLength = 41`).
    // A short `"blob:foo"` must fall through to the resolver below, not enter
    // this arm and report "Blob URL is missing".
    const BLOB_SPECIFIER_LEN: usize = b"blob:".len() + crate::uuid::UUID::STRING_LENGTH;
    if str.len() >= BLOB_SPECIFIER_LEN && str.starts_with(b"blob:") {
        let hooks = runtime_hooks();
        if (hooks.has_blob_url)(&str[b"blob:".len()..]) {
            // A text that the program writes out is an entry point of a program compiled ahead of time.
            let entry = crate::compiled_program::program_of_executable().and_then(|program| {
                let name = (hooks.name_text_of_blob_url)(&str[b"blob:".len()..], parent)?;
                program.entry_point_by_source_path(&name)
            });
            return Ok(match entry {
                Some(entry) => crate::compiled_program::module_key(entry),
                None => str,
            });
        } else {
            return Err(Unresolved::Because("Blob URL is missing"));
        }
    }

    if parent.standalone_module_graph.is_some()
        && !bun_core::env_var::is_trusted()
        && !bun_paths::is_absolute(str)
    {
        return Err(Unresolved::Because(
            "An executable with setuid, setgid or file capabilities, or with BUN_UNTRUSTED_CALLER set, does not load code from the working directory",
        ));
    }

    let log = parent.log;
    let said_before = (log.msgs.len(), log.errors.get());
    let resolved = (parent.transpiler).with_mut(|it| it.resolve_entry_point(str, dot_slash));
    let resolved_entry_point = match resolved {
        Ok(resolved) => resolved,
        Err(error) => {
            let below_root = (parent.standalone_module_graph)
                .filter(|_| crate::compiled_program::program_of_executable().is_some())
                .and_then(|graph| str.strip_prefix(graph.base_public_path_with_default_suffix()));
            if let Some(below_root) = below_root {
                log.msgs.truncate(said_before.0);
                log.errors.set(said_before.1);
                log.add_error_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "{}. It isn't in this executable, which only runs code that was compiled into it. If it is a file of your project, pass ./{} to bun compile as another entry point.",
                        bun_bundler::transpiler::EntryPointFailure {
                            err: error,
                            entry_point: str,
                        },
                        bstr::BStr::new(below_root),
                    ),
                );
            }
            return Err(Unresolved::Logged);
        }
    };

    if let Some(entry) = resolved_entry_point
        .path_const()
        .and_then(|path| crate::compiled_program::find_entry_point_by_source_path(path.text))
    {
        return Ok(crate::compiled_program::module_key(entry));
    }

    Ok(resolved_entry_point
        .path_const()
        .expect("resolve_entry_point rejects disabled results")
        .text)
}
