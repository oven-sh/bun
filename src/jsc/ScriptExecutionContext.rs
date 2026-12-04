//! `ScriptExecutionContext`: what owns the native work script starts.
//!
//! A native resource that outlives the call that opened it (a server, a socket
//! listener, an in-flight `fetch`, a watcher) embeds an [`AbortHandle`] armed
//! in the context that was current when script opened it, and is stopped when
//! that context stops: VM teardown, the `bun test --isolate` file swap, or the
//! disposal of the `Bun.ModuleGraph` the context was made for.
//! `WebCore::ScriptExecutionContext` does the same for `ActiveDOMObject`s, and
//! owns the Rust context of a graph.

use core::ptr;

use bun_event_loop::EventLoopTimer::{Clock, EventLoopTimer, OwnedTimer, Tag};

use crate::abort_signal::WebCore__AbortSignal__addListener;
use crate::virtual_machine::SweepResult;
use crate::{AbortSignal, AbortSignalRef, JSValue, JsCell, PendingAbortSignal, VirtualMachineRef};

pub use bun_event_loop::ContextId;

/// Why a context is stopping what it owns.
#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub enum StopReason {
    /// The VM is being torn down; nothing enters script again.
    VmTeardown,
    /// The VM keeps running: the `Bun.ModuleGraph` the context was made for was disposed, or
    /// `bun test --isolate` retired the realm.
    Disposed,
}

/// Why an [`AbortHandle`]'s owner is being told to stop.
#[derive(Copy, Clone)]
pub enum AbortCause {
    /// Its `AbortSignal` fired; the value is `signal.reason`.
    Signal(JSValue),
    /// The context it belongs to is stopping, or had stopped when the handle
    /// was armed. Nothing is reported to its script: script is forbidden for
    /// [`StopReason::VmTeardown`], and a `Bun.ModuleGraph` that was disposed hears nothing more.
    ContextStopped(StopReason),
}

/// `handle` is already unlinked from its context when the cause is
/// [`AbortCause::ContextStopped`].
type AbortFn = unsafe fn(handle: *mut AbortHandle, cause: AbortCause);

pub struct ScriptExecutionContext {
    id: JsCell<ContextId>,
    /// Armed handles, oldest first.
    head: JsCell<*mut AbortHandle>,
    tail: JsCell<*mut AbortHandle>,
    /// A graph's context after [`stop`](Self::stop): what is armed from then
    /// on (script of the disposed graph still running) is stopped at once.
    stopped: JsCell<bool>,
    /// The client sockets script of a graph's context opened (`Bun.connect`,
    /// WebSocket, SQL, Valkey). A VM's own contexts use `RareData`'s.
    socket_groups: core::cell::OnceCell<Box<crate::rare_data::SocketGroups>>,
    stop_again_queued: JsCell<bool>,
    /// A graph's context: its `WebCore::ScriptExecutionContext`, which owns this
    /// one and the ActiveDOMObjects (workers, WebSockets) the graph's script made.
    dom_context: core::cell::Cell<*mut core::ffi::c_void>,
    /// A graph's context: its [`ScriptTimer`]s that have not been freed. A VM's own contexts walk the timer heap.
    timers: JsCell<bun_collections::ArrayHashMap<*const EventLoopTimer, ()>>,
}

/// The node of a timer that script set: `setTimeout`, `setInterval`, `setImmediate`, `AbortSignal.timeout`.
#[repr(C)]
pub struct ScriptTimer {
    node: OwnedTimer,
    context: ContextId,
    /// `VirtualMachine::test_isolation_generation` when it was set.
    generation: u32,
}

impl ScriptTimer {
    #[inline]
    pub fn new(
        tag: Tag,
        clock: Clock,
        vm: &VirtualMachineRef,
        context: &ScriptExecutionContext,
    ) -> Self {
        let node = OwnedTimer::init_paused(tag);
        node.clock.set(clock);
        Self {
            node,
            context: context.id(),
            generation: vm.test_isolation_generation.get(),
        }
    }

    /// The pointer to link, with the provenance of `this`.
    pub const fn node(this: *const Self) -> *const EventLoopTimer {
        this.cast()
    }

