//! https://dom.spec.whatwg.org/#interface-AbortSignal

use core::cell::{Cell, OnceCell, RefCell};
use core::sync::atomic::{AtomicBool, Ordering};
use std::rc::{Rc, Weak};

use bun_collections::smallvec::SmallVec;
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
use crate::js_ref::JsCellRefExt as _;
use crate::script_execution_context::AbortFollowers;
use crate::strong::StrongCell;
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonAbortReason, DOMExceptionCode, ErrorCode, JSGlobalObject, JSObject, JSValue, JsCell,
    JsError, JsRef, JsResult, MarkedList, Stopped, Strong, WeakDomContext, WrapperGuard,
};

/// Native code can have one that has no JS object, not yet or no longer.
pub struct AbortSignal {
    this: Weak<AbortSignal>,
    context: WeakDomContext,
    /// Never strong.
    pub(crate) this_value: JsCell<JsRef>,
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
}

/// What most signals do without. No borrow is held while a cell is allocated: what is swept then comes here.
#[derive(Default)]
struct Links {
    last_id: Cell<u64>,
    timeout: RefCell<Option<ArmedTimeout>>,
    listeners_to_remove: RefCell<Ordered<ListenerToRemove, 1>>,
    algorithms: RefCell<Ordered<Algorithm, 0>>,
    is_dependent: Cell<bool>,
    /// There is a `following`.
    follows: Cell<bool>,
    /// How many of `dependents` hold this signal, so that it needs no JS object for them: see [`Following`].
    held_by: Cell<u32>,
    /// Each with the id of this signal among its `dependents`.
    sources: RefCell<Vec<(Weak<AbortSignal>, u64)>>,
    live_sources: Cell<usize>,
    dependents: RefCell<Ordered<Weak<AbortSignal>, 1>>,
    following: RefCell<Option<Box<Following>>>,
}

/// What a signal of [`AbortSignal::following`] has. A listener does not make it a root, as it does a signal of
/// `AbortSignal.any()`: the objects of its sources keep its object, so what only its listeners reach goes with it.
#[derive(Default)]
struct Following {
    /// Its sources, which stay for as long as it does.
    held: SmallVec<[AbortSignalRef; 1]>,
    /// The sources count it in `held_by`: no object of a source keeps its object, nor has kept it.
    is_counted: bool,
    /// Where the objects of the sources keep its object, while it has a listener.
    kept_by: Vec<(WeakWrapper<EventTarget>, Slot)>,
}

