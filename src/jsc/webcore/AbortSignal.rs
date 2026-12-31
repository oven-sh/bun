//! https://dom.spec.whatwg.org/#interface-AbortSignal

use core::cell::{Cell, OnceCell, RefCell};
use core::sync::atomic::{AtomicBool, Ordering};
use std::rc::{Rc, Weak};

use bun_core::Timespec;
use bun_event_loop::{BoxedTask, ContextId, Task, TaskTag, task_tag};

use super::dom_exception::DOMException;
use super::event::Event;
use super::event_target::{Change, EventTarget, Overrides, Progress, Slot, Target};
use super::ordered::Ordered;
use crate::abort_signal_timeout::ArmedTimeout;
use crate::bindgen::{Error, JsHeap, JsLocal, JsScope, JsWrapper, Result, WeakValue, WeakWrapper};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::event_target::js_AbortSignal as js;
use crate::script_execution_context::AbortFollowers;
use crate::strong::StrongCell;
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonAbortReason, DOMExceptionCode, ErrorCode, JSGlobalObject, JSObject, JSValue, JsError,
    JsRef, JsResult, MarkedList, Stopped, Strong, WeakDomContext, WrapperGuard, js_threads,
};

#[path = "abort_across_threads.rs"]
pub(super) mod across_threads;

/// Native code can have one that has no JS object, not yet or no longer.
pub struct AbortSignal {
    this: Weak<AbortSignal>,
    context: WeakDomContext,
    /// Never strong.
    pub(crate) this_value: JsRef,
    /// The JS object, while [`must_keep_object`](Self::must_keep_object).
    kept_object: StrongCell,
    /// The thread pool reads it.
    is_aborted: AtomicBool,
    has_js_listener: Cell<bool>,
    /// There is an [`Aborting`].
    is_aborting: Cell<bool>,
    /// What `reason` is made of if it is gone, or has not been made.
    common_reason: Cell<Option<CommonAbortReason>>,
    /// The JS object keeps it alive.
    reason: RefCell<WeakValue>,
    /// How many [`PendingAbortSignal`]s there are.
    pending: Cell<u32>,
    followers: AbortFollowers,
    links: OnceCell<Box<Links>>,
    across_threads: across_threads::State,
}

/// What most signals do without. No borrow is held while a cell is allocated: what is swept then comes here.
#[derive(Default)]
struct Links {
    last_id: Cell<u64>,
    timeout: RefCell<Option<ArmedTimeout>>,
    timeout_was_discarded: Cell<bool>,
    listeners_to_remove: RefCell<Ordered<ListenerToRemove, 1>>,
    algorithms: RefCell<Ordered<Algorithm, 0>>,
    is_dependent: Cell<bool>,
    /// Another thread has aborted it, and a task is to do so here.
    is_in_backlog: Cell<bool>,
    /// A `Request` has it in place of another thread's signal.
    is_of_request: Cell<bool>,
    /// Then its listeners live as long as that signal does, through an [`Algorithm`] that does nothing. 0 for none.
    algorithm_for_listeners: Cell<u64>,
    /// Then it is still behind while that signal's listeners run. On one thread, the two are one signal.
    awaits_its_steps: Cell<bool>,
    /// That signal is its source, and not one of `any()`.
    is_in_place_of_source: Cell<bool>,
    follower: OnceCell<Box<across_threads::Follower>>,
    /// With threads, the signals that built-in modules pass on as this one, through listeners.
    outermost: OnceCell<Vec<Weak<AbortSignal>>>,
    /// Each with the id of this signal among its `dependents`.
    sources: RefCell<Vec<(Weak<AbortSignal>, u64)>>,
    live_sources: Cell<usize>,
    /// The `sources` that have a timeout. They need no JS object to abort this signal.
    timed_sources: RefCell<Vec<AbortSignalRef>>,
    dependents: RefCell<Ordered<Weak<AbortSignal>, 1>>,
}

impl Links {
    fn next_id(&self) -> u64 {
        self.last_id.update(|it| it + 1);
        self.last_id.get()
    }

    /// A timeout can abort this signal.
    fn has_armed_source(&self) -> bool {
        (self.timed_sources.borrow().iter()).any(|it| it.has_timeout())
    }
}

struct ListenerToRemove {
    target: WeakWrapper<EventTarget>,
    listener: u64,
}

/// A function that the JS object keeps.
struct Algorithm {
    slot: Slot,
    context: WeakDomContext,
    /// The sources' objects keep this one's, each in a slot: what aborts them aborts this signal.
    /// Not those with a timeout, which make it a root.
    kept_by: Vec<(WeakWrapper<EventTarget>, Slot)>,
}

