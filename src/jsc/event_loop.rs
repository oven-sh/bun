//! `jsc.EventLoop` — the JS-thread event loop.
//!
//! `tick`/`enter`/`exit`/`drain_microtasks`/`run_callback`/concurrent-queue
//! plumbing are real. The two hot dispatch loops (`tickQueueWithCount`'s
//! per-`Task` switch and `ImmediateObject::run`) name
//! `bun_runtime` types and are hoisted to that tier via link-time
//! `extern "Rust"` (`__bun_tick_queue_with_count` / `__bun_run_immediate_task`);
//! `auto_tick`/`auto_tick_active` likewise
//! dispatch through `virtual_machine::RuntimeHooks` (need `Timer::All` for the
//! poll deadline). See PORTING.md §Dispatch.

use core::cell::{Cell, OnceCell, UnsafeCell};
use core::ptr::NonNull;
use core::sync::atomic::{AtomicI32, AtomicPtr, AtomicU64, Ordering};
use std::collections::VecDeque;

use bun_core::scoped::{ScopedCell as _, ScopedFlag as _};
use bun_io as Async;
use bun_ptr::VecCellExt as _;
use bun_uws as uws;

use crate::js_promise::Status as PromiseStatus;
use crate::spawn_sync_event_loop::SuppressMicrotaskDrain;
use crate::virtual_machine::VirtualMachine;
use crate::{self as jsc, JSGlobalObject, JSValue, JsResult};

// ──────────────────────────────────────────────────────────────────────────
// Re-exports (thin re-exports of sibling/neighbor modules — do NOT inline
// bodies). Kept so downstream `bun_jsc::event_loop::Foo` paths resolve.
// ──────────────────────────────────────────────────────────────────────────
pub use bun_event_loop::ConcurrentTask::{
    self, ConcurrentTask as ConcurrentTaskItem, Queue as ConcurrentQueue,
};
pub use bun_event_loop::DeferredTaskQueue::{self, DeferredRepeatingTask};
pub use bun_event_loop::MiniEventLoop;
pub use bun_event_loop::Task;
pub use bun_event_loop::any_event_loop::{EventLoopHandle, EventLoopTask};
pub use bun_threading::work_pool::{Task as WorkPoolTask, WorkPool};

pub use crate::cpp_task::{ConcurrentCppTask, CppTask};
pub use crate::garbage_collection_controller::GarbageCollectionController;
pub use crate::jsc_scheduler as JSCScheduler;
pub use crate::posix_signal_handle::PosixSignalHandle;
pub use crate::posix_signal_handle::PosixSignalTask;

bun_core::declare_scope!(EventLoop, hidden);

pub type Queue =
    bun_collections::LinearFifo<Task, bun_collections::linear_fifo::DynamicBuffer<Task>>;

/// For the JS thread, but for `post`, `wakeup` and the atomics. No borrow of a queue spans a task.
pub struct EventLoop {
    pub(crate) tasks: UnsafeCell<Queue>,
    /// Set when teardown releases the queue: from then on `enqueue_task`
    /// releases instead of parking (nothing will tick this loop again).
    closed_for_tasks: Cell<bool>,
    /// Set when teardown goes on to destroy the JSC VM: the global object goes
    /// with it, in no particular order with the finalizers that still enqueue.
    global_is_going: Cell<bool>,

    /// setImmediate() gets it's own two task queues
    /// When you call `setImmediate` in JS, it queues to the start of the next tick
    /// This is confusing, but that is how it works in Node.js.
    ///
    /// So we have two queues:
    ///   - next_immediate_tasks: always empty, the buffer that replaces the one a tick takes
    ///   - immediate_tasks: tasks that will run on the current tick
    ///
    /// Having two queues avoids infinite loops creating by calling `setImmediate` in a `setImmediate` callback.
    ///
    /// Note (§Dispatch): payload is `*mut ()` — the real
    /// `bun_runtime::timer::ImmediateObject` lives in the higher-tier crate
    /// (cycle). Low tier stores the erased pointer; the high-tier hook
    /// (link-time `__bun_run_immediate_task`) casts it back.
    immediate_tasks: Cell<Vec<*mut ()>>,
    next_immediate_tasks: Cell<Vec<*mut ()>>,
    /// Node's `Environment::SetImmediate`: ahead of `immediate_tasks`. Unlike there, one that is set during the phase does not wait for the poll.
    native_immediates: Cell<VecDeque<*mut ()>>,
    /// Tasks that asked to run on the *next* loop iteration — after I/O and
    /// timers have had a turn — rather than in the current drain, which runs
    /// until the queue is empty (a task that re-posts itself there never lets
    /// the loop poll). Promoted into `tasks` by `auto_tick`, like immediates.
    yield_tasks: Cell<Vec<Task>>,
    /// Like `yield_tasks`, for an iteration that no handler of the uws loop has on its stack.
    outermost_tasks: Cell<Vec<Task>>,
    /// The last checkpoint may have left `deferred_tasks` unrun. Counts as a yielded task, as `tick()` always runs a checkpoint.
    owes_checkpoint: Cell<bool>,
    /// See [`EventLoop::defer_checkpoint`].
    defers_checkpoint: Cell<bool>,

    pub(crate) concurrent_tasks: ConcurrentQueue,
    /// See `TaskTag::is_plugin_request`: as other threads post them, and as this thread has taken them.
    concurrent_plugin_requests: ConcurrentQueue,
    plugin_requests: UnsafeCell<Queue>,
    /// How many more times this `tick()` takes what other threads posted to `concurrent_plugin_requests`.
    plugin_request_refills_left: Cell<u32>,
    /// Set only on Bun.spawnSync's isolated loop: how other threads reach *this*
    /// loop's queue (the VM's handle names only the VM's own two loops).
    pub(crate) isolated_poster: OnceCell<std::sync::Arc<crate::vm_handle::IsolatedPoster>>,
    // BACKREF — see `global_ref`.
    global: Cell<Option<NonNull<JSGlobalObject>>>,
    // BACKREF — owning `*VirtualMachine` (EventLoop is a value field of it).
    virtual_machine: NonNull<VirtualMachine>,
    // see `hold_forever_poll`
    holds_forever_poll: Cell<bool>,
    pub deferred_tasks: DeferredTaskQueue::DeferredTaskQueue,
    /// The uws loop this `EventLoop` runs on: the process loop for the VM's
    /// embedded loops, a private one for a spawnSync loop. Set by
    /// `ensure_waker` / `with_uws_loop`.
    uws_loop: Cell<Option<&'static uws::Loop>>,

    entered_event_loop_count: Cell<isize>,
    /// How many times `tasks` was drained. One uws loop iteration drains it several times, so a
    /// `fetch` can start and finish within one iteration. Atomic because a Worker may read it.
    task_drains: AtomicU64,
    pub(crate) concurrent_ref: AtomicI32,
    /// Atomic nullable pointer to the next-due `WTFTimer`.
    ///
    /// Note (§Dispatch): payload is `*mut ()` — the real
    /// `bun_runtime::timer::WTFTimer` lives in the higher-tier crate (cycle).
    /// Low tier stores the erased pointer; the high-tier hook installed via
    /// (link-time `__bun_run_wtf_timer`) casts it back.
    pub imminent_gc_timer: AtomicPtr<()>,

    /// Boxed `PosixSignalHandle` ring buffer, leaked once by
    /// `Bun__ensureSignalHandler` and live for the process lifetime. Stored as
    /// a [`bun_ptr::BackRef`] so the per-tick `drain()` / signal-context
    /// `enqueue()` reads go through the single audited `BackRef::deref`
    /// instead of an open-coded `NonNull::as_ref` `unsafe` at each site.
    pub(crate) signal_handler: Cell<Option<bun_ptr::BackRef<PosixSignalHandle>>>,
}

