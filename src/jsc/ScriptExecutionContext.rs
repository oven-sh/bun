//! `ScriptExecutionContext`: what owns the native work script starts.
//!
//! A native resource that outlives the call that opened it (a server, a socket
//! listener, an in-flight `fetch`, a watcher) embeds an [`AbortHandle`] armed
//! in the context that was current when script opened it, and is stopped when
//! that context stops: VM teardown, the `bun test --isolate` file swap, or the
//! disposal of the `Bun.ModuleGraph` the context was made for.
//! The [`DomContext`](crate::webcore::DomContext) of a graph owns its context.

use core::cell::Cell;
use core::marker::{PhantomData, PhantomPinned};
use core::pin::Pin;
use core::ptr;

use bun_core::IntrusiveField;
use bun_event_loop::EventLoopTimer::{Clock, EventLoopTimer, OwnedTimer, Tag};
use bun_ptr::{AnyRefCounted, RefPtr};

use crate::virtual_machine::SweepResult;
use crate::{AbortSignal, AbortSignalRef, JSValue, JsCell, VirtualMachineRef, WeakDomContext};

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
    id: Cell<ContextId>,
    /// The newest armed handle.
    tail: Cell<*mut AbortHandle>,
    /// A graph's context after [`stop`](Self::stop): what is armed from then
    /// on (script of the disposed graph still running) is stopped at once.
    stopped: Cell<bool>,
    /// The client sockets script of a graph's context opened (`Bun.connect`,
    /// WebSocket, SQL, Valkey). A VM's own contexts use `RareData`'s.
    socket_groups: core::cell::OnceCell<Box<crate::rare_data::SocketGroups>>,
    /// Another [`stop`](Self::stop) is going to run.
    pub(crate) stop_again_queued: Cell<bool>,
    /// A graph's context: what owns this one.
    dom_context: WeakDomContext,
    /// A graph's context: its [`ScriptTimer`]s that have not been freed. A VM's own contexts walk the timer heap.
    timers: JsCell<bun_collections::ArrayHashMap<*const EventLoopTimer, ()>>,
    /// Pinned because armed handles store a pointer to this struct.
    _pin: PhantomPinned,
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
            id: Cell::new(ContextId::default()),
            tail: Cell::new(ptr::null_mut()),
            stopped: Cell::new(false),
            socket_groups: core::cell::OnceCell::new(),
            stop_again_queued: Cell::new(false),
            dom_context: WeakDomContext::default(),
            timers: JsCell::new(Default::default()),
            _pin: PhantomPinned,
        }
    }

    #[inline]
    pub fn id(&self) -> ContextId {
        self.id.get()
    }

    /// `VirtualMachine::root_context`: it owns the native work of every global the VM makes.
    /// Its identifier is the first global's ([`bind`](Self::bind)), which does not change: the
    /// globals `bun test --isolate` makes inherit it.
    /// SAFETY: once borrowed, the value is pinned: it does not move, and it drops before its memory is freed.
    pub(crate) unsafe fn root() -> Self {
        Self::new()
    }

    /// Once, when the VM's first global has been made.
    pub(crate) fn bind(&self, id: ContextId) {
        self.id.set(id);
    }

    /// `VirtualMachine::dead_context`: stopped from the start.
    /// SAFETY: as [`root`](Self::root).
    pub(crate) unsafe fn dead() -> Self {
        let context = Self::new();
        context.id.set(ContextId::DEAD);
        context.stopped.set(true);
        context
    }

    pub(crate) fn for_graph(id: ContextId, dom_context: WeakDomContext) -> Pin<Box<Self>> {
        let mut context = Self::new();
        context.dom_context = dom_context;
        context.id.set(id);
        Box::pin(context)
    }

    /// This one outlives it until what it still owns is closed.
    pub(crate) fn dom_context(&self) -> WeakDomContext {
        self.dom_context.clone()
    }

    #[inline]
    pub fn is_stopped(&self) -> bool {
        self.stopped.get()
    }

    /// A graph's context stops for good (JS thread): one stop-phase sweep over
    /// its handles and its client sockets.
    pub(crate) fn stop(&self, reason: StopReason) -> SweepResult {
        self.stopped.set(true);
        self.stop_again_queued.set(false);
        let result = self.stop_handles(reason);
        self.close_sockets(reason);
        result
    }

    /// Close every client socket of a graph's context (its script is told nothing).
    fn close_sockets(&self, reason: StopReason) {
        if let Some(groups) = self.socket_groups.get() {
            groups.close_all(reason);
        }
    }

    fn track_timer(&self, timer: *const EventLoopTimer) {
        self.timers.with_mut(|timers| timers.put(timer, ()));
        if self.is_stopped() {
            VirtualMachineRef::get().stop_graph_context_again(self.id());
        }
    }

    /// The context stopped: its live timers, for the caller to cancel.
    pub fn take_timers(&self) -> bun_collections::ArrayHashMap<*const EventLoopTimer, ()> {
        self.timers.take()
    }

    /// Nothing is armed, no timer is tracked and no client socket is open: freeing it strands nothing.
    pub(crate) fn owns_nothing(&self) -> bool {
        self.tail.get().is_null()
            && self.timers.get().is_empty()
            && self
                .socket_groups
                .get()
                .is_none_or(|groups| groups.is_empty())
    }

    /// No client socket is open, and nothing is armed but what only waits to be closed with the context.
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
        let tail = self.tail.replace(node);
        // SAFETY: fn contract.
        let handle = unsafe { &*node };
        handle.prev.set(tail);
        handle.next.set(ptr::null_mut());
        handle.context.set(ptr::from_ref(self));
        if !tail.is_null() {
            // SAFETY: linked ⇒ live (handles unlink, on this thread, before they are freed).
            unsafe { (*tail).next.set(node) };
        }
    }

    fn unlink(&self, handle: &AbortHandle) {
        let (prev, next) = (handle.prev.take(), handle.next.take());
        // SAFETY: neighbours of a linked node are linked, hence live.
        unsafe {
            if !prev.is_null() {
                (*prev).next.set(next);
            }
            if next.is_null() {
                self.tail.set(prev);
            } else {
                (*next).prev.set(prev);
            }
        }
        handle.context.set(ptr::null());
    }

    /// One stop-phase sweep (JS thread): until none is armed, the newest
    /// handle is unlinked and its owner told to stop, including what a close
    /// handler it runs opens meanwhile.
    pub fn stop_handles(&self, reason: StopReason) -> SweepResult {
        let mut result = SweepResult::Idle;
        loop {
            let newest = self.tail.get();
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

/// The `on_abort` of a handle that is unlinked here is not called.
impl Drop for ScriptExecutionContext {
    fn drop(&mut self) {
        // SAFETY: linked ⇒ live.
        while let Some(handle) = unsafe { self.tail.get().as_ref() } {
            self.unlink(handle);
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
    prev: Cell<*mut AbortHandle>,
    next: Cell<*mut AbortHandle>,
    /// The context this is linked into; null while disarmed.
    context: Cell<*const ScriptExecutionContext>,
    on_abort: AbortFn,
    signal: JsCell<Option<AbortSignalRef>>,
    /// The followers of `signal` that this is linked into, or null.
    followers: Cell<*const AbortFollowers>,
    prev_follower: Cell<*mut AbortHandle>,
    next_follower: Cell<*mut AbortHandle>,
    /// Its context stopped it, or had already stopped when it was armed.
    context_stopped: core::cell::Cell<bool>,
    /// The owner never runs script by itself, like the sink of an idle `process.stdout`, or has a keep-alive to say so.
    only_waits_to_be_closed: core::cell::Cell<bool>,
    /// The owner calls no script when `signal` fires.
    aborts_silently: Cell<bool>,
    /// The owner follows `signal` until it is collected, so a root for its sake could keep the owner itself alive.
    is_passive: Cell<bool>,
    /// `!Unpin`: the lists still write to the links while the owner is being dropped.
    _pin: PhantomPinned,
}

/// The handles that follow an `AbortSignal`, oldest first. Each holds a ref on the signal, which owns this.
#[derive(Default)]
pub(crate) struct AbortFollowers {
    head: Cell<*mut AbortHandle>,
    tail: Cell<*mut AbortHandle>,
    /// How many are not passive.
    active: Cell<u32>,
}

impl AbortFollowers {
    #[inline]
    pub(crate) fn is_empty(&self) -> bool {
        self.head.get().is_null()
    }

    pub(crate) fn has_active(&self) -> bool {
        self.active.get() > 0
    }

    /// # Safety
    /// `node` is as [`AbortHandle::arm`] takes it, is not linked, and holds what owns `self`.
    unsafe fn push(&self, node: *mut AbortHandle) {
        let tail = self.tail.replace(node);
        // SAFETY: fn contract, and a linked handle is live.
        unsafe {
            if !(*node).is_passive.get() {
                self.active.update(|it| it + 1);
            }
            (*node).followers.set(self);
            (*node).prev_follower.set(tail);
            tail.as_ref().map_or(&self.head, |it| &it.next_follower)
        }
        .set(node);
    }

    fn unlink(&self, handle: &AbortHandle) {
        if !handle.is_passive.get() {
            self.active.update(|it| it - 1);
        }
        handle.followers.set(ptr::null());
        let (prev, next) = (handle.prev_follower.take(), handle.next_follower.take());
        // SAFETY: neighbours of a linked handle are linked, hence live.
        let (before, after) = unsafe { (prev.as_ref(), next.as_ref()) };
        before.map_or(&self.head, |it| &it.next_follower).set(next);
        after.map_or(&self.tail, |it| &it.prev_follower).set(prev);
    }

    /// Tells each owner, but for one that an earlier owner makes stop following. One that calls script stays while `script_waits`.
    pub(crate) fn abort(&self, reason: JSValue, script_waits: impl Fn() -> bool) {
        while !self.is_empty() {
            let (mut next, is_silence) = (self.head.get(), script_waits());
            // SAFETY: linked ⇒ live. The callback may free the owner; nothing of the handle is touched after it.
            unsafe {
                while is_silence && !(*next).aborts_silently.get() {
                    next = (*next).next_follower.get();
                    if next.is_null() {
                        return;
                    }
                }
                self.unlink(&*next);
                ((*next).on_abort)(next, AbortCause::Signal(reason));
            }
        }
    }
}

/// An [`AbortHandle`] whose callback is `O::on_abort`.
#[repr(transparent)]
pub struct AbortHandleOf<O>(AbortHandle, PhantomData<fn() -> O>);

impl<O> core::ops::Deref for AbortHandleOf<O> {
    type Target = AbortHandle;

    fn deref(&self) -> &AbortHandle {
        &self.0
    }
}

impl AbortHandle {
    pub const fn for_owner<O: AbortHandleOwner>() -> AbortHandleOf<O> {
        let handle = Self {
            prev: Cell::new(ptr::null_mut()),
            next: Cell::new(ptr::null_mut()),
            context: Cell::new(ptr::null()),
            on_abort: Self::owner_aborted::<O>,
            signal: JsCell::new(None),
            followers: Cell::new(ptr::null()),
            prev_follower: Cell::new(ptr::null_mut()),
            next_follower: Cell::new(ptr::null_mut()),
            context_stopped: core::cell::Cell::new(false),
            only_waits_to_be_closed: core::cell::Cell::new(false),
            aborts_silently: Cell::new(false),
            is_passive: Cell::new(false),
            _pin: PhantomPinned,
        };
        AbortHandleOf(handle, PhantomData)
    }

    pub fn set_only_waits_to_be_closed(&self) {
        self.only_waits_to_be_closed.set(true);
    }

    pub fn set_aborts_silently(&self) {
        self.aborts_silently.set(true);
    }

    pub fn set_passive(&self) {
        debug_assert!(self.followers.get().is_null());
        self.is_passive.set(true);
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
        // SAFETY: a context is pinned, and unlinks the handles linked into it when it drops.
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
    unsafe fn follow(this: *mut Self, signal: AbortSignalRef) {
        // SAFETY: fn contract.
        let handle = unsafe { &*this };
        // This call and `did_gain_observer` can run finalizers, which must find the handle consistent.
        let reason = signal.reason_for_late_follower();
        handle.unfollow();
        let signal_ptr = ptr::from_ref::<AbortSignal>(&signal);
        handle.signal.set(Some(signal));
        // SAFETY: fn contract. `unfollow` unlinked the handle, which holds a ref on the signal. A finalizer can release
        // that ref, but `did_gain_observer` only runs one while it roots the JS object, which holds another.
        unsafe {
            match reason {
                Some(reason) => (handle.on_abort)(this, AbortCause::Signal(reason)),
                None => {
                    (*signal_ptr).followers().push(this);
                    (*signal_ptr).did_gain_observer();
                }
            }
        }
    }

    /// Stop following the signal and release it.
    pub fn unfollow(&self) {
        let Some(signal) = self.signal.take() else {
            return;
        };
        // SAFETY: null, or a part of what `signal` holds.
        if let Some(followers) = unsafe { self.followers.get().as_ref() } {
            followers.unlink(self);
            signal.did_lose_observer();
        }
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

/// The owner that embeds an [`AbortHandle`]. Use [`impl_abort_handle_owner!`] or [`RefCountedAbortHandleOwner`].
pub trait AbortHandleOwner: IntrusiveField<AbortHandleOf<Self>> {
    /// JS thread. `this` may free itself.
    ///
    /// # Safety
    /// `this` is live and was passed to [`AbortHandle::arm_owner_raw`] or [`AbortHandle::follow_signal_raw`].
    unsafe fn on_abort(this: *mut Self, cause: AbortCause);
}

/// [`AbortHandleOwner`] for a reference-counted type.
/// SAFETY: `Self` is dropped in place before it is freed. `Drop::drop` and the `destroy` or `destroy_box` hook can run
/// while the handle is armed or follows a signal: none moves the handle (`mem::swap`, `mem::replace`). `rc_count` is
/// the number of refs, and no ref is taken at count 0. Only the creating thread accesses the handle or releases the
/// last ref.
pub unsafe trait RefCountedAbortHandleOwner:
    AnyRefCounted + IntrusiveField<AbortHandleOf<Self>> + 'static
{
    /// Not called once the last ref is released.
    fn on_abort(self: RefPtr<Self>, cause: AbortCause);
}

impl<O: RefCountedAbortHandleOwner> AbortHandleOwner for O {
    unsafe fn on_abort(this: *mut Self, cause: AbortCause) {
        // SAFETY: the handle has not dropped, so `this` is not freed, and no other thread takes the refcount to 0.
        unsafe {
            if O::rc_count(this) != 0 {
                RefPtr::init_ref(this).on_abort(cause);
            }
        }
    }
}

impl AbortHandle {
    unsafe fn owner_aborted<O: AbortHandleOwner>(handle: *mut AbortHandle, cause: AbortCause) {
        // SAFETY: linked through `arm_owner_raw::<O>` or `follow_signal_raw::<O>`, so `handle` is `O`'s field.
        unsafe { O::on_abort(O::from_field_ptr(handle.cast()), cause) }
    }

    /// Join `context` (JS thread): from here until the handle is disarmed,
    /// `O::on_abort(owner, ..)` runs if `context` stops. A no-op if already armed.
    pub fn arm_owner<O: RefCountedAbortHandleOwner>(
        owner: &RefPtr<O>,
        context: &ScriptExecutionContext,
    ) {
        // SAFETY: the handle drops in place, before the allocation is freed (`RefCountedAbortHandleOwner`).
        unsafe { Self::arm_owner_raw(owner.as_ptr(), context) }
    }

    /// `O::on_abort(owner, ..)` also runs when `signal` fires; before this
    /// returns if it already has.
    pub fn follow_signal<O: RefCountedAbortHandleOwner>(owner: &RefPtr<O>, signal: AbortSignalRef) {
        // SAFETY: as in `arm_owner`.
        unsafe { Self::follow_signal_raw(owner.as_ptr(), signal) }
    }

    /// As [`arm_owner`](Self::arm_owner), by pointer.
    /// SAFETY: `owner` is live and heap-pinned (a `JsPayload`: in its rooted wrapper) until its handle is disarmed or
    /// dropped.
    pub unsafe fn arm_owner_raw<O: AbortHandleOwner>(
        owner: *mut O,
        context: &ScriptExecutionContext,
    ) {
        // SAFETY: fn contract.
        unsafe { Self::arm(O::field_of(owner).cast(), context) }
    }

    /// As [`follow_signal`](Self::follow_signal), by pointer.
    /// SAFETY: as [`arm_owner_raw`](Self::arm_owner_raw).
    pub unsafe fn follow_signal_raw<O: AbortHandleOwner>(owner: *mut O, signal: AbortSignalRef) {
        // SAFETY: fn contract.
        unsafe { Self::follow(O::field_of(owner).cast(), signal) }
    }
}

/// `impl_abort_handle_owner!(Owner, field, |this, cause| body)`: `Owner` embeds
/// an [`AbortHandleOf`] at `field`; `body` is [`AbortHandleOwner::on_abort`].
/// With `Owner: JsPayload`, `this` borrows a [`WrapperGuard`](crate::WrapperGuard).
#[macro_export]
macro_rules! impl_abort_handle_owner {
    ($Owner:ty: JsPayload, $field:ident, |$this:ident, $cause:ident| $body:expr) => {
        $crate::impl_abort_handle_owner!($Owner, $field, |this, $cause| {
            const { assert!(<$Owner as $crate::bindgen::JsPayload>::SHARED_THIS) };
            // SAFETY: the owner is in its rooted wrapper (`arm_owner_raw`), and no member takes `&mut self`.
            let $this = &unsafe {
                let wrapper = $crate::bindgen::JsPayload::wrapper_value(&*this);
                $crate::WrapperGuard::from_parts(wrapper, ::core::ptr::NonNull::new_unchecked(this))
            };
            $body
        });
    };
    ($Owner:ty, $field:ident, |$this:ident, $cause:ident| $body:expr) => {
        ::bun_core::intrusive_field!($Owner, $field: $crate::AbortHandleOf<Self>);
        impl $crate::script_execution_context::AbortHandleOwner for $Owner {
            unsafe fn on_abort(
                $this: *mut Self,
                $cause: $crate::script_execution_context::AbortCause,
            ) {
                $body
            }
        }
    };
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
