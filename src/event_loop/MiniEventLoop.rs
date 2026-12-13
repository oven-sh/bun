//! MiniEventLoop: A lightweight event loop for non-JavaScript contexts
//!
//! This is a simplified version of jsc.EventLoop that provides event loop functionality
//! without requiring a JavaScript runtime. It enables code reuse between JavaScript-enabled
//! contexts (like `bun run`) and JavaScript-free contexts (like `bun build`, `bun install`,
//! and the Bun Shell).
//!
//! Key characteristics:
//! - Wraps the uSockets event loop, same as jsc.EventLoop
//! - Supports concurrent task execution via thread pools
//! - Provides file polling capabilities for watching filesystem changes
//! - Manages stdout/stderr streams without JavaScript bindings
//! - Handles environment variable loading and management
//!
//! Use cases:
//! - Build processes that need async I/O without JavaScript execution
//! - Package installation with concurrent network requests
//! - Shell command execution with proper I/O handling
//! - Any Bun subsystem that needs event-driven architecture without JS overhead

#[cfg(not(windows))]
use core::cell::OnceCell;
use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicPtr, Ordering};

use bun_collections::linear_fifo::{DynamicBuffer, LinearFifo};
use bun_core::UnwrapOrOom as _;
use bun_dotenv::{self as dotenv, Loader as DotEnvLoader};
#[cfg(not(windows))]
use bun_io::file_poll::Store as FilePollStore;
use bun_ptr::Unique;
use bun_threading::UnboundedQueue;
use bun_uws::Loop as UwsLoop;

use crate::AnyTaskWithExtraContext::{AnyTaskWithExtraContext, MiniTask};
// MOVE-IN: EventLoopHandle relocated from bun_jsc — see AnyEventLoop.rs.
use crate::EventLoopHandle;

/// Intrusive MPSC queue over `AnyTaskWithExtraContext` linked via its `.next` field.
type ConcurrentTaskQueue = UnboundedQueue<Node>;
type Node = Unique<AnyTaskWithExtraContext>;

bun_core::intrusive_field!(AnyTaskWithExtraContext, next: bun_threading::Link<Self>);

/// FIFO of the nodes of queued tasks.
type Queue = LinearFifo<Node, DynamicBuffer<Node>>;

/// The part of a [`MiniEventLoop`] that other threads use.
pub struct Inbox {
    tasks: ConcurrentTaskQueue,
    uws_loop: AtomicPtr<UwsLoop>,
}

/// Shared borrows only: what a tick runs reaches the loop again, and other threads post to it.
pub struct MiniEventLoop {
    tasks: RefCell<Queue>,
    pub inbox: Inbox,
    pub loop_: &'static UwsLoop,
    #[cfg(not(windows))]
    file_polls: OnceCell<Box<FilePollStore>>,
    /// `NonNull` so that [`EventLoopHandle::env`] can hand out a `*mut` with mutable provenance.
    env: Option<NonNull<DotEnvLoader>>,
    /// `init_global` allocated `env`.
    owns_env: bool,
    #[cfg(not(windows))]
    has_file_polls_to_free: Cell<bool>,
    #[cfg(not(windows))]
    pipe_read_scratch: Box<bun_io::PipeReadScratch>,
}

thread_local! {
    /// What `init_global` allocated on this thread, until `free_global`.
    static GLOBAL: Cell<Option<NonNull<MiniEventLoop>>> = const { Cell::new(None) };
}