impl EventLoop {
    /// `vm` owns the loop.
    pub(crate) fn new(vm: NonNull<VirtualMachine>) -> Self {
        Self {
            tasks: UnsafeCell::new(Queue::init()),
            closed_for_tasks: Cell::new(false),
            global_is_going: Cell::new(false),
            immediate_tasks: Cell::default(),
            next_immediate_tasks: Cell::default(),
            native_immediates: Cell::default(),
            yield_tasks: Cell::default(),
            outermost_tasks: Cell::default(),
            owes_checkpoint: Cell::new(false),
            defers_checkpoint: Cell::new(false),
            concurrent_tasks: ConcurrentQueue::default(),
            concurrent_plugin_requests: ConcurrentQueue::default(),
            plugin_requests: UnsafeCell::new(Queue::init()),
            plugin_request_refills_left: Cell::new(Self::CONCURRENT_REFILLS_PER_TICK),
            isolated_poster: OnceCell::new(),
            global: Cell::new(None),
            virtual_machine: vm,
            holds_forever_poll: Cell::new(false),
            deferred_tasks: DeferredTaskQueue::DeferredTaskQueue::default(),
            uws_loop: Cell::new(None),
            entered_event_loop_count: Cell::new(0),
            task_drains: AtomicU64::new(0),
            concurrent_ref: AtomicI32::new(0),
            imminent_gc_timer: AtomicPtr::new(core::ptr::null_mut()),
            signal_handler: Cell::new(None),
        }
    }

    /// A loop of `vm` that runs on `uws_loop`.
    pub(crate) fn with_uws_loop(vm: &VirtualMachine, uws_loop: &'static uws::Loop) -> Self {
        Self {
            global: Cell::new(NonNull::new(vm.global.get())),
            uws_loop: Cell::new(Some(uws_loop)),
            ..Self::new(NonNull::from(vm))
        }
    }

    /// `vm`, whose loop this is, may have another global object by now.
    pub(crate) fn copy_global_from(&self, vm: &VirtualMachine) {
        self.global.set(NonNull::new(vm.global.get()));
    }

    /// For the crates that cannot name this type.
    #[inline]
    pub fn as_handle(&self) -> EventLoopHandle {
        EventLoopHandle::init(core::ptr::from_ref(self).cast_mut().cast())
    }
}

mod drain_result {
    pub(super) const SUCCESS: u8 = 0;
    pub(super) const STOPPED: u8 = 1;
    /// A (non-termination) exception is pending: no checkpoint ran.
    pub(super) const PENDING_EXCEPTION: u8 = 2;
    /// A tick threw, and [`super::EventLoop::defer_checkpoint`] followed.
    pub(super) const INTERRUPTED: u8 = 3;
}

// `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle; C++ mutating
// the microtask queue through it is interior mutation invisible to Rust.
unsafe extern "C" {
    safe fn JSC__JSGlobalObject__drainMicrotasks(global: &JSGlobalObject) -> u8;
    safe fn Bun__leaveAsyncContextOfCallback(global: &JSGlobalObject);
    safe fn Bun__noteEntryEvaluation(global: &JSGlobalObject);
}

impl JSGlobalObject {
    /// Run one microtask checkpoint: `process.nextTick` callbacks, then the
    /// JSC microtask queue, and nothing else. No timers, no I/O, no deferred
    /// tasks, so this cannot re-enter the event loop.
    ///
    /// `Err` means the drain met this VM's termination; it is left pending for the caller's landing frame.
    pub fn drain_microtasks_and_next_ticks(&self) -> Result<(), Stopped> {
        jsc::mark_binding();
        match JSC__JSGlobalObject__drainMicrotasks(self) {
            drain_result::SUCCESS | drain_result::PENDING_EXCEPTION | drain_result::INTERRUPTED => {
                Ok(())
            }
            drain_result::STOPPED => Err(Stopped),
            _ => unreachable!(),
        }
    }
}

/// This VM no longer runs script (a worker being terminated, or teardown has begun): what loop-level
/// code -- ticks, task completions, waits, "should I enter JS?" -- returns to say "stand down". Only
/// loop-level code reads the gate (`script_allowed`) and speaks `Stopped`; code inside a JS operation
/// (`JsResult`) only ever sees exceptions. A boundary that entered JS produces `Stopped` when the
/// exception it takes is the termination (WebCore: `isTerminationException(returned)`) -- and takes it:
/// nothing stays pending past a landing frame; the stop itself is the closed gate. The opposite crossing
/// -- a stop that must become a `JsError` -- is [`Stopped::throw`], never an implicit `From`.
#[derive(thiserror::Error, Debug, Clone, Copy, PartialEq, Eq)]
#[error("Stopped")]
pub struct Stopped;

impl Stopped {
    /// Cross into a `JsResult` function. Beneath script (a nested wait/drain inside a host function),
    /// throw the VM's TerminationException for real — what `VMTraps` does on trap — so JSC unwinds the
    /// script above and `Err(Thrown)` keeps meaning "an exception is pending". Outside script there is
    /// nothing to unwind: `Terminated`, nothing pending.
    #[cold]
    pub fn throw(self, global: &JSGlobalObject) -> crate::JsError {
        if !global.vm().is_entered() {
            return crate::JsError::Terminated;
        }
        match crate::cpp::JSC__JSGlobalObject__throwTerminationException(global) {
            Err(err) => err,
            Ok(()) => {
                unreachable!("throwTerminationException returned without an exception pending")
            }
        }
    }
}

#[derive(thiserror::Error, Debug, Clone, Copy, PartialEq, Eq)]
pub enum TopLevelWaitError {
    #[error("Stopped")]
    Stopped,
    #[error("the event loop is empty, so nothing can settle it anymore")]
    NothingLeft,
}

// ──────────────────────────────────────────────────────────────────────────
// §Dispatch hot-path — `tick_queue_with_count` is the per-tick dispatch over
// `Task { tag, payload }`. Per PORTING.md, the *high tier owns the match loop*:
// `bun_runtime` registers the real dispatcher at init; this crate only stores
// `(tag, payload)` and the hook. The dispatch match lives in
// `bun_runtime::dispatch::run_tasks` (every arm names a `bun_runtime` type).
// ──────────────────────────────────────────────────────────────────────────
// The hook receives the specific `EventLoop` to drain (which may be the
// isolated `SpawnSyncEventLoop`, not `vm.event_loop()`) plus the VM.
unsafe extern "Rust" {
    /// `bun_runtime::dispatch::tick_queue_with_count` — the real per-task
    /// match loop. Link-time resolved.
    safe fn __bun_tick_queue_with_count(
        el: &EventLoop,
        vm: &VirtualMachine,
        counter: &mut u32,
    ) -> Result<(), Stopped>;
    /// `ImmediateObject::run` — `task` is an erased
    /// `*mut bun_runtime::timer::ImmediateObject`; returns whether the microtask
    /// checkpoint is still owed. Defined in `bun_runtime::dispatch`. Link-time resolved.
    fn __bun_run_immediate_task(task: *mut (), vm: &VirtualMachine) -> bool;
    /// Release the event loop's `+1` ref on a still-queued `ImmediateObject`
    /// without running it. Defined in `bun_runtime::dispatch`.
    fn __bun_cancel_pending_immediate(task: *mut ());
    /// `WTFTimer::run` — `timer` is an erased `*mut bun_runtime::timer::WTFTimer`.
    /// Defined in `bun_runtime::dispatch`. Link-time resolved.
    fn __bun_run_wtf_timer(timer: *mut (), vm: &VirtualMachine);
    /// Free a queued task that will never run, through its type's
    /// `release_unrun` (one arm per tag in `bun_runtime::dispatch`).
    /// JS thread, JSC heap alive. Link-time resolved.
    fn __bun_release_task_unrun(task: bun_event_loop::Task);
}

/// RAII pairing for [`EventLoop::enter`] / [`EventLoop::exit`].
/// Construct via [`EventLoop::enter_scope`].
#[must_use = "dropping immediately exits the event loop scope"]
pub struct EventLoopEnterGuard<'a> {
    loop_: &'a EventLoop,
}

impl Drop for EventLoopEnterGuard<'_> {
    #[inline]
    fn drop(&mut self) {
        self.loop_.exit();
    }
}

/// RAII pairing for [`EventLoop::enter`] / [`EventLoop::exit_without_checkpoint`].
/// Construct via [`EventLoop::enter_scope_without_checkpoint`].
#[must_use = "dropping immediately exits the event loop scope"]
pub struct EventLoopEnterNoCheckpointGuard<'a> {
    loop_: &'a EventLoop,
}

impl Drop for EventLoopEnterNoCheckpointGuard<'_> {
    #[inline]
    fn drop(&mut self) {
        self.loop_.exit_without_checkpoint();
    }
}

/// RAII pairing for [`EventLoop::ref_keep_alive`] / [`EventLoop::unref_keep_alive`].
struct KeptAlive<'a>(&'a EventLoop);

