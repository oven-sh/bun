//! Implements the event loop part of libuv's API for N-API addons:
//! `uv_default_loop`, the `uv_async_t`, `uv_idle_t`, `uv_prepare_t`, `uv_check_t`, `uv_poll_t`
//! and `uv_timer_t` handles, `uv_queue_work`, and the `uv_handle_t` functions.
//! Every other `uv_*` symbol is a crash stub (uv_stubs.rs) or needs no loop
//! (uv-polyfills.c, uv_windows.rs). Bun doesn't run a libuv loop, so these
//! functions run on the VM's event loop. They follow libuv's ABI and
//! threading rules:
//!
//! - The addon allocates each handle or request and reads `data`, `loop` and
//!   `type` from it ([`UvHandle`], [`UvReq`]). Bun owns the fields after those.
//! - Only `uv_async_send` and `uv_queue_work` are thread-safe, but no call is bound to a thread. A handle is valid
//!   until its `close_cb` has run, and a request until its `after_work_cb` has run.
//! - A `uv_loop_t*` points to a [`UvLoop`]. Each VM has one. Only `data` (and `iocp` on Windows) is ABI.
//! - `uv_async_send` sets the handle's `pending` flag and posts at most one
//!   dispatch task per loop through the VM's [`VmHandle`], where libuv writes to an
//!   eventfd. The task walks the loop's handles on the JS thread like `uv__async_io`.
//! - `auto_tick` (jsc_hooks.rs) runs idle and prepare handles before it polls and
//!   check handles after. It doesn't block while an idle handle is started.
//! - A timer is an [`EventLoopTimer`] in the VM's timer heap. It's too big for the
//!   handle, so it's heap-allocated in a [`UvTimerNode`].
//! - The loop's [`Poller`] watches the sockets of started poll handles.
//! - `uv_queue_work` schedules a [`Job`] that runs `work_cb` on the thread pool and
//!   `after_work_cb` when it completes.
//! - A handle keeps the process alive while it is started and ref'd ([`RefState`]).

use bun_sort::SharedSort;
use core::cell::Cell;
use core::convert::Infallible;
use core::ffi::{c_int, c_uint, c_void};
use core::marker::PhantomData;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicI32, AtomicPtr, AtomicU8, AtomicU32, Ordering, fence};

use bun_collections::HashMap;
use bun_core::{Timespec, TimespecMockMode};
use bun_event_loop::{ContextId, TaskTag, Taskable, task_tag};
use bun_jsc::event_loop::{ConcurrentTaskItem as ConcurrentTask, Stopped};
use bun_jsc::job::{OwnedJob, Running};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, Job, JsError, JsResult, JsThread, Posted, VmHandle};
use bun_ptr::{AliasableBox, CellExt};
use bun_sys::UV_E;
use bun_threading::Guarded;
use bun_threading::work_pool::WorkPool;

use super::uv_poller::{Events, Outcome, Poller, Ready, Socket};
use crate::jsc_hooks::{RuntimeState, runtime_state, try_runtime_state};
use crate::timer::{EventLoopTimer, EventLoopTimerState, EventLoopTimerTag};

bun_output::declare_scope!(uv, hidden);

unsafe extern "C" {
    /// Returns null while the GC is sweeping. `HandleScopeImpl__close` accepts null.
    safe fn HandleScopeImpl__open(global: &JSGlobalObject) -> *mut c_void;
    fn HandleScopeImpl__close(global: &JSGlobalObject, scope: *mut c_void);
}

/// Holds a handle scope open while an addon's callback runs on the JS thread. Node's
/// headers inline `v8::HandleScope`, so the addon's own scopes keep their handles in
/// the scope Bun opened.
struct CallbackScope<'a> {
    global: &'a JSGlobalObject,
    scope: *mut c_void,
}

impl<'a> CallbackScope<'a> {
    fn open(global: &'a JSGlobalObject) -> CallbackScope<'a> {
        CallbackScope {
            global,
            scope: HandleScopeImpl__open(global),
        }
    }
}

impl Drop for CallbackScope<'_> {
    fn drop(&mut self) {
        // SAFETY: `scope` came from `HandleScopeImpl__open` on `global`, and the addon
        // closed the scopes it opened inside it.
        unsafe { HandleScopeImpl__close(self.global, self.scope) };
    }
}

/// Runs an addon's callback from outside a task, then its microtasks, and reports what it threw.
fn run_callback(vm: &VirtualMachine, call: impl FnOnce()) -> Result<(), Stopped> {
    let global = vm.global();
    {
        let _scope = vm.enter_event_loop_scope();
        let _handles = CallbackScope::open(global);
        call();
    }
    if global.has_exception() {
        return bun_jsc::task::report_error_or_terminate(global, JsError::Thrown);
    }
    Ok(())
}

const UV_EINVAL: c_int = -UV_E::INVAL;
const UV_EBUSY: c_int = -UV_E::BUSY;
const UV_ECANCELED: c_int = -UV_E::CANCELED;
const UV_EEXIST: c_int = -UV_E::EXIST;

// Indexes into uv.h's `UV_HANDLE_TYPE_MAP` and `UV_REQ_TYPE_MAP`.
const UV_ASYNC: c_uint = 1;
const UV_CHECK: c_uint = 2;
const UV_IDLE: c_uint = 6;
const UV_POLL: c_uint = 8;
const UV_PREPARE: c_uint = 9;
const UV_TIMER: c_uint = 13;
const UV_WORK: c_uint = 7;

// Same `flags` value as libuv (src/uv-common.h).
const UV_HANDLE_CLOSING: c_uint = 0x01;

/// `sizeof` and `offsetof` values of the 64-bit headers. uv-polyfills.c asserts the same values.
mod layout {
    pub(super) const HANDLE_SIZE: usize = 96;
    pub(super) const ASYNC_CB_OFFSET: usize = if cfg!(windows) { 208 } else { 96 };
    pub(super) const ASYNC_SIZE: usize = if cfg!(windows) { 224 } else { 128 };
    pub(super) const WATCHER_CB_OFFSET: usize = if cfg!(windows) { 112 } else { 96 };
    pub(super) const WATCHER_SIZE: usize = 120;
    pub(super) const TIMER_CB_OFFSET: usize = if cfg!(windows) { 152 } else { 96 };
    pub(super) const TIMER_SIZE: usize = if cfg!(windows) { 160 } else { 152 };
    pub(super) const POLL_SOCKET_OFFSET: usize = if cfg!(windows) { 104 } else { 152 };
    pub(super) const MIN_POLL_SIZE: usize = 160;
    pub(super) const REQ_SIZE: usize = if cfg!(windows) { 112 } else { 64 };
    pub(super) const WORK_SIZE: usize = if cfg!(windows) { 176 } else { 128 };
}

type UvAsyncCb = unsafe extern "C" fn(*mut UvAsync);
/// `uv_idle_cb`, `uv_prepare_cb` and `uv_check_cb` all have this signature.
type UvWatcherCb = unsafe extern "C" fn(*mut UvWatcher);
type UvTimerCb = unsafe extern "C" fn(*mut UvTimer);
type UvPollCb = unsafe extern "C" fn(*mut UvPoll, status: c_int, events: c_int);
type UvCloseCb = unsafe extern "C" fn(*mut UvHandle);
type UvWorkCb = unsafe extern "C" fn(*mut UvWork);
type UvAfterWorkCb = unsafe extern "C" fn(*mut UvWork, c_int);

/// Tracks whether a handle keeps the loop alive. Like in libuv, it does while it's
/// both started (`uv_is_active`) and ref'd (`uv_has_ref`, the default).
struct RefState(AtomicU8);

impl RefState {
    const ACTIVE: u8 = 1;
    const REFERENCED: u8 = 2;

    fn new() -> RefState {
        RefState(AtomicU8::new(Self::REFERENCED))
    }

    fn has(&self, flag: u8) -> bool {
        self.0.load(Ordering::SeqCst) & flag != 0
    }

    /// Returns the change of the loop's keep-alive count.
    fn set(&self, flag: u8, value: bool) -> i32 {
        let update = |flags| if value { flags | flag } else { flags & !flag };
        let old = self.0.update(Ordering::SeqCst, Ordering::SeqCst, update);
        let count = |flags| i32::from(flags == Self::ACTIVE | Self::REFERENCED);
        count(update(old)) - count(old)
    }
}

// ──────────────────────────────────────────────────────────────────────────
// uv_loop_t
// ──────────────────────────────────────────────────────────────────────────

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
enum DispatchState {
    /// No dispatch task is queued.
    Idle = 0,
    /// A dispatch task is queued, or the running one will queue another.
    Pending = 1,
}