impl Links {
    fn next_id(&self) -> u64 {
        self.last_id.update(|it| it + 1);
        self.last_id.get()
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

pub enum AbortReason {
    Common(CommonAbortReason),
    Js(JSValue),
}

type Object<'a> = JsWrapper<'a, AbortSignalRef>;

static OVERRIDES: Overrides = Overrides {
    did_change_listeners: Some(did_change_listeners),
    ..Overrides::NONE
};

fn did_change_listeners<'a>(target: Target<'a>, heap: &JsHeap<'a>, change: Change<'a>) {
    let Some(object) = target.downcast::<AbortSignalRef>() else {
        return;
    };
    let signal = object.payload_guard();
    let has_listener = target.payload_guard().has_listeners(heap, EventName::Abort);
    let had_listener = signal.has_js_listener.replace(has_listener);
    if has_listener != had_listener && signal.follows() {
        if has_listener {
            signal.join_objects_of_sources(object, heap);
        } else {
            signal.leave_objects_of_sources(heap);
        }
    }
    match change {
        Change::Added(_) => signal.did_gain_observer(),
        Change::Removed => signal.did_lose_observer(),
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
    let reason = DOMException::create_with_code(heap, code as u8, message);
    reason.as_value().as_value()
}

impl AbortSignal {
    pub fn new(global: &JSGlobalObject) -> AbortSignalRef {
        Self::in_context(WeakDomContext::current(JsHeap::from_global(global)))
    }

    pub(super) fn in_context(context: WeakDomContext) -> AbortSignalRef {
        AbortSignalRef(Rc::new_cyclic(|this| Self {
            this: Weak::clone(this),
            context,
            this_value: JsCell::new(JsRef::empty()),
            kept_object: StrongCell::default(),
            is_aborted: AtomicBool::new(false),
            has_js_listener: Cell::new(false),
            is_aborting: Cell::new(false),
            common_reason: Cell::new(None),
            reason: RefCell::new(WeakValue::UNDEFINED),
            pending: Cell::new(0),
            followers: AbortFollowers::default(),
            links: OnceCell::new(),
        }))
    }

    pub fn create(global: &JSGlobalObject) -> JSValue {
        Self::new(global).to_js(global)
    }

    pub fn ref_(&self) -> AbortSignalRef {
        AbortSignalRef(self.this.upgrade().expect("it is borrowed from a ref"))
    }

    pub fn from_js(value: &JSValue) -> Option<WrapperGuard<'_, AbortSignal, true>> {
        Some(WrapperGuard::map(js::from_js(value)?, |it| &**it))
    }

    pub fn ref_from_js(value: JSValue) -> Option<AbortSignalRef> {
        js::from_js(&value).map(|it| AbortSignalRef::clone(&it))
    }

    pub fn to_js(&self, global: &JSGlobalObject) -> JSValue {
        self.object_in(JsHeap::from_global(global)).to_js()
    }

    /// A signal of its own for what `source` is given to, as `AbortSignal.any([source])` makes it:
    /// https://dom.spec.whatwg.org/#create-a-dependent-abort-signal
    pub fn following<'a>(heap: &JsHeap<'a>, source: &AbortSignal) -> JsWrapper<'a, AbortSignalRef> {
        let signal = Self::in_context(WeakDomContext::current(heap));
        if source.aborted() {
            let reason = source.reason(heap);
            signal.is_aborted.store(true, Ordering::Relaxed);
            let object = signal.object_in(heap);
            signal.set_reason(heap, reason);
            return object;
        }
        signal.links().is_dependent.set(true);
        signal.links().following.replace(Some(Box::default()));
        signal.links().follows.set(true);
        // Before a cell is allocated: a source that only a getter of `init` made has nothing else to hold it.
        signal.add_source(source);
        signal.hold_sources();
        signal.object_in(heap)
    }

    fn follows(&self) -> bool {
        self.links.get().is_some_and(|it| it.follows.get())
    }

    /// Its sources stay alive for it, with or without a JS object.
    fn hold_sources(&self) {
        let held: SmallVec<[AbortSignalRef; 1]> = self.live_sources().into_iter().collect();
        for source in &held {
            source.links().held_by.update(|it| it + 1);
            source.did_lose_observer();
        }
        if let Some(following) = self.links().following.borrow_mut().as_mut() {
            following.held = held;
            following.is_counted = true;
        }
    }

    /// The objects of its sources keep its object from here on, so a source that native code aborts keeps its own.
    fn count_as_dependent(&self) {
        let following =
            (self.links.get().filter(|it| it.follows.get())).map(|it| it.following.borrow_mut());
        let is_counted =
            following.and_then(|mut it| Some(core::mem::take(&mut it.as_mut()?.is_counted)));
        if is_counted == Some(true) {
            for source in self.live_sources() {
                source.links().held_by.update(|it| it - 1);
                source.did_gain_observer();
            }
        }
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
        if let Some(object) = self.object(heap) {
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
        self.did_gain_observer();
        object
    }

    fn has_listener(&self) -> bool {
        self.has_js_listener.get() || !self.followers.is_empty()
    }

    /// Its object, which is made for native code that can abort it and has none. Nothing can abort one that has
    /// neither: only script does that, and script has lost it.
    fn object_to_keep_dependents<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        let has_timeout = || (self.links.get()).is_some_and(|it| it.timeout.borrow().is_some());
        match self.object(heap) {
            None if self.pending.get() > 0 || has_timeout() => {
                Some(self.object_in(self.context.realm(heap).unwrap_or(heap)))
            }
            object => object,
        }
    }

    /// Seldom more than the one signal that a Request was made with.
    fn live_sources(&self) -> SmallVec<[AbortSignalRef; 4]> {
        let sources = self.links().sources.borrow();
        (sources
            .iter()
            .filter_map(|it| it.0.upgrade())
            .map(AbortSignalRef))
        .collect()
    }

    fn join_objects_of_sources<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>) {
        self.count_as_dependent();
        let sources = self.live_sources();
        let mut kept_by = Vec::with_capacity(sources.len());
        let mut is_kept = true;
        for source in sources
            .iter()
            .filter_map(|it| it.object_to_keep_dependents(heap))
        {
            let source = source.base();
            match EventTarget::keep(source, heap, this.as_value()) {
                Ok(slot) => kept_by.push((source.downgrade(), slot)),
                Err(_) => is_kept = false,
            }
        }
        if let Some(following) = self.links().following.borrow_mut().as_mut() {
            following.kept_by = kept_by;
        }
        if !is_kept {
            // Without memory for a slot it is a root while it has the listener, like any other dependent signal.
            self.leave_objects_of_sources(heap);
            self.links().follows.set(false);
            self.links().following.take();
        }
    }

    fn leave_objects_of_sources(&self, heap: &JsHeap<'_>) {
        let following =
            (self.links.get().filter(|it| it.follows.get())).map(|it| it.following.borrow_mut());
        let kept_by = following.and_then(|mut it| Some(core::mem::take(&mut it.as_mut()?.kept_by)));
        for (source, slot) in kept_by.into_iter().flatten() {
            if let Some(source) = source.get(heap) {
                EventTarget::release(source, heap, slot);
            }
        }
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
        let has_dependent = links.dependents.borrow().len() > links.held_by.get() as usize;
        let has_observer = has_listener || has_algorithm || has_dependent;
        let is_root_for_listener = has_listener && !links.follows.get();
        if (is_pending && has_observer) || (is_root_for_listener && links.live_sources.get() > 0) {
            return true;
        }
        links.timeout.borrow().is_some()
            && (is_pending || has_observer || !links.listeners_to_remove.borrow().is_empty())
    }

    pub(crate) fn did_gain_observer(&self) {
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
        if self.kept_object.is_some() && !self.must_keep_object() {
            self.kept_object.clear();
        }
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

    /// So that it can be made again when the JS object of this signal has been collected. A reason that only
    /// native code gives stays with the signal that native code aborted.
    fn share_common_reason_of(&self, source: &AbortSignal) {
        use CommonAbortReason::{Timeout, UserAbort};
        let reason = source.common_reason.get();
        (self.common_reason).set(reason.filter(|it| matches!(it, Timeout | UserAbort)));
    }

    /// `signal.reason`
    pub fn js_reason(&self, global: &JSGlobalObject) -> JSValue {
        self.reason(JsHeap::from_global(global)).to_js()
    }

    pub fn reason_if_aborted(&self, global: &JSGlobalObject) -> Option<AbortReason> {
        self.aborted().then(|| match self.common_reason.get() {
            Some(common) => AbortReason::Common(common),
            None => AbortReason::Js(self.js_reason(global)),
        })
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

    /// When `AbortSignal.timeout()` aborts this signal or the first of its sources, if the real clock decides that.
    pub fn real_timeout(&self) -> Option<Timespec> {
        let links = self.links.get()?;
        if !links.is_dependent.get() {
            return links.timeout.borrow().as_ref()?.real_deadline();
        }
        let sources = links.sources.borrow();
        let deadlines = sources
            .iter()
            .filter_map(|it| it.0.upgrade()?.real_timeout());
        deadlines.min_by(Timespec::order)
    }

    pub(crate) fn cancel_timeout(&self) {
        if let Some(links) = self.links.get() {
            links.timeout.take();
        }
        self.did_lose_observer();
    }

    fn add_source(&self, source: &AbortSignal) {
        let of_source = source.links();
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
        source.did_gain_observer();
    }

    fn leave_sources(&self) {
        let Some(links) = self.links.get() else {
            return;
        };
        links.live_sources.set(0);
        // Let go of at the end: a source can go then.
        let _held = links.follows.get().then(|| self.stop_holding_sources());
        for (source, id) in links.sources.take() {
            if let Some(source) = source.upgrade() {
                source.links().dependents.borrow_mut().remove(id);
                source.did_lose_observer();
            }
        }
    }

    /// Returns the sources, which no longer count it in `held_by`.
    fn stop_holding_sources(&self) -> SmallVec<[AbortSignalRef; 1]> {
        let mut following = self.links().following.borrow_mut();
        let Some(following) = following.as_mut() else {
            return SmallVec::new();
        };
        let held = core::mem::take(&mut following.held);
        if core::mem::take(&mut following.is_counted) {
            for source in &held {
                source.links().held_by.update(|it| it - 1);
            }
        }
        held
    }

    // ── what it aborts ──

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
        MarkedList::scope(|objects| {
            let this = Aborting::start(self.ref_(), &cx.heap, reason, objects);
            let dependents = this.links.get().map(|it| it.dependents.take());
            let dependents: Vec<_> = (dependents.into_iter().flat_map(Ordered::into_values))
                .filter_map(|it| it.upgrade())
                .inspect(|it| it.share_common_reason_of(&this))
                .map(|it| Aborting::start(AbortSignalRef(it), &cx.heap, reason, objects))
                .collect();
            let mut result = this.run_steps(cx, reason, so_far);
            for dependent in dependents {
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
    fn start<'a>(
        signal: AbortSignalRef,
        heap: &JsHeap<'a>,
        reason: JsLocal<'a>,
        objects: MarkedList<'_, Object<'a>>,
    ) -> Self {
        if let Some(object) = signal.object(heap) {
            objects.push(object);
        }
        signal.is_aborting.set(true);
        signal.is_aborted.store(true, Ordering::Relaxed);
        if signal.follows() {
            signal.leave_objects_of_sources(heap);
        }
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
        let listeners = self.links.get().map(|it| it.listeners_to_remove.take());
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
        let dependents = self.links.get().map(|it| it.dependents.take());
        for dependent in dependents.into_iter().flat_map(Ordered::into_values) {
            if let Some(dependent) = dependent.upgrade() {
                dependent.links().live_sources.update(|it| it - 1);
                dependent.did_lose_observer();
            }
        }
    }
}

impl AbortSignalRef {
    pub(crate) fn memory_cost(&self) -> usize {
        let links = self.links.get().map_or(0, |it| {
            let following = it.following.borrow();
            let following = following.as_ref().map_or(0, |it| {
                size_of::<Following>() + size_of_val(it.kept_by.as_slice())
            });
            size_of::<Links>()
                + it.listeners_to_remove.borrow().bytes_on_heap()
                + it.algorithms.borrow().bytes_on_heap()
                + it.dependents.borrow().bytes_on_heap()
                + size_of_val(it.sources.borrow().as_slice())
                + following
        });
        size_of::<AbortSignal>() + links
    }

    pub(crate) fn get_aborted(&self) -> bool {
        self.aborted()
    }

    pub(crate) fn get_reason<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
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

    pub(crate) fn throw_if_aborted<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, ()> {
        if self.aborted() {
            return Err(Error::from_value(self.reason(heap)));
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
        signal.object_in(heap)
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
                let source = item.as_wrapper();
                sources.push(source.ok_or_else(|| not_a_signal(cx, sources.len(), item))?);
                JsResult::Ok(())
            })?;
            let sources =
                || (0..sources.len()).filter_map(|it| Some(sources.get(it)?.payload_guard()));
            let signal = AbortSignal::in_context(context);
            let object = signal.object_in(&cx.heap);
            if let Some(aborted) = sources().find(|it| it.aborted()) {
                let reason = aborted.reason(&cx.heap);
                signal.abort_with(cx, reason).map_err(Stopped::from)?;
                return Ok(object);
            }
            signal.links().is_dependent.set(true);
            for source in sources() {
                signal.add_source(&source);
            }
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
            .collect();
        let object = this.as_value().downcast().expect("it is an object");
        let mut algorithm = Algorithm {
            slot: EventTarget::keep(this.base(), heap, function)?,
            context: WeakDomContext::current(heap),
            kept_by: Vec::new(),
        };
        self.count_as_dependent();
        for source in sources
            .iter()
            .filter_map(|it| it.object_to_keep_dependents(heap))
        {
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
        Ok(JsLocal::number(id as f64))
    }

    pub(crate) fn remove_abort_algorithm<'a>(&self, this: Object<'a>, heap: &JsHeap<'a>, id: f64) {
        let removed = self.links().algorithms.borrow_mut().remove(id as u64);
        if let Some(removed) = removed {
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