    /// Once `this`, made for `context`, has its final address: stopping a graph's context cancels it.
    #[inline]
    pub fn track(this: *const Self, vm: &VirtualMachineRef, context: &ScriptExecutionContext) {
        if let Some(context) = vm.as_graph_context(context) {
            context.track_timer(Self::node(this));
        }
    }

    pub fn context(&self) -> ContextId {
        self.context
    }

    /// Its context has stopped, or `bun test --isolate` has moved on to another file.
    #[inline]
    pub fn has_outlived_its_script(&self, vm: &VirtualMachineRef) -> bool {
        self.generation != vm.test_isolation_generation.get() || !vm.is_context_live(self.context)
    }
}

impl core::ops::Deref for ScriptTimer {
    type Target = EventLoopTimer;

    fn deref(&self) -> &EventLoopTimer {
        &self.node
    }
}

impl Drop for ScriptTimer {
    fn drop(&mut self) {
        if let Some(context) = VirtualMachineRef::get().timer_context(self.context) {
            let node = Self::node(self);
            context.timers.with_mut(|timers| timers.swap_remove(&node));
        }
    }
}

impl ScriptExecutionContext {
    fn new() -> Self {
        Self {
            id: JsCell::new(ContextId::default()),
            head: JsCell::new(ptr::null_mut()),
            tail: JsCell::new(ptr::null_mut()),
            stopped: JsCell::new(false),
            socket_groups: core::cell::OnceCell::new(),
            stop_again_queued: JsCell::new(false),
            dom_context: core::cell::Cell::new(ptr::null_mut()),
            timers: JsCell::new(Default::default()),
        }
    }

    #[inline]
    pub fn id(&self) -> ContextId {
        *self.id.get()
    }

    /// `VirtualMachine::root_context`: the Rust half of the context of every global the VM makes.
    /// Its identifier is the first global's ([`bind`](Self::bind)), which does not change: the
    /// globals `bun test --isolate` makes inherit it.
    pub(crate) fn root() -> Self {
        Self::new()
    }

    /// Once, when the VM's first global has been made.
    pub(crate) fn bind(&self, id: ContextId) {
        self.id.set(id);
    }

    /// `VirtualMachine::dead_context`: stopped from the start.
    pub(crate) fn dead() -> Self {
        let context = Self::new();
        context.id.set(ContextId::DEAD);
        context.stopped.set(true);
        context
    }

    pub(crate) fn for_graph(id: ContextId, dom_context: *mut core::ffi::c_void) -> Self {
        let context = Self::new();
        context.id.set(id);
        context.dom_context.set(dom_context);
        context
    }

    /// The realm or the VM is going: what `dispose()` would have stopped through the
    /// graph's `WebCore::ScriptExecutionContext` is stopped from here.
    pub(crate) fn stop_dom_objects(&self) {
        unsafe extern "C" {
            fn WebCore__ScriptExecutionContext__stopActiveDOMObjects(
                context: *mut core::ffi::c_void,
            );
        }
        let dom_context = self.dom_context.get();
        if !dom_context.is_null() {
            // SAFETY: non-null until its destructor releases this one (`dom_context_released`).
            unsafe { WebCore__ScriptExecutionContext__stopActiveDOMObjects(dom_context) }
        }
    }

    pub(crate) fn dom_context(&self) -> *mut core::ffi::c_void {
        self.dom_context.get()
    }

    /// The `WebCore::ScriptExecutionContext` is being destroyed. This one outlives it
    /// until what it still owns is closed.
    pub(crate) fn dom_context_released(&self) {
        self.dom_context.set(ptr::null_mut());
    }

    #[inline]
    pub fn is_stopped(&self) -> bool {
        *self.stopped.get()
    }

    /// A graph's context stops for good (JS thread): one stop-phase sweep over
    /// its handles and its client sockets.
    pub(crate) fn stop(&self, reason: StopReason) -> SweepResult {
        self.stopped.set(true);
        self.stop_again_queued.set(false);
        let result = self.stop_handles(reason);
        self.close_sockets();
        result
    }

    /// Close every client socket of a graph's context (its script is told nothing).
    fn close_sockets(&self) {
        if let Some(groups) = self.socket_groups.get() {
            groups.close_all();
        }
    }