impl Algorithm {
    fn release<'a>(&self, this: Target<'a>, heap: &JsHeap<'a>) {
        EventTarget::release(this, heap, self.slot);
        for (source, slot) in &self.kept_by {
            if let Some(source) = source.get(heap) {
                EventTarget::release(source, heap, *slot);
            }
        }
    }
}

/// What a listener holds that a signal is to remove. To drop it tells the signal not to.
pub(super) struct ListenerRemoval {
    signal: Weak<AbortSignal>,
    /// The same signal if it is dependent: script need not keep it for its sources to abort it.
    _dependent: Option<AbortSignalRef>,
    id: u64,
}

impl Drop for ListenerRemoval {
    fn drop(&mut self) {
        if let Some(signal) = self.signal.upgrade() {
            let removed = (signal.links().listeners_to_remove.borrow_mut()).remove(self.id);
            drop(removed);
            signal.did_lose_observer();
        }
    }
}

/// What the JS object holds, too.
#[derive(Clone)]
pub struct AbortSignalRef(Rc<AbortSignal>);

impl core::ops::Deref for AbortSignalRef {
    type Target = AbortSignal;
    #[inline]
    fn deref(&self) -> &AbortSignal {
        &self.0
    }
}

pub(crate) struct WeakAbortSignal(Weak<AbortSignal>);

impl WeakAbortSignal {
    pub(crate) fn upgrade(&self) -> Option<AbortSignalRef> {
        self.0.upgrade().map(AbortSignalRef)
    }
}

/// An [`AbortSignalRef`] that also keeps the signal's JS object, with its listeners, from being collected.
pub struct PendingAbortSignal(AbortSignalRef);

impl PendingAbortSignal {
    pub fn new(signal: AbortSignalRef) -> Self {
        signal.pending.update(|it| it + 1);
        signal.did_gain_observer();
        Self(signal)
    }
}

impl core::ops::Deref for PendingAbortSignal {
    type Target = AbortSignal;
    fn deref(&self) -> &AbortSignal {
        &self.0
    }
}

impl Drop for PendingAbortSignal {
    fn drop(&mut self) {
        self.0.pending.update(|it| it - 1);
        self.0.did_lose_observer();
    }
}

type Object<'a> = JsWrapper<'a, AbortSignalRef>;

static OVERRIDES: Overrides = Overrides {
    did_change_listeners: Some(did_change_listeners),
    ..Overrides::NONE
};

fn did_change_listeners<'a>(target: Target<'a>, heap: &JsHeap<'a>, change: Change<'a>) {
    // An heir can use an inherited stand-in after its event loop has ended.
    let Some(object) = target.as_value().as_value().as_signal_of_any_thread() else {
        return;
    };
    let signal = object.payload_guard();
    let has_listener = target.payload_guard().has_listeners(heap, EventName::Abort);
    signal.has_js_listener.set(has_listener);
    match change {
        Change::Added(_) => signal.did_gain_observer(),
        Change::Removed => signal.did_lose_observer(),
    }
    if js_threads::enabled() {
        across_threads::did_change_listeners(heap, object);
    }
}

pub(crate) fn create_common_reason<'a>(
    heap: &JsHeap<'a>,
    reason: CommonAbortReason,
) -> JsLocal<'a> {
    use DOMExceptionCode::{AbortError, TimeoutError};
    let (code, message) = match reason {
        CommonAbortReason::Timeout => (TimeoutError, "The operation timed out."),
        CommonAbortReason::UserAbort => (AbortError, "The operation was aborted."),
        CommonAbortReason::ConnectionClosed => (AbortError, "The connection was closed."),
        CommonAbortReason::RequestBodyTooLarge => {
            (AbortError, "Request body exceeded maxRequestBodySize")
        }
    };
    let message = heap.create_latin1_string(message.as_bytes());
    let error = DOMException::create_with_code(heap, code as u8, message);
    let error = error.as_value().as_value();
    // A Thread only ends with a request in flight if the server is unref'd.
    if crate::js_threads::enabled() && matches!(reason, CommonAbortReason::ConnectionClosed) {
        crate::js_threads::runner::excuse_error_if_ending(error.to_js());
    }
    error
}

impl AbortSignal {
    pub fn new(global: &JSGlobalObject) -> AbortSignalRef {
        Self::in_context(WeakDomContext::current(JsHeap::from_global(global)))
    }