/// Backs `uv_loop_t`. It's a field of the VM's `RuntimeState`, so it lives exactly
/// as long as the VM ([`Self::of_vm`]).
#[repr(C)]
pub(crate) struct UvLoop {
    /// `uv_loop_t.data`. Only the addon reads and writes it. Must be at offset 0 like in uv.h.
    data: Cell<*mut c_void>,
    #[cfg(windows)]
    reserved: [usize; 6],
    /// `uv_loop_t.iocp`, which some addons read. Always `INVALID_HANDLE_VALUE`.
    #[cfg(windows)]
    iocp: bun_sys::windows::HANDLE,
    shared: UvLoopShared,
    /// Async handles that are initialized and not closed.
    asyncs: HandleList<AsyncFields>,
    /// The [`UvWorkJob`]s of this thread.
    work_count: Cell<u32>,
    /// libuv calls `async_cb` and `after_work_cb` from its poll, so the check handles run right after them.
    is_check_due: Cell<bool>,
    /// Handles taken from [`UvLoopShared::closing`].
    closing_batch: Cell<Vec<Closing>>,
    idles: WatcherList,
    prepares: WatcherList,
    checks: WatcherList,
    polls: Guarded<Polls>,
    poller: Poller,
}

const _: () = assert!(core::mem::offset_of!(UvLoop, data) == 0);
#[cfg(windows)]
const _: () = assert!(core::mem::offset_of!(UvLoop, iocp) == 56);

/// The part of the loop that any thread can use.
struct UvLoopShared {
    handle: VmHandle,
    dispatch_state: AtomicU8,
    /// Even. The next send gets the number after it.
    send_order: AtomicI32,
    /// A stack, as in libuv.
    closing: Guarded<Vec<Closing>>,
}

/// A handle that waits for its `close_cb`.
type Closing = (AtomicPtr<UvHandle>, UvCloseCb);

/// `ExitProcess` ends the other threads wherever they are, and then runs the destructors of addons.
fn has_ended_other_threads() -> bool {
    #[cfg(windows)]
    #[link(name = "ntdll")]
    unsafe extern "system" {
        safe fn RtlDllShutdownInProgress() -> u8;
    }
    #[cfg(windows)]
    return RtlDllShutdownInProgress() != 0;
    #[cfg(not(windows))]
    false
}

const fn assert_sync<T: Sync>() {}
const _: () = assert_sync::<UvLoopShared>();

impl UvLoopShared {
    /// Queues the dispatch task unless one is already queued.
    fn schedule_dispatch(&self) {
        let prev = self
            .dispatch_state
            .swap(DispatchState::Pending as u8, Ordering::SeqCst);
        if prev == DispatchState::Idle as u8 {
            self.post_dispatch();
        }
    }

    fn is_loop_thread(&self) -> bool {
        try_runtime_state()
            .is_some_and(|state| core::ptr::eq(&raw const state.uv_loop.shared, self))
    }

    fn add_keep_alive(&self, delta: i32) {
        if delta == 0 {
            return;
        }
        if !self.is_loop_thread() {
            self.handle.add_keep_alive(delta);
        } else if delta > 0 {
            VirtualMachine::get().event_loop().ref_keep_alive();
        } else {
            VirtualMachine::get().event_loop().unref_keep_alive();
        }
    }

    /// Posts the dispatch task. The state is `Pending`, so no other thread posts one.
    fn post_dispatch(&self) {
        if let Posted::Refused(()) = self.handle.post::<UvLoop>(()) {
            // The VM is gone, so drop the callback like a closed libuv loop does.
            self.dispatch_state
                .store(DispatchState::Idle as u8, Ordering::SeqCst);
        }
    }
}

type Handles<T> = Vec<NonNull<UvHandle<T>>>;

/// Lists handles for a walk whose callbacks add and remove handles.
struct HandleList<T> {
    /// The listed handles, and in reverse order those that the running walk hasn't reached yet.
    handles: Guarded<[Handles<T>; 2]>,
    /// Saves every iteration of the event loop the lock.
    is_empty: AtomicBool,
}

impl<T> HandleList<T> {
    fn new() -> Self {
        HandleList {
            handles: Guarded::default(),
            is_empty: AtomicBool::new(true),
        }
    }

    fn update<R>(&self, f: impl FnOnce(&mut Handles<T>, &mut Handles<T>) -> R) -> R {
        let mut handles = self.handles.lock();
        let [listed, walking] = &mut *handles;
        let result = f(listed, walking);
        self.is_empty.store(listed.is_empty(), Ordering::Relaxed);
        result
    }

    /// # Safety
    /// The list belongs to `handle`'s loop, and `handle` is removed before its `close_cb` runs.
    unsafe fn add(&self, handle: &HandleRef<'_, T>) {
        self.update(|listed, _| listed.push(handle.ptr));
    }

    /// SAFETY: same as [`Self::add`].
    unsafe fn prepend(&self, handle: &HandleRef<'_, T>) {
        self.update(|listed, _| listed.insert(0, handle.ptr));
    }

    /// Uses `retain` because a handle that was initialized twice is in the list twice.
    fn remove(&self, handle: &HandleRef<'_, T>) {
        if has_ended_other_threads() {
            return;
        }
        self.update(|listed, walking| {
            for handles in [listed, walking] {
                handles.retain(|h| *h != handle.ptr);
            }
        });
    }

    fn is_empty(&self) -> bool {
        self.is_empty.load(Ordering::Relaxed)
    }

    /// Handles added from here on wait for the next walk.
    fn begin_walk(&self) {
        self.update(|listed, walking| {
            debug_assert!(walking.is_empty());
            listed.reverse();
            core::mem::swap(listed, walking);
        });
    }

    /// # Safety
    /// This is the loop's thread, and the caller is done with the handle before the event loop runs another task.
    unsafe fn walk_next(&self) -> Option<HandleRef<'_, T>> {
        let next =
            self.update(|listed, walking| walking.pop().inspect(|&next| listed.push(next)))?;
        // SAFETY: `add`'s contract, and fn contract.
        Some(unsafe { HandleRef::new(next) })
    }

    /// Handles only remain here after a termination.
    fn end_walk(&self) {
        self.update(|listed, walking| listed.extend(walking.drain(..).rev()));
    }
}

/// Lists the started handles of one watcher type. `walk` is libuv's `uv__run_idle` and friends.
struct WatcherList {
    started: HandleList<WatcherFields>,
}

impl WatcherList {
    fn new() -> WatcherList {
        WatcherList {
            started: HandleList::new(),
        }
    }

    fn is_empty(&self) -> bool {
        self.started.is_empty()
    }

    /// Only once an addon has started a handle: `--trim` removes it with the addons.
    #[inline(never)]
    fn walk(&self, vm: &VirtualMachine) {
        bun_removable_features::removable_definition!(NativeAddons, Self::walk);
        if self.is_empty() {
            return;
        }
        self.started.begin_walk();
        // SAFETY: the loop's thread, and the callback is the last use of the handle.
        while let Some(watcher) = unsafe { self.started.walk_next() } {
            let Some(cb) = watcher.body.cb.get() else {
                continue;
            };
            // SAFETY: calls the addon's callback on the loop thread with a handle it started.
            if run_callback(vm, || unsafe { cb(watcher.into_raw()) }).is_err() {
                break;
            }
        }
        self.started.end_walk();
    }
}

impl UvLoop {
    /// Called by `init_runtime_state` on the JS thread, with its VM's [`VmHandle`].
    pub(crate) fn new(handle: VmHandle) -> UvLoop {
        UvLoop {
            data: Cell::new(core::ptr::null_mut()),
            #[cfg(windows)]
            reserved: [0; 6],
            #[cfg(windows)]
            iocp: bun_sys::windows::INVALID_HANDLE_VALUE,
            shared: UvLoopShared {
                handle,
                dispatch_state: AtomicU8::new(DispatchState::Idle as u8),
                send_order: AtomicI32::new(0),
                closing: Guarded::default(),
            },
            asyncs: HandleList::new(),
            work_count: Cell::new(0),
            is_check_due: Cell::new(false),
            closing_batch: Cell::default(),
            idles: WatcherList::new(),
            prepares: WatcherList::new(),
            checks: WatcherList::new(),
            polls: Guarded::default(),
            poller: Poller::default(),
        }
    }

    /// Runs the idle handles, then the prepare handles. `auto_tick` calls this before
    /// it polls. Returns true if the poll must not block.
    pub(crate) fn before_poll(&self, vm: &VirtualMachine) -> bool {
        let is_check_due = self.is_check_due.take() && !self.checks.is_empty();
        if self.idles.is_empty() && self.prepares.is_empty() {
            return is_check_due;
        }
        if !vm.script_allowed() {
            return false;
        }
        self.idles.walk(vm);
        self.prepares.walk(vm);
        is_check_due || !self.idles.is_empty()
    }

    /// Runs the check handles. `auto_tick` calls this after it polls.
    pub(crate) fn after_poll(&self, vm: &VirtualMachine) {
        if !self.checks.is_empty() && vm.script_allowed() {
            self.checks.walk(vm);
        }
    }

    fn watchers(&self, type_: c_uint) -> &WatcherList {
        match type_ {
            UV_IDLE => &self.idles,
            UV_PREPARE => &self.prepares,
            _ => {
                debug_assert_eq!(type_, UV_CHECK);
                &self.checks
            }
        }
    }

