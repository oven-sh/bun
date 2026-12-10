//! The thread that runs a Worker's global scope.
//!
//! One `WebWorker` per worker thread. It is atomically refcounted and does not
//! belong to either side alone:
//!
//!   - the C++ `WorkerMessagingProxy` (the parent<->worker relationship object,
//!     see WorkerMessagingProxy.h) holds one ref from `create()` until it has
//!     joined the thread (`releaseWorkerThread()`), and
//!   - the running thread holds one for the whole of `thread_main`.
//!
//! `proxy` points back at the messaging proxy, which the thread also holds a
//! ref on, so it is valid for the thread's whole life. Everything the thread
//! wants to tell the parent goes through it by context id; nothing here ever
//! touches the parent's `Worker` object or a thread-affine ref.
//!
//! Thread lifecycle (`thread_main` → `run`):
//!   1. `start_vm()`  — env snapshot, `VirtualMachine`, publish its handle (`vm_handle`).
//!   2. `spin()`      — 'online', load the entry point, `workerGlobalScopeStarted`, run the
//!                      event loop until it drains or termination is requested,
//!                      `beforeExit` on a natural drain.
//!   3. `shutdown()`  — 'exit' handlers, stop phase, join own children, JSC VM
//!                      teardown, free per-thread state; `thread_main` then posts `workerGlobalScopeDestroyed`.
//!   Then the thread drops its self-ref and returns; the parent joins it.
//!
//! Children: every worker created on a thread is registered on that thread's
//! `VirtualMachine.child_workers` (parent thread only). When a thread exits —
//! the main thread in `global_exit`, a worker in `shutdown()` — its stop phase
//! has already asked each child to terminate; it then joins each child and
//! performs the parent-side release itself (`parentContextWillDestroy`). This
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

use crate::JsCell;
use bun_watcher::dependencies::{Notice, notify};
use core::cell::{Cell, OnceCell};
use core::ffi::c_void;
use core::marker::PhantomData;
use core::mem::ManuallyDrop;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use bun_core::{EncodedSlice, String as BunString, Timespec, TimespecMockMode, WTFStringImpl};
use bun_event_loop::EventLoopTimer::{EventLoopTimer, Tag as TimerTag};
use bun_io::KeepAlive;
use bun_options_types::schema::api::TransformOptions;
use bun_resolver::StandaloneModuleGraph as _;

use crate::bun_cpu_profiler::CPUProfilerConfig;
use crate::bun_heap_profiler::HeapProfilerConfig;
use crate::virtual_machine::{self, VirtualMachine, WorkerLimits, runtime_hooks};
use crate::{self as jsc, EncodedSliceJsc as _, JSGlobalObject, JSValue, JsError, LogJsc};

bun_core::define_scoped_log!(log, Worker, hidden);

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub struct WebWorker {
    // ---- Immutable after `create()` (any thread) ----------------------------
    /// The C++ `WorkerMessagingProxy`; the thread holds a ref on it, so it is
    /// valid for as long as this thread runs. Opaque here.
    messaging_proxy: *mut c_void,
    /// The `VirtualMachine` of the thread that created this worker.
    /// **Parent thread only** (`child_workers`, `parent_poll_ref`); the worker
    /// thread never dereferences it — what it needs was copied below.
    parent: *const VirtualMachine,
    /// The parent's `--hot` / `--watch` mode, inherited by the worker VM.
    hot_reload: crate::virtual_machine::HotReload,
    /// Whether the worker VM arms `bun_jsc::vm_handle`'s test gate (debug
    /// builds, `BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE`, first-level workers only:
    /// a nested worker parked on a post to its worker parent would keep that
    /// parent from ever reaching its own wait).
    arm_test_gate: bool,
    execution_context_id: u32,
    mini: bool,
    eval_mode: bool,
    /// Created by `node:worker_threads`' `Worker` (as opposed to the Web `Worker`
    /// constructor): loads `node:worker_threads` before preloads and the entry point.
    is_node_worker: bool,
    cpu_profiler: Option<CPUProfilerConfig>,
    heap_profiler: Option<HeapProfilerConfig>,
    node_timing: Option<virtual_machine::NodeWorkerTiming>,
    /// Borrowed from the proxy's `WorkerOptions` (alive as long as the proxy).
    argv_ptr: *const WTFStringImpl,
    argv_len: usize,
    /// Of this Worker's proxy or of an ancestor's: its thread holds that one, and joins this thread before it ends.
    exec_argv: Option<*const [WTFStringImpl]>,
    /// The `NODE_OPTIONS` that hold here in place of the process's.
    node_options: Option<Box<[u8]>>,
    pub(crate) limits: WorkerLimits,
    unresolved_specifier: Box<[u8]>,
    /// The specifier is a `data:` or `blob:` URL, or a file on disk, that the build has not seen: the Worker runs it and nothing of the compiled program.
    runs_apart_from_compiled_program: bool,
    preloads: Vec<Box<[u8]>>,
    name: bun_core::ZBox,

    // ---- Cross-thread ----------------------------------------------------------
    ref_count: bun_ptr::ThreadSafeRefCount<WebWorker>,
    /// Set by the parent (`requestTermination`), by an exiting ancestor, or by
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
    vm_handle: bun_threading::Guarded<Option<crate::VmHandle>>,

    // ---- Parent-thread only ---------------------------------------------------
    /// Keep-alive on the parent's event loop: taken in `create()`, toggled by
    /// `.ref()`/`.unref()`, released when the parent releases the thread.
    parent_poll_ref: KeepAlive,
    /// Taken by the parent to join the OS thread.
    join_handle: JsCell<Option<JoinHandle<()>>>,
    /// What the thread is handed, until one has started.
    thread_start: JsCell<Option<Box<ThreadStart>>>,
    /// On the parent's loop while the worker waits for room.
    pub room_timer: EventLoopTimer,
    /// How many times `room_timer` has found the thread of a sibling returning and no room yet.
    room_timer_rounds: Cell<u8>,

    // ---- Worker-thread only -----------------------------------------------------
    // Mutated only on the worker thread, but through `&self` because other
    // threads hold `&WebWorker` concurrently; hence the cells.
    /// The worker's `VirtualMachine`; null before `start_vm()` and after
    /// `shutdown()`.
    vm: Cell<*mut VirtualMachine>,
    status: Cell<Status>,
    /// `process.exit(code)` ran; later error paths must not overwrite its code.
    exit_called: AtomicBool,
    /// The parent asked this thread to stop (`worker.terminate()` or an exiting
    /// parent) while its VM was live — as opposed to the thread stopping itself,
    /// or being stopped before it started. Written under the `vm_handle` lock.
    terminated_by_parent: AtomicBool,
    /// Also once the worker is ending on its own.
    parent_requested_stop: AtomicBool,
}

/// Copied from the parent VM on its thread at `new Worker()`; consumed by
/// `run()` on the worker thread.
struct WorkerVmInit {
    transform_options: TransformOptions,
    cli_args: Arc<TransformOptions>,
    env_loader: bun_dotenv::Loader,
    proxy_env_slots: jsc::rare_data::ProxyEnvSlots,
}

/// What the worker thread is handed: its refcounted `WebWorker` (a ref of the
/// thread's own), the parent's snapshot, and a ticket on the parent VM.
struct ThreadStart {
    worker: bun_ptr::RefPtr<WebWorker>,
    init: WorkerVmInit,
    _parent_ticket: crate::Ticket,
}