impl<'a> KeptAlive<'a> {
    fn new(loop_: &'a EventLoop) -> Self {
        loop_.ref_keep_alive();
        Self(loop_)
    }
}

impl Drop for KeptAlive<'_> {
    fn drop(&mut self) {
        self.0.unref_keep_alive();
    }
}

/// What [`EventLoop::enter_js`] found.
enum EnterJs<'a> {
    /// The callback may be called, inside this scope (none for [`ContextId::NONE`](crate::ContextId::NONE)).
    Entered(Option<crate::virtual_machine::ContextScope<'a>>),
    /// The callback must not be called now.
    CannotEnter,
}

impl EventLoop {
    /// Before your code enters JavaScript at the top of the event loop, call
    /// `loop.enter()`. If running a single callback, prefer `runCallback` instead.
    ///
    /// When we call into JavaScript, we must drain process.nextTick & microtasks
    /// afterwards (so that promises run). We must only do that once per task in the
    /// event loop. To make that work, we count enter/exit calls and once that
    /// counter reaches 0, we drain the microtasks.
    #[inline]
    pub fn enter(&self) {
        let count = self.entered_event_loop_count.get();
        bun_core::scoped_log!(EventLoop, "enter() = {}", count);
        self.entered_event_loop_count.set(count + 1);
        self.defers_checkpoint.set(false);
    }

    /// Node runs no ticks and no microtasks after a callback whose exception a handler took. They run
    /// after the next callback, at the latest after the immediates.
    pub(crate) fn defer_checkpoint(&self) {
        self.defers_checkpoint.set(true);
        self.owes_checkpoint.set(true);
    }

    pub fn defers_checkpoint(&self) -> bool {
        self.defers_checkpoint.get()
    }

    /// For a callback that is not called between `enter()` and `exit()`.
    #[inline]
    pub fn will_run_callback(&self) {
        self.defers_checkpoint.set(false);
    }

    /// "exit" a microtask context in the event loop. See `enter`.
    ///
    /// The outermost exit is a microtask checkpoint — unless the frame is
    /// leaving with an exception pending (`drainMicrotasks` sees it and does
    /// nothing): that exception is on its way to a fold, which takes it and
    /// then drains.
    pub fn exit(&self) {
        let count = self.entered_event_loop_count.get();
        bun_core::scoped_log!(EventLoop, "exit() = {}", count - 1);

        if count == 1 && !self.vm_ref().is_inside_deferred_task_queue.get() {
            let _ = self.drain_microtasks();
        }

        self.entered_event_loop_count.update(|count| count - 1);
    }