/// Returns this thread's loop. `env` only counts for the call that makes it.
pub fn init_global(env: Option<&'static mut DotEnvLoader>) -> &'static MiniEventLoop {
    if let Some(global) = GLOBAL.get() {
        // SAFETY: only `free_global` frees it, and its caller does not use the loop again.
        return unsafe { global.as_ref() };
    }
    let mut global = MiniEventLoop::init();

    // The process-global loader is stored as `AtomicPtr<Loader>`.
    global.env = env
        .map(NonNull::from)
        .or_else(|| NonNull::new(dotenv::INSTANCE.load(Ordering::Acquire)));
    if global.env.is_none() {
        global.env = Some(bun_core::heap::into_raw_nn(Box::new(DotEnvLoader::init())));
        global.owns_env = true;
    }

    let allocation = bun_core::heap::into_raw_nn(Box::new(global));
    // SAFETY: as above.
    let global: &'static MiniEventLoop = unsafe { allocation.as_ref() };
    EventLoopHandle::init_mini(global).set_as_parent_of(global.loop_);

    GLOBAL.set(Some(allocation));
    global
}

/// Frees what `init_global` created on this thread: the loop it returned, and the thread's uSockets loop. For a thread
/// that ends before the process does. Nothing else frees them then, and nothing refers to them anymore.
///
/// # Safety
/// Whatever was registered on the loop is closed, and neither the loop nor its uSockets loop is used afterwards.
pub unsafe fn free_global() {
    let Some(global) = GLOBAL.take() else {
        return;
    };
    // SAFETY: the caller's contract. `init_global` allocated `global`.
    unsafe {
        bun_uws::free_thread_loop();
        bun_core::heap::destroy(global.as_ptr());
    }
}

impl MiniEventLoop {
    /// Raw pointer to the `DotEnv::Loader` backref.
    ///
    /// Returns `None` until [`init_global`] populates it. Neither a `&`- nor
    /// a `&mut`-returning accessor is provided: the loader may be shared via
    /// the process-global `dotenv::INSTANCE` (and `Transpiler::env`), and
    /// other safe paths materialize `&mut DotEnvLoader` from the same
    /// allocation via raw deref.
    /// Handing out a long-lived `&DotEnvLoader` here would let safe code hold
    /// it across one of those `&mut` paths → aliased `&`/`&mut` UB. Callers
    /// deref the returned `NonNull` for a tightly-scoped borrow under their
    /// own SAFETY contract instead.
    ///
    /// SAFETY (invariant): when `Some`, points to a thread-/process-lifetime
    /// loader set in `init_global` that outlives `self` (never freed).
    #[inline]
    pub(crate) fn env_ptr(&self) -> Option<NonNull<DotEnvLoader>> {
        self.env
    }

    pub fn on_after_event_loop(&self) {
        #[cfg(not(windows))]
        if self.has_file_polls_to_free.get()
            && let Some(polls) = self.file_polls.get()
        {
            self.has_file_polls_to_free.set(false);
            // SAFETY: called after the tick has dispatched its events.
            unsafe { polls.process_deferred_frees() };
        }
    }

    #[cfg(not(windows))]
    fn file_polls(&self) -> &FilePollStore {
        self.file_polls
            .get_or_init(|| Box::new(FilePollStore::init()))
    }

    pub(crate) fn init() -> MiniEventLoop {
        let loop_: &UwsLoop = UwsLoop::get();
        MiniEventLoop {
            tasks: RefCell::new(Queue::init()),
            inbox: Inbox {
                tasks: ConcurrentTaskQueue::default(),
                uws_loop: AtomicPtr::new(core::ptr::from_ref(loop_).cast_mut()),
            },
            loop_,
            #[cfg(not(windows))]
            file_polls: OnceCell::new(),
            env: None,
            owns_env: false,
            #[cfg(not(windows))]
            has_file_polls_to_free: Cell::new(false),
            #[cfg(not(windows))]
            pipe_read_scratch: Box::new(bun_io::PipeReadScratch::new()),
        }
    }

    /// Moves what was posted into `tasks`, and returns how many are waiting there.
    fn tick_concurrent(&self) -> usize {
        let mut tasks = self.tasks.borrow_mut();
        let concurrent = self.inbox.tasks.pop_batch();
        tasks
            .ensure_unused_capacity(concurrent.len())
            .unwrap_or_oom();
        for task in concurrent {
            tasks.write_item(task).unwrap_or_oom();
        }
        tasks.readable_length()
    }

    #[inline]
    pub fn tick_once(&self, context: *mut c_void) {
        self.wait_for_tasks();
        self.run_tasks(context);
    }

    pub fn has_tasks(&self) -> bool {
        self.tick_concurrent() > 0
    }

    /// Runs none of them, and may return without any.
    pub fn wait_for_tasks(&self) {
        if !self.has_tasks() {
            self.loop_.inc();
            self.loop_.tick();
            self.loop_.dec();
            self.on_after_event_loop();
        }
    }

    fn run_tasks(&self, context: *mut c_void) {
        loop {
            // The `RefMut` is dropped before the callback, which may re-enter the loop.
            let Some(task) = self.tasks.borrow_mut().read_item() else {
                return;
            };
            let ctx = task.ctx.expect("ctx is non-null");
            (task.callback)(ctx.as_ptr(), context.cast());
        }
    }

    pub(crate) fn tick_without_idle(&self, context: *mut c_void) {
        loop {
            let _ = self.tick_concurrent();
            self.run_tasks(context);

            self.loop_.tick_without_idle();

            if self.tick_concurrent() == 0 {
                break;
            }
        }
        self.on_after_event_loop();
    }

    /// The caller supplies `field_offset = core::mem::offset_of!(C, <field>)` of the
    /// embedded `AnyTaskWithExtraContext`.
    ///
    /// # Safety
    /// `field_offset == offset_of!(C, <field>)` where `<field>: AnyTaskWithExtraContext`,
    /// and `ctx` is non-null and outlives the queued task (intrusive node; ownership stays
    /// with caller). The field is in no queue, and nothing uses it until `callback` is called.
    pub unsafe fn enqueue_task_concurrent_with_extra_ctx<C, P>(
        &self,
        ctx: *mut C,
        callback: fn(*mut C, *mut P),
        field_offset: usize,
    ) {
        // SAFETY: fn contract. The two `fn` types differ in their pointees alone.
        unsafe {
            let task = ctx.byte_add(field_offset).cast::<AnyTaskWithExtraContext>();
            task.write(AnyTaskWithExtraContext {
                ctx: NonNull::new(ctx.cast()),
                callback: bun_ptr::cast_fn_ptr::<fn(*mut C, *mut P), fn(*mut (), *mut ())>(
                    callback,
                ),
                next: bun_threading::Link::new(),
            });
            self.inbox.enqueue_task_concurrent(Unique::from_raw(task));
        }
    }
}

impl Inbox {
    /// For a task that `node` returns a field of.
    pub fn post_intrusive<T: MiniTask>(
        &self,
        task: Box<T>,
        node: impl FnOnce(&mut T) -> &mut AnyTaskWithExtraContext,
    ) {
        let task = bun_core::heap::into_raw_nn(task);
        // SAFETY: nothing else can reach the box before the callback takes it back.
        let mut node = unsafe { Unique::from_raw(node(&mut *task.as_ptr())) };
        *node = AnyTaskWithExtraContext {
            ctx: Some(task.cast()),
            callback: |task, _| {
                // SAFETY: this is `ctx`, the box given up above, and a queued node runs once.
                unsafe { bun_core::heap::take(task.cast::<T>()) }.run_from_main_thread();
            },
            next: bun_threading::Link::new(),
        };
        self.enqueue_task_concurrent(node);
    }

    fn enqueue_task_concurrent(&self, task: Node) {
        // Read before the push, after which a bundle can finish and drop `self`.
        let uws_loop = self.uws_loop.load(Ordering::Relaxed);
        self.tasks.push(task);
        // SAFETY: the main and bundle threads never call `free_thread_loop`. `Loop` is `!Sync`, but
        // any thread may wake it.
        unsafe { bun_uws::us_wakeup_loop(uws_loop) };
    }
}

// ───────────── EventLoopCtx adapter (bun_io cycle-break) ─────────────────
// `bun_io::file_poll::Store::put` and friends take an erased `EventLoopCtx`
// instead of naming `MiniEventLoop`/`VirtualMachine` directly. This crate owns
// `MiniEventLoop`, so the Mini-side vtable lives here. The Js-side vtable lives
// in `bun_runtime` (it must name `jsc::VirtualMachine`).

bun_io::link_impl_EventLoopCtx! {
    Mini for MiniEventLoop => |this| {
        loop_() => this.loop_,
        file_polls() => this.file_polls(),
        // Mini has no pending_unref_counter; the upstream deliberately panics.
        increment_pending_unref_counter() => panic!("FIXME TODO"),
        free_file_polls_after_tick() => this.has_file_polls_to_free.set(true),
        pipe_read_scratch() => &this.pipe_read_scratch,
    }
}

impl MiniEventLoop {
    #[inline]
    pub fn as_event_loop_ctx(&'static self) -> bun_io::EventLoopCtx {
        bun_io::EventLoopCtx::from_static(self)
    }
}

impl Drop for MiniEventLoop {
    fn drop(&mut self) {
        // `tasks.deinit()` is implicit via Queue's Drop.
        debug_assert!(self.inbox.tasks.is_empty());
        if let Some(env) = self.env.take().filter(|_| self.owns_env) {
            // SAFETY: `init_global` allocated it, and only this loop hands it out.
            unsafe { bun_core::heap::destroy(env.as_ptr()) };
        }
    }
}