/// Raw, so that `start` outlives a `spawn` that fails, which drops its closure.
struct OwnedByThread {
    start: *mut ThreadStart,
    table_pages: ReservedPages,
}
// SAFETY: whoever holds it last takes the box. Of what is in the box,
// `WebWorker` is shared across threads by design (atomics,
// `Guarded`, thread-confined cells — see the struct doc) and holds no
// parent-VM state; `init` is an owned copy — byte buffers, scalars and
// `Arc<RefCountedEnvValue>`s, no JSC or atom strings; the parent VM
// itself is kept by `_parent_ticket`; `table_pages` is unused address
// space that only the new thread touches.
unsafe impl Send for OwnedByThread {}

/// The address space for the tables of a thread that has not started. Null if it needs none.
struct ReservedPages(*mut c_void);

impl ReservedPages {
    fn try_new(threads_are_ending: bool) -> Option<Self> {
        let mut pages = core::ptr::null_mut();
        Bun__AOT__tryReservePagesForNewThread(&mut pages, threads_are_ending).then(|| Self(pages))
    }

    fn adopt(self) -> PagesOfThread {
        Bun__AOT__adoptPagesForNewThread(ManuallyDrop::new(self).0);
        PagesOfThread(PhantomData)
    }
}

impl Drop for ReservedPages {
    fn drop(&mut self) {
        Bun__AOT__releasePagesForNewThread(self.0);
    }
}

/// What the current thread has not used of the pages that it adopted.
#[must_use]
struct PagesOfThread(PhantomData<*const ()>);

impl Drop for PagesOfThread {
    fn drop(&mut self) {
        Bun__AOT__releaseUnusedPagesOfThread();
        Bun__AOT__didStartThread();
    }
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

#[repr(u8)]
#[derive(Copy, Clone, Eq, PartialEq, strum::IntoStaticStr)]
pub enum Status {
    /// Thread not yet started / startVM in progress.
    Start,
    /// `spin()` has begun; entry point is loading.
    Starting,
    /// `workerGlobalScopeStarted` has fired; event loop is running.
    Running,
    /// `shutdown()` has begun; no further JS will run.
    Terminated,
}

// `JSGlobalObject` is an opaque FFI handle (ZST); it crosses FFI as `&`/`*const`
// even when C++ mutates through it. `proxy` is the opaque C++ `WorkerMessagingProxy*`
// round-tripped from `create()`; it is only ever handed back to C++.
unsafe extern "C" {
    safe fn WebWorker__workerThreadStarted(proxy: *mut c_void);
    safe fn WebWorker__workerGlobalScopeStarted(proxy: *mut c_void, global: &JSGlobalObject);
    safe fn WebWorker__workerGlobalScopeDestroyed(
        proxy: *mut c_void,
        exit_code: i32,
        stopped_by_parent: bool,
    );
    safe fn WebWorker__parentContextWillDestroy(proxy: *mut c_void);
    safe fn WebWorker__entrySettled(global: &JSGlobalObject);
    /// Loads `node:worker_threads` in this VM (it rebinds process stdio and
    /// registers parentPort). May leave an exception pending.
    safe fn Bun__Worker__loadNodeWorkerThreadsModule(global: &JSGlobalObject);
    safe fn WebWorker__dispatchError(
        global: &JSGlobalObject,
        proxy: *mut c_void,
        message: BunString,
        err: JSValue,
    );
    safe fn WebWorker__reportErrorLikeNode(global: &JSGlobalObject, error: JSValue) -> bool;
    safe fn WebWorker__postOutOfMemoryError(proxy: *mut c_void);
    safe fn WebWorker__postHeapSizeLimitError(proxy: *mut c_void);
    safe fn WebWorker__fetchesItsScript(proxy: *mut c_void) -> bool;
    safe fn WebWorker__stackSizeInMegabytes(proxy: *mut c_void) -> f64;
    safe fn Bun__exposeGCToWorker(global: &JSGlobalObject);
    safe fn WebWorker__postFailedToStartError(proxy: *mut c_void);
    safe fn WebWorker__postInitFailedError(proxy: *mut c_void, reason: BunString);
    /// The address space a compiled program's thread needs for its tables, taken
    /// by the thread that starts it. False: there is none. `*pages` may be null.
    safe fn Bun__AOT__tryReservePagesForNewThread(
        pages: &mut *mut c_void,
        threads_are_ending: bool,
    ) -> bool;
    safe fn Bun__AOT__releasePagesForNewThread(pages: *mut c_void);
    safe fn Bun__AOT__adoptPagesForNewThread(pages: *mut c_void);
    safe fn Bun__AOT__releaseUnusedPagesOfThread();
    safe fn Bun__AOT__didStartThread();
    // Raw FFI (no RAII guard) so `run` can take the API lock and abandon
    // it with the VM — see the note there.
    safe fn JSC__VM__getAPILock(vm: &jsc::VM);
}

/// Node's `stop_sub_worker_contexts()`: the calling thread is exiting and its
/// stop phase has already asked every child to terminate. Join each one and do
/// the parent-side release the child's `workerGlobalScopeDestroyed` task would
/// have done (that task can no longer run: this context refuses new tasks).
/// Children created by a child are handled by that child's own `shutdown()`
/// before it can be joined, so this is transitively complete.
/// `children` is what was left in the VM's `child_workers`: each release re-enters and reads that field.
pub(crate) fn join_child_workers(children: Vec<*mut WebWorker>) {
    for child in children {
        // SAFETY: registered children are live until the parent releases them
        // (the proxy's ref); this is that release.
        let messaging_proxy = unsafe { (*child).messaging_proxy };
        WebWorker__parentContextWillDestroy(messaging_proxy);
    }
}

pub(crate) fn stop_and_join_child_workers(children: Vec<*mut WebWorker>) {
    for &child in &children {
        // SAFETY: as in `join_child_workers`.
        WebWorker::request_termination(unsafe { &*child });
    }
    join_child_workers(children);
}

/// The heap of the thread that `vm` runs on is full, and the RangeError has found
/// no place where compiled code can be handed it. A worker ends alone, as by an
/// uncaught error: 'error' on the parent, exit code 1. The main thread goes on.
/// Called inside an allocation: nothing here touches the JS heap or runs script.
#[unsafe(no_mangle)]
extern "C" fn WebWorker__endForExhaustedHeap(vm: &VirtualMachine) {
    end_with_error(vm, WebWorker__postOutOfMemoryError);
}

/// `resourceLimits` or `--max-old-space-size`.
#[unsafe(no_mangle)]
extern "C" fn WebWorker__endForHeapSizeLimit(vm: &VirtualMachine) {
    end_with_error(vm, WebWorker__postHeapSizeLimitError);
}

fn end_with_error(vm: &VirtualMachine, post_error: extern "C" fn(*mut c_void)) {
    let Some(worker) = vm.worker_ref() else {
        return;
    };
    if worker.has_requested_terminate() {
        return;
    }
    vm.exit_handler.exit_code.set(1);
    post_error(worker.messaging_proxy);
    worker.exit();
}

/// From the bootstrap of a node:worker_threads Worker, ahead of the load of its entry point.
///
/// # Safety
/// `preloads_ptr` points at `preloads_len` strings.
#[unsafe(no_mangle)]
unsafe extern "C" fn WebWorker__configureNodeEntryPoint(
    vm: &VirtualMachine,
    is_builtin: bool,
    preloads_ptr: *const BunString,
    preloads_len: usize,
) {
    if is_builtin {
        vm.main_entry_point
            .set(virtual_machine::MainEntryPoint::NodeWorker);
    }
    // SAFETY: fn contract.
    let preloads = unsafe { bun_core::ffi::slice(preloads_ptr, preloads_len) };
    vm.preload.with_mut(|list| {
        list.extend(
            preloads
                .iter()
                .map(|preload| preload.to_owned_slice().into_boxed_slice()),
        );
    });
}

#[unsafe(no_mangle)]
extern "C" fn WebWorker__parentRequestedStop(vm: &VirtualMachine) -> bool {
    (vm.worker_ref()).is_some_and(|worker| worker.parent_requested_stop.load(Ordering::Relaxed))
}

/// The messaging proxy of the worker running on `vm`'s thread, or null on the
/// main thread. Used by the worker-side script bindings (parentPort.postMessage,
/// workerData, ...).
#[unsafe(no_mangle)]
extern "C" fn WebWorker__getMessagingProxy(vm: &VirtualMachine) -> *mut c_void {
    vm.worker_ref()
        .map(|w| w.messaging_proxy)
        .unwrap_or(core::ptr::null_mut())
}

/// `fd` is being closed or has another owner now, so `trackUnmanagedFds` leaves it alone at the end of the thread.
pub fn forget_unmanaged_fd(vm: &VirtualMachine, fd: i32) {
    unsafe extern "C" {
        fn WebWorker__forgetUnmanagedFd(proxy: *mut c_void, fd: i32);
    }
    if let Some(worker) = vm.worker_ref() {
        // SAFETY: the proxy outlives the thread of its worker, which is this one.
        unsafe { WebWorker__forgetUnmanagedFd(worker.messaging_proxy, fd) };
    }
}

#[unsafe(no_mangle)]
extern "C" fn WebWorker__forEachChildMessagingProxy(
    vm: &VirtualMachine,
    context: *mut c_void,
    callback: extern "C" fn(*mut c_void, *mut c_void),
) {
    for &child in vm.child_workers.get().iter() {
        // SAFETY: registered children are live until this thread releases them, which `callback` does not do.
        callback(context, unsafe { (*child).messaging_proxy });
    }
}

#[unsafe(no_mangle)]
extern "C" fn WebWorker__eventLoopUtilization(
    worker: &WebWorker,
    idle: &mut f64,
    active: &mut f64,
) -> bool {
    let timing = worker.node_timing.as_ref();
    let Some(times) =
        timing.and_then(|timing| timing.utilization.idle_and_active(timing.origin_timer))
    else {
        return false;
    };
    (*idle, *active) = times;
    true
}

impl Drop for WebWorker {
    fn drop(&mut self) {
        log!("[{}] destroy", self.execution_context_id);
        debug_assert!(
            self.join_handle.with_mut(|h| h.is_none()),
            "worker thread was never joined"
        );
        debug_assert!(self.thread_start.get().is_none());
    }
}

impl WebWorker {
    pub(crate) fn has_requested_terminate(&self) -> bool {
        self.requested_terminate.load(Ordering::Acquire)
    }