    pub(super) fn in_context(context: WeakDomContext) -> AbortSignalRef {
        AbortSignalRef(Rc::new_cyclic(|this| Self {
            this: Weak::clone(this),
            context,
            this_value: JsRef::empty(),
            kept_object: StrongCell::default(),
            is_aborted: AtomicBool::new(false),
            has_js_listener: Cell::new(false),
            is_aborting: Cell::new(false),
            common_reason: Cell::new(None),
            reason: RefCell::new(WeakValue::UNDEFINED),
            pending: Cell::new(0),
            followers: AbortFollowers::default(),
            links: OnceCell::new(),
            across_threads: across_threads::State::default(),
        }))
    }

    pub fn create(global: &JSGlobalObject) -> JSValue {
        Self::new(global).to_js(global)
    }

    pub fn ref_(&self) -> AbortSignalRef {
        AbortSignalRef(self.this.upgrade().expect("it is borrowed from a ref"))
    }

    pub fn from_js(value: &JSValue) -> Option<WrapperGuard<'_, AbortSignal, true>> {
        let guard = value.payload_of_replacement::<AbortSignalRef>(across_threads::to_follow)?;
        Some(WrapperGuard::map(guard, |it| &**it))
    }

    pub fn ref_from_js(value: JSValue) -> Option<AbortSignalRef> {
        js::from_js(&across_threads::to_follow(value)).map(|it| AbortSignalRef::clone(&it))
    }

    pub fn to_js(&self, global: &JSGlobalObject) -> JSValue {
        self.object_in(JsHeap::from_global(global)).to_js()
    }

    fn links(&self) -> &Links {
        self.links.get_or_init(Box::default)
    }

    pub(crate) fn followers(&self) -> &AbortFollowers {
        &self.followers
    }

    // ── the JS object ──

    fn object<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        JsLocal::new(heap, self.this_value.try_get()?).as_wrapper()
    }

    /// It is created in the realm of `heap` if there is none.
    pub(super) fn object_in<'a>(&self, heap: &JsHeap<'a>) -> Object<'a> {
        if let Some(object) = self.object_of_any_thread(heap) {
            return object;
        }
        // These went with the one before.
        self.has_js_listener.set(false);
        if let Some(links) = self.links.get() {
            links.algorithms.take();
        }
        let reason = self.reason.borrow().get(heap);
        let target = EventTarget::new(self.context.clone(), &OVERRIDES);
        let object = js::create(heap, target, self.ref_());
        object.set_js_ref_weak();
        if let Some(reason) = reason {
            js::set_reason(object, heap, reason);
        }
        if js_threads::enabled() {
            across_threads::did_create_object(heap, self, object);
        }
        self.did_gain_observer();
        object
    }

    fn has_listener(&self) -> bool {
        let has_algorithm = |links: &Links| !links.algorithms.borrow().is_empty();
        self.has_js_listener.get()
            || self.followers.has_active()
            || (!self.followers.is_empty() && self.links.get().is_some_and(|it| has_algorithm(it)))
            || self.across_threads.is_followed_elsewhere()
    }

    /// Something that script cannot reach from it can abort it, and that would be noticed.
    fn must_keep_object(&self) -> bool {
        if self.aborted() {
            return self.is_aborting.get();
        }
        let is_pending = self.pending.get() > 0;
        let Some(links) = self.links.get() else {
            return is_pending && self.has_listener();
        };
        let has_listener = self.has_listener();
        let has_algorithm = !links.algorithms.borrow().is_empty();
        let has_dependent = !links.dependents.borrow().is_empty();
        let has_observer = has_listener || has_algorithm || has_dependent;
        if (is_pending && has_observer)
            || (has_listener
                && links.live_sources.get() > 0
                && !(links.is_of_request.get() && has_algorithm))
            || (has_algorithm && links.has_armed_source())
        {
            return true;
        }
        // Unlike a timeout, the backlog needs the object: the reason is published there.
        if links.is_in_backlog.get() {
            return self.is_followed();
        }
        links.timeout.borrow().is_some()
            && (is_pending
                || has_listener
                || has_algorithm
                || !links.listeners_to_remove.borrow().is_empty())
    }

    pub(crate) fn did_gain_observer(&self) {
        if js_threads::enabled() {
            across_threads::did_gain_observer(self);
        }
        if !self.must_keep_object() || self.kept_object.is_some() {
            return;
        }
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        if let Some(object) = self.object(heap) {
            self.kept_object.set(object.as_value().to_strong(heap));
            // Finalizers can have run.
            self.did_lose_observer();
        }
    }

    /// The sweeper calls this, too.
    pub(crate) fn did_lose_observer(&self) {
        if js_threads::enabled() {
            across_threads::did_lose_observer(self);
        }
        if self.kept_object.is_some() && !self.must_keep_object() {
            self.kept_object.clear();
        }
    }

    /// Its JS object, if the stores of a timeout would go with it.
    #[inline]
    pub fn object_with_stores(&self, global: &JSGlobalObject) -> Option<JSValue> {
        // Only `timeout()` and `any()` keep stores, and both make links.
        self.links.get()?;
        let heap = JsHeap::from_global(global);
        let object = self.object(heap)?;
        let has_stores = js::async_context(object, heap).is_some()
            || js::sources_with_context(object, heap).is_some();
        has_stores.then(|| object.to_js())
    }

    // ── the reason ──

    /// Any thread.
    #[inline]
    pub fn aborted(&self) -> bool {
        self.is_aborted.load(Ordering::Relaxed)
    }

    fn set_reason<'a>(&self, heap: &JsHeap<'a>, reason: JsLocal<'a>) {
        self.reason.replace(WeakValue::new(reason));
        if let Some(object) = self.object(heap) {
            js::set_reason(object, heap, reason);
        }
    }

    fn reason<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        let reason = self.reason.borrow().get(heap);
        let reason = reason.unwrap_or(JsLocal::UNDEFINED);
        if reason.is_undefined()
            && let Some(common) = self.common_reason.get()
        {
            let reason = create_common_reason(heap, common);
            self.set_reason(heap, reason);
            return reason;
        }
        reason
    }

    /// `signal.reason`
    pub fn js_reason(&self, global: &JSGlobalObject) -> JSValue {
        self.reason(JsHeap::from_global(global)).to_js()
    }

    /// `signal.reason`
    pub fn reason_if_aborted(&self, global: &JSGlobalObject) -> Option<JSValue> {
        self.aborted().then(|| self.js_reason(global))
    }

    /// `signal.reason` if it is aborted, also by another thread just now.
    pub fn js_reason_if_aborted(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let heap = JsHeap::from_global(global);
        if js_threads::enabled()
            && let Some(object) = self.object(heap)
        {
            return across_threads::reason_for_consumer(heap, object).map(JsLocal::to_js);
        }
        self.reason_if_aborted(global)
    }

    /// The `AbortError` of Node.js, whose `cause` is `signal.reason`.
    pub fn node_abort_error_if_aborted(&self, global: &JSGlobalObject) -> Option<JSValue> {
        (self.aborted()).then(|| global.create_node_abort_error(self.js_reason(global)))
    }

    /// `Some` if it is aborted.
    pub(crate) fn reason_for_late_follower(&self) -> Option<JSValue> {
        if !self.aborted() {
            return None;
        }
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        Some(match self.context.realm(heap) {
            Some(realm) => self.reason(realm).to_js(),
            None => (self.reason.borrow().get(heap)).map_or(JSValue::NULL, JsLocal::to_js),
        })
    }

    // ── what aborts it ──

    /// When `AbortSignal.timeout()` aborts this signal, if the real clock decides that.
    pub fn real_timeout(&self) -> Option<Timespec> {
        self.links.get()?.timeout.borrow().as_ref()?.real_deadline()
    }

    fn has_timeout(&self) -> bool {
        (self.links.get()).is_some_and(|it| it.timeout.borrow().is_some())
    }

    pub(crate) fn cancel_timeout(&self) {
        let had_timeout = self
            .links
            .get()
            .is_some_and(|it| it.timeout.take().is_some());
        if had_timeout && !self.aborted() {
            self.links().timeout_was_discarded.set(true);
            self.leave_dependents();
        }
        self.did_lose_observer();
    }

    fn add_source(&self, source: &AbortSignal) {
        let of_source = source.links();
        if of_source.timeout_was_discarded.get() {
            return;
        }
        if of_source.is_dependent.get() {
            let sources = of_source.sources.borrow();
            let live: Vec<_> = sources.iter().filter_map(|it| it.0.upgrade()).collect();
            drop(sources);
            return live.iter().for_each(|it| self.add_source(it));
        }
        let mut dependents = of_source.dependents.borrow_mut();
        // It gets all its sources at once.
        if dependents.last().is_some_and(|it| it.ptr_eq(&self.this)) {
            return;
        }
        let id = of_source.next_id();
        dependents.push(id, Weak::clone(&self.this));
        drop(dependents);
        let links = self.links();
        (links.sources.borrow_mut()).push((Weak::clone(&source.this), id));
        links.live_sources.update(|it| it + 1);
        if of_source.timeout.borrow().is_some() {
            links.timed_sources.borrow_mut().push(source.ref_());
        }
        source.did_gain_observer();
    }

    /// Not with a root: the stores of a timeout can lead back to `this`.
    /// With threads it keeps each timeout, since other threads follow that through its JS object.
    #[inline]
    fn keep_stores_of_sources<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) -> Result<'a, ()> {
        let sources = &self.links().timed_sources;
        let with_stores = |source: &AbortSignalRef| {
            (source.object(heap))
                .filter(|&it| js::async_context(it, heap).is_some() || js_threads::enabled())
        };
        let count = sources.borrow().iter().filter_map(with_stores).count();
        if count == 0 {
            return Ok(());
        }
        let slots = heap.try_create_slots(count as u32);
        let slots = slots.ok_or(bun_alloc::AllocError)?;
        js::set_sources_with_context(this, heap, slots);
        for (index, source) in (0..).zip(sources.borrow().iter().filter_map(with_stores)) {
            slots.set(heap, index, source.as_value().as_value());
        }
        Ok(())
    }

    fn leave_sources(&self) {
        let Some(links) = self.links.get() else {
            return;
        };
        links.live_sources.set(0);
        for (source, id) in links.sources.take() {
            if let Some(source) = source.upgrade() {
                source.links().dependents.borrow_mut().remove(id);
                source.did_lose_observer();
            }
        }
        links.timed_sources.take();
    }

    // ── what it aborts ──

    /// Nothing can abort it anymore.
    fn leave_dependents(&self) {
        let dependents = self.links.get().map(|it| it.dependents.take());
        for dependent in dependents.into_iter().flat_map(Ordered::into_values) {
            if let Some(dependent) = dependent.upgrade() {
                dependent.links().live_sources.update(|it| it - 1);
                dependent.did_lose_observer();
            }
        }
    }

    pub(super) fn remove_listener_when_aborted<'a>(
        &self,
        _: &JsHeap<'a>,
        target: Target<'a>,
        listener: u64,
    ) -> ListenerRemoval {
        let target = target.downgrade();
        let links = self.links();
        let id = links.next_id();
        let to_remove = ListenerToRemove { target, listener };
        links.listeners_to_remove.borrow_mut().push(id, to_remove);
        self.did_gain_observer();
        ListenerRemoval {
            signal: Weak::clone(&self.this),
            _dependent: links.is_dependent.get().then(|| self.ref_()),
            id,
        }
    }

    // ── to abort ──

    /// For native code. A termination is pending afterwards as [`for_native_caller`] says.
    pub fn signal(&self, global: &JSGlobalObject, reason: CommonAbortReason) {
        bun_analytics::features::abort_signal.fetch_add(1, Ordering::Relaxed);
        let outcome = JsScope::of(global, |cx| self.abort_for(cx, reason));
        if let Err(stopped) = for_native_caller(outcome) {
            let _ = stopped.throw(global);
        }
    }

    /// In the async context that `AbortSignal.timeout()` was called in.
    pub(crate) fn time_out(&self, global: &JSGlobalObject) {
        JsScope::of(global, |cx| {
            let object = self.object(&cx.heap);
            let stores = object.and_then(|it| js::async_context(it, &cx.heap));
            cx.with_async_context(stores, |_| self.signal(global, CommonAbortReason::Timeout));
        });
    }

    pub(super) fn abort_for(&self, cx: &mut JsScope<'_>, reason: CommonAbortReason) -> Outcome {
        if self.aborted() {
            return Ok(());
        }
        let (this, so_far) = (self.ref_(), take_termination(cx));
        this.common_reason.set(Some(reason));
        // It stays here while the reason is allocated.
        let object = this.object(&cx.heap).map(JsWrapper::payload_guard);
        let reason = create_common_reason(&cx.heap, reason);
        let result = this.abort_after(cx, reason, so_far);
        drop(object);
        result
    }

    pub(super) fn abort_with<'a>(&self, cx: &mut JsScope<'a>, reason: JsLocal<'a>) -> Outcome {
        self.abort_after(cx, reason, Ok(()))
    }

    /// The reason that counts, since another thread can have come first.
    #[inline]
    fn publish<'a>(&self, heap: &JsHeap<'a>, reason: JsLocal<'a>) -> JsLocal<'a> {
        if js_threads::enabled()
            && let Some(object) = self.object(heap)
            && let earlier = across_threads::publish(heap, object, reason)
            && earlier.to_js() != reason.to_js()
        {
            self.common_reason.set(None);
            return earlier;
        }
        reason
    }

    /// https://dom.spec.whatwg.org/#abortsignal-signal-abort
    fn abort_after<'a>(
        &self,
        cx: &mut JsScope<'a>,
        reason: JsLocal<'a>,
        so_far: Outcome,
    ) -> Outcome {
        if self.aborted() {
            return so_far;
        }
        let reason = self.publish(&cx.heap, reason);
        MarkedList::scope(|objects| {
            let this = Aborting::start(self.ref_(), &cx.heap, reason, objects);
            if js_threads::enabled() {
                across_threads::will_abort_dependents(&cx.heap, &this, objects);
            }
            let dependents = this.links.get().map(|it| it.dependents.take());
            let dependents: Vec<_> = (dependents.into_iter().flat_map(Ordered::into_values))
                .filter_map(|it| it.upgrade())
                .map(|it| {
                    it.common_reason.set(this.common_reason.get());
                    // Its JS object keeps a reason that is not this one.
                    let reason = it.publish(&cx.heap, reason);
                    (
                        Aborting::start(AbortSignalRef(it), &cx.heap, reason, objects),
                        reason,
                    )
                })
                .collect();
            for (dependent, reason) in &dependents {
                // A listener can exit, so a child is killed first, as on one thread. This calls no script.
                if js_threads::enabled() && dependent.links().is_in_place_of_source.get() {
                    dependent.followers.abort(reason.to_js(), || true);
                }
            }
            let mut result = this.run_steps(cx, reason, so_far);
            for (dependent, reason) in dependents {
                result = dependent.run_steps(cx, reason, result);
            }
            result
        })
    }
}