    /// `enter()` now, `exit()` on drop.
    #[inline]
    pub fn enter_scope(&self) -> EventLoopEnterGuard<'_> {
        self.enter();
        EventLoopEnterGuard { loop_: self }
    }

    /// Balance an [`enter`](Self::enter) without the checkpoint [`exit`](Self::exit)
    /// runs at the outermost level. See [`Self::enter_scope_without_checkpoint`].
    #[inline]
    fn exit_without_checkpoint(&self) {
        let count = self.entered_event_loop_count.get() - 1;
        bun_core::scoped_log!(EventLoop, "exit_without_checkpoint() = {}", count);
        self.entered_event_loop_count.set(count);
    }

    /// `enter()` now, [`exit_without_checkpoint`](Self::exit_without_checkpoint)
    /// on drop.
    ///
    /// For a dispatcher that runs the checkpoint itself once the callback has
    /// returned, at points of its own choosing: the HTTP request paths drain
    /// explicitly so that they can look at a returned promise that the drain
    /// settled (`RequestContext::on_response`, the node:http dispatch), and a
    /// checkpoint on exit would add an empty one per request.
    ///
    /// What the scope is for is the count. Only while it is above zero is the
    /// callback's frame safe from a checkpoint in the middle of it: a native
    /// call made from inside the callback that dispatches another callback
    /// through `enter()`/`exit()` (`server.upgrade()` running `open()`,
    /// `ws.close()` running `close()`) is then a nested pair, not the outermost
    /// one, so its exit does not run the nextTicks and promise reactions the
    /// callback queued before its next statement. The dispatcher's explicit
    /// drains are unconditional, so the held count does not skip them, and the
    /// continuations they run are covered by it as well.
    #[inline]
    pub fn enter_scope_without_checkpoint(&self) -> EventLoopEnterNoCheckpointGuard<'_> {
        self.enter();
        EventLoopEnterNoCheckpointGuard { loop_: self }
    }

    pub fn exit_maybe_drain_microtasks(&self, allow_drain_microtask: bool) -> Result<(), Stopped> {
        let count = self.entered_event_loop_count.get();
        bun_core::scoped_log!(EventLoop, "exit() = {}", count - 1);

        let inside_deferred = self.vm_ref().is_inside_deferred_task_queue.get();
        let result = if allow_drain_microtask && count == 1 && !inside_deferred {
            self.drain_microtasks()
        } else {
            Ok(())
        };

        // On the error path, `entered_event_loop_count` is intentionally NOT
        // decremented.
        if result.is_ok() {
            self.entered_event_loop_count.update(|count| count - 1);
        }
        result
    }

    pub fn drain_microtasks_with_global(
        &self,
        global_object: &JSGlobalObject,
        jsc_vm: &jsc::VM,
    ) -> Result<(), Stopped> {
        // Hoist the VM backref once. LLVM can't CSE the field
        // load across the FFI calls below (`release_weak_refs`, `JSC__JSGlobalObject__drainMicrotasks`,
        // `deferred_tasks.run`), so each `self.vm_ref()` re-loaded
        // `self.virtual_machine` from memory (5× per call, ~2×/request).
        let vm = self.vm_ref();

        // During spawnSync, the isolated event loop shares the same VM/GlobalObject.
        // Draining microtasks would execute user JavaScript, which must not happen.
        if vm.suppress_microtask_drain.get() {
            return Ok(());
        }
        if self.defers_checkpoint.get() {
            Bun__leaveAsyncContextOfCallback(global_object);
            return Ok(());
        }

        jsc::mark_binding();
        if self.drain_microtasks_once(vm, global_object, jsc_vm)? {
            return self.run_pending_test_steps();
        }
        Ok(())
    }

    /// Returns whether `bun test` has a test or hook to run next.
    #[inline(always)]
    fn drain_microtasks_once(
        &self,
        vm: &VirtualMachine,
        global_object: &JSGlobalObject,
        jsc_vm: &jsc::VM,
    ) -> Result<bool, Stopped> {
        jsc_vm.release_weak_refs();

        match JSC__JSGlobalObject__drainMicrotasks(global_object) {
            drain_result::SUCCESS => self.defers_checkpoint.set(false),
            drain_result::INTERRUPTED => return Ok(false),
            drain_result::STOPPED => return Err(Stopped),
            // The exception is on its way to a fold, which drains after taking
            // it; the deferred tasks wait for that checkpoint too.
            drain_result::PENDING_EXCEPTION => return Ok(false),
            _ => unreachable!(),
        }

        {
            let _inside = vm.is_inside_deferred_task_queue.raise_for_scope();
            self.deferred_tasks.run();
        }

        // Drain again, or the microtasks that JS queued wait for the next event and are lost if the loop exits first.
        if vm.deferred_task_called_js.take() {
            let _scope = self.enter_scope_without_checkpoint();
            global_object.drain_microtasks_and_next_ticks()?;
        }
        self.owes_checkpoint
            .set(self.deferred_tasks.may_have_unrun_tasks());

        if vm.event_loop_handle.get().is_some() {
            vm.uws_loop().drain_quic_if_necessary();
        }

        // Through `self`: `vm` would need one more saved register to outlive the calls above.
        Ok(self.vm_ref().has_pending_test_step.get())
    }

    /// Runs the next test or hook before any other timer or I/O callback.
    /// Jest and Vitest chain them with promises, so nothing runs in between.
    /// Out of line, so that `drain_microtasks_with_global` needs no larger frame for it in programs that are not `bun test`.
    #[cold]
    #[inline(never)]
    fn run_pending_test_steps(&self) -> Result<(), Stopped> {
        let vm = self.vm_ref();
        let global_object = self.global_ref();
        let jsc_vm = vm.jsc_vm();
        loop {
            if self.entered_event_loop_count.get() > 1 || jsc_vm.is_entered() {
                return Ok(());
            }
            vm.has_pending_test_step.set(false);
            let Some(hooks) = crate::virtual_machine::runtime_hooks() else {
                return Ok(());
            };
            // The last test may have ended in a callback of a `Bun.ModuleGraph`. What follows is not that graph's.
            let _left = vm.leave_entered_contexts();
            let file = vm.test_isolation_state.file_context.get();
            let _file = (file != crate::ContextId::NONE).then(|| vm.enter_context(file));
            // `exit()` drains before it decrements the count. Reset it so each test callback still drains its microtasks.
            {
                let _entered = self.entered_event_loop_count.set_for_scope(0);
                (hooks.run_pending_test_step)(vm.global());
            }
            if !self.drain_microtasks_once(vm, global_object, jsc_vm)? {
                return Ok(());
            }
        }
    }

    #[inline(always)]
    pub fn drain_microtasks(&self) -> Result<(), Stopped> {
        // Read `this.global` directly via `global_ref()` instead of
        // round-tripping through `virtual_machine` (saves a dependent load on
        // the hot path).
        let global = self.global_ref();
        let jsc_vm = self.vm_ref().jsc_vm();
        self.drain_microtasks_with_global(global, jsc_vm)
    }

    /// For a callback whose checkpoint comes later.
    pub fn leave_async_context_of_callback(&self) {
        Bun__leaveAsyncContextOfCallback(self.global_ref());
    }

    // should be called after exit()
    pub fn maybe_drain_microtasks(&self) -> Result<(), Stopped> {
        if self.entered_event_loop_count.get() == 0
            && !self.vm_ref().is_inside_deferred_task_queue.get()
        {
            return self.drain_microtasks();
        }
        Ok(())
    }

    /// `run_callback*`'s way in: whether a callback may be called at all, and if so the scope it
    /// is called inside of. Not with an exception pending. `context` is entered for
    /// the call; [`ContextId::NONE`](crate::ContextId::NONE) enters nothing.
    #[inline]
    fn enter_js<'a>(context: crate::ContextId, global_object: &'a JSGlobalObject) -> EnterJs<'a> {
        if global_object.has_exception() {
            return EnterJs::CannotEnter;
        }
        EnterJs::Entered(
            (context != crate::ContextId::NONE)
                .then(|| global_object.bun_vm().enter_context(context)),
        )
    }

    /// When you call a JavaScript function from outside the event loop task
    /// queue, it has to be wrapped in `runCallback` to ensure that microtasks
    /// are drained and errors are handled.
    ///
    /// `context`: whose script `callback` continues, as a task says it. The call is made inside
    /// that context (a stopped one is called for nobody: `JSValue::call`). [`ContextId::NONE`](crate::ContextId::NONE): no context of
    /// the caller's to enter (nothing owns the callback, or it carries its own: one stored with
    /// `with_async_context_if_needed`).
    pub fn run_callback(
        &self,
        context: crate::ContextId,
        callback: JSValue,
        global_object: &JSGlobalObject,
        this_value: JSValue,
        arguments: &[JSValue],
    ) {
        self.run_callback_folding(
            context,
            callback,
            global_object,
            this_value,
            arguments,
            crate::task::report_error_or_terminate,
        );
    }

    /// `run_callback` for a caller that goes on after the report of what the callback threw (see
    /// `VirtualMachine::uncaught_exception_keep_alive`).
    pub fn run_callback_keep_alive(
        &self,
        context: crate::ContextId,
        callback: JSValue,
        global_object: &JSGlobalObject,
        this_value: JSValue,
        arguments: &[JSValue],
    ) {
        self.run_callback_folding(
            context,
            callback,
            global_object,
            this_value,
            arguments,
            crate::task::report_error_or_terminate_keep_alive,
        );
    }

    #[inline]
    fn run_callback_folding(
        &self,
        context: crate::ContextId,
        callback: JSValue,
        global_object: &JSGlobalObject,
        this_value: JSValue,
        arguments: &[JSValue],
        fold: fn(&JSGlobalObject, crate::JsError) -> Result<(), Stopped>,
    ) {
        // The gate for native code entering user JS from outside the task
        // queue (all 50+ callers funnel through here): not once teardown has
        // forbidden script (Node's `can_call_into_js`), and not with an
        // exception already pending — a prior callback's microtasks can request
        // termination (worker.terminate()), and entering JS then would trip
        // executeCallImpl's `assertNoException`.
        let EnterJs::Entered(_context) = Self::enter_js(context, global_object) else {
            return;
        };
        let _entered = self.enter_scope();
        if let Err(err) = callback.call(global_object, this_value, arguments) {
            // A top-level call: reported (or, for the VM's termination, taken) here; the caller reads
            // the gate, not a pending exception, to know the VM has stopped.
            let _ = fold(global_object, err);
        }
    }

    /// `context`: as for [`run_callback`](Self::run_callback).
    pub fn run_callback_with_result(
        &self,
        context: crate::ContextId,
        callback: JSValue,
        global_object: &JSGlobalObject,
        this_value: JSValue,
        arguments: &[JSValue],
    ) -> JSValue {
        let EnterJs::Entered(_context) = Self::enter_js(context, global_object) else {
            return JSValue::ZERO;
        };
        let _entered = self.enter_scope();
        match callback.call(global_object, this_value, arguments) {
            Ok(v) => v,
            Err(err) => {
                let _ = crate::task::report_error_or_terminate(global_object, err);
                JSValue::ZERO
            }
        }
    }

    /// `None`: a task's fold or the checkpoint after it met the VM's termination and landed it; the
    /// turn is over (`tick()` / `tick_tasks_only()` return rather than run more against that VM).
    fn tick_with_count(&self, virtual_machine: &VirtualMachine) -> Result<u32, Stopped> {
        let mut counter: u32 = 0;
        // Only this thread writes `task_drains`, so a plain load and store is enough.
        let drains = self.task_drains.load(Ordering::Relaxed);
        self.task_drains.store(drains + 1, Ordering::Relaxed);
        __bun_tick_queue_with_count(self, virtual_machine, &mut counter)?;
        Ok(counter)
    }

    /// See [`EventLoop::task_drains`].
    pub fn task_drains(&self) -> u64 {
        self.task_drains.load(Ordering::Relaxed)
    }

    fn tick_concurrent(&self) {
        let _ = self.tick_concurrent_with_count();
    }

    /// Whether a keep-alive delta (`ref_keep_alive`, here or through a
    /// `VmHandle`) has been queued but not yet applied to the loop's `active` count.
    pub fn has_pending_refs(&self) -> bool {
        self.concurrent_ref.load(Ordering::SeqCst) > 0
            || self
                .macro_loop_if_not_running()
                .is_some_and(|m| m.concurrent_ref.load(Ordering::SeqCst) > 0)
    }

    /// Other threads have posted work that this loop's next drain will pick up.
    pub(crate) fn has_concurrent_tasks(&self) -> bool {
        !self.concurrent_tasks.is_empty()
            || !self.concurrent_plugin_requests.is_empty()
            || self
                .macro_loop_if_not_running()
                .is_some_and(|m| !m.concurrent_tasks.is_empty())
    }

    pub fn run_imminent_gc_timer(&self) {
        // The real `WTFTimer` lives in `bun_runtime` (cycle), so the body
        // dispatches through `__bun_run_wtf_timer` (link-time extern).
        let ptr = self
            .imminent_gc_timer
            .swap(core::ptr::null_mut(), Ordering::SeqCst);
        if !ptr.is_null() {
            // SAFETY: `ptr` was published by `WTFTimer::update` and remains
            // valid until `run` removes it; `vm()` is the live owning VM.
            unsafe { __bun_run_wtf_timer(ptr, self.vm_ref()) };
        }
    }

    pub fn tick_concurrent_with_count(&self) -> usize {
        self.apply_concurrent_ref_delta();

        if let Some(signal_handler) = self.signal_handler.get() {
            signal_handler.drain(self);
        }

        self.run_imminent_gc_timer();

        // SAFETY: from here on tasks are only moved between queues.
        let tasks = unsafe { &mut *self.tasks.get() };
        let start_count = tasks.readable_length();
        if let Some(macro_loop) = self.macro_loop_if_not_running() {
            macro_loop.apply_concurrent_ref_delta();
            let batch = macro_loop.concurrent_tasks.pop_batch();
            Self::take_concurrent_tasks(tasks, batch);
        }

        let concurrent = self.concurrent_tasks.pop_batch();
        let count = concurrent.len();
        if count == 0 {
            return tasks.readable_length() - start_count;
        }

        let _ = tasks.ensure_unused_capacity(count);
        Self::take_concurrent_tasks(tasks, concurrent);
        tasks.readable_length() - start_count
    }

    /// The macro loop, when this is the regular loop and no macro is running.
    /// Work a macro started (a ticket or weak post of `LoopKind::Macro`) posts
    /// its completion and keep-alive release there, but that loop only ticks
    /// while a macro is being waited on; whatever finishes after the macro
    /// returned is this loop's to run, and the platform loop both share stays
    /// alive for it until then.
    fn macro_loop_if_not_running(&self) -> Option<&EventLoop> {
        let vm = self.vm_ref();
        (vm.has_enabled_macro_mode.get()
            && !vm.macro_mode.get()
            && core::ptr::eq(self, &raw const vm.regular_event_loop))
        .then_some(&vm.macro_event_loop)
    }

    /// Fold refs/unrefs queued through `ref_keep_alive`/`unref_keep_alive`
    /// (here, or from another thread through `VmHandle`) into this loop's
    /// keep-alive count. Runs at the top of every tick, and once more from a
    /// worker's shutdown after its stop phase (which unrefs
    /// ports/channels/sockets on a loop that no longer ticks) so the loop is not
    /// torn down still believing something keeps it alive.
    pub(crate) fn apply_concurrent_ref_delta(&self) {
        let delta = self.concurrent_ref.swap(0, Ordering::SeqCst);
        let loop_ = self.usockets_loop();
        loop_.num_polls.update(|num_polls| num_polls + delta);
        loop_
            .active
            .update(|active| active.saturating_add_signed(delta));
    }

    /// The uws loop this `EventLoop` runs on.
    pub fn usockets_loop(&self) -> &'static uws::Loop {
        self.uws_loop
            .get()
            .expect("usockets_loop: uws_loop not initialized (call ensure_waker first)")
    }

    #[inline]
    pub fn process_gc_timer(&self) {
        self.vm_ref().gc_controller.process_gc_timer();
    }

    /// How many times one `tick()` refills the task queue from the concurrent
    /// queue before returning to let the loop poll. Other threads can post
    /// faster than this thread runs what they post; without a bound a steady
    /// producer (a worker flooding postMessage) keeps `tick()` from ever
    /// returning and timers / I/O never run. What is left is picked up by the
    /// next `tick()`, after a non-blocking poll (`has_pending_tasks`).
    const CONCURRENT_REFILLS_PER_TICK: u32 = 8;

    /// Work is queued that the next `tick()` will run: the poll before it must
    /// not block.
    pub fn has_pending_tasks(&self) -> bool {
        self.queued_task_count() > 0
            // SAFETY: a read of the length.
            || unsafe { &*self.plugin_requests.get() }.readable_length() > 0
            || self.has_concurrent_tasks()
    }

    fn queued_task_count(&self) -> usize {
        // SAFETY: a read of the length.
        unsafe { &*self.tasks.get() }.readable_length()
    }

    /// Any thread.
    pub(crate) fn post(&self, task: ConcurrentTask::OwnedConcurrentTask) {
        match task.tag().is_plugin_request() {
            true => self.concurrent_plugin_requests.push(task),
            false => self.concurrent_tasks.push(task),
        }
    }

    /// The task that the drain of the queue runs next. Plugin requests go first. Like every other
    /// task that another thread posts, they cannot keep `tick()` from returning: it takes new ones
    /// `CONCURRENT_REFILLS_PER_TICK` times in a row, and again after each other task.
    pub fn next_task(&self) -> Option<Task> {
        // SAFETY: tasks are only moved between queues here; the caller runs them.
        let (tasks, plugin_requests) =
            unsafe { (&mut *self.tasks.get(), &mut *self.plugin_requests.get()) };
        let refills_left = &self.plugin_request_refills_left;
        if refills_left.get() > 0
            && plugin_requests.readable_length() == 0
            && !self.concurrent_plugin_requests.is_empty()
        {
            refills_left.update(|left| left - 1);
            let batch = self.concurrent_plugin_requests.pop_batch();
            Self::take_concurrent_tasks(plugin_requests, batch);
        }
        if let Some(request) = plugin_requests.read_item() {
            plugin_requests.reset_head_if_empty();
            return Some(request);
        }
        let Some(task) = tasks.read_item() else {
            tasks.reset_head_if_empty();
            return None;
        };
        refills_left.update(|left| (left + 1).min(Self::CONCURRENT_REFILLS_PER_TICK));
        Some(task)
    }

    pub fn tick(&self) {
        jsc::mark_binding();
        crate::top_scope!(scope, self.global_ref());
        let defers_checkpoint = self.defers_checkpoint.get();
        let _entered = self.enter_scope_without_checkpoint();
        self.defers_checkpoint.set(defers_checkpoint);
        // `Err(Stopped)`: a fold or checkpoint met the VM's termination; the turn is over.
        let _ = self.tick_turn(&mut scope);
    }

    fn tick_turn(&self, scope: &mut crate::TopExceptionScope) -> Result<(), Stopped> {
        let vm = self.vm_ref();
        self.plugin_request_refills_left
            .set(Self::CONCURRENT_REFILLS_PER_TICK);
        self.tick_concurrent();
        vm.gc_controller.process_gc_timer();

        let global = vm.global();
        let global_vm = vm.jsc_vm();

        let mut refills = 0u32;
        'tick: loop {
            loop {
                if self.tick_with_count(vm)? == 0 {
                    break;
                }
                if refills == Self::CONCURRENT_REFILLS_PER_TICK {
                    break 'tick;
                }
                refills += 1;
                self.tick_concurrent();
                self.global_ref()
                    .handle_rejected_promises()
                    .map_err(|_| Stopped)?;
            }
            self.drain_microtasks_with_global(global, global_vm)?;
            if scope.has_exception() {
                // Every task's exception was folded above; one still pending here escaped whoever
                // produced it.
                debug_assert!(false, "a task returned Ok with a JS exception pending");
                return Ok(());
            }
            if refills == Self::CONCURRENT_REFILLS_PER_TICK {
                break;
            }
            refills += 1;
            self.tick_concurrent();
            if self.queued_task_count() > 0 {
                continue;
            }
            break;
        }

        while refills < Self::CONCURRENT_REFILLS_PER_TICK {
            if self.tick_with_count(vm)? == 0 {
                break;
            }
            refills += 1;
            self.tick_concurrent();
        }

        self.global_ref()
            .handle_rejected_promises()
            .map_err(|_| Stopped)
    }

    /// Tick the task queue without draining microtasks afterward.
    pub fn tick_tasks_only(&self) {
        self.plugin_request_refills_left
            .set(Self::CONCURRENT_REFILLS_PER_TICK);
        self.tick_concurrent();

        let vm = self.vm_ref();
        let _suppress = SuppressMicrotaskDrain::new(vm);

        while let Ok(1..) = self.tick_with_count(vm) {
            self.tick_concurrent();
        }
    }

    /// Teardown has released the queue (after forbidding script); tasks arriving now are released on
    /// arrival, never run.
    pub fn is_closed_for_tasks(&self) -> bool {
        self.closed_for_tasks.get()
    }

    pub fn enqueue_task(&self, task: Task) {
        if self.closed_for_tasks.get() {
            // Teardown already released the queue and this loop never ticks
            // again: release the task now, as `release_queued_tasks` would have
            // — the queue owns refusal, like `VmHandle::post` does off-thread.
            // SAFETY: JS thread, JSC heap alive (teardown phase B), or a finalizer's
            // task in phase C, after `release_without_global`.
            unsafe { self.release_task_unrun(task) };
            return;
        }
        // SAFETY: `write_item` only allocates.
        let _ = unsafe { &mut *self.tasks.get() }.write_item(task);
    }

    /// Teardown phase C is next. What a finalizer enqueues from here on is
    /// released without the fold: the releases that enter JS belong to work that
    /// came back in phase B, and the fold would ask the global object.
    pub fn release_without_global(&self) {
        debug_assert!(self.closed_for_tasks.get());
        self.global_is_going.set(true);
    }

    /// [`Self::release_without_global`] was called.
    pub(crate) fn global_is_going(&self) -> bool {
        self.global_is_going.get()
    }

    /// Release one task that will never run, folding what its release left
    /// pending (a few releases run an addon callback that can enter JS).
    ///
    /// # Safety
    /// JS thread, JSC heap alive; `task` just left (or was refused by) the queue.
    #[cold]
    #[inline(never)]
    unsafe fn release_task_unrun(&self, task: Task) {
        // SAFETY: fn contract.
        unsafe { __bun_release_task_unrun(task) };
        if self.global_is_going.get() {
            return;
        }
        if let Some(global) = self.global.get() {
            // SAFETY: set at VM init; live for the loop's lifetime.
            let global = unsafe { global.as_ref() };
            if global.has_exception() {
                let _ = crate::task::report_error_or_terminate(global, crate::JsError::Thrown);
            }
        }
    }

    /// Move a batch that other threads posted into `tasks`.
    fn take_concurrent_tasks(tasks: &mut Queue, batch: impl Iterator<Item = Task>) {
        for task in batch {
            let _ = tasks.write_item(task);
        }
    }

    /// Release, without running, every task still queued — what other
    /// threads posted and what this thread enqueued — through each type's
    /// `release_unrun`, and refuse (release on arrival) anything
    /// enqueued from here on. Teardown phase B (JS thread, script forbidden,
    /// JSC heap alive, children joined): called on every turn of the wait, and
    /// once more after `Closed`.
    pub fn release_queued_tasks(&self) {
        self.closed_for_tasks.set(true);
        loop {
            // SAFETY: both borrows end before `promote_yield_tasks` borrows `tasks` again.
            let (tasks, plugin_requests) =
                unsafe { (&mut *self.tasks.get(), &mut *self.plugin_requests.get()) };
            Self::take_concurrent_tasks(tasks, self.concurrent_tasks.pop_batch());
            Self::take_concurrent_tasks(
                plugin_requests,
                self.concurrent_plugin_requests.pop_batch(),
            );
            let _ = self.promote_yield_tasks(false);
            while let Some(task) = self.next_task() {
                // SAFETY: JS thread, heap alive; `task` just left the queue.
                unsafe { self.release_task_unrun(task) };
            }
            // Releasing a task can post another.
            if self.concurrent_tasks.is_empty() {
                break;
            }
        }
        // Pending immediates likewise: cancelling one drops its keep-alive on
        // this thread's loop, so it happens now, not after the loop is gone.
        self.release_pending_immediates();
    }

    /// Cancel (never run) every queued ImmediateObject; each cancel drops the
    /// immediate's keep-alive on this loop, so the loop must still exist.
    fn release_pending_immediates(&self) {
        drop(self.next_immediate_tasks.take());
        let native = self.native_immediates.take();
        for task in self.immediate_tasks.take().into_iter().chain(native) {
            // SAFETY: `task` came from `enqueue_immediate_task` or `enqueue_native_immediate`.
            unsafe { __bun_cancel_pending_immediate(task) };
        }
    }

    pub(crate) fn is_drained(&self) -> bool {
        !self.has_pending_tasks() && self.immediate_task_count() == 0
    }

    /// Note (§Dispatch): `task` is an erased
    /// `*mut bun_runtime::timer::ImmediateObject` — see [`RunImmediateFn`].
    pub fn enqueue_immediate_task(&self, task: *mut ()) {
        // SAFETY: `push` only allocates.
        unsafe { &mut *self.immediate_tasks.as_ptr() }.push(task);
    }

    /// How many immediates wait for the next [`tick_immediate_tasks`](Self::tick_immediate_tasks).
    pub fn immediate_task_count(&self) -> usize {
        self.immediate_tasks.len() + self.native_immediate_count()
    }

    /// See [`EventLoop::native_immediates`]. `task` is as for [`enqueue_immediate_task`](Self::enqueue_immediate_task).
    pub fn enqueue_native_immediate(&self, task: *mut ()) {
        // SAFETY: `push_back` only allocates.
        unsafe { &mut *self.native_immediates.as_ptr() }.push_back(task);
    }

    fn native_immediate_count(&self) -> usize {
        // SAFETY: no borrow of the queue outlives a call on it.
        unsafe { &*self.native_immediates.as_ptr() }.len()
    }

    fn run_native_immediates(&self, vm: &VirtualMachine) {
        // SAFETY: the borrow ends before the task runs.
        while let Some(task) = unsafe { &mut *self.native_immediates.as_ptr() }.pop_front() {
            // SAFETY: the queue held a ref, which `__bun_run_immediate_task` consumes.
            let exception_thrown = unsafe { __bun_run_immediate_task(task, vm) };
            if self.defers_checkpoint.take() || exception_thrown {
                let _ = self.maybe_drain_microtasks();
            }
        }
    }

    /// See [`EventLoop::yield_tasks`].
    pub fn enqueue_task_after_yield(&self, task: Task) {
        if self.closed_for_tasks.get() {
            return self.enqueue_task(task);
        }
        // SAFETY: `push` only allocates.
        unsafe { &mut *self.yield_tasks.as_ptr() }.push(task);
    }

    pub(crate) fn has_yield_tasks(&self) -> bool {
        self.yield_tasks.len() > 0 || self.owes_checkpoint.get()
    }

    /// See [`EventLoop::outermost_tasks`]. For a task that is running, so the queue is open.
    pub fn enqueue_task_for_outermost_tick(&self, task: Task) {
        // SAFETY: `push` only allocates.
        unsafe { &mut *self.outermost_tasks.as_ptr() }.push(task);
    }

    /// `auto_tick`, before it polls: last iteration's yielded tasks become
    /// runnable. Returns whether there are any, so the poll does not block.
    pub fn promote_yield_tasks(&self, is_nested: bool) -> bool {
        if !is_nested && self.outermost_tasks.len() > 0 {
            // SAFETY: `extend` only allocates.
            unsafe { &mut *self.yield_tasks.as_ptr() }.extend(self.outermost_tasks.take());
        }
        if !self.has_yield_tasks() {
            return false;
        }
        // SAFETY: `write_item` only allocates.
        let tasks = unsafe { &mut *self.tasks.get() };
        for task in self.yield_tasks.take() {
            let _ = tasks.write_item(task);
        }
        true
    }

    /// `tickImmediateTasks` — swaps the two
    /// immediate queues, drains the now-current batch, then recycles the
    /// drained Vec as the next-tick buffer.
    ///
    /// Note: the real `ImmediateObject` lives in `bun_runtime` (cycle), so
    /// the per-task body dispatches through `__bun_run_immediate_task` (link-
    /// time, definer in `bun_runtime`). The swap always happens — this is
    /// load-bearing for `auto_tick`'s `has_pending_immediate` read, which must
    /// observe the post-swap `immediate_tasks` (next-tick immediates), not the
    /// un-drained current batch (busy-spin hazard).
    pub fn tick_immediate_tasks(&self) {
        let virtual_machine = self.vm_ref();
        // Before the batch is taken: the hand-off queues the immediate that calls the observers.
        if virtual_machine.gc_performance_entries_wait.get() {
            Self::hand_off_gc_performance_entries(virtual_machine);
        }
        self.run_native_immediates(virtual_machine);
        let mut to_run_now = self
            .immediate_tasks
            .replace(self.next_immediate_tasks.take());

        let mut exception_thrown = false;
        for task in to_run_now.iter() {
            // SAFETY: the queue holds a ref on each, which `__bun_run_immediate_task` consumes.
            exception_thrown = unsafe { __bun_run_immediate_task(*task, virtual_machine) };
        }

        // make sure microtasks are drained if the last task had an exception
        if self.defers_checkpoint.take() || exception_thrown {
            let _ = self.maybe_drain_microtasks();
        }
        self.run_native_immediates(virtual_machine);

        if to_run_now.capacity() > 1024 * 128 {
            // once in a while, deinit the array to free up memory
            to_run_now = Vec::new();
        } else {
            to_run_now.clear();
        }

        // Frees the buffer that a nested call left here.
        self.next_immediate_tasks.set(to_run_now);
    }

    /// Gives the records of collections to `node:perf_hooks`, under the rule of an unref'd `setImmediate`: a collection keeps no loop alive.
    #[cold]
    #[inline(never)]
    fn hand_off_gc_performance_entries(vm: &VirtualMachine) {
        bun_removable_features::removable_definition!(
            PerformanceTimeline,
            Self::hand_off_gc_performance_entries
        );
        // A macro runs on a loop of its own, which ends with the macro: what the hand-off queues there would never run.
        if vm.macro_mode.get() || !vm.is_event_loop_alive_excluding_immediates() {
            return;
        }
        let global = vm.global();
        // Not with a termination pending (the deadline of a `node:vm` run in a nested wait): the records wait.
        let EnterJs::Entered(_context) = Self::enter_js(crate::ContextId::NONE, global) else {
            return;
        };
        let event_loop = vm.event_loop();
        event_loop.enter();
        let _ = crate::cpp::Bun__GCPerformanceEntries__handOff(global);
        event_loop.exit();
    }

    pub fn ensure_waker(&self) {
        jsc::mark_binding();
        if self.uws_loop.get().is_none() {
            // The VM's embedded loops run on the thread's loop, the one
            // `vm.event_loop_handle` names below.
            self.uws_loop.set(Some(uws::Loop::get()));
        }
        let vm = self.vm_ref();
        if vm.event_loop_handle.get().is_none() {
            vm.event_loop_handle.set(Some(uws::Loop::get()));
            vm.gc_controller.init(vm);
        }
        self.as_handle().set_as_parent_of(uws::Loop::get());
    }

    /// Asynchronously run the garbage collector and track how much memory is now allocated
    pub fn perform_gc(&self) {
        self.vm_ref().gc_controller.perform_gc(false);
    }

    /// `eventLoop().autoTick()` — bounces through `VirtualMachine::auto_tick`,
    /// which dispatches to the `bun_runtime` hook (needs `Timer::All` for the
    /// poll timeout). The body lives in `bun_runtime::jsc_hooks::auto_tick`.
    #[inline]
    pub fn auto_tick(&self) {
        self.vm_ref().auto_tick();
    }

    /// `eventLoop().autoTickActive()` — like [`auto_tick`](Self::auto_tick) but
    /// only sleeps in the uSockets loop while it has active handles.
    /// Dispatches through
    /// `VirtualMachine::auto_tick_active` → `RuntimeHooks::auto_tick_active`
    /// (body lives in `bun_runtime::jsc_hooks` — needs `Timer::All`).
    #[inline]
    pub fn auto_tick_active(&self) {
        self.vm_ref().auto_tick_active();
    }

    /// Ticks until `promise` settles. `Err` when it returns with the promise
    /// still pending because the VM can no longer run the script that would
    /// settle it (execution forbidden, or a stop was requested: a worker being
    /// terminated mid-wait), or because a termination is pending beneath this wait
    /// (a nested wait under a `node:vm` run whose deadline fired: it must unwind to
    /// that run, not tick on over it). Nothing is thrown for it; a caller inside a
    /// `JsResult` function crosses explicitly with [`jsc::Stopped::throw`] (which, with
    /// the termination already pending, is just `Thrown`).
    pub fn wait_for_promise(&self, promise: jsc::AnyPromise) -> Result<(), jsc::Stopped> {
        self.wait_until(|| promise.status() != PromiseStatus::Pending)
    }

    pub(crate) fn wait_until(&self, is_done: impl Fn() -> bool) -> Result<(), jsc::Stopped> {
        let jsc_vm = self.vm_ref().jsc_vm();
        while !is_done() {
            if jsc_vm.execution_forbidden()
                || !self.vm_ref().script_allowed()
                || self.global_ref().has_pending_termination_exception()
            {
                return Err(jsc::Stopped);
            }
            self.tick();
            if !is_done() {
                self.auto_tick();
            }
        }
        Ok(())
    }

    /// With nothing keeping the loop alive, `auto_tick` only polls, so a caller that keeps waiting would spin. This sleeps.
    pub fn auto_tick_asleep(&self) {
        if self.vm_ref().is_event_loop_alive_despite_errors() {
            return self.auto_tick();
        }
        let _kept_alive = KeptAlive::new(self);
        self.auto_tick();
    }

    /// Ticks until `is_done`, and gives up once nothing is left that could run JS again.
    /// Only valid with no JS on the stack: a suspended caller could still make `is_done` true.
    pub fn wait_at_top_level(
        &self,
        mut is_done: impl FnMut() -> bool,
    ) -> Result<(), TopLevelWaitError> {
        let jsc_vm = self.vm_ref().jsc_vm();
        debug_assert!(!jsc_vm.is_entered());
        while !is_done() {
            if jsc_vm.execution_forbidden()
                || !self.vm_ref().script_allowed()
                || self.global_ref().has_pending_termination_exception()
            {
                return Err(TopLevelWaitError::Stopped);
            }
            self.tick();
            if is_done() {
                break;
            }
            if !self.vm_ref().has_work_left() {
                return Err(TopLevelWaitError::NothingLeft);
            }
            self.auto_tick_asleep();
        }
        Ok(())
    }

    pub fn wakeup(&self) {
        if let Some(loop_) = self.uws_loop.get() {
            loop_.wakeup();
        }
    }

    /// The ctx whose loop is the one this `EventLoop` runs on.
    pub fn event_loop_ctx(&self) -> Async::EventLoopCtx {
        if self.isolated_poster.get().is_some() {
            // SAFETY: the VM owns the spawnSync loop, which outlives what the call makes on it.
            return unsafe {
                Async::EventLoopCtx::new(
                    Async::EventLoopCtxKind::SpawnSync,
                    core::ptr::from_ref(self).cast_mut(),
                )
            };
        }
        self.vm_ref().loop_ctx()
    }

    /// JS thread: the weak poster other threads use to reach the loop this
    /// `EventLoop` is — the VM's handle for its embedded loops, or the isolated
    /// loop's own poster for a spawnSync loop.
    pub fn js_poster(&self) -> bun_event_loop::JsPoster {
        match self.isolated_poster.get() {
            Some(p) => std::sync::Arc::<crate::vm_handle::IsolatedPoster>::clone(p),
            None => self.vm_ref().js_poster(),
        }
    }

    /// JS thread (or with it stopped): count one more thing keeping this loop alive (the same
    /// counter a `VmHandle::ref_keep_alive` from another thread adjusts).
    pub fn ref_keep_alive(&self) {
        let _ = self.concurrent_ref.fetch_add(1, Ordering::SeqCst);
        // Fold now: JS between the last tick and the poll (an immediate, a
        // promise reaction) must not leave the loop's active count stale.
        self.apply_concurrent_ref_delta();
    }

    /// JS thread: balance a [`Self::ref_keep_alive`].
    pub fn unref_keep_alive(&self) {
        let _ = self.concurrent_ref.fetch_sub(1, Ordering::SeqCst);
        self.apply_concurrent_ref_delta();
    }

    // ──────────── private helpers ────────────
    /// The owning VM, the per-thread singleton (see [`VirtualMachine::get`]).
    #[inline(always)]
    pub fn vm_ref(&self) -> &'static VirtualMachine {
        // SAFETY: the owning per-thread singleton, which outlives `self`.
        unsafe { self.virtual_machine.as_ref() }
    }
    #[inline(always)]
    pub fn global_ref(&self) -> &'static JSGlobalObject {
        // A copy of `vm.global`, which saves the vm→global dependent-load chain.
        // SAFETY: set before the loop is handed out or given a task (`VirtualMachine::init`,
        // `enable_macro_mode`, `EventLoop::with_uws_loop`); live until teardown or an isolation swap.
        unsafe { self.global.get().unwrap_unchecked().as_ref() }
    }
}