    /// Worker thread only.
    #[inline]
    fn vm_ptr(&self) -> *mut VirtualMachine {
        self.vm.get()
    }

    /// Whether this worker was started in eval mode (entry source is a
    /// string, not a file).
    #[inline]
    pub fn eval_mode(&self) -> bool {
        self.eval_mode
    }

    /// Borrowed from the C++ `WorkerOptions` (kept alive by the owning
    /// `WebCore::Worker`).
    #[inline]
    pub fn argv(&self) -> &[WTFStringImpl] {
        // SAFETY: `argv_ptr[..argv_len]` is borrowed from C++ WorkerOptions
        // (BACKREF — kept alive by the owning Worker for `self`'s lifetime).
        // `(null, 0)` is tolerated by `ffi::slice`.
        unsafe { bun_core::ffi::slice(self.argv_ptr, self.argv_len) }
    }

    /// The `execArgv` of the nearest Worker, from this one up, that was given one. `None` for the process's.
    #[inline]
    pub fn exec_argv(&self) -> Option<&[WTFStringImpl]> {
        // SAFETY: see the field.
        self.exec_argv.map(|words| unsafe { &*words })
    }

    pub fn node_options(&self) -> Option<&[u8]> {
        self.node_options.as_deref()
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

    /// Allocate the thread object (one ref, owned by the calling proxy), take a
    /// keep-alive on the parent event loop, register as a child of the parent VM,
    /// and spawn the thread, now or once a sibling has ended (see "Room" above).
    /// On any failure returns null with `error_message` set and nothing to clean up.
    #[unsafe(export_name = "WebWorker__create")]
    pub(crate) unsafe extern "C" fn create(
        proxy: *mut c_void,
        parent: &VirtualMachine,
        name_str: &BunString,
        specifier_str: &BunString,
        error_message: &mut BunString,
        error_is_invalid_exec_argv: &mut bool,
        _parent_context_id: u32,
        this_context_id: u32,
        mini: bool,
        default_unref: bool,
        eval_mode: bool,
        is_node_worker: bool,
        argv_ptr: *const WTFStringImpl,
        argv_len: usize,
        inherit_exec_argv: bool,
        exec_argv_ptr: *const WTFStringImpl,
        exec_argv_len: usize,
        node_options: Option<&BunString>,
        use_system_ca_variable: Option<&BunString>,
        preload_modules_ptr: *const BunString,
        preload_modules_len: usize,
    ) -> Option<bun_ptr::RefPtr<WebWorker>> {
        jsc::mark_binding();
        log!("[{}] create", this_context_id);

        let spec_slice = specifier_str.to_utf8();
        let temp_log = parent.log.set_for_scope(bun_ast::Log::default());

        // SAFETY: caller passed valid (ptr,len) (or `(null,0)`); slice borrowed from C++.
        let preload_modules: &[BunString] =
            unsafe { bun_core::ffi::slice(preload_modules_ptr, preload_modules_len) };

        let mut preloads: Vec<Box<[u8]>> = Vec::with_capacity(preload_modules_len);
        for module in preload_modules {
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
            *error_message = match unresolved {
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
            };
            // preloads dropped by RAII.
            return None;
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
            path.is_none_or(|path| {
                crate::compiled_program::find_entry_point_by_source_path(path).is_none()
                    && !bun_options_types::standalone_path::is_bun_standalone_file_path(path)
                    && !crate::compiled_program::is_compiled_module(path)
            })
        };

        // Everything the worker thread needs from this VM is copied here, on
        // its own thread; the worker never dereferences `parent`.
        let mut transform_options = (*parent.transpiler.get().options.transform_options).clone();
        let parent_node_options = parent.worker_ref().and_then(WebWorker::node_options);
        let own_node_options = node_options
            .filter(|_| parent.standalone_module_graph.is_none() && bun_core::env_var::is_trusted())
            .map(BunString::to_owned_slice)
            .filter(|text| {
                let of_process = || {
                    bun_core::getenv_z(bun_core::env_var::NODE_OPTIONS.key()).unwrap_or_default()
                };
                text != parent_node_options.unwrap_or_else(of_process)
            })
            .and_then(without_options_of_default_file)
            .map(Vec::into_boxed_slice);
        if is_node_worker && (own_node_options.is_some() || !inherit_exec_argv) {
            let hooks = runtime_hooks().expect("RuntimeHooks not installed");
            // SAFETY: caller passed valid (ptr,len) borrowed from C++ WorkerOptions.
            let exec_argv = unsafe { bun_core::ffi::slice(exec_argv_ptr, exec_argv_len) };
            // SAFETY: the hook only reads the strings, which the caller keeps alive.
            let refusal = unsafe {
                (hooks.check_node_worker_options)(own_node_options.as_deref(), exec_argv)
            };
            if let Some(message) = refusal {
                *error_message = BunString::clone_utf8(&message);
                *error_is_invalid_exec_argv = true;
                return None;
            }
        }
        let has_own_options = node_options.is_some() || !inherit_exec_argv;
        let node_options = own_node_options.or_else(|| parent_node_options.map(Box::from));
        let (mut cpu_profiler, mut heap_profiler) = (None, None);
        if inherit_exec_argv && is_node_worker {
            // Under the name that the parent was given, one profile would overwrite the other.
            let parent_cpu_profiler = parent.cpu_profiler_config.take();
            cpu_profiler = parent_cpu_profiler.clone().map(|config| CPUProfilerConfig {
                name: Box::default(),
                ..config
            });
            parent.cpu_profiler_config.set(parent_cpu_profiler);
            let parent_heap_profiler = parent.heap_profiler_config.take();
            heap_profiler = (parent_heap_profiler.clone())
                .filter(|config| config.sampling_interval.is_some())
                .map(|config| HeapProfilerConfig {
                    name: Box::default(),
                    ..config
                });
            parent.heap_profiler_config.set(parent_heap_profiler);
        }
        if !inherit_exec_argv {
            let hooks = runtime_hooks().expect("RuntimeHooks not installed");
            // SAFETY: the array is borrowed from the C++ `WorkerOptions`. Each entry is null or a string on which
            // `WorkerOptions` owns a ref.
            let exec_argv = unsafe { bun_core::ffi::slice(exec_argv_ptr.cast(), exec_argv_len) };
            if let Some(flags) = (hooks.parse_worker_exec_argv_flags)(exec_argv) {
                if let Some(arg) = flags.invalid {
                    let mut message = b"Initiated Worker with invalid execArgv flags: ".to_vec();
                    message.extend_from_slice(arg.as_bytes());
                    *error_message = BunString::clone_utf8(&message);
                    *error_is_invalid_exec_argv = true;
                    return None;
                }
                let parent_allows_addons = transform_options.allow_addons.unwrap_or(true);
                transform_options.allow_addons = Some(parent_allows_addons && flags.allow_addons);
                let parent_allows_ffi_cc = transform_options.allow_ffi_cc.unwrap_or(true);
                transform_options.allow_ffi_cc = Some(parent_allows_ffi_cc && flags.allow_ffi_cc);
                // As in Node, an `execArgv` stands in for the parent's flag: one without it turns the switch off.
                transform_options.enable_source_maps = flags.enable_source_maps;
                (cpu_profiler, heap_profiler) = (flags.cpu_profiler, flags.heap_profiler);
            }
        }
        let exec_argv = match inherit_exec_argv {
            true => parent.worker_ref().and_then(WebWorker::exec_argv),
            // SAFETY: caller passed valid (ptr,len) borrowed from C++ WorkerOptions.
            false => Some(unsafe { bun_core::ffi::slice(exec_argv_ptr, exec_argv_len) }),
        };
        let mut limits = (parent.worker_ref()).map_or_else(WorkerLimits::default, |it| it.limits);
        if has_own_options {
            let hooks = runtime_hooks().expect("RuntimeHooks not installed");
            // SAFETY: the hook only reads the strings, which the caller keeps alive.
            limits = unsafe { (hooks.limits_of_worker)(node_options.as_deref(), exec_argv) };
            let is_on_in_env = match use_system_ca_variable {
                Some(value) => bun_core::env_var::string_is_truthy(&value.to_utf8()),
                None => bun_core::env_var::NODE_USE_SYSTEM_CA.get() == Some(true),
            };
            if is_on_in_env || !bun_core::Global::default_ca_store_differs(true) {
                limits.uses_system_ca.get_or_insert(is_on_in_env);
            }
            if limits.freezes_intrinsics
                && !crate::compiled_program::can_load_unused_library_modules()
            {
                *error_message = BunString::static_(
                    "Initiated Worker with invalid execArgv flags: --frozen-intrinsics",
                );
                *error_is_invalid_exec_argv = true;
                return None;
            }
            if limits.refuses_addons {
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
            match parent.env_loader().clone_for_worker() {
                Ok(loader) => loader,
                Err(_) => {
                    *error_message = BunString::static_("Out of memory");
                    return None;
                }
            }
        };
        proxy_env_slots.sync_into(&mut env_loader.map);
        let init = WorkerVmInit {
            transform_options,
            cli_args: Arc::clone(parent.transpiler.get().options.cli_args()),
            env_loader,
            proxy_env_slots,
        };

        // The construction ref: handed to C++ on success, dropped on failure.
        let worker = bun_ptr::RefPtr::new(WebWorker {
            messaging_proxy: proxy,
            parent,
            hot_reload: parent.hot_reload.get(),
            arm_test_gate: cfg!(debug_assertions)
                && parent.is_main_thread()
                && bun_core::env_var::feature_flag::BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE::get()
                    .unwrap_or(false),
            execution_context_id: this_context_id,
            mini,
            eval_mode,
            is_node_worker,
            cpu_profiler,
            heap_profiler,
            node_timing: is_node_worker.then(|| virtual_machine::NodeWorkerTiming {
                origin_timer: parent.origin_timer,
                origin_timestamp: parent.origin_timestamp,
                utilization: Default::default(),
            }),
            argv_ptr,
            argv_len,
            exec_argv: exec_argv.map(core::ptr::from_ref),
            node_options,
            limits,
            unresolved_specifier: spec_slice.slice().to_vec().into_boxed_slice(),
            runs_apart_from_compiled_program,
            preloads,
            name: if name_str.is_empty() {
                bun_core::ZBox::default()
            } else {
                name_str.to_owned_slice_z()
            },
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
            requested_terminate: AtomicBool::new(false),
            is_shutting_down: AtomicBool::new(false),
            is_settled: AtomicBool::new(true),
            is_returning: AtomicBool::new(false),
            vm_handle: bun_threading::Guarded::new(None),
            vm: Cell::new(core::ptr::null_mut()),
            parent_poll_ref: KeepAlive::init(),
            join_handle: JsCell::new(None),
            thread_start: JsCell::new(None),
            room_timer: EventLoopTimer::init_paused(TimerTag::WorkerWaitsForRoom),
            room_timer_rounds: Cell::new(0),
            status: Cell::new(Status::Start),
            exit_called: AtomicBool::new(false),
            terminated_by_parent: AtomicBool::new(false),
            parent_requested_stop: AtomicBool::new(false),
        });
        let worker_ref = bun_ptr::ParentRef::from(worker.as_non_null());

        // Keep the parent's event loop alive until the parent releases this
        // thread, unless the user opted out with `{ ref: false }`.
        if !default_unref {
            // `bun_io::js_vm_ctx()` is this (the parent) thread's loop.
            worker_ref.parent_poll_ref.ref_(bun_io::js_vm_ctx());
        }

        // The thread's own ref, taken before it exists so it can never observe zero.
        let thread_ref = worker.clone();
        // The thread is something of this VM's on another thread for as long as
        // it runs: the parent joins it before its own teardown's wait, which
        // this ticket would otherwise hold.
        let parent_ticket = parent.ticket();
        let start = Box::new(ThreadStart {
            worker: thread_ref,
            init,
            _parent_ticket: parent_ticket,
        });
        worker_ref.thread_start.set(Some(start));
        let mut outcome = worker_ref.try_start(Self::has_room_to_wait_for(parent));
        if matches!(outcome, StartOutcome::NoRoom) {
            if Self::join_returning_children(parent) {
                outcome = worker_ref.try_start(Self::has_room_to_wait_for(parent));
            }
        }
        match outcome {
            StartOutcome::Started => {}
            StartOutcome::NoRoom if Self::has_room_to_wait_for(parent) => {
                log!("[{}] waits for room", this_context_id);
                WORKERS_WAITING_FOR_ROOM.fetch_add(1, Ordering::Relaxed);
                worker_ref.arm_room_timer();
            }
            StartOutcome::NoRoom | StartOutcome::Failed => {
                // The thread's ref goes down with this; ours drops on return.
                worker_ref.thread_start.set(None);
                worker_ref.parent_poll_ref.unref(bun_io::js_vm_ctx());
                *error_message = BunString::static_("Failed to spawn worker thread");
                return None;
            }
        }
        parent
            .child_workers
            .with_mut(|children| children.push(worker.as_ptr()));
        Some(worker)
    }

    fn tell_watcher(&self, notice: Notice) {
        let settles = matches!(notice, Notice::Settled);
        let was_settled = self.is_settled.swap(settles, Ordering::Relaxed);
        if !settles {
            notify(notice);
        }
        if !was_settled {
            notify(Notice::Settled);
        }
    }

    /// Spawn the thread and hand it `thread_start`, which stays where it is unless that succeeds. Parent thread.
    /// A worker that `can_wait` for the room of workers that are ending does not take the last of the room.
    fn try_start(&self, can_wait: bool) -> StartOutcome {
        let Some(table_pages) = ReservedPages::try_new(can_wait) else {
            return StartOutcome::NoRoom;
        };
        self.tell_watcher(Notice::Starting);
        let needs_room = !table_pages.0.is_null();
        let start = bun_core::heap::into_raw(self.thread_start.take().expect("not started"));
        let owned = OwnedByThread { start, table_pages };
        let stack_size = (bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize).max(
            (WebWorker__stackSizeInMegabytes(self.messaging_proxy) * 1024.0 * 1024.0) as usize,
        );
        let spawn = std::thread::Builder::new()
            .stack_size(stack_size)
            .spawn(move || {
                let owned = owned;
                // SAFETY: the box given up above; the parent takes it back only if no thread runs.
                let start = *unsafe { bun_core::heap::take(owned.start) };
                let _pages = owned.table_pages.adopt();
                start.worker.thread_main(start.init);
                // The thread's ref (and the parent ticket) drop here.
            });
        if let Ok(handle) = spawn {
            self.join_handle.set(Some(handle));
            return StartOutcome::Started;
        }
        // SAFETY: the box given up above, which no thread took.
        self.thread_start
            .set(Some(unsafe { bun_core::heap::take(start) }));
        if needs_room {
            StartOutcome::NoRoom
        } else {
            StartOutcome::Failed
        }
    }

    /// Whether the thread was asked to terminate, or is shutting down on its own: the
    /// parent will release it and what it holds. Parent thread.
    fn is_ending(&self) -> bool {
        (self.has_requested_terminate() || self.is_shutting_down.load(Ordering::Acquire))
            && self.join_handle.with_mut(|handle| handle.is_some())
    }

    fn has_ending_child(parent: &VirtualMachine) -> bool {
        parent.child_workers.get().iter().any(|&child| {
            bun_ptr::ParentRef::from(NonNull::new(child).expect("registered child")).is_ending()
        })
    }

    /// Whether the thread of one of `parent`'s children is returning.
    fn has_returning_child(parent: &VirtualMachine) -> bool {
        parent.child_workers.get().iter().any(|&child| {
            let worker = bun_ptr::ParentRef::from(NonNull::new(child).expect("registered child"));
            worker.is_returning.load(Ordering::Acquire)
                && worker.join_handle.with_mut(|handle| handle.is_some())
        })
    }

    /// Whether more of `parent`'s children are ending than wait for room.
    fn has_room_to_wait_for(parent: &VirtualMachine) -> bool {
        let (mut ending, mut waiting) = (0usize, 0usize);
        for &child in parent.child_workers.get().iter() {
            let worker = bun_ptr::ParentRef::from(NonNull::new(child).expect("registered child"));
            ending += usize::from(worker.is_ending());
            waiting += usize::from(worker.thread_start.get().is_some());
        }
        waiting < ending
    }

    /// Join the threads of `parent`'s children that wait for nothing more on their way out.
    /// Returns whether there were any.
    fn join_returning_children(parent: &VirtualMachine) -> bool {
        let mut joined_any = false;
        // Nothing runs on this thread during a join, so the list does not change.
        for &child in parent.child_workers.get().iter() {
            let worker = bun_ptr::ParentRef::from(NonNull::new(child).expect("registered child"));
            if worker.is_returning.load(Ordering::Acquire) {
                joined_any |= worker.join_thread();
            }
        }
        joined_any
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
            let oldest = parent
                .child_workers
                .get()
                .iter()
                .map(|&child| {
                    bun_ptr::ParentRef::from(NonNull::new(child).expect("registered child"))
                })
                .filter(|worker| worker.thread_start.get().is_some())
                .min_by_key(|worker| worker.execution_context_id);
            let Some(worker) = oldest else { return };
            match worker.try_start(Self::has_ending_child(parent)) {
                StartOutcome::Started => {
                    WORKERS_WAITING_FOR_ROOM.fetch_sub(1, Ordering::Relaxed);
                    worker.room_timer.disarm();
                }
                StartOutcome::NoRoom if Self::has_ending_child(parent) => return,
                StartOutcome::NoRoom | StartOutcome::Failed => {
                    WebWorker__postFailedToStartError(worker.messaging_proxy);
                    worker.end_without_thread(1);
                }
            }
        }
    }

    fn arm_room_timer(&self) {
        self.room_timer
            .next
            .set(Timespec::now(TimespecMockMode::ForceRealTime).add_ms(ROOM_TIMER_MS));
        // SAFETY: parent thread; the node is unlinked, and the parent's list of children keeps `self` while it is linked.
        unsafe { (*self.parent).timer_insert(&raw const self.room_timer) };
    }

    /// `Tag::WorkerWaitsForRoom` fire body. The worker takes what room there is, or gets 'error'.
    /// Only the thread of a sibling that is returning is waited for any longer.
    ///
    /// # Safety
    /// `self` waits for room, and `parent` is its parent.
    pub unsafe fn on_room_timer(&self, parent: &VirtualMachine) {
        if parent.is_shutting_down() || !parent.script_allowed() {
            return;
        }
        let can_wait = self.room_timer_rounds.get() < ROOM_TIMER_MAX_ROUNDS
            && Self::has_returning_child(parent);
        match self.try_start(can_wait) {
            StartOutcome::Started => {
                WORKERS_WAITING_FOR_ROOM.fetch_sub(1, Ordering::Relaxed);
            }
            StartOutcome::NoRoom if can_wait => {
                self.room_timer_rounds.set(self.room_timer_rounds.get() + 1);
                self.arm_room_timer();
            }
            StartOutcome::NoRoom | StartOutcome::Failed => {
                WebWorker__postFailedToStartError(self.messaging_proxy);
                self.end_without_thread(1);
            }
        }
    }

    /// Reports the end of a worker that waits for room, as its thread would have. Parent thread.
    fn end_without_thread(&self, exit_code: i32) {
        log!("[{}] ends without a thread", self.execution_context_id);
        WORKERS_WAITING_FOR_ROOM.fetch_sub(1, Ordering::Relaxed);
        self.room_timer.disarm();
        self.thread_start.set(None);
        WebWorker__workerGlobalScopeDestroyed(self.messaging_proxy, exit_code, false);
    }

    /// Drop one ref; the last one frees the allocation (`Drop` below). Any thread.
    ///
    /// # Safety
    /// `this` came from `create()` and the caller owns one ref on it.
    #[unsafe(export_name = "WebWorker__deref")]
    pub(crate) unsafe extern "C" fn deref(this: *mut WebWorker) {
        // SAFETY: fn contract.
        unsafe { bun_ptr::ThreadSafeRefCount::<Self>::deref(this) };
    }

    /// Block until the OS thread has returned. Parent thread; the worker has
    /// either reported `workerGlobalScopeDestroyed` or been asked to terminate
    /// by an exiting parent. Termination interrupts script, not a native call
    /// the worker is blocked in, so this waits as long as that call does (as
    /// Node's JoinThread does).
    #[unsafe(export_name = "WebWorker__join")]
    pub(crate) extern "C" fn join(this: &WebWorker) {
        this.join_thread();
        bun_removable_features::removable_body!(WorkerConstructor, ReturnDefault, {
            // SAFETY: parent thread; `parent` outlives its children (it joins them).
            Self::start_waiting_children(unsafe { &*this.parent })
        });
    }

    /// Returns whether there was a thread to join. Parent thread.
    fn join_thread(&self) -> bool {
        let Some(handle) = self.join_handle.with_mut(Option::take) else {
            return false;
        };
        log!("[{}] join", self.execution_context_id);
        // A panic on the worker thread has already been reported by the panic
        // hook; the join result carries nothing further.
        let _ = handle.join();
        true
    }

    // =========================================================================
    // Parent-thread API (called from C++ via JS)
    // =========================================================================

    /// worker.ref()/.unref(). Parent thread; the proxy holds a ref on `this`
    /// and gates out calls once the keep-alive has been released.
    #[unsafe(export_name = "WebWorker__setRef")]
    pub(crate) extern "C" fn set_ref(this: &WebWorker, value: bool) {
        if value {
            this.parent_poll_ref.ref_(bun_io::js_vm_ctx());
        } else {
            this.parent_poll_ref.unref(bun_io::js_vm_ctx());
        }
    }

    /// Ask the thread to stop: set `requested_terminate`, raise a
    /// TerminationException in its VM at the next safepoint, wake its loop.
    /// Parent thread.
    #[unsafe(export_name = "WebWorker__requestTermination")]
    pub(crate) extern "C" fn request_termination(this: &WebWorker) {
        // The handle's lock is taken *before* the flag is published: a worker
        // that breaks out of its loop because it saw the flag then blocks in
        // shutdown() (unpublish) until `terminated_by_parent` and the stop are
        // set here, instead of racing past with neither.
        this.parent_requested_stop.store(true, Ordering::Relaxed);
        let handle = this.vm_handle.lock();
        if this.set_requested_terminate() {
            return;
        }
        log!("[{}] requestTermination", this.execution_context_id);
        if let Some(handle) = &*handle {
            // Node: being stopped only counts (exit code 1) once the environment
            // exists and before the thread starts tearing it down on its own.
            this.terminated_by_parent.store(true, Ordering::Relaxed);
            // From now on the worker's native code enters no script and settles
            // no promises (Node's `ExitEnv` → `is_stopping`), even before its
            // thread notices; a TerminationException is raised at its next
            // safepoint and its loop woken.
            handle.request_termination();
        }
        drop(handle);
        if this.thread_start.get().is_some() {
            this.end_without_thread(0);
        }
    }

    /// Parent thread.
    #[unsafe(export_name = "WebWorker__hasRef")]
    extern "C" fn has_ref(this: &WebWorker) -> bool {
        this.parent_poll_ref.is_active()
    }

    #[unsafe(export_name = "WebWorker__requestInterrupt")]
    extern "C" fn request_interrupt(this: &WebWorker) {
        if let Some(handle) = &*this.vm_handle.lock() {
            handle.request_interrupt();
        }
    }

    /// The parent is releasing this thread: drop the keep-alive on the parent's
    /// loop and forget it as a child. Parent thread.
    #[unsafe(export_name = "WebWorker__releaseParentPollRef")]
    pub(crate) extern "C" fn release_parent_poll_ref(this: &WebWorker) {
        this.parent_poll_ref.unref(bun_io::js_vm_ctx());
        this.tell_watcher(Notice::Settled);
        // SAFETY: parent thread; `parent` outlives its children (it joins them).
        let children = unsafe { (*this.parent).child_workers.get_mut() };
        if let Some(i) = children.iter().position(|&c| core::ptr::eq(c, this)) {
            children.swap_remove(i);
        }
    }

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

    /// The C++ `WorkerMessagingProxy`, handed to `Zig__GlobalObject__create` so
    /// the worker's global is born knowing its options (env, argv, workerData).
    #[inline]
    pub(crate) fn node_timing(&self) -> Option<virtual_machine::NodeWorkerTiming> {
        self.node_timing.clone()
    }

    pub(crate) fn messaging_proxy(&self) -> *mut c_void {
        self.messaging_proxy
    }

    #[inline]
    pub(crate) fn mini(&self) -> bool {
        self.mini
    }

    // =========================================================================
    // Worker thread
    // =========================================================================

    // Worker-thread call chain takes `&self` (NOT `&mut self`): the parent /
    // main thread may concurrently hold `&WebWorker` (`request_termination`,
    // an exiting ancestor), so materialising `&mut WebWorker` here would
    // be aliased-&mut UB. Worker-thread-only mutable fields are wrapped in
    // `Cell` / `UnsafeCell` instead.
    fn thread_main(&self, init: WorkerVmInit) {
        bun_analytics::features::workers_spawned.fetch_add(1, Ordering::Relaxed);

        if !self.name.is_empty() {
            bun_core::output::Source::configure_named_thread(self.name.as_zstr());
        } else {
            bun_core::output::Source::configure_named_thread(bun_core::zstr!("Worker"));
        }

        let exit_code = self.run(init);

        // Last: the parent joins this thread from the task that this posts.
        self.will_wait_for_nothing_more();
        WebWorker__workerGlobalScopeDestroyed(
            self.messaging_proxy,
            exit_code,
            self.stopped_by_parent(),
        );
    }

    /// Owns what the VM borrows. Returns the exit code.
    fn run(&self, init: WorkerVmInit) -> i32 {
        let WorkerVmInit {
            transform_options,
            cli_args,
            mut env_loader,
            proxy_env_slots,
        } = init;
        let log = bun_ast::Log::default();
        let dot_slash = OnceCell::new();

        if !self.has_requested_terminate() {
            if let Err(err) = bun_uws::Loop::try_get() {
                WebWorker__postInitFailedError(
                    self.messaging_proxy,
                    BunString::clone_utf8(<&str>::from(err).as_bytes()),
                );
                self.shutdown();
                // Node reports 0 for a worker that never had an environment.
                return i32::from(!self.is_node_worker);
            }
            let options = virtual_machine::Options {
                args: transform_options,
                cli_args: Some(cli_args),
                env_loader: Some(NonNull::from(&mut env_loader)),
                graph: crate::virtual_machine::standalone_module_graph(),
                ..Default::default()
            };
            // SAFETY: `shutdown` frees the VM and every value that borrows `vm.log` before `log` is dropped.
            let log = unsafe { bun_ptr::detach_lifetime_ref(&log) };
            let vm = match self.start_vm(log, options, proxy_env_slots) {
                Ok(vm) => vm,
                Err(err) => {
                    bun_core::output::panic(format_args!(
                        "An unhandled error occurred while starting a worker: {}\n",
                        err.name()
                    ));
                }
            };
            // Never released: `shutdown()` destroys the `JSC::VM`, and the lock with it.
            JSC__VM__getAPILock(vm.global().vm());
            Bun__exposeGCToWorker(vm.global());
            if let Some(config) = &self.cpu_profiler {
                vm.start_cpu_profiler(config.clone());
            }
            if let Some(config) = &self.heap_profiler {
                vm.start_heap_profiler(config.clone());
            }
            self.spin(&dot_slash);
        }
        self.shutdown()
    }

    /// Phase 1: build the worker's VirtualMachine and publish `vm`.
    fn start_vm(
        &self,
        log: &'static bun_ast::Log,
        options: virtual_machine::Options,
        proxy_env_slots: jsc::rare_data::ProxyEnvSlots,
    ) -> crate::CrateResult<&'static VirtualMachine> {
        debug_assert!(self.status.get() == Status::Start);
        debug_assert!(self.vm_ptr().is_null());

        if self.runs_apart_from_compiled_program {
            crate::compiled_program::use_no_image_on_this_thread(&self.unresolved_specifier);
        }
        let vm = VirtualMachine::init_worker(self, log, options)?;
        *vm.proxy_env_storage.lock() = proxy_env_slots;
        VirtualMachine::set_is_main_thread_vm(false);
        vm.on_unhandled_rejection.set(on_unhandled_rejection);

        // Publish now (rather than at the end of startVM) so that:
        //   - a concurrent request_termination() (parent, or an exiting ancestor) can
        //     wake us once JS starts running, and
        //   - early returns below reach spin()/shutdown() with this.vm set,
        //     so `exit_and_free` runs and the just-built JSC::VM
        //     heap is not leaked.
        self.vm.set(VirtualMachine::get_mut_ptr());
        *self.vm_handle.lock() = Some(vm.handle());

        // SAFETY: no script has run: nothing else borrows the transpiler.
        let b = unsafe { vm.transpiler.get_mut() };
        b.resolver.env_loader = NonNull::new(b.env);
        b.options.env.behavior =
            bun_options_types::schema::api::DotEnvBehavior::LoadAllWithoutInlining;

        if let Some(graph) = crate::virtual_machine::standalone_module_graph() {
            bun_standalone_graph::StandaloneModuleGraph::apply_standalone_runtime_flags(b, graph);
        }

        // `init_worker` just spent the bulk of startup time;
        // if terminate arrived during it, skip configureDefines() (which
        // walks the resolver's global dir_cache) and entry-point loading.
        // spin() will observe the flag.
        if self.has_requested_terminate() {
            return Ok(vm);
        }

        if vm.transpiler.with_mut(|t| t.configure_defines()).is_err() {
            // `spin()` sees this at once; `vm.log` has the error.
            vm.exit_handler.exit_code.set(1);
            let _ = self.set_requested_terminate();
            return Ok(vm);
        }

        if (self.node_options().is_some() || self.exec_argv().is_some())
            && crate::virtual_machine::standalone_module_graph().is_none()
        {
            let hooks = runtime_hooks().expect("RuntimeHooks not installed");
            (hooks.gate_builtins_of_worker)(vm);
        }
        vm.load_extra_env();
        Ok(vm)
    }