    /// Whether another [`stop`](Self::stop) was already going to run; it is now.
    pub(crate) fn stop_again_is_queued(&self) -> bool {
        self.stop_again_queued.replace(true)
    }

    fn track_timer(&self, timer: *const EventLoopTimer) {
        self.timers
            .with_mut(|timers| bun_core::handle_oom(timers.put(timer, ())));
        if self.is_stopped() {
            VirtualMachineRef::get().stop_graph_context_again(self.id());
        }
    }

    /// The context stopped: its live timers, for the caller to cancel.
    pub fn take_timers(&self) -> bun_collections::ArrayHashMap<*const EventLoopTimer, ()> {
        self.timers.take()
    }

    /// Nothing is armed and no client socket is open: freeing it strands nothing.
    pub(crate) fn owns_nothing(&self) -> bool {
        self.tail.get().is_null()
            && self
                .socket_groups
                .get()
                .is_none_or(|groups| groups.is_empty())
    }

    /// As [`owns_nothing`](Self::owns_nothing), but for what only waits to be closed with the context.
    pub(crate) fn owns_nothing_that_runs_script(&self) -> bool {
        let mut handle = self.tail.get();
        // SAFETY: a linked handle is live until it is unlinked.
        while let Some(armed) = unsafe { handle.as_ref() } {
            if !armed.only_waits_to_be_closed.get() {
                return false;
            }
            handle = armed.prev.get();
        }
        self.socket_groups
            .get()
            .is_none_or(|groups| groups.is_empty())
    }

    /// The groups client sockets opened by a graph context's script join.
    pub(crate) fn socket_groups(&self) -> &crate::rare_data::SocketGroups {
        (self.socket_groups).get_or_init(|| Box::new(crate::rare_data::SocketGroups::new()))
    }

    /// # Safety
    /// `node` is a live, unlinked handle.
    unsafe fn push(&self, node: *mut AbortHandle) {
        let tail = *self.tail.get();
        // SAFETY: fn contract.
        let handle = unsafe { &*node };
        handle.prev.set(tail);
        handle.next.set(ptr::null_mut());
        handle.context.set(ptr::from_ref(self));
        if tail.is_null() {
            self.head.set(node);
        } else {
            // SAFETY: linked ⇒ live (handles unlink, on this thread, before they are freed).
            unsafe { (*tail).next.set(node) };
        }
        self.tail.set(node);
    }

    fn unlink(&self, handle: &AbortHandle) {
        let (prev, next) = (*handle.prev.get(), *handle.next.get());
        // SAFETY: neighbours of a linked node are linked, hence live.
        unsafe {
            if prev.is_null() {
                self.head.set(next);
            } else {
                (*prev).next.set(next);
            }
            if next.is_null() {
                self.tail.set(prev);
            } else {
                (*next).prev.set(prev);
            }
        }
        handle.prev.set(ptr::null_mut());
        handle.next.set(ptr::null_mut());
        handle.context.set(ptr::null());
    }

    /// One stop-phase sweep (JS thread): until none is armed, the newest
    /// handle is unlinked and its owner told to stop, including what a close
    /// handler it runs opens meanwhile.
    pub fn stop_handles(&self, reason: StopReason) -> SweepResult {
        let mut result = SweepResult::Idle;
        loop {
            let newest = *self.tail.get();
            if newest.is_null() {
                return result;
            }
            result = SweepResult::Stopped;
            // SAFETY: linked ⇒ live. The callback may free the owner; nothing
            // of the handle is touched after it.
            unsafe {
                self.unlink(&*newest);
                (*newest).context_stopped.set(true);
                ((*newest).on_abort)(newest, AbortCause::ContextStopped(reason));
            }
        }
    }
}

/// The handle an owner of cancellable native work embeds: membership in the
/// [`ScriptExecutionContext`] that started the work, and optionally the
/// `AbortSignal` script passed for it. The owner's one callback runs when
/// either fires.
///
/// Address-stable while armed: embed it in a heap-allocated owner.
pub struct AbortHandle {
    prev: JsCell<*mut AbortHandle>,
    next: JsCell<*mut AbortHandle>,
    /// The context this is linked into; null while disarmed.
    context: JsCell<*const ScriptExecutionContext>,
    on_abort: AbortFn,
    signal: JsCell<Option<AbortSignalRef>>,
    /// Beside `signal` where the owner lets go of it when its work ends.
    pending_signal: JsCell<Option<PendingAbortSignal>>,
    /// Its context stopped it, or had already stopped when it was armed.
    context_stopped: core::cell::Cell<bool>,
    /// The owner never runs script by itself, like the sink of an idle `process.stdout`.
    only_waits_to_be_closed: core::cell::Cell<bool>,
}