    /// Returns `vm`'s loop. Returns null after
    /// `VirtualMachine::drop`, which clears the field before freeing the state.
    ///
    /// # Safety
    /// `vm` hasn't been freed (the main thread's VM never is). Any thread can call
    /// this because only `drop` writes `runtime_state`, after the cleanup hooks in which an addon stops its threads.
    pub(crate) unsafe fn of_vm(vm: *const VirtualMachine) -> *mut UvLoop {
        // SAFETY: fn contract.
        let state = unsafe { (*vm).runtime_state.get() }.cast::<RuntimeState>();
        if state.is_null() {
            return core::ptr::null_mut();
        }
        // SAFETY: `runtime_state` is `vm`'s boxed `RuntimeState`, and `&raw mut`
        // doesn't create a reference.
        unsafe { &raw mut (*state).uv_loop }
    }

    /// A handle that a `close_cb` closes comes before the others on Windows and after them on POSIX, as in libuv.
    fn pop_closing(&self) -> Option<Closing> {
        let mut closing = self.shared.closing.lock();
        if cfg!(windows) {
            return closing.pop();
        }
        self.closing_batch.with_taken(|batch| {
            if batch.is_empty() {
                core::mem::swap(batch, &mut *closing);
            }
            batch.pop()
        })
    }

    /// Runs the task that `schedule_dispatch` posted.
    pub(crate) fn dispatch(&self, vm: &VirtualMachine) {
        // A send during the pass posts the next one ahead of what its thread posts later.
        self.shared
            .dispatch_state
            .store(DispatchState::Idle as u8, Ordering::SeqCst);
        let unsynced = core::mem::take(&mut self.polls.lock().unsynced);
        for socket in unsynced {
            // The registration can be of a closed socket that had the same number.
            #[cfg(windows)]
            self.poller.unregister(socket);
            if let Err(status) = self.sync_poll(socket) {
                self.run_poll(vm, (socket, Outcome::Error(status)));
            }
        }
        // A stopping VM runs callbacks only while it waits for a `work_cb`, which may wait for them.
        if vm.script_allowed() || (self.work_count.get() > 0 && completes_work_at_exit(vm)) {
            self.run_pass(vm.global());
        }
    }

    /// Calls `async_cb` for every handle that was sent, like libuv's `uv__async_io`.
    fn run_pass(&self, global: &JSGlobalObject) {
        self.asyncs.begin_walk();
        let send_order = self.shared.send_order.load(Ordering::SeqCst);
        let age = |async_: &AsyncFields| match async_.pending.load(Ordering::SeqCst) {
            0 => i32::MIN,
            pending => send_order.wrapping_sub(pending),
        };
        // On Windows libuv calls back in the order of the sends.
        if cfg!(windows) {
            self.asyncs.update(|_, walking| {
                walking.shared_sort_by_cached_key(|&async_| {
                    // SAFETY: a listed handle is live.
                    age(&unsafe { HandleRef::new(async_) }.body)
                });
            });
        }
        // SAFETY: the loop's thread, and the callback is the last use of the handle.
        while let Some(async_) = unsafe { self.asyncs.walk_next() } {
            if cfg!(windows) && age(&async_.body) < 0 {
                continue;
            }
            if async_.body.pending.swap(0, Ordering::SeqCst) == 0 {
                continue;
            }
            self.is_check_due.set(true);
            // Pairs with the fence in `uv_async_send`.
            fence(Ordering::SeqCst);
            bun_output::scoped_log!(uv, "uv_async_t {:?}: async_cb", async_.ptr);
            if let Some(async_cb) = async_.body.async_cb {
                let _handles = CallbackScope::open(global);
                // SAFETY: calls the addon's callback on the loop thread with the
                // handle it initialized.
                unsafe { async_cb(async_.into_raw()) };
            }
            if global.has_exception()
                && bun_jsc::task::report_error_or_terminate(global, JsError::Thrown).is_err()
            {
                // For the handles not reached: a `work_cb` may wait for them.
                self.shared.schedule_dispatch();
                break;
            }
        }
        self.asyncs.end_walk();
    }
}

impl Taskable for UvLoop {
    const TAG: TaskTag = task_tag::UvLoopDispatch;
    /// The task is for the loop of the VM that gets it.
    type Payload = ();
    fn release_unrun((): ()) {
        runtime_state().uv_loop.dispatch(VirtualMachine::get());
    }
    /// The task covers every addon's handles, so it isn't tied to one context.
    fn context((): &()) -> ContextId {
        ContextId::NONE
    }
}

/// Implements `uv_loop_t* uv_default_loop(void)`. Returns the main thread's loop on
/// every thread, even in a Worker, like Node does. `napi_get_uv_event_loop` returns
/// the Worker's loop.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_default_loop() -> *mut UvLoop {
    let Some(vm) = VirtualMachine::get_main_thread_vm() else {
        return core::ptr::null_mut();
    };
    // SAFETY: the main thread's VM is never freed.
    unsafe { UvLoop::of_vm(vm) }
}

/// Returns `vm`'s loop for `node::GetCurrentEventLoop`, the same one
/// `napi_get_uv_event_loop` returns.
///
/// # Safety
/// Same as [`UvLoop::of_vm`].
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn Bun__VirtualMachine__uvLoop(
    vm: *const VirtualMachine,
) -> *mut UvLoop {
    // SAFETY: fn contract.
    unsafe { UvLoop::of_vm(vm) }
}

// ──────────────────────────────────────────────────────────────────────────
// uv_handle_t / uv_async_t
// ──────────────────────────────────────────────────────────────────────────

/// Matches `UV_HANDLE_FIELDS` + `UV_HANDLE_PRIVATE_FIELDS` (uv.h, uv/unix.h, uv/win.h), which
/// every handle starts with. Addons read `data`, `loop` and `type`. The rest is private.
#[repr(C)]
pub(crate) struct UvHandle<T = ()> {
    data: *mut c_void,
    fields: HandleFields<T>,
}

/// What Bun initializes of a handle. `data` belongs to the addon.
#[repr(C)]
pub(crate) struct HandleFields<T> {
    loop_: NonNull<UvLoop>,
    type_: c_uint,
    /// In the padding after `type`.
    ref_state: RefState,
    /// Replaces `close_cb`, `handle_queue`, `u` and `next_closing` (`endgame_next` on Windows).
    reserved: [*mut c_void; 8],
    flags: Cell<c_uint>,
    /// The fields of the handle's type.
    body: T,
}

const _: () = assert!(core::mem::offset_of!(UvHandle, data) == 0);
const _: () = assert!(core::mem::offset_of!(UvHandle, fields.loop_) == 8);
const _: () = assert!(core::mem::offset_of!(UvHandle, fields.type_) == 16);
const _: () = assert!(core::mem::offset_of!(UvHandle, fields.flags) == 88);
const _: () = assert!(core::mem::size_of::<UvHandle>() == layout::HANDLE_SIZE);

/// An initialized handle that the addon lends to the calling thread. Its callbacks get the pointer it passed.
#[repr(transparent)]
pub(crate) struct HandleRef<'a, T = ()> {
    ptr: NonNull<UvHandle<T>>,
    _marker: PhantomData<&'a HandleFields<T>>,
}