/// What a termination has ended.
#[derive(Clone, Copy)]
pub(super) enum Terminated {
    NativeCode,
    Listener,
}

pub(super) type Outcome = core::result::Result<(), Terminated>;

impl From<Terminated> for Stopped {
    fn from(_: Terminated) -> Self {
        Stopped
    }
}

fn take_termination(cx: &mut JsScope<'_>) -> Outcome {
    (cx.take_termination()).map_err(|Stopped| Terminated::NativeCode)
}

/// It has work to finish that nothing takes up again after a timeout of `node:vm`, which is thrown when the run ends.
pub(super) fn for_native_caller(outcome: Outcome) -> core::result::Result<(), Stopped> {
    match outcome {
        Err(Terminated::Listener) if VirtualMachine::get().script_allowed() => Ok(()),
        _ => Ok(outcome?),
    }
}

/// A signal that is aborted, and has not told everyone yet.
struct Aborting {
    signal: AbortSignalRef,
    event: Progress,
}

impl core::ops::Deref for Aborting {
    type Target = AbortSignal;
    #[inline]
    fn deref(&self) -> &AbortSignal {
        &self.signal
    }
}

impl Drop for Aborting {
    fn drop(&mut self) {
        self.is_aborting.set(false);
        self.did_lose_observer();
    }
}