impl AbortHandle {
    /// The handle `O` embeds (at the field [`AbortHandleOwner::abort_handle`] names).
    pub const fn for_owner<O: AbortHandleOwner>() -> Self {
        Self {
            prev: JsCell::new(ptr::null_mut()),
            next: JsCell::new(ptr::null_mut()),
            context: JsCell::new(ptr::null()),
            on_abort: Self::owner_aborted::<O>,
            signal: JsCell::new(None),
            pending_signal: JsCell::new(None),
            context_stopped: core::cell::Cell::new(false),
            only_waits_to_be_closed: core::cell::Cell::new(false),
        }
    }

    pub fn set_only_waits_to_be_closed(&self) {
        self.only_waits_to_be_closed.set(true);
    }

    #[inline]
    fn is_armed(&self) -> bool {
        !self.context.get().is_null()
    }

    /// The owner's context stopped it (or had already stopped when it was armed): what is left of
    /// the work is released, and none of it is reported. A `Bun.ModuleGraph` that was disposed
    /// hears nothing more from the event loop, as a terminated worker does not.
    #[inline]
    pub fn context_stopped(&self) -> bool {
        self.context_stopped.get()
    }

    /// The context the owner is in while armed: what its events are dispatched inside.
    #[inline]
    pub fn context_id(&self) -> Option<ContextId> {
        self.context().map(ScriptExecutionContext::id)
    }

    #[inline]
    fn context(&self) -> Option<&ScriptExecutionContext> {
        // SAFETY: a context outlives the handles linked into it (it unlinks
        // them all when it stops).
        unsafe { self.context.get().as_ref() }
    }

    #[inline]
    pub fn signal(&self) -> Option<&AbortSignal> {
        self.signal.get().as_deref()
    }

    /// # Safety
    /// `this` is live, carries its owner's provenance, and does not move or
    /// drop while armed other than through `disarm` / `Drop`.
    unsafe fn arm(this: *mut Self, context: &ScriptExecutionContext) {
        // SAFETY: fn contract.
        unsafe {
            if (*this).is_armed() {
                return;
            }
            context.push(this);
            // (An owner that another context takes over is that context's from here.)
            (*this).context_stopped.set(context.is_stopped());
            if context.is_stopped() {
                // Script of a disposed graph is still opening things: they go on
                // the next turn of the loop, not under the caller that is arming.
                crate::VirtualMachineRef::get().stop_graph_context_again(context.id());
            }
        }
    }

    /// # Safety
    /// As [`arm`](Self::arm).
    unsafe fn follow(this: *mut Self, signal: AbortSignalRef, keeps_wrapper: bool) {
        // SAFETY: fn contract.
        let handle = unsafe { &*this };
        handle.unfollow();
        let raw = signal.get();
        handle.signal.set(Some(signal));
        handle.set_keeps_signal_wrapper(keeps_wrapper);
        // SAFETY: the ref just stored keeps `raw` live, and C++ does not touch it after a callback that dropped the ref.
        // The listener is removed (`unfollow`) before the handle moves or drops.
        unsafe { WebCore__AbortSignal__addListener(raw, this.cast(), Self::signal_fired) };
    }

    /// SAFETY: `this` is a handle as [`follow`](Self::follow) takes it.
    unsafe extern "C" fn signal_fired(this: *mut core::ffi::c_void, reason: JSValue) {
        let this = this.cast::<AbortHandle>();
        // SAFETY: fn contract.
        unsafe { ((*this).on_abort)(this, AbortCause::Signal(reason)) }
    }

    /// Off while the owner's work ends only when something that a listener may hold is collected.
    pub fn set_keeps_signal_wrapper(&self, keeps: bool) {
        let signal = self.signal.get().clone().filter(|_| keeps);
        self.pending_signal.set(signal.map(PendingAbortSignal::new));
    }