impl EventLoop {
    /// Prefer `runCallbackWithResult` unless you really need to make sure that microtasks are drained.
    /// `context`: as for [`run_callback`](Self::run_callback).
    /// `after_call` runs after `callback` returns and before microtasks drain.
    pub fn run_callback_with_result_and_forcefully_drain_microtasks(
        &self,
        context: crate::ContextId,
        callback: JSValue,
        global_object: &JSGlobalObject,
        this_value: JSValue,
        arguments: &[JSValue],
        after_call: impl FnOnce(),
    ) -> JsResult<JSValue> {
        let EnterJs::Entered(_context) = Self::enter_js(context, global_object) else {
            // An exception is already pending and `callback` never ran, so don't pretend it returned undefined.
            return Err(crate::JsError::Thrown);
        };
        let result = {
            let _entered = self.enter_scope_without_checkpoint();
            callback.call(global_object, this_value, arguments)
        };
        after_call();
        let result = result?;
        result.ensure_still_alive();
        let jsc_vm = global_object.bun_vm().jsc_vm();
        self.drain_microtasks_with_global(global_object, jsc_vm)
            .map_err(|stopped| stopped.throw(global_object))?;
        Ok(result)
    }

    /// Keep one poll registered with the loop so `us_loop_run_bun_tick` parks
    /// instead of returning immediately on `num_polls == 0`.
    fn hold_forever_poll(&self, loop_: &'static uws::Loop) {
        if !self.holds_forever_poll.get() {
            // On Windows this also marks the loop active, so unref'd timers and handles keep running.
            #[cfg(windows)]
            loop_.ref_();
            #[cfg(not(windows))]
            loop_.inc();
            self.holds_forever_poll.set(true);
        }
    }