enum AnyHandle<'a> {
    Async(HandleRef<'a, AsyncFields>),
    Poll(HandleRef<'a, PollFields>),
    Timer(HandleRef<'a, TimerFields>),
    Watcher(HandleRef<'a, WatcherFields>),
}

impl<T> HandleRef<'_, T> {
    /// # Safety
    /// `ptr` was initialized as a `T`. While the result lives the loop is alive, `close_cb`
    /// does not run, and other threads write only `data` and the atomics.
    unsafe fn new(ptr: NonNull<UvHandle<T>>) -> Self {
        HandleRef {
            ptr,
            _marker: PhantomData,
        }
    }

    /// Same as libuv's `uv__handle_init`.
    ///
    /// # Safety
    /// `ptr` points to memory for a handle of type `type_`, whose body is a `T`. The addon
    /// keeps it alive until its `close_cb` has run. `loop_` is alive.
    unsafe fn init(
        ptr: NonNull<UvHandle<T>>,
        loop_: NonNull<UvLoop>,
        type_: c_uint,
        body: T,
    ) -> Self {
        let fields = HandleFields {
            loop_,
            type_,
            ref_state: RefState::new(),
            reserved: [core::ptr::null_mut(); 8],
            flags: Cell::new(0),
            body,
        };
        // SAFETY: fn contract.
        unsafe {
            (&raw mut (*ptr.as_ptr()).fields).write(fields);
            HandleRef::new(ptr)
        }
    }

    fn uv_loop(&self) -> &UvLoop {
        // SAFETY: `new`'s contract. Threads other than the loop's use only `shared`, the `HandleList`s, `polls` and the queue of `poller`.
        unsafe { self.loop_.as_ref() }
    }

    fn shared(&self) -> &UvLoopShared {
        // SAFETY: `new`'s contract.
        unsafe { &(*self.loop_.as_ptr()).shared }
    }

    /// Not for timers, which keep [`UvTimerNode::home`] alive.
    fn set_active(&self, active: bool) {
        let delta = self.ref_state.set(RefState::ACTIVE, active);
        self.shared().add_keep_alive(delta);
    }

    /// For a callback of the addon's, after which the handle can be gone.
    fn into_raw(self) -> *mut UvHandle<T> {
        self.ptr.as_ptr()
    }
}

impl<T> core::ops::Deref for HandleRef<'_, T> {
    type Target = HandleFields<T>;
    fn deref(&self) -> &HandleFields<T> {
        // SAFETY: `new`'s contract.
        unsafe { &(*self.ptr.as_ptr()).fields }
    }
}

impl HandleRef<'_> {
    /// Returns `None` if the addon has not initialized the handle.
    fn downcast(&self) -> Option<AnyHandle<'_>> {
        // Not `self.type_`: zeroed memory is not a valid `HandleFields`.
        // SAFETY: `init` wrote `type` together with the body.
        unsafe {
            Some(match (*self.ptr.as_ptr()).fields.type_ {
                UV_ASYNC => AnyHandle::Async(HandleRef::new(self.ptr.cast())),
                UV_POLL => AnyHandle::Poll(HandleRef::new(self.ptr.cast())),
                UV_TIMER => AnyHandle::Timer(HandleRef::new(self.ptr.cast())),
                UV_IDLE | UV_PREPARE | UV_CHECK => {
                    AnyHandle::Watcher(HandleRef::new(self.ptr.cast()))
                }
                _ => return None,
            })
        }
    }

    /// For the functions that libuv implements on `flags` alone, which accept a zeroed handle.
    fn as_initialized(&self) -> Option<&HandleFields<()>> {
        self.downcast().map(|_| &**self)
    }

    fn set_referenced(&self, referenced: bool) {
        let Some(any) = self.downcast() else {
            return;
        };
        let delta = self.ref_state.set(RefState::REFERENCED, referenced);
        match any {
            AnyHandle::Timer(timer) => {
                if let Some(home) = timer.node().and_then(UvTimerNode::home) {
                    home.uv_loop.shared.add_keep_alive(delta);
                }
            }
            _ => self.shared().add_keep_alive(delta),
        }
    }

    /// libuv asserts on the wrong type, but the entry points return `UV_EINVAL`.
    fn as_watcher(&self, type_: c_uint) -> Option<HandleRef<'_, WatcherFields>> {
        match self.downcast() {
            Some(AnyHandle::Watcher(watcher)) if watcher.type_ == type_ => Some(watcher),
            _ => None,
        }
    }

    fn as_timer(&self) -> Option<HandleRef<'_, TimerFields>> {
        match self.downcast() {
            Some(AnyHandle::Timer(timer)) => Some(timer),
            _ => None,
        }
    }
}

impl<T> HandleFields<T> {
    fn is_closing(&self) -> bool {
        self.flags.get() & UV_HANDLE_CLOSING != 0
    }

    fn is_active(&self) -> bool {
        self.ref_state.has(RefState::ACTIVE)
    }
}

/// Matches `struct uv_async_s`. Active from init until close.
type UvAsync = UvHandle<AsyncFields>;

/// Replaces `UV_ASYNC_PRIVATE_FIELDS`.
#[repr(C)]
pub(crate) struct AsyncFields {
    #[cfg(windows)]
    reserved: [usize; 14],
    async_cb: Option<UvAsyncCb>,
    /// Number of senders past their first `pending` check, like libuv's busy counter.
    /// `uv_close` waits for it to reach 0.
    busy: AtomicI32,
    /// A send sets it to its number, the dispatch pass clears it, and `uv_close` sets it permanently.
    pending: AtomicI32,
}

const _: () =
    assert!(core::mem::offset_of!(UvAsync, fields.body.async_cb) == layout::ASYNC_CB_OFFSET);
const _: () = assert!(core::mem::size_of::<UvAsync>() <= layout::ASYNC_SIZE);

impl AsyncFields {
    /// Called by `uv_close`, like libuv's `uv__async_spin`. Makes later sends return
    /// at their first check and waits for the senders already past it, so `close_cb`
    /// can free the handle afterwards.
    fn stop_sends(&self) {
        self.pending.store(1, Ordering::SeqCst);
        let mut spins = 0u32;
        while self.busy.load(Ordering::SeqCst) != 0 {
            spins += 1;
            if spins.is_multiple_of(1000) {
                std::thread::yield_now();
            } else {
                core::hint::spin_loop();
            }
        }
    }
}

/// Implements `int uv_async_init(uv_loop_t*, uv_async_t*, uv_async_cb)`. The handle
/// starts active and ref'd, like in libuv.
///
/// # Safety
/// Same as [`HandleRef::init`], unless a pointer is null. `async_cb` takes the handle.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_async_init(
    loop_: *mut UvLoop,
    handle: *mut UvAsync,
    async_cb: Option<UvAsyncCb>,
) -> c_int {
    let (Some(loop_), Some(handle)) = (NonNull::new(loop_), NonNull::new(handle)) else {
        return UV_EINVAL;
    };
    bun_output::scoped_log!(uv, "uv_async_t {:?}: uv_async_init", handle);
    let body = AsyncFields {
        #[cfg(windows)]
        reserved: [0; 14],
        async_cb,
        busy: AtomicI32::new(0),
        pending: AtomicI32::new(0),
    };
    // SAFETY: fn contract.
    let async_ = unsafe { HandleRef::init(handle, loop_, UV_ASYNC, body) };
    async_.set_active(true);
    // SAFETY: `uv_close` removes it.
    unsafe { async_.uv_loop().asyncs.add(&async_) };
    0
}

/// Implements `int uv_async_send(uv_async_t*)`. Any thread can call this. Sends
/// before the next dispatch coalesce into one callback. After `uv_close` it returns
/// at the first check, like libuv's.
///
/// # Safety
/// `handle` was initialized by `uv_async_init`, its `close_cb` has not run, and its loop is alive.
/// Otherwise its `type` must be readable and not `UV_ASYNC`.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_async_send(handle: *mut UvAsync) -> c_int {
    // SAFETY: fn contract. Nothing writes `type` after init.
    if unsafe { (*handle).fields.type_ } != UV_ASYNC {
        return UV_EINVAL;
    }
    // SAFETY: fn contract. Nothing writes `loop` or `async_cb` after init.
    let (AsyncFields { pending, busy, .. }, loop_) =
        unsafe { (&(*handle).fields.body, (*handle).fields.loop_) };
    // Makes the caller's writes visible to the callback even if this send only reads `pending`.
    fence(Ordering::SeqCst);
    if pending.load(Ordering::SeqCst) != 0 {
        // Already scheduled, or closed.
        return 0;
    }
    let _ = busy.fetch_add(1, Ordering::SeqCst);
    // SAFETY: fn contract.
    let shared = unsafe { &(*loop_.as_ptr()).shared };
    let order = shared.send_order.fetch_add(2, Ordering::SeqCst) | 1;
    if (pending.compare_exchange(0, order, Ordering::SeqCst, Ordering::SeqCst)).is_ok() {
        shared.schedule_dispatch();
    }
    let _ = busy.fetch_sub(1, Ordering::SeqCst);
    0
}

// ──────────────────────────────────────────────────────────────────────────
// uv_idle_t / uv_prepare_t / uv_check_t
// ──────────────────────────────────────────────────────────────────────────

/// Matches `struct uv_idle_s`, `uv_prepare_s` and `uv_check_s`, which have the same layout in uv.h.
type UvWatcher = UvHandle<WatcherFields>;

#[repr(C)]
pub(crate) struct WatcherFields {
    #[cfg(windows)]
    reserved: [usize; 2],
    cb: Cell<Option<UvWatcherCb>>,
}

const _: () =
    assert!(core::mem::offset_of!(UvWatcher, fields.body.cb) == layout::WATCHER_CB_OFFSET);
const _: () = assert!(core::mem::size_of::<UvWatcher>() <= layout::WATCHER_SIZE);

impl UvWatcher {
    /// Implements `uv_{idle,prepare,check}_init`. The handle starts stopped.
    ///
    /// # Safety
    /// Same as [`HandleRef::init`], unless a pointer is null.
    unsafe fn init(loop_: *mut UvLoop, handle: *mut UvWatcher, type_: c_uint) -> c_int {
        let (Some(loop_), Some(handle)) = (NonNull::new(loop_), NonNull::new(handle)) else {
            return UV_EINVAL;
        };
        bun_output::scoped_log!(uv, "uv_handle_t {:?}: init as type {}", handle, type_);
        let body = WatcherFields {
            #[cfg(windows)]
            reserved: [0; 2],
            cb: Cell::new(None),
        };
        // SAFETY: fn contract.
        unsafe { HandleRef::init(handle, loop_, type_, body) };
        0
    }
}