    /// Stop following the signal and release it.
    pub fn unfollow(&self) {
        let Some(signal) = self.signal.take() else {
            return;
        };
        signal.clean_native_bindings(ptr::from_ref(self).cast_mut().cast());
        self.pending_signal.set(None);
    }

    /// Leave the context without being told to stop (the owner finished or
    /// closed on its own). Safe to call when not armed, and off the JS thread
    /// then (an owner released elsewhere has already disarmed).
    pub fn leave(&self) {
        if let Some(context) = self.context() {
            context.unlink(self);
        }
    }

    /// [`leave`](Self::leave) and [`unfollow`](Self::unfollow).
    pub fn disarm(&self) {
        self.leave();
        self.unfollow();
    }
}

impl Drop for AbortHandle {
    fn drop(&mut self) {
        self.disarm();
    }
}

/// Implemented by the owner that embeds an [`AbortHandle`]; gives it
/// [`arm_owner`](AbortHandle::arm_owner) / [`follow_owner`](AbortHandle::follow_owner)
/// with the container-of recovery written once. Use [`impl_abort_handle_owner!`].
pub trait AbortHandleOwner: Sized {
    /// What keeps the owner alive while [`on_abort`](Self::on_abort) runs.
    type KeepAlive;

    /// # Safety
    /// `this` is live.
    unsafe fn abort_handle(this: *mut Self) -> *mut AbortHandle;

    /// SAFETY: `this` is live. Taken before anything else runs.
    unsafe fn keep_alive(this: *mut Self) -> Self::KeepAlive;

    /// # Safety
    /// `handle` came from [`abort_handle`](Self::abort_handle) of a live `Self`.
    unsafe fn from_abort_handle(handle: *mut AbortHandle) -> *mut Self;

    /// JS thread. `this` may free itself.
    ///
    /// # Safety
    /// `this` is live.
    unsafe fn on_abort(this: *mut Self, cause: AbortCause);
}

impl AbortHandle {
    unsafe fn owner_aborted<O: AbortHandleOwner>(handle: *mut AbortHandle, cause: AbortCause) {
        // SAFETY: armed/followed through `*_owner::<O>`, so `handle` is `O`'s field.
        unsafe {
            let owner = O::from_abort_handle(handle);
            let _keep_alive = O::keep_alive(owner);
            O::on_abort(owner, cause)
        }
    }

    /// Join `context` (JS thread): from here until the handle is disarmed,
    /// `O::on_abort(owner, ..)` runs if `context` stops. A no-op if already armed.
    ///
    /// # Safety
    /// `owner` is live and heap-pinned until its handle is disarmed or dropped.
    pub unsafe fn arm_owner<O: AbortHandleOwner>(owner: *mut O, context: &ScriptExecutionContext) {
        // SAFETY: fn contract.
        unsafe { Self::arm(O::abort_handle(owner), context) }
    }

    /// `O::on_abort(owner, ..)` also runs when `signal` fires; before this
    /// returns if it already has. The signal's wrapper is not collected until `owner` unfollows.
    ///
    /// # Safety
    /// As [`arm_owner`](Self::arm_owner).
    pub unsafe fn follow_owner<O: AbortHandleOwner>(owner: *mut O, signal: AbortSignalRef) {
        // SAFETY: fn contract.
        unsafe { Self::follow(O::abort_handle(owner), signal, true) }
    }

    /// For an owner that unfollows only when it is collected, which a listener of the signal may hold.
    ///
    /// # Safety
    /// As [`arm_owner`](Self::arm_owner).
    pub unsafe fn follow_owner_until_collected<O: AbortHandleOwner>(
        owner: *mut O,
        signal: AbortSignalRef,
    ) {
        // SAFETY: fn contract.
        unsafe { Self::follow(O::abort_handle(owner), signal, false) }
    }
}