    pub fn tick_possibly_forever(&self) {
        let loop_ = self.usockets_loop();
        let vm = self.vm_ref();

        let pending_unref = vm.take_pending_unref();
        if pending_unref > 0 {
            loop_.unref_count(pending_unref);
        }

        if !loop_.is_active() {
            self.hold_forever_poll(loop_);
        }

        if cfg!(windows) {
            // An unhandled error does not stop the timers.
            self.auto_tick_active();
        } else {
            vm.gc_controller.process_gc_timer();
            // `tick()` below can start work (e.g. a --hot reload) whose only wake
            // source is a cross-thread `wakeup()`; bound the park, same as the GC
            // timerfd used to.
            loop_.tick_with_timeout(
                Some(&bun_core::Timespec { sec: 1, nsec: 0 }),
                uws::NOW_NS_UNKNOWN,
            );
            vm.on_after_event_loop();
        }

        self.tick_concurrent();
        self.tick();
    }

    /// Drive the loop while a worker's entry module graph is fetched and
    /// linked, until its evaluation has begun (`entry_evaluation_started`, set
    /// by the moduleLoaderEvaluate hook once the linked graph starts executing),
    /// the promise settled, or termination was requested. Parks in `auto_tick`
    /// while imports are still being read/transpiled off-thread; does not wait
    /// for a top-level await.
    pub fn wait_for_worker_entry_evaluation(&self, promise: jsc::AnyPromise) {
        loop {
            let vm = self.vm_ref();
            let terminated = vm.worker_ref().is_some_and(|w| w.has_requested_terminate());
            if terminated
                || vm.entry_evaluation_started.get()
                || promise.status() != PromiseStatus::Pending
            {
                break;
            }
            self.tick();
            if crate::compiled_program::compiled_program().is_some() {
                Bun__noteEntryEvaluation(self.global_ref());
            }
            let vm = self.vm_ref();
            let terminated = vm.worker_ref().is_some_and(|w| w.has_requested_terminate());
            if terminated
                || vm.entry_evaluation_started.get()
                || promise.status() != PromiseStatus::Pending
            {
                break;
            }
            if !vm.is_event_loop_alive() {
                // Nothing in flight can settle the load; let spin() decide.
                break;
            }
            self.auto_tick();
        }
    }
}