    /// Phase 2: post 'online', load the entry point, run the event loop.
    /// `dot_slash` outlives the VM, whose `main` may point into it.
    fn spin(&self, dot_slash: &OnceCell<Vec<u8>>) {
        log!("[{}] spin start", self.execution_context_id);

        debug_assert!(core::ptr::eq(self.vm_ptr(), VirtualMachine::get()));
        let vm: &VirtualMachine = VirtualMachine::get();
        debug_assert!(self.status.get() == Status::Start);
        self.set_status(Status::Starting);

        // Terminated during `start_vm()`, or it failed to configure the defines.
        if self.has_requested_terminate() {
            self.flush_logs(vm);
            return;
        }

        // 'online' before the entry runs, as in node: it precedes anything the entry posts.
        WebWorker__workerThreadStarted(self.messaging_proxy);

        // `preloads` is owned by `self` (heap `WebWorker` outlives the VM).
        // `preload: Vec<Box<[u8]>>` — clone the boxes (cheap, ≤handful).
        vm.preload
            .with_mut(|preload| preload.clone_from(&self.preloads));

        // The parent only stored the raw specifier.
        let resolved = match WebWorker__fetchesItsScript(self.messaging_proxy) {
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
        if self.is_node_worker {
            let global = vm.global();
            if let Err(err) = jsc::host_fn::from_js_host_call_generic(global, || {
                Bun__Worker__loadNodeWorkerThreadsModule(global)
            }) {
                let exception = global.take_exception(err);
                let _ = vm.uncaught_exception(global, exception, false);
                if !self.exit_called.load(Ordering::Relaxed) {
                    vm.exit_handler.exit_code.set(1);
                }
                self.flush_logs(vm);
                WebWorker__entrySettled(global);
                return;
            }
            crate::debugger::worker_will_load_entry_point(vm, self.execution_context_id, path);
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
                WebWorker__entrySettled(vm.global());
                return;
            }
        };

        // Fire (and clear) the entryEvaluated hook on EVERY post-evaluation path
        // so buffered postMessageToThread deliveries drain and the sender's
        // Atomics.waitAsync settles. WebWorker__entrySettled re-calls it as a no-op.
        WebWorker__entrySettled(vm.global());
        Bun__AOT__didStartThread();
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
                vm.uncaught_exception_of_entry_point(vm.global(), promise.result(vm.jsc_vm()));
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

        self.flush_logs(vm);
        log!("[{}] event loop start", self.execution_context_id);
        // Pending -> Running: messages and tasks queued while the entry loaded are delivered.
        WebWorker__workerGlobalScopeStarted(self.messaging_proxy, vm.global());
        self.set_status(Status::Running);

        // don't run the GC if we don't actually need to
        if vm.standalone_module_graph.is_none()
            && (vm.is_event_loop_alive() || vm.event_loop().tick_concurrent_with_count() > 0)
        {
            vm.global().vm().release_weak_refs();
            let _ = vm.global().vm().run_gc(false);
        }

        // Always do a first tick so we call CppTask without delay after
        // workerGlobalScopeStarted.
        vm.tick();
        let mut stopped_by_entry = matches!(observe_entry(vm), EntryOutcome::Stop);

        if !stopped_by_entry && vm.is_event_loop_alive() {
            self.tell_watcher(Notice::Settled);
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

        self.flush_logs(vm);
    }

    /// Phase 3: unpublish the VM's handle (a racing `requestTermination` now
    /// finds none), run the user 'exit' handlers, then the shared
    /// [`VirtualMachine::teardown`] (stop → forbid script → ~VM → loops →
    /// drop), and free the thread's remaining state. Returns the exit code.
    fn shutdown(&self) -> i32 {
        jsc::mark_binding();
        self.is_shutting_down.store(true, Ordering::Release);
        self.tell_watcher(Notice::Ending);
        self.set_status(Status::Terminated);
        bun_analytics::features::workers_terminated.fetch_add(1, Ordering::Relaxed);
        log!("[{}] shutdown", self.execution_context_id);

        // ---- 1. Unpublish vm ------------------------------------------------
        drop(self.vm_handle.lock().take());
        let vm_ptr = self.vm.replace(core::ptr::null_mut());

        // ---- 2–5. User exit handlers; stop, forbid script, wait, ~VM, loops, drop
        let mut exit_code: i32 = 0;
        if !vm_ptr.is_null() {
            // SAFETY: this thread's VM, whose API lock `run` took; no other
            // thread holds a pointer to it (they only ever held its handle).
            exit_code = i32::from(unsafe { VirtualMachine::exit_and_free(vm_ptr) });
            // Back to the OS ahead of 'exit', not whenever the allocator's purge delay has passed.
            // `rss` is the physical footprint there. Elsewhere the next Worker reuses the pages.
            #[cfg(target_os = "macos")]
            bun_core::Global::mimalloc_cleanup(true);
        }
        log!(
            "[{}] shutdown: VirtualMachine destroyed",
            self.execution_context_id
        );
        exit_code
    }

    /// worker.terminate() from the parent, and the worker did not also exit on
    /// its own (process.exit / uncaught error) — Node's "stopped" case: no exit
    /// handlers run and the exit code was not the worker's choice.
    pub fn stopped_by_parent(&self) -> bool {
        self.terminated_by_parent.load(Ordering::Relaxed)
            && !self.exit_called.load(Ordering::Relaxed)
    }

    /// process.exit() inside the worker. Worker-thread only.
    ///
    /// Takes `&self` (not `&mut self`) because `request_termination` /
    /// other threads may concurrently hold `&WebWorker` on another
    /// thread; producing `&mut` here would be aliased-&mut UB.
    pub fn exit(&self) {
        self.exit_called.store(true, Ordering::Relaxed);
        let _ = self.set_requested_terminate();
        // Stop subsequent JS at the next safepoint. `this.vm` is null during
        // `vm.onExit()` (shutdown nulls it first), so a re-entrant
        // process.exit() from an exit handler does not re-arm the trap.
        let vm_ptr = self.vm_ptr();
        if !vm_ptr.is_null() {
            // From an immediate this runs before the turn's poll; the wake is what ends it.
            // SAFETY: this thread's live VM.
            unsafe { (*vm_ptr).handle_ref().request_termination() };
        }
    }

    // =========================================================================
    // Helpers (worker thread)
    // =========================================================================

    fn set_status(&self, status: Status) {
        log!(
            "[{}] status: {}",
            self.execution_context_id,
            <&'static str>::from(status)
        );
        self.status.set(status);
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
            let str = err.to_bun_string(global)?;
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
        let dispatch = jsc::host_fn::from_js_host_call_generic(global, || {
            WebWorker__dispatchError(global, self.messaging_proxy, str, err)
        });
        if let Err(e) = dispatch {
            let _ = crate::task::report_error_or_terminate(global, e);
        }
    }
}

/// False if the worker was terminated meanwhile.
fn dispatch_error(
    worker: &WebWorker,
    global_object: &JSGlobalObject,
    mut error_instance: JSValue,
) -> bool {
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
        error_instance = global_object.take_exception(err);
    }
    // Formatting ran script; if this worker was terminated meanwhile there is no error to dispatch.
    if error_instance.is_termination_exception() {
        return false;
    }
    jsc::mark_binding();
    // We RETURN through
    // the live C++ frames after dispatching (see the note below), so the
    // simulated throw of the C++ `DECLARE_THROW_SCOPE` inside
    // `SerializedScriptValue::create` (reached via `dispatchErrorWithValue`) must
    // be checked before unwinding, or the next `TopExceptionScope` ctor on the
    // stack — `performMicrotaskCheckpoint` / NodeTimerObject `call()` — trips
    // `verifyExceptionCheckNeedIsSatisfied`. Wrap in `from_js_host_call_generic`
    // (declares + checks a TopExceptionScope around the FFI call, same as
    // `flush_logs` above) and discard any actual exception: we are already the
    // last-resort error handler and about to arm termination.
    let error_message = BunString::clone_utf8(&array);
    if jsc::host_fn::from_js_host_call_generic(global_object, || {
        WebWorker__dispatchError(
            global_object,
            worker.messaging_proxy,
            error_message,
            error_instance,
        );
    })
    .is_err()
    {
        let _ = global_object.try_take_exception();
    }
    true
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