impl HandleRef<'_, WatcherFields> {
    /// Implements `uv_{idle,prepare,check}_start`. No-op on a started or closing
    /// handle, like in libuv. The callback isn't replaced.
    ///
    /// # Safety
    /// `cb` takes the handle.
    unsafe fn start(&self, cb: Option<UvWatcherCb>) -> c_int {
        if self.is_active() || self.is_closing() {
            return 0;
        }
        if cb.is_none() {
            return UV_EINVAL;
        }
        self.body.cb.set(cb);
        let started = &self.uv_loop().watchers(self.type_).started;
        // The most recently started handle runs first: https://github.com/libuv/libuv/issues/3582
        // SAFETY: `uv_close` has not been called yet, and it stops the handle.
        unsafe { started.prepend(self) };
        self.set_active(true);
        0
    }

    /// Implements `uv_{idle,prepare,check}_stop`. `uv_close` calls it too.
    fn stop(&self) {
        if !self.is_active() {
            return;
        }
        self.uv_loop().watchers(self.type_).started.remove(self);
        self.set_active(false);
    }
}

macro_rules! watcher_entry_points {
    ($type_:expr, $init:ident, $start:ident, $stop:ident) => {
        /// See [`UvWatcher::init`].
        ///
        /// # Safety
        /// Same as [`UvWatcher::init`].
        #[unsafe(no_mangle)]
        pub(crate) unsafe extern "C" fn $init(loop_: *mut UvLoop, handle: *mut UvWatcher) -> c_int {
            // SAFETY: fn contract.
            unsafe { UvWatcher::init(loop_, handle, $type_) }
        }

        /// See [`HandleRef::start`].
        ///
        /// # Safety
        /// Same as [`HandleRef::start`].
        #[unsafe(no_mangle)]
        pub(crate) unsafe extern "C" fn $start(
            handle: HandleRef<'_>,
            cb: Option<UvWatcherCb>,
        ) -> c_int {
            let Some(watcher) = handle.as_watcher($type_) else {
                return UV_EINVAL;
            };
            // SAFETY: fn contract.
            unsafe { watcher.start(cb) }
        }

        /// See [`HandleRef::stop`].
        #[unsafe(no_mangle)]
        pub(crate) extern "C" fn $stop(handle: HandleRef<'_>) -> c_int {
            let Some(watcher) = handle.as_watcher($type_) else {
                return UV_EINVAL;
            };
            watcher.stop();
            0
        }
    };
}

watcher_entry_points!(UV_IDLE, uv_idle_init, uv_idle_start, uv_idle_stop);
watcher_entry_points!(
    UV_PREPARE,
    uv_prepare_init,
    uv_prepare_start,
    uv_prepare_stop
);
watcher_entry_points!(UV_CHECK, uv_check_init, uv_check_start, uv_check_stop);

// ──────────────────────────────────────────────────────────────────────────
// uv_timer_t
// ──────────────────────────────────────────────────────────────────────────

/// Matches `struct uv_timer_s`.
type UvTimer = UvHandle<TimerFields>;

/// Replaces libuv's heap node and deadlines.
#[repr(C)]
pub(crate) struct TimerFields {
    #[cfg(unix)]
    timer_cb: Cell<Option<UvTimerCb>>,
    /// `Some` from init to close. An [`EventLoopTimer`] is too big for the handle.
    node: Cell<Option<AliasableBox<UvTimerNode>>>,
    repeat_ms: Cell<u64>,
    #[cfg(windows)]
    reserved: [usize; 5],
    #[cfg(windows)]
    timer_cb: Cell<Option<UvTimerCb>>,
}

const _: () =
    assert!(core::mem::offset_of!(UvTimer, fields.body.timer_cb) == layout::TIMER_CB_OFFSET);
const _: () = assert!(core::mem::size_of::<UvTimer>() <= layout::TIMER_SIZE);

/// Links a `uv_timer_t` into the timer heap. `dispatch.rs` recovers it from
/// `event_loop_timer` when the timer fires.
pub(crate) struct UvTimerNode {
    pub(crate) event_loop_timer: EventLoopTimer,
    timer: NonNull<UvTimer>,
    home: Cell<*const RuntimeState>,
}

impl UvTimerNode {
    /// The VM whose heap links the node. `None` after it fired, and after VM teardown, which unlinks timers without telling their owners.
    fn home(&self) -> Option<&RuntimeState> {
        let is_linked = self.event_loop_timer.state.get() == EventLoopTimerState::ACTIVE;
        // SAFETY: `arm` set it, and links nothing once the VM is stopping.
        is_linked.then(|| unsafe { &*self.home.get() })
    }

    /// Called after the heap pops the timer. Like libuv's `uv__run_timers`, it stops
    /// the timer and re-arms a repeating one before it calls the callback, so the
    /// callback can stop or close the handle.
    ///
    /// # Safety
    /// `this` is a started timer's node, and this is the loop thread.
    pub(crate) unsafe fn on_fire(this: *mut UvTimerNode, vm: &VirtualMachine) -> JsResult<()> {
        // SAFETY: fn contract. A started timer is initialized and not closed.
        let timer = unsafe { HandleRef::new((*this).timer) };
        let delta = timer.ref_state.set(RefState::ACTIVE, false);
        runtime_state().uv_loop.shared.add_keep_alive(delta);
        let repeat_ms = timer.body.repeat_ms.get();
        if repeat_ms != 0 {
            timer.arm(repeat_ms);
        }
        bun_output::scoped_log!(uv, "uv_timer_t {:?}: timer_cb", timer.ptr);
        if let Some(cb) = timer.body.timer_cb.get() {
            let _scope = vm.enter_event_loop_scope();
            let _handles = CallbackScope::open(vm.global());
            // SAFETY: calls the addon's callback on the loop thread with its handle.
            unsafe { cb(timer.into_raw()) };
        }
        if vm.global().has_exception() {
            return Err(JsError::Thrown);
        }
        Ok(())
    }
}

impl HandleRef<'_, TimerFields> {
    /// `None` once closed.
    fn node(&self) -> Option<&UvTimerNode> {
        // SAFETY: only `close` writes the cell, and nothing calls the addon while it holds the result.
        unsafe { (*self.body.node.as_ptr()).as_deref() }
    }

    /// Schedules the timer to fire `timeout_ms` from now and marks it started.
    fn arm(&self, timeout_ms: u64) {
        let Some(node) = self.node() else {
            return;
        };
        let home = node.home().unwrap_or_else(|| {
            self.ref_state.set(RefState::ACTIVE, false);
            try_runtime_state().unwrap_or_else(|| {
                // SAFETY: a `UvLoop` is only ever that field.
                unsafe { &*bun_core::from_field_ptr!(RuntimeState, uv_loop, self.loop_.as_ptr()) }
            })
        });
        let delta = self.ref_state.set(RefState::ACTIVE, true);
        if !home.uv_loop.shared.handle.script_allowed() {
            return;
        }
        let due = Timespec::ms_from_now(
            TimespecMockMode::ForceRealTime,
            i64::try_from(timeout_ms).unwrap_or(i64::MAX),
        );
        node.home.set(home);
        home.timer.update(&raw const node.event_loop_timer, &due);
        // Last, because it wakes the loop of another thread.
        home.uv_loop.shared.add_keep_alive(delta);
    }

    /// Implements `uv_timer_stop`.
    fn stop(&self) {
        let delta = self.ref_state.set(RefState::ACTIVE, false);
        if let Some(node) = self.node()
            && let Some(home) = node.home()
        {
            home.timer.remove(&node.event_loop_timer);
            home.uv_loop.shared.add_keep_alive(delta);
        }
    }

    /// Called by `uv_close`. Frees the node here because a stopping VM refuses the close task.
    fn close(&self) {
        self.stop();
        self.body.node.set(None);
    }
}

/// Implements `int uv_timer_init(uv_loop_t*, uv_timer_t*)`.
///
/// # Safety
/// Same as [`HandleRef::init`], unless a pointer is null.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_timer_init(loop_: *mut UvLoop, handle: *mut UvTimer) -> c_int {
    let (Some(loop_), Some(handle)) = (NonNull::new(loop_), NonNull::new(handle)) else {
        return UV_EINVAL;
    };
    bun_output::scoped_log!(uv, "uv_timer_t {:?}: uv_timer_init", handle);
    let body = TimerFields {
        timer_cb: Cell::new(None),
        node: Cell::new(Some(AliasableBox::new(UvTimerNode {
            event_loop_timer: EventLoopTimer::init_paused(EventLoopTimerTag::UvTimer),
            timer: handle,
            home: Cell::new(core::ptr::null()),
        }))),
        repeat_ms: Cell::new(0),
        #[cfg(windows)]
        reserved: [0; 5],
    };
    // SAFETY: fn contract.
    unsafe { HandleRef::init(handle, loop_, UV_TIMER, body) };
    0
}