impl Aborting {
    #[inline(always)]
    fn start<'a>(
        signal: AbortSignalRef,
        heap: &JsHeap<'a>,
        reason: JsLocal<'a>,
        objects: MarkedList<'_, Object<'a>>,
    ) -> Self {
        if let Some(object) = signal.object(heap) {
            objects.push(object);
            js::clear_sources_with_context(object);
        }
        signal.is_aborting.set(true);
        signal.is_aborted.store(true, Ordering::Relaxed);
        signal.leave_sources();
        signal.set_reason(heap, reason);
        signal.cancel_timeout();
        let event = Progress::default();
        Self { signal, event }
    }

    fn run_steps<'a>(
        mut self,
        cx: &mut JsScope<'a>,
        reason: JsLocal<'a>,
        so_far: Outcome,
    ) -> Outcome {
        // It keeps them from calling script.
        if so_far.is_err() {
            let _ = Stopped.throw(cx.global());
        }
        self.followers.abort(reason.to_js(), || {
            cx.heap.has_pending_termination() && VirtualMachine::get().script_allowed()
        });
        let taken = take_termination(cx);
        let listeners = self.links.get().map(|it| {
            it.awaits_its_steps.set(false);
            it.listeners_to_remove.take()
        });
        for it in listeners.into_iter().flat_map(Ordered::into_values) {
            if let Some(target) = it.target.get(&cx.heap) {
                (target.payload_guard()).remove(target, &cx.heap, it.listener);
            }
        }
        let outcome = (so_far.and(taken))
            .and_then(|()| (self.tell_script(cx)).map_err(|Stopped| Terminated::Listener));
        if outcome.is_err() {
            self.go_on_later(&cx.heap, reason);
        }
        outcome
    }

    fn tell_script(&mut self, cx: &mut JsScope<'_>) -> core::result::Result<(), Stopped> {
        let Some(target) = self.object(&cx.heap).map(JsWrapper::base) else {
            return Ok(());
        };
        let algorithms = self.links.get().map(|it| it.algorithms.take());
        let mut left = algorithms.into_iter().flat_map(Ordered::into_entries);
        while let Some((_, it)) = left.next() {
            let function = EventTarget::kept(target, &cx.heap, it.slot);
            it.release(target, &cx.heap);
            if let Some(function) = function
                && let reason = self.reason(&cx.heap)
                && let Err(stopped) = run_algorithm(cx, &it.context, function, reason)
            {
                left.for_each(|(id, it)| self.links().algorithms.borrow_mut().push(id, it));
                return Err(stopped);
            }
        }
        match self.context.realm(&cx.heap) {
            Some(realm) if self.has_js_listener.get() => {
                let event = Event::create(realm, EventName::Abort);
                EventTarget::fire_from(target, cx, event, &mut self.event)
            }
            _ => Ok(()),
        }
    }

    /// A timeout of `node:vm` is not the end.
    #[cold]
    fn go_on_later<'a>(mut self, heap: &JsHeap<'a>, reason: JsLocal<'a>) {
        let vm = VirtualMachine::get();
        if !vm.script_allowed() {
            return;
        }
        let target = self.object(heap).map(JsWrapper::base);
        self.event.end_with_listeners_of(target);
        self.did_gain_observer();
        let task = AbortStepsTask(self, reason.to_strong(heap));
        (vm.event_loop()).enqueue_task(Task::from_boxed(Box::new(task)));
    }
}