/// Testing API: the nested turns that a macro or a debugger pause takes under script.
pub(crate) fn run_until_settled(
    cx: &mut crate::bindgen::JsScope<'_>,
    promise: crate::bindgen::JsLocal<'_>,
) -> JsResult<()> {
    let global = cx.global();
    let promise = promise.to_js();
    let Some(promise) = promise.as_any_promise() else {
        return Err(global.throw_invalid_arguments(format_args!("Expected a promise")));
    };
    promise.set_handled(global.vm());
    global
        .bun_vm()
        .wait_for_promise(promise)
        .map_err(|stopped| stopped.throw(global))?;
    match promise.status() {
        PromiseStatus::Rejected => Err(global.throw_value(promise.result(global.vm()))),
        _ => Ok(()),
    }
}

/// Testing API to expose event loop state
pub(crate) fn get_active_tasks(
    heap: &crate::bindgen::JsHeap<'_>,
) -> crate::generated_bindgen::event_loop::ActiveTasks {
    // SAFETY: only the VM is taken from it.
    let vm_ref = unsafe { heap.global() }.bun_vm();
    let event_loop = vm_ref.event_loop();
    crate::generated_bindgen::event_loop::ActiveTasks {
        active_tasks: vm_ref.active_tasks.get(),
        tasks: event_loop.queued_task_count(),
        immediate_tasks: event_loop.immediate_task_count(),
        concurrent_tasks_empty: event_loop.concurrent_tasks.is_empty(),
        loop_active: vm_ref
            .event_loop_handle
            .get()
            .is_some_and(|h| h.is_active()),
        event_loop_alive: vm_ref.is_event_loop_alive(),
        concurrent_ref: event_loop.concurrent_ref.load(Ordering::SeqCst),
        num_polls: uws::Loop::get().poll_count(),
        iteration: event_loop.usockets_loop().iteration_number(),
        sweep_timer_count: event_loop
            .usockets_loop()
            .internal_loop_data
            .sweep_timer_count(),
        sweep_deadline: event_loop
            .usockets_loop()
            .internal_loop_data
            .sweep_next_tick_ns() as f64,
    }
}