/// Implements `int uv_timer_start(uv_timer_t*, uv_timer_cb, uint64_t timeout,
/// uint64_t repeat)`. Restarts a timer that's already started.
///
/// # Safety
/// `cb` takes the handle.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_timer_start(
    handle: HandleRef<'_>,
    cb: Option<UvTimerCb>,
    timeout_ms: u64,
    repeat_ms: u64,
) -> c_int {
    let Some(timer) = handle.as_timer() else {
        return UV_EINVAL;
    };
    if cb.is_none() || timer.is_closing() {
        return UV_EINVAL;
    }
    timer.body.timer_cb.set(cb);
    timer.body.repeat_ms.set(repeat_ms);
    timer.arm(timeout_ms);
    0
}

/// Implements `int uv_timer_stop(uv_timer_t*)`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_timer_stop(handle: HandleRef<'_>) -> c_int {
    let Some(timer) = handle.as_timer() else {
        return UV_EINVAL;
    };
    timer.stop();
    0
}

/// Implements `int uv_timer_again(uv_timer_t*)`. Restarts a repeating timer. Returns
/// `UV_EINVAL` if the timer was never started.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_timer_again(handle: HandleRef<'_>) -> c_int {
    let Some(timer) = handle.as_timer() else {
        return UV_EINVAL;
    };
    if timer.body.timer_cb.get().is_none() {
        return UV_EINVAL;
    }
    let repeat_ms = timer.body.repeat_ms.get();
    if repeat_ms != 0 {
        timer.arm(repeat_ms);
    }
    0
}

/// Implements `void uv_timer_set_repeat(uv_timer_t*, uint64_t)`. The new value
/// applies from the next fire or `uv_timer_again`, like in libuv.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_timer_set_repeat(handle: HandleRef<'_>, repeat_ms: u64) {
    if let Some(timer) = handle.as_timer() {
        timer.body.repeat_ms.set(repeat_ms);
    }
}

/// Implements `uint64_t uv_timer_get_repeat(const uv_timer_t*)`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_timer_get_repeat(handle: HandleRef<'_>) -> u64 {
    handle
        .as_timer()
        .map_or(0, |timer| timer.body.repeat_ms.get())
}

/// Implements `uint64_t uv_timer_get_due_in(const uv_timer_t*)`. Returns 0 if the
/// timer is due or not started.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_timer_get_due_in(handle: HandleRef<'_>) -> u64 {
    let Some(timer) = handle.as_timer() else {
        return 0;
    };
    if !timer.is_active() {
        return 0;
    }
    let Some(due) = timer.node().map(|node| node.event_loop_timer.next.get()) else {
        return 0;
    };
    let now = Timespec::now(TimespecMockMode::ForceRealTime);
    u64::try_from(due.ms().wrapping_sub(now.ms())).unwrap_or(0)
}

/// Implements `uint64_t uv_now(const uv_loop_t*)`. Returns the timer heap's clock in
/// milliseconds. libuv caches it per iteration, but this reads it every time.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_now(_loop: *const UvLoop) -> u64 {
    u64::try_from(Timespec::now(TimespecMockMode::ForceRealTime).ms()).unwrap_or(0)
}

/// Implements `void uv_update_time(uv_loop_t*)`. No-op because `uv_now` isn't cached.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_update_time(_loop: *mut UvLoop) {}

// ─── uv_poll_t ─────────────────────────────────────────────────────────────

/// Matches `struct uv_poll_s`.
type UvPoll = UvHandle<PollFields>;

#[repr(C)]
pub(crate) struct PollFields {
    /// Guarded by [`UvLoop::polls`].
    poll_cb: Cell<Option<UvPollCb>>,
    #[cfg(unix)]
    reserved: [usize; 6],
    /// At the offset of libuv's `io_watcher.fd` (`socket` on Windows), for addons that read it.
    socket: Socket,
}

const _: () = assert!(core::mem::offset_of!(UvPoll, fields.body.poll_cb) == layout::HANDLE_SIZE);
const _: () =
    assert!(core::mem::offset_of!(UvPoll, fields.body.socket) == layout::POLL_SOCKET_OFFSET);
const _: () = assert!(core::mem::size_of::<UvPoll>() <= layout::MIN_POLL_SIZE);

#[derive(Default)]
struct Polls {
    /// The OS reports sockets and never holds a handle's address, so a late event can't reach a freed handle.
    started: HashMap<Socket, (NonNull<UvPoll>, Events)>,
    /// What the running `run_polls` hasn't reported yet, in reverse order.
    #[cfg(unix)]
    ready: Vec<Ready>,
    /// Sockets that another thread started or stopped, which the dispatch task passes to `sync_poll`.
    unsynced: Vec<Socket>,
}

impl UvLoop {
    /// Tells the event loop that `socket` was started or stopped. Only on the loop's thread.
    fn sync_poll(&self, socket: Socket) -> Result<(), c_int> {
        if !self.shared.handle.script_allowed() {
            self.unregister_polls();
            return Ok(());
        }
        let started = &self.polls.lock().started;
        #[cfg(unix)]
        if started.contains_key(&socket) {
            self.poller.register()?;
        } else if started.is_empty() {
            self.unregister_polls();
        }
        #[cfg(windows)]
        if let Some(&(_, events)) = started.get(&socket) {
            self.poller.register(socket, events, |ready| {
                (runtime_state().uv_loop).run_poll(VirtualMachine::get(), ready);
            })?;
        } else {
            self.poller.unregister(socket);
        }
        Ok(())
    }

    /// Must run before the VM frees its event loop. The handles stay started.
    pub(crate) fn unregister_polls(&self) {
        self.poller.unregister_all();
    }

    /// Calls `poll_cb` for every handle that is ready, like libuv's `uv__io_poll`.
    #[cfg(unix)]
    pub(crate) fn run_polls(&self, vm: &VirtualMachine) {
        {
            let ready = &mut self.polls.lock().ready;
            self.poller.take_ready(ready);
            ready.reverse();
        }
        for ready in core::iter::from_fn(|| self.polls.lock().ready.pop()) {
            self.run_poll(vm, ready);
        }
    }

    /// Only on the loop's thread. An error stops the handle, like in libuv.
    fn run_poll(&self, vm: &VirtualMachine, (socket, outcome): Ready) {
        if !vm.script_allowed() {
            self.unregister_polls();
            return;
        }
        let polls = self.polls.lock();
        let Some(&(poll, wanted)) = polls.started.get(&socket) else {
            return;
        };
        // SAFETY: `uv_close` removes the handle from `started`, and its `close_cb` runs in a later task of this thread.
        let poll = unsafe { HandleRef::new(poll) };
        let cb = poll.body.poll_cb.get();
        drop(polls);
        let (status, events) = match outcome {
            Outcome::Events(events) if events.intersects(wanted) => (0, events & wanted),
            Outcome::Events(_) => return,
            Outcome::Error(status) => {
                poll.stop();
                (status, Events::empty())
            }
            #[cfg(windows)]
            Outcome::Closed => return poll.stop(),
        };
        bun_output::scoped_log!(uv, "uv_poll_t {:?}: poll_cb({})", poll.ptr, status);
        if let Some(cb) = cb {
            // SAFETY: calls the addon's callback on the loop thread with a handle it started.
            let call = || unsafe { cb(poll.into_raw(), status, events.bits()) };
            // On `Err` the VM is stopping, which the next call checks.
            let _ = run_callback(vm, call);
        }
    }
}

impl HandleRef<'_, PollFields> {
    /// Replaces the events that the handle waits for. Stops it if there are none. After an `Err`, call [`Self::stop`].
    fn set_events(&self, events: Events, cb: Option<UvPollCb>) -> Result<(), c_int> {
        let (uv_loop, socket) = (self.uv_loop(), self.body.socket);
        let mut polls = uv_loop.polls.lock();
        match polls.started.get(&socket) {
            Some(&(started, _)) if started != self.ptr => return Err(UV_EEXIST),
            #[cfg(unix)]
            Some(_) => {
                uv_loop.poller.remove(socket);
                polls.ready.retain(|&(ready, _)| ready != socket);
            }
            _ => {}
        }
        if events.is_empty() {
            polls.started.remove(&socket);
        } else {
            #[cfg(unix)]
            uv_loop.poller.add(socket, events)?;
            polls.started.put(socket, (self.ptr, events));
            self.body.poll_cb.set(cb);
        }
        self.set_active(!events.is_empty());
        if !uv_loop.shared.is_loop_thread() {
            polls.unsynced.push(socket);
            uv_loop.shared.schedule_dispatch();
            return Ok(());
        }
        drop(polls);
        uv_loop.sync_poll(socket)
    }

    /// Implements `uv_poll_stop`. `uv_close` calls it too.
    fn stop(&self) {
        if self.is_active() && !has_ended_other_threads() {
            let result = self.set_events(Events::empty(), None);
            debug_assert!(result.is_ok());
        }
    }
}

/// SAFETY: same as [`uv_poll_init_socket`].
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_poll_init(
    loop_: *mut UvLoop,
    handle: *mut UvPoll,
    fd: c_int,
) -> c_int {
    #[cfg(windows)]
    let fd = bun_core::Fd::from_crt(fd).native() as Socket;
    // SAFETY: fn contract.
    unsafe { uv_poll_init_socket(loop_, handle, fd) }
}