/// `impl_abort_handle_owner!(Owner, field, |this, cause| body)`: `Owner` embeds
/// an [`AbortHandle`] at `field`; `body` is [`AbortHandleOwner::on_abort`].
/// Generic owners: `impl_abort_handle_owner!([const N: bool] Owner<N>, field, ..)`.
#[macro_export]
macro_rules! impl_abort_handle_owner {
    ([$($generics:tt)*] $Owner:ty, $field:ident, keep_alive = |$pinned:ident| -> $KeepAlive:ty $pin:block, |$this:ident, $cause:ident| $body:expr) => {
        impl<$($generics)*> $crate::script_execution_context::AbortHandleOwner for $Owner {
            type KeepAlive = $KeepAlive;
            #[inline]
            unsafe fn abort_handle(
                this: *mut Self,
            ) -> *mut $crate::script_execution_context::AbortHandle {
                // SAFETY: caller contract — `this` is live.
                unsafe { ::core::ptr::addr_of_mut!((*this).$field) }
            }
            #[inline]
            unsafe fn keep_alive($pinned: *mut Self) -> $KeepAlive $pin
            #[inline]
            unsafe fn from_abort_handle(
                handle: *mut $crate::script_execution_context::AbortHandle,
            ) -> *mut Self {
                // SAFETY: caller contract — `handle` addresses `Self.$field`.
                unsafe { ::bun_core::from_field_ptr!(Self, $field, handle) }
            }
            unsafe fn on_abort(
                $this: *mut Self,
                $cause: $crate::script_execution_context::AbortCause,
            ) {
                $body
            }
        }
    };
    ([$($generics:tt)*] $Owner:ty, $field:ident, |$this:ident, $cause:ident| $body:expr) => {
        $crate::impl_abort_handle_owner!([$($generics)*] $Owner, $field, keep_alive = |_this| -> () {}, |$this, $cause| $body);
    };
    ($Owner:ty, $field:ident, keep_alive = |$pinned:ident| -> $KeepAlive:ty $pin:block, |$this:ident, $cause:ident| $body:expr) => {
        $crate::impl_abort_handle_owner!([] $Owner, $field, keep_alive = |$pinned| -> $KeepAlive $pin, |$this, $cause| $body);
    };
    ($Owner:ty, $field:ident, |$this:ident, $cause:ident| $body:expr) => {
        $crate::impl_abort_handle_owner!([] $Owner, $field, |$this, $cause| $body);
    };
}

// `WebCore::ScriptExecutionContext` owns the context of a `Bun.ModuleGraph`.

/// A global's `WebCore::ScriptExecutionContext` is made with this as its Rust half.
#[unsafe(no_mangle)]
extern "C" fn Bun__VirtualMachine__rootContext(
    vm: &crate::VirtualMachineRef,
) -> *const ScriptExecutionContext {
    &raw const vm.root_context
}

/// ModuleGraph.cpp's `ErrorHandlerContextScope`: the context native code entered becomes
/// `context` ([`ContextId::NONE`]: none). Returns the one to put back.
#[unsafe(no_mangle)]
extern "C" fn Bun__VirtualMachine__replaceEnteredContext(
    vm: &crate::VirtualMachineRef,
    context: ContextId,
) -> ContextId {
    vm.entered_context
        .replace((context != ContextId::NONE).then_some(context))
        .unwrap_or(ContextId::NONE)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__ScriptExecutionContext__create(
    vm: &crate::VirtualMachineRef,
    dom_context: *mut core::ffi::c_void,
    identifier: u32,
) -> *mut ScriptExecutionContext {
    vm.create_graph_context(dom_context, ContextId::from_raw(identifier))
        .as_ptr()
}

/// # Safety
/// `vm` is this thread's live VM and `context` one it created and has not destroyed.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__ScriptExecutionContext__stop(
    vm: *mut crate::VirtualMachineRef,
    context: *mut ScriptExecutionContext,
) {
    // SAFETY: fn contract.
    let _ = unsafe {
        (*vm).stop_graph_context(ptr::NonNull::new_unchecked(context), StopReason::Disposed)
    };
}

/// # Safety
/// As [`Bun__ScriptExecutionContext__stop`]; `context` is not used again.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__ScriptExecutionContext__release(
    vm: *mut crate::VirtualMachineRef,
    context: *mut ScriptExecutionContext,
) {
    // SAFETY: fn contract.
    unsafe { (*vm).release_graph_context(ptr::NonNull::new_unchecked(context)) }
}