// HOST_EXPORT(Bun__EventLoop__runCallback2, c)
pub fn event_loop_run_callback2(
    global: &JSGlobalObject,
    callback: JSValue,
    this_value: JSValue,
    arg0: JSValue,
    arg1: JSValue,
) {
    // The webview backends' callbacks: a WebView has no context of its own.
    global.bun_vm().event_loop().run_callback_keep_alive(
        crate::ContextId::NONE,
        callback,
        global,
        this_value,
        &[arg0, arg1],
    );
}

// HOST_EXPORT(Bun__EventLoop__enter, c)
pub fn event_loop_enter(global: &JSGlobalObject) {
    global.bun_vm().event_loop().enter();
}

// HOST_EXPORT(Bun__EventLoop__exit, c)
pub fn event_loop_exit(global: &JSGlobalObject) {
    global.bun_vm().event_loop().exit();
}

// ──────────────────────────────────────────────────────────────────────────
// `bun_event_loop::any_event_loop::js` extern impls
//
// `AnyEventLoop` / `EventLoopHandle` live in the lower-tier `bun_event_loop`
// crate and cannot name `jsc::EventLoop`.
// Rather than a runtime-registered vtable, the low tier declares
// these as `extern "Rust"` and the bodies live here, resolved at link time —
// hardcoded, single consumer. Each slot casts the erased `*mut ()` owner back
// to `*mut EventLoop` and forwards to the real method.
// ──────────────────────────────────────────────────────────────────────────

// `this: *mut EventLoop` — owner was erased from a live `*mut EventLoop` in
// `__bun_js_event_loop_current` / `EventLoopHandle::js`. All calls run on the
// JS thread.
bun_event_loop::link_impl_JsEventLoop! {
    Jsc for EventLoop => |this| {
        iteration_number() => (*this).usockets_loop().iteration_number()
            + (*this).task_drains.load(Ordering::Relaxed),
        uws_loop() => (*this).usockets_loop(),
        event_loop_ctx() => (*this).event_loop_ctx(),
        tick() => (*this).tick(),
        auto_tick() => (*this).auto_tick(),
        auto_tick_active() => (*this).auto_tick_active(),
        global_object() => (*this).global.get().map_or(core::ptr::null_mut(), |p| p.as_ptr().cast()),
        bun_vm() => (*this).virtual_machine.as_ptr().cast(),
        enter() => (*this).enter(),
        exit() => (*this).exit(),
        enqueue_task(task) => (*this).enqueue_task(task),
        enqueue_task_after_yield(task) => (*this).enqueue_task_after_yield(task),
        js_poster() => (*this).js_poster(),
        env() => (*this).vm_ref().transpiler.get().env,
    }
}

// A spawnSync loop differs from its VM's in the loop alone.
bun_io::link_impl_EventLoopCtx! {
    SpawnSync for EventLoop => |this| {
        loop_() => (*this).usockets_loop(),
        file_polls_ptr() => (*this).vm_ref().loop_ctx().file_polls_ptr(),
        // The VM takes what it counts off its own loop, and nothing a spawnSync call makes asks for this.
        increment_pending_unref_counter() => unreachable!(),
        after_event_loop_callback() =>
            (*this).vm_ref().loop_ctx().after_event_loop_callback(),
        set_after_event_loop_callback(cb, ctx) =>
            (*this).vm_ref().loop_ctx().set_after_event_loop_callback(cb, ctx),
        pipe_read_scratch() => (*this).vm_ref().loop_ctx().pipe_read_scratch(),
    }
}

#[unsafe(no_mangle)]
pub(crate) fn __bun_js_event_loop_current() -> *mut () {
    VirtualMachine::get().event_loop_ptr()
}