    let mut error_instance = (vm.unreported_throw_of_entry_point(error_instance_or_exception))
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

    // `worker_ref()` is the safe BACKREF accessor — `vm.worker` points at the
    // heap `WebWorker` owned by C++ that outlives `vm`. `&WebWorker` (not
    // `&mut`) — see worker-thread `&self` note.
    let worker = vm.worker_ref().expect("Assertion failure: no worker");

    if !WebWorker__reportErrorLikeNode(global_object, error_instance)
        && !dispatch_error(worker, global_object, error_instance)
    {
        return;
    }
    // node runs the worker's process 'exit' handlers on an uncaught exception (code 1;
    // they may change process.exitCode). Run them before arming termination — a pending
    // termination exception makes dispatchExitInternal skip 'exit' (as terminate() should),
    // and its processIsExiting guard stops shutdown() from running them twice.
    virtual_machine::ExitHandler::dispatch_on_exit(vm);
    let _ = worker.set_requested_terminate();
    // Do NOT call `worker.shutdown()` here —
    // `shutdown()` RETURNS, so calling it here would destroy
    // the `JSC::VM` and free the Bun `VirtualMachine`, then return through
    // `VirtualMachine::uncaught_exception` (which writes
    // `is_handling_uncaught_exception = false` on the freed VM), through live
    // JSC C++ frames operating on a destroyed `JSC::VM`, and back into
    // `spin()` which dereferences the freed `*vm`.
    //
    // Instead, request the stop as `exit()` does and unwind to `run()`'s `shutdown()`.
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

/// The `NODE_OPTIONS` of a `.env` file are for other programs. Words that the program put before or after them are its own.
fn without_options_of_default_file(text: Vec<u8>) -> Option<Vec<u8>> {
    let of_file = bun_dotenv::env_loader::NODE_OPTIONS_OF_DEFAULT_FILE.get();
    let Some(of_file) = of_file.filter(|it| !it.is_empty()) else {
        return Some(text);
    };
    // As `process.env` decodes it.
    let of_file = BunString::clone_utf8(of_file).to_owned_slice();
    if !bun_core::strings::contains(&text, &of_file) {
        return Some(text);
    }
    let after = (text.strip_prefix(&of_file[..])).and_then(|it| it.strip_prefix(b" "));
    let own = after.or_else(|| text.strip_suffix(&of_file[..])?.strip_suffix(b" "))?;
    if own.trim_ascii().is_empty() || bun_core::strings::contains(own, &of_file) {
        return None;
    }
    // What no Worker takes was added for other programs too.
    // SAFETY: the hook only reads the text.
    let refusal = unsafe { (runtime_hooks()?.check_node_worker_options)(Some(own), &[]) };
    refusal.is_none().then(|| own.to_vec())
}

/// The module of this executable that a Worker or `fork()` starts with `specifier`.
pub fn find_module_in_executable(vm: &VirtualMachine, specifier: &[u8]) -> Option<&'static [u8]> {
    // A program compiled ahead of time whose build ran below the embedded root: a relative specifier names what lay in
    // that folder, as under `bun run`, before it names what the root holds.
    let resolver = &vm.transpiler.get().resolver;
    if let Some(module) = resolver.resolve_embedded_entry_point_from_working_directory(specifier)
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
    let module = resolver.resolve_embedded_entry_point(specifier)?;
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
        let hooks = runtime_hooks().expect("RuntimeHooks not installed");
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

    let transpiler = parent.transpiler.as_ptr();
    let log = parent.log;
    let said_before = (log.msgs.len(), log.errors.get());
    // SAFETY: `parent` is this thread's VM, and only its own thread mutates its `transpiler`.
    let resolved_entry_point = match unsafe { (*transpiler).resolve_entry_point(str, dot_slash) } {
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