/// Implements `int uv_poll_init_socket(uv_loop_t*, uv_poll_t*, uv_os_sock_t)`. The handle starts stopped.
///
/// SAFETY: same as [`HandleRef::init`], unless a pointer is null. `handle` is not started.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_poll_init_socket(
    loop_: *mut UvLoop,
    handle: *mut UvPoll,
    socket: Socket,
) -> c_int {
    let (Some(loop_), Some(handle)) = (NonNull::new(loop_), NonNull::new(handle)) else {
        return UV_EINVAL;
    };
    bun_output::scoped_log!(uv, "uv_poll_t {:?}: uv_poll_init({})", handle, socket);
    // SAFETY: fn contract.
    let uv_loop = unsafe { loop_.as_ref() };
    let polls = uv_loop.polls.lock();
    if cfg!(unix) && polls.started.contains_key(&socket) {
        return UV_EEXIST;
    }
    if let Err(status) = uv_loop.poller.prepare(socket) {
        return status;
    }
    let body = PollFields {
        poll_cb: Cell::new(None),
        #[cfg(unix)]
        reserved: [0; 6],
        socket,
    };
    // SAFETY: fn contract.
    unsafe { HandleRef::init(handle, loop_, UV_POLL, body) };
    0
}

/// Implements `int uv_poll_start(uv_poll_t*, int events, uv_poll_cb)`. Restarts a handle that's already started.
///
/// SAFETY: `cb` takes the handle.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_poll_start(
    handle: HandleRef<'_>,
    events: c_int,
    cb: Option<UvPollCb>,
) -> c_int {
    let (Some(AnyHandle::Poll(poll)), Some(events)) =
        (handle.downcast(), Events::from_bits(events))
    else {
        return UV_EINVAL;
    };
    if poll.is_closing() || (cb.is_none() && !events.is_empty()) {
        return UV_EINVAL;
    }
    if let Err(status) = poll.set_events(events, cb) {
        poll.stop();
        return status;
    }
    0
}

/// Implements `int uv_poll_stop(uv_poll_t*)`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_poll_stop(handle: HandleRef<'_>) -> c_int {
    let Some(AnyHandle::Poll(poll)) = handle.downcast() else {
        return UV_EINVAL;
    };
    poll.stop();
    0
}

// ──────────────────────────────────────────────────────────────────────────
// uv_handle_t (functions that accept any handle type)
// ──────────────────────────────────────────────────────────────────────────

impl Taskable for UvHandle {
    const TAG: TaskTag = task_tag::UvHandleClose;
    /// The task is for the handle that [`UvLoop::pop_closing`] returns.
    type Payload = ();
    /// Still runs `close_cb` because that's where the addon frees the handle. Any JS
    /// it tries to run is refused.
    fn release_unrun((): ()) {
        // On `Err` the exception is still pending, and the release dispatcher handles it.
        let _ = UvHandle::run_close(VirtualMachine::get().global());
    }
    /// Not tied to one context, like [`UvLoop`]'s task.
    fn context((): &()) -> ContextId {
        ContextId::NONE
    }
}

impl UvHandle {
    /// Runs `close_cb` one turn after `uv_close`. The callback usually frees the
    /// handle, so don't read it afterwards.
    pub(crate) fn run_close(global: &JSGlobalObject) -> JsResult<()> {
        let Some((handle, close_cb)) = runtime_state().uv_loop.pop_closing() else {
            return Ok(());
        };
        bun_output::scoped_log!(uv, "uv_handle_t {:?}: close_cb", handle);
        {
            let _handles = CallbackScope::open(global);
            // SAFETY: calls the addon's callback on the loop thread with its handle.
            unsafe { close_cb(handle.into_inner()) };
        }
        if global.has_exception() {
            return Err(JsError::Thrown);
        }
        Ok(())
    }
}

/// Implements `void uv_close(uv_handle_t*, uv_close_cb)`. Stops the handle immediately
/// and runs `close_cb` on a later turn, like libuv does. A second close is a no-op.
///
/// # Safety
/// `close_cb` takes the handle.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_close(handle: HandleRef<'_>, close_cb: Option<UvCloseCb>) {
    let Some(any) = handle.downcast() else {
        bun_crash_handler::unsupported_uv_function(b"uv_close");
    };
    if handle.is_closing() {
        return;
    }
    handle.flags.update(|flags| flags | UV_HANDLE_CLOSING);
    if has_ended_other_threads() {
        return;
    }
    bun_output::scoped_log!(uv, "uv_handle_t {:?}: uv_close", handle.ptr);
    let shared = handle.shared();
    // Holds back `close_cb`, which can free the handle, if this is not the loop's thread.
    let mut closing = shared.closing.lock();
    closing.extend(close_cb.map(|close_cb| (AtomicPtr::new(handle.ptr.as_ptr()), close_cb)));
    // The queued task keeps the loop alive until `close_cb` has run, like libuv's
    // closing list. If the VM is gone, the task is refused and `close_cb` never runs.
    let _ = (shared.handle).post_without_waking::<UvHandle>(());
    match any {
        AnyHandle::Async(async_) => {
            async_.body.stop_sends();
            async_.uv_loop().asyncs.remove(&async_);
            async_.set_active(false);
        }
        AnyHandle::Poll(poll) => poll.stop(),
        AnyHandle::Timer(timer) => timer.close(),
        AnyHandle::Watcher(watcher) => watcher.stop(),
    }
    shared.handle.wake();
}

/// Implements `void uv_ref(uv_handle_t*)`. Idempotent. Only matters while the handle
/// is active.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_ref(handle: HandleRef<'_>) {
    handle.set_referenced(true);
}

/// Implements `void uv_unref(uv_handle_t*)`. Idempotent.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_unref(handle: HandleRef<'_>) {
    handle.set_referenced(false);
}

/// Implements `int uv_has_ref(const uv_handle_t*)`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_has_ref(handle: HandleRef<'_>) -> c_int {
    let handle = handle.as_initialized();
    c_int::from(handle.is_some_and(|handle| handle.ref_state.has(RefState::REFERENCED)))
}

/// Implements `int uv_is_active(const uv_handle_t*)`. A watcher or timer is active
/// while it's started. An async handle is active until it's closed because libuv
/// starts it in init.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_is_active(handle: HandleRef<'_>) -> c_int {
    let handle = handle.as_initialized();
    c_int::from(handle.is_some_and(HandleFields::is_active))
}

/// Implements `int uv_is_closing(const uv_handle_t*)`. Returns true once `uv_close`
/// has been called.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn uv_is_closing(handle: HandleRef<'_>) -> c_int {
    let handle = handle.as_initialized();
    c_int::from(handle.is_some_and(HandleFields::is_closing))
}

// ──────────────────────────────────────────────────────────────────────────
// uv_req_t / uv_work_t
// ──────────────────────────────────────────────────────────────────────────

/// Matches `UV_REQ_FIELDS` (uv.h), which every request starts with. Addons read
/// `data` and `type`.
#[repr(C)]
pub(crate) struct UvReq<T = ()> {
    data: *mut c_void,
    fields: ReqFields<T>,
}

/// What Bun initializes of a request. `data` belongs to the addon.
#[repr(C)]
struct ReqFields<T> {
    type_: c_uint,
    reserved: [*mut c_void; 6],
    /// `UV_REQ_PRIVATE_FIELDS`, which is empty in uv/unix.h.
    #[cfg(windows)]
    private: [usize; 6],
    body: T,
}

const _: () = assert!(core::mem::offset_of!(UvReq, data) == 0);
const _: () = assert!(core::mem::offset_of!(UvReq, fields.type_) == 8);
const _: () = assert!(core::mem::size_of::<UvReq>() == layout::REQ_SIZE);

#[repr(u32)]
#[derive(Clone, Copy, PartialEq, Eq)]
enum WorkState {
    /// In the thread pool's queue. `uv_cancel` can still cancel it.
    Queued = 0,
    /// `work_cb` has started or finished, so it's too late to cancel.
    Running = 1,
    /// `uv_cancel` canceled it, so `after_work_cb` gets `UV_ECANCELED`.
    Cancelled = 2,
}

/// Matches `struct uv_work_s`.
type UvWork = UvReq<WorkFields>;

/// Addons also read the first three fields. `state` replaces libuv's `struct uv__work`.
#[repr(C)]
pub(crate) struct WorkFields {
    loop_: NonNull<UvLoop>,
    work_cb: Option<UvWorkCb>,
    after_work_cb: Option<UvAfterWorkCb>,
    /// A [`WorkState`]. The pool thread and `uv_cancel` race to change it from `Queued`.
    state: AtomicU32,
}

const _: () = assert!(core::mem::offset_of!(UvWork, fields.body.loop_) == layout::REQ_SIZE);
const _: () = assert!(core::mem::offset_of!(UvWork, fields.body.work_cb) == layout::REQ_SIZE + 8);
const _: () =
    assert!(core::mem::offset_of!(UvWork, fields.body.after_work_cb) == layout::REQ_SIZE + 16);