pub struct AbortStepsTask(Aborting, Strong);

impl BoxedTask for AbortStepsTask {
    const TAG: TaskTag = task_tag::AbortSteps;
    fn release_unrun(self: Box<Self>) {}
    /// Script is called in the context of each listener.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl AbortStepsTask {
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let Self(aborting, reason) = self;
        let outcome = JsScope::of(global, |cx| {
            let reason = JsLocal::new(&cx.heap, reason.get());
            aborting.run_steps(cx, reason, Ok(()))
        });
        outcome.map_err(|_| Stopped.throw(global))
    }
}

fn run_algorithm<'a>(
    cx: &mut JsScope<'a>,
    context: &WeakDomContext,
    function: JsLocal<'a, JSObject>,
    reason: JsLocal<'a>,
) -> core::result::Result<(), Stopped> {
    if context.is_stopped() || context.is_js_execution_forbidden() {
        return Ok(());
    }
    let (Some(cx), Some(function)) = (cx.in_realm_of(function), function.as_value().as_callable())
    else {
        return Ok(());
    };
    context.enter(cx, |cx| {
        function.call_or_report(cx, JsLocal::UNDEFINED, &[reason])?;
        Ok(())
    })
}

impl Drop for AbortSignal {
    fn drop(&mut self) {
        self.leave_sources();
        self.leave_dependents();
    }
}

impl AbortSignalRef {
    pub(crate) fn memory_cost(&self) -> usize {
        let links = self.links.get().map_or(0, |it| {
            size_of::<Links>()
                + it.listeners_to_remove.borrow().bytes_on_heap()
                + it.algorithms.borrow().bytes_on_heap()
                + it.dependents.borrow().bytes_on_heap()
                + size_of_val(it.sources.borrow().as_slice())
                + size_of_val(it.timed_sources.borrow().as_slice())
        });
        size_of::<AbortSignal>() + links
    }

    pub(crate) fn get_aborted(&self) -> bool {
        if js_threads::enabled() {
            core::hint::cold_path();
            return self.aborted_for_this_thread();
        }
        self.aborted()
    }

    /// Before something is attached that the signal is to end.
    pub(crate) fn is_aborted_for_consumer<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) -> bool {
        (js_threads::enabled() && across_threads::reason_for_consumer(heap, this).is_some())
            || self.aborted()
    }

    pub(crate) fn reason_for_consumer<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> JsLocal<'a> {
        if js_threads::enabled()
            && let Some(reason) = across_threads::reason_for_consumer(heap, this)
        {
            return reason;
        }
        self.reason(heap)
    }

    pub(crate) fn get_reason<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) -> JsLocal<'a> {
        if js_threads::enabled() {
            let reason = across_threads::visible_reason(heap, this);
            (self.across_threads).did_answer(this.to_js(), reason.is_some());
            return reason.unwrap_or(JsLocal::UNDEFINED);
        }
        self.reason(heap)
    }

    pub(crate) fn get_onabort<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let handler = EventTarget::event_handler(this.base(), heap, EventName::Abort);
        Ok(handler)
    }

    pub(crate) fn set_onabort<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        EventTarget::set_event_handler(this.base(), heap, EventName::Abort, value)
    }

    pub(crate) fn throw_if_aborted<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, ()> {
        if self.get_aborted() {
            return Err(Error::from_value(self.get_reason(this, heap)));
        }
        Ok(())
    }

    pub(crate) fn abort<'a>(heap: &JsHeap<'a>, reason: JsLocal<'a>) -> Object<'a> {
        let signal = AbortSignal::in_context(WeakDomContext::current(heap));
        signal.is_aborted.store(true, Ordering::Relaxed);
        if reason.is_undefined() {
            signal.common_reason.set(Some(CommonAbortReason::UserAbort));
        } else {
            signal.set_reason(heap, reason);
        }
        signal.object_in(heap)
    }

    pub(crate) fn timeout<'a>(heap: &JsHeap<'a>, milliseconds: u64) -> Object<'a> {
        let signal = AbortSignal::in_context(WeakDomContext::current(heap));
        let weak = WeakAbortSignal(Weak::clone(&signal.this));
        let timeout = ArmedTimeout::new(weak, milliseconds);
        signal.links().timeout.replace(Some(timeout));
        let object = signal.object_in(heap);
        if let Some(stores) = heap.async_local_stores() {
            js::set_async_context(object, heap, stores);
        }
        object
    }

    pub(crate) fn any<'a>(cx: &mut JsScope<'a>, signals: JsLocal<'a>) -> Result<'a, Object<'a>> {
        let context = WeakDomContext::current(&cx.heap);
        if signals.to_js().is_undefined_or_null() {
            return Err(cx.heap.error_with_code(
                ErrorCode::INVALID_ARG_TYPE,
                format_args!("signals can not be converted to sequence"),
            ));
        }
        MarkedList::<Object<'a>>::scope(|sources| {
            signals.try_for_each(cx, |cx, item| {
                let source = item.as_signal_of_any_thread();
                sources.push(source.ok_or_else(|| not_a_signal(cx, sources.len(), item))?);
                JsResult::Ok(())
            })?;
            let signal = AbortSignal::in_context(context);
            let object = signal.object_in(&cx.heap);
            if js_threads::enabled() {
                return across_threads::link_dependent(&cx.heap, object, sources).map(|()| object);
            }
            let sources =
                || (0..sources.len()).filter_map(|it| Some(sources.get(it)?.payload_guard()));
            if let Some(aborted) = sources().find(|it| it.aborted()) {
                let reason = aborted.reason(&cx.heap);
                signal.common_reason.set(aborted.common_reason.get());
                signal.abort_with(cx, reason).map_err(Stopped::from)?;
                return Ok(object);
            }
            signal.links().is_dependent.set(true);
            for source in sources() {
                signal.add_source(&source);
            }
            signal.keep_stores_of_sources(object, &cx.heap)?;
            Ok(object)
        })
    }

    pub(crate) fn add_abort_algorithm<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        algorithm: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        debug_assert!(!self.aborted());
        let function = algorithm.downcast().expect("an algorithm is a function");
        let sources: Vec<_> = (self.links().sources.borrow().iter())
            .filter_map(|it| it.0.upgrade())
            .filter(|it| !it.has_timeout())
            .collect();
        let object = this.as_value().downcast().expect("it is an object");
        let mut algorithm = Algorithm {
            slot: EventTarget::keep(this.base(), heap, function)?,
            context: WeakDomContext::current(heap),
            kept_by: Vec::new(),
        };
        for source in sources.iter().filter_map(|it| it.object(heap)) {
            let source = source.base();
            match EventTarget::keep(source, heap, object) {
                Ok(slot) => algorithm.kept_by.push((source.downgrade(), slot)),
                Err(error) => {
                    algorithm.release(this.base(), heap);
                    return Err(error);
                }
            }
        }
        let id = self.links().next_id();
        self.links().algorithms.borrow_mut().push(id, algorithm);
        self.did_gain_observer();
        // Its sources keep it now.
        if self.links().is_of_request.get() {
            self.did_lose_observer();
        }
        Ok(JsLocal::number(id as f64))
    }

    pub(crate) fn remove_abort_algorithm<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>, id: f64) {
        let removed = self.links().algorithms.borrow_mut().remove(id as u64);
        if let Some(removed) = removed {
            // Its sources are about to let go of it.
            if self.links().is_of_request.get() {
                self.did_gain_observer();
            }
            removed.release(this.base(), heap);
            self.did_lose_observer();
        }
    }
}

#[cold]
fn not_a_signal<'a>(cx: &mut JsScope<'a>, index: usize, item: JsLocal<'a>) -> JsError {
    let name = std::fmt::format(format_args!("signals[{index}]"));
    (cx.global()).throw_invalid_argument_type_value2(
        name,
        "an instance of AbortSignal",
        item.to_js(),
    )
}