const _: () = assert!(core::mem::size_of::<UvWork>() <= layout::WORK_SIZE);

/// Otherwise a stopping VM does not call `after_work_cb`, and the addon's request leaks.
fn completes_work_at_exit(vm: &VirtualMachine) -> bool {
    cfg!(windows) && vm.worker_ref().is_some()
}

/// The request that `uv_queue_work` queued, which the addon keeps alive until `after_work_cb` has run.
pub(crate) struct WorkRef(NonNull<UvWork>);

// SAFETY: libuv's contract lets a pool thread have the request for `work_cb`.
unsafe impl Send for WorkRef {}

impl WorkRef {
    fn work(&self) -> &WorkFields {
        // SAFETY: `complete` gives up `self` to call `after_work_cb`. Until then only `state` changes.
        unsafe { &(*self.0.as_ptr()).fields.body }
    }

    fn run(&self) {
        let started = self
            .work()
            .state
            .compare_exchange(
                WorkState::Queued as u32,
                WorkState::Running as u32,
                Ordering::SeqCst,
                Ordering::SeqCst,
            )
            .is_ok();
        if started && let Some(work_cb) = self.work().work_cb {
            // SAFETY: calls the addon's callback on a pool thread, as libuv documents.
            unsafe { work_cb(self.0.as_ptr()) };
        }
    }

    fn complete(self, global: &JSGlobalObject) -> JsResult<()> {
        let state = (self.work().state).swap(WorkState::Running as u32, Ordering::SeqCst);
        let status = if state == WorkState::Cancelled as u32 {
            UV_ECANCELED
        } else {
            0
        };
        let (after_work_cb, req) = (self.work().after_work_cb, self.0.as_ptr());
        bun_output::scoped_log!(uv, "uv_work_t {:?}: after_work_cb({})", req, status);
        runtime_state().uv_loop.is_check_due.set(true);
        // The callback usually frees the request.
        if let Some(after_work_cb) = after_work_cb {
            let _handles = CallbackScope::open(global);
            // SAFETY: calls the addon's callback on the JS thread that queued the request, or else on the loop's.
            unsafe { after_work_cb(req, status) };
        }
        if global.has_exception() {
            return Err(JsError::Thrown);
        }
        Ok(())
    }

    fn release(self) {
        let vm = VirtualMachine::get();
        if completes_work_at_exit(vm) {
            // `Err` is left pending for the release dispatcher's fold.
            let _ = self.complete(vm.global());
        }
    }

    /// For a thread without a VM, which cannot make a [`Job`].
    fn schedule_for(self, vm: &VmHandle) -> c_int {
        let Some(ticket) = vm.try_ticket() else {
            return UV_ECANCELED;
        };
        vm.add_keep_alive(1);
        WorkPool::go((self, ticket), |(req, ticket)| {
            req.run();
            ticket.post(ConcurrentTask::create::<WorkRef>(req));
        });
        0
    }
}

/// [`WorkRef::schedule_for`] posts the request as a task.
impl Taskable for WorkRef {
    const TAG: TaskTag = task_tag::UvWorkDone;
    type Payload = Self;
    fn release_unrun(req: Self) {
        VirtualMachine::get().event_loop().unref_keep_alive();
        req.release();
    }
    /// Not tied to one context, like [`UvLoop`]'s task.
    fn context(_: &Self) -> ContextId {
        ContextId::NONE
    }
}

impl WorkRef {
    pub(crate) fn run_done(self, vm: &VirtualMachine) -> JsResult<()> {
        vm.event_loop().unref_keep_alive();
        if !vm.script_allowed() {
            self.release();
            return Ok(());
        }
        self.complete(vm.global())
    }
}

/// Runs one `uv_queue_work` request as a [`Job`].
struct UvWorkJob;

impl OwnedJob for UvWorkJob {
    type OffThread = WorkRef;
    type Js = ();
    type Shared = ();
    type Resume = Infallible;
    const OUTLIVES_SCRIPT: bool = cfg!(windows);
    /// Addons that never call `uv_cancel` ignore the status that `after_work_cb` gets.
    const SHOULD_RUN_DURING_TEARDOWN: bool = cfg!(windows);

    fn run(mut job: Running<Self>) {
        job.off().run();
        job.finish();
    }

    fn resume(_: Running<Self>, with: Infallible) {
        match with {}
    }

    fn then(req: WorkRef, _: (), cx: &JsThread<'_>) -> JsResult<()> {
        runtime_state().uv_loop.work_count.update(|count| count - 1);
        req.complete(cx.global())
    }

    fn release(req: WorkRef, _: ()) {
        runtime_state().uv_loop.work_count.update(|count| count - 1);
        req.release();
    }
}

/// Implements `int uv_queue_work(uv_loop_t*, uv_work_t*, uv_work_cb, uv_after_work_cb)`.
/// The request keeps the process alive, like an active request in libuv. `UV_ECANCELED` once the VM takes no more work.
///
/// # Safety
/// `loop_` is null or one of this module's live loops. `req` points to `sizeof(uv_work_t)`
/// bytes that the addon keeps alive until its `after_work_cb` has run.
/// Both callbacks take `req`.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_queue_work(
    loop_: *mut UvLoop,
    req: *mut UvWork,
    work_cb: Option<UvWorkCb>,
    after_work_cb: Option<UvAfterWorkCb>,
) -> c_int {
    let (Some(loop_), Some(req), Some(_)) = (
        NonNull::new(loop_),
        NonNull::new(req),
        work_cb, // libuv also returns UV_EINVAL
    ) else {
        return UV_EINVAL;
    };
    let vm = VirtualMachine::get_or_null();
    // A finalizer can call this during the GC that destroys the heap.
    if vm.is_some_and(VirtualMachine::closed) {
        return UV_ECANCELED;
    }
    bun_output::scoped_log!(uv, "uv_work_t {:?}: uv_queue_work", req);
    let fields = ReqFields {
        type_: UV_WORK,
        reserved: [core::ptr::null_mut(); 6],
        #[cfg(windows)]
        private: [0; 6],
        body: WorkFields {
            loop_,
            work_cb,
            after_work_cb,
            state: AtomicU32::new(WorkState::Queued as u32),
        },
    };
    // SAFETY: fn contract.
    unsafe { (&raw mut (*req.as_ptr()).fields).write(fields) };
    let Some(vm) = vm else {
        // SAFETY: fn contract.
        return WorkRef(req).schedule_for(unsafe { &(*loop_.as_ptr()).shared.handle });
    };
    runtime_state().uv_loop.work_count.update(|count| count + 1);
    Job::<UvWorkJob>::schedule(&vm.global().js_thread_of_caller(), WorkRef(req), ());
    0
}

/// Implements `int uv_cancel(uv_req_t*)`. Like in libuv, it runs on the thread of `after_work_cb`,
/// so it can't race it. Returns the same codes as libuv:
/// - `0` if the work was canceled. `after_work_cb` then gets `UV_ECANCELED`.
/// - `UV_EBUSY` if the work already started.
/// - `UV_EINVAL` for any request type other than `uv_work_t`.
///
/// # Safety
/// `req` is null or a queued request whose `after_work_cb` has not returned.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn uv_cancel(req: *mut UvReq) -> c_int {
    if req.is_null() {
        return UV_EINVAL;
    }
    // SAFETY: fn contract. `type` is written before the request is queued.
    if unsafe { (*req).fields.type_ } != UV_WORK {
        return UV_EINVAL;
    }
    // SAFETY: `type` says this is a `UvWork`.
    let work = unsafe { &(*req.cast::<UvWork>()).fields.body };
    match work.state.compare_exchange(
        WorkState::Queued as u32,
        WorkState::Cancelled as u32,
        Ordering::SeqCst,
        Ordering::SeqCst,
    ) {
        Ok(_) => 0,
        Err(state) if state == WorkState::Cancelled as u32 => 0,
        Err(_) => UV_EBUSY,
    }
}

pub(crate) fn fix_dead_code_elimination() {
    bun_core::keep_symbols!(
        uv_async_init,
        uv_async_send,
        uv_cancel,
        uv_check_init,
        uv_check_start,
        uv_check_stop,
        uv_close,
        uv_default_loop,
        uv_has_ref,
        uv_idle_init,
        uv_idle_start,
        uv_idle_stop,
        uv_is_active,
        uv_is_closing,
        uv_now,
        uv_poll_init,
        uv_poll_init_socket,
        uv_poll_start,
        uv_poll_stop,
        uv_prepare_init,
        uv_prepare_start,
        uv_prepare_stop,
        uv_queue_work,
        uv_ref,
        uv_timer_again,
        uv_timer_get_due_in,
        uv_timer_get_repeat,
        uv_timer_init,
        uv_timer_set_repeat,
        uv_timer_start,
        uv_timer_stop,
        uv_unref,
        uv_update_time,
    );
}
