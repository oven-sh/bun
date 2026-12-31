//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. What follows a signal
//! (listeners, a `fetch()`) is a thread's own, so a thread other than the owner attaches that to a
//! *stand-in*: a signal of its own, which a task aborts, or a read of the signal that comes first.
//! Of the signal itself it only uses [`State`].

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, AtomicU64, Ordering};
use std::rc::Weak;
use std::sync::Arc;

use bun_collections::{ArrayHashMap, HashMap};
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_threading::Guarded;

use super::{
    AbortSignal, AbortSignalRef, Event, EventName, EventTarget, Object, Outcome, Progress,
    Terminated, create_common_reason, js,
};
use crate::bindgen::{JsHeap, JsLocal, JsScope, WeakValue, threads::without_locks};
use crate::generated_bindgen::event_target::js_EventTarget;
use crate::js_threads::runner::current_id;
use crate::js_threads::{Locker, Owner, alarms, job, seats};
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonAbortReason, JSGlobalObject, JSValue, JsResult, Stopped, Strong, VmHandle, WeakDomContext,
};

/// Changed under the lock of the JS object.
#[derive(Default)]
pub(super) struct State {
    /// The JS object has its final `reason`.
    /// Released after `reason` is stored, for readers that acquire it without the lock.
    is_published: AtomicBool,
    /// Only for the owner: as far as it knows, another thread follows it.
    is_followed_elsewhere: Cell<bool>,
    /// Only for the owner, and to it.
    has_answered_false: Cell<bool>,
    /// Of the JS object. Released without the lock, before another thread can reach that.
    is_stand_in: AtomicBool,
    /// A thread that was told `aborted === false` by a signal that is not its own remembers this until its job ends (`job`). If it adds its
    /// first listener after the abort, it could not know of that, so it gets the event. 0 until there is one. Changed without the
    /// lock: only a thread that has seen it relies on it.
    /// Relaxed: it is only a key, and publishes nothing.
    id: AtomicU64,
    stand_ins: Cell<Option<Box<StandIns>>>,
}

#[derive(Default)]
struct StandIns(Vec<StandInsOfVm>, Arc<FollowerCount>);

/// How many stand-ins of a signal are followed. Its owner keeps a signal alive that can abort by itself while someone would notice.
#[derive(Default)]
struct FollowerCount(AtomicU32);

impl FollowerCount {
    const OWNER_WAS_TOLD: u32 = 1 << 31;

    /// True if the owner has to be told.
    fn add(&self) -> bool {
        self.0.fetch_add(1, Ordering::SeqCst);
        self.0.fetch_or(Self::OWNER_WAS_TOLD, Ordering::SeqCst) & Self::OWNER_WAS_TOLD == 0
    }

    /// The owner is not told, since the sweeper comes here too. It looks when it is told of other signals.
    fn remove(&self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }

    /// For the owner. True if there is none, and then the next one tells it again.
    fn try_reset(&self) -> bool {
        (self.0)
            .compare_exchange(Self::OWNER_WAS_TOLD, 0, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }
}

/// Those of one VM that have `is_followed_elsewhere`.
#[derive(Default)]
pub(crate) struct FollowedSignals(RefCell<Vec<(Weak<AbortSignal>, Arc<FollowerCount>)>>);

/// What a stand-in has.
pub(super) struct Follower {
    count: Arc<FollowerCount>,
    is_counted: Cell<bool>,
}

#[inline(never)]
pub(super) fn did_gain_observer(signal: &AbortSignal) {
    let heap = JsHeap::from_global(VirtualMachine::get().global());
    if let Some(follower) = signal.links.get().and_then(|it| it.follower.get())
        && !follower.is_counted.get()
        && !signal.aborted()
        && signal.is_followed()
        && let Some(object) = signal.object(heap)
        && let Some(original) = EventTarget::original_of(object.base(), heap)
    {
        follower.is_counted.set(true);
        if follower.count.add() {
            let news = News::Followed(Arc::clone(&follower.count));
            tell(&Owner::of(original), original, news);
        }
    }
}

#[inline(never)]
pub(super) fn did_lose_observer(signal: &AbortSignal) {
    if let Some(follower) = signal.links.get().and_then(|it| it.follower.get())
        && (signal.aborted() || !signal.is_followed())
        && follower.is_counted.take()
    {
        follower.count.remove();
    }
}

struct StandInsOfVm {
    vm: VmHandle,
    /// `standInForSignal()` keeps them alive for as long as the signal.
    by_owner: ArrayHashMap<u64, JSValue>,
    next_to_reuse: usize,
}

impl StandInsOfVm {
    /// It looks at a few, so that their number stays in proportion to those that are needed.
    fn take_unneeded(&mut self, vm: &VirtualMachine) -> Option<JSValue> {
        for _ in 0..self.by_owner.len().min(4) {
            let index = self.next_to_reuse % self.by_owner.len();
            let stand_in = self.by_owner.values()[index];
            let is_followed = stand_in
                .payload_in_this_vm(js::from_js_of_any_thread)?
                .is_followed();
            if !vm.owners.has_event_loop(self.by_owner.keys()[index]) && !is_followed {
                self.by_owner.swap_remove_at(index);
                return Some(stand_in);
            }
            self.next_to_reuse = index + 1;
        }
        None
    }
}

impl State {
    fn with_stand_ins_of<R>(
        &self,
        vm: &VirtualMachine,
        f: impl FnOnce(&mut StandInsOfVm) -> R,
    ) -> R {
        let mut all = self.stand_ins.take().unwrap_or_default();
        let index = (all.0.iter().position(|it| it.vm == *vm.handle_ref())).unwrap_or_else(|| {
            all.0.push(StandInsOfVm {
                vm: vm.handle_ref().clone(),
                by_owner: ArrayHashMap::default(),
                next_to_reuse: 0,
            });
            all.0.len() - 1
        });
        let result = f(&mut all.0[index]);
        self.stand_ins.set(Some(all));
        result
    }

    /// For a thread that has taken the place of one that has ended.
    fn inherited_stand_in(&self) -> Option<JSValue> {
        let (all, vm) = (self.stand_ins.take()?, VirtualMachine::get().handle_ref());
        let of_vm = all.0.iter().find(|it| it.vm == *vm);
        let found = of_vm.and_then(|it| it.by_owner.get(&seats::owner()).copied());
        self.stand_ins.set(Some(all));
        found
    }

    #[inline]
    pub(super) fn is_published(&self) -> bool {
        self.is_published.load(Ordering::Acquire)
    }

    #[inline]
    pub(super) fn is_followed_elsewhere(&self) -> bool {
        self.is_followed_elsewhere.get()
    }

    fn new_follower(&self) -> Box<Follower> {
        let all = self.stand_ins.take().unwrap_or_default();
        let (count, is_counted) = (Arc::clone(&all.1), Cell::new(false));
        self.stand_ins.set(Some(all));
        Box::new(Follower { count, is_counted })
    }

    fn did_answer(&self, object: JSValue, aborted: bool) {
        let id = self.id.load(Ordering::Relaxed);
        if aborted && id == 0 {
            return;
        }
        if !object.belongs_to_another_thread() {
            if !aborted && !self.has_answered_false.get() {
                self.has_answered_false.set(true);
            }
            return;
        }
        if aborted {
            return job::forget(id);
        }
        job::remember(if id != 0 { id } else { self.create_id() });
    }

    #[cold]
    fn create_id(&self) -> u64 {
        /// Relaxed: the ids only have to differ.
        static LAST: AtomicU64 = AtomicU64::new(0);
        let new = LAST.fetch_add(1, Ordering::Relaxed) + 1;
        (self.id)
            .compare_exchange(0, new, Ordering::Relaxed, Ordering::Relaxed)
            .map_or_else(|earlier| earlier, |_| new)
    }

    /// Whether this thread has reason to expect the event of a signal that is aborted.
    fn has_missed_abort(&self) -> bool {
        let id = self.id.load(Ordering::Relaxed);
        id != 0 && job::remembers(id)
    }
}

fn published_reason<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Option<JsLocal<'a>> {
    let is_published = signal.payload_guard().across_threads.is_published();
    is_published.then(|| js::reason(signal, heap).unwrap_or(JsLocal::UNDEFINED))
}

/// The reason if `signal`, or the one it stands in for, is aborted, also before the task that aborts it here has run.
pub(super) fn reason_for_consumer<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
) -> Option<JsLocal<'a>> {
    published_reason(heap, signal).or_else(|| {
        let original = EventTarget::original_of(signal.base(), heap)?;
        reason_of_any_thread(original).map(|it| JsLocal::new(heap, it))
    })
}

fn reason_of_any_thread(signal: JSValue) -> Option<JSValue> {
    let reason = js::reason_get_cached(signal).filter(|it| !it.is_undefined())?;
    // Waits for `publish`, which stores the reason before it sets `is_published`.
    let _locker = Locker::shared_cell(signal);
    Some(reason)
}

/// If it has been published before, the reason from then.
fn publish<'a>(heap: &JsHeap<'a>, signal: Object<'a>, reason: JsLocal<'a>) -> Option<JsLocal<'a>> {
    let state = &signal.payload_guard().across_threads;
    let locker = Locker::cell(signal.to_js());
    if let Some(earlier) = published_reason(heap, signal) {
        return Some(earlier);
    }
    js::set_reason(signal, heap, reason);
    state.is_published.store(true, Ordering::Release);
    let stand_ins = state.stand_ins.take();
    let mut owners = Vec::new();
    for it in stand_ins.iter().flat_map(|all| &all.0) {
        for (&id, &stand_in) in it.by_owner.keys().iter().zip(it.by_owner.values()) {
            let vm = it.vm.clone();
            owners.push((Owner { vm, id }, stand_in));
        }
    }
    state.stand_ins.set(stand_ins);
    drop(locker);
    for (owner, stand_in) in owners {
        tell(&owner, signal.to_js(), News::Aborted(stand_in));
    }
    None
}

/// `controller.abort()` on a thread other than the owner.
pub(in crate::webcore) fn abort<'a>(
    cx: &mut JsScope<'a>,
    signal: Object<'a>,
    mut reason: JsLocal<'a>,
) -> Outcome {
    if reason.is_undefined() {
        reason = create_common_reason(&cx.heap, CommonAbortReason::UserAbort);
    }
    let value = signal.to_js();
    if publish(&cx.heap, signal, reason).is_none() {
        tell(&Owner::of(value), value, News::Aborted(value));
    }
    let own = of_this_thread(&cx.heap, value);
    catch_up(cx, own)
}

fn of_this_thread<'a>(heap: &JsHeap<'a>, signal: JSValue) -> Object<'a> {
    (JsLocal::new(heap, signal.or_stand_in()).as_wrapper()).expect("a signal has a stand-in")
}

/// If `value` is a signal, one that this thread can follow, and that is aborted if script can tell that `value` is.
#[inline]
pub(super) fn to_follow(value: JSValue) -> JSValue {
    #[inline(never)]
    fn with_threads(value: JSValue) -> JSValue {
        if !js::is_instance(value) {
            return value;
        }
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        let own = of_this_thread(heap, value);
        let may_fire = |it: &AbortSignal| {
            !it.aborted()
                || it.with_later_listeners(|it| it.is_open && it.derived_from.is_none())
                    == Some(true)
        };
        match reason_of_any_thread(value) {
            Some(reason) if may_fire(&own.payload_guard()) => {
                AbortSignalRef::abort(heap, JsLocal::new(heap, reason)).to_js()
            }
            _ => own.to_js(),
        }
    }

    if crate::js_threads::enabled() {
        with_threads(value)
    } else {
        value
    }
}

/// Brings a signal or a stand-in of this thread up to date with what is published.
fn catch_up<'a>(cx: &mut JsScope<'a>, own: Object<'a>) -> Outcome {
    let signal = own.payload_guard().ref_();
    reason_for_consumer(&cx.heap, own).map_or(Ok(()), |reason| signal.abort_with(cx, reason))
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Read {
    /// The modules of Bun use these while what they set up is half done, and go on, so theirs deliver nothing.
    Getter,
    /// A tail call can hide its caller.
    Throw,
}

/// The reason, for `aborted`, `reason` and `throwIfAborted()`. Script that is told of an abort counts on what follows
/// the signal having been stopped: it closes the stream of an upload, or commits unless a listener has rolled back.
#[inline(never)]
pub(super) fn read_for_script<'a>(
    cx: &mut JsScope<'a>,
    signal: Object<'a>,
    read: Read,
) -> JsResult<Option<JsLocal<'a>>> {
    let reason = published_reason(&cx.heap, signal);
    (signal.payload_guard().across_threads).did_answer(signal.to_js(), reason.is_some());
    if reason.is_some() {
        // A lookup of compiled code has the lock of the cell, which it lets go for a getter in JavaScript too.
        without_locks(|| did_read_abort(cx, signal, read))
            .map_err(|_| Stopped.throw(cx.global()))?;
    }
    Ok(reason)
}

#[cold]
fn did_read_abort<'a>(cx: &mut JsScope<'a>, signal: Object<'a>, read: Read) -> Outcome {
    let value = signal.to_js();
    let is_of_program = || read == Read::Throw || !cx.heap.is_called_by_builtin_module();
    let own = if !value.belongs_to_another_thread() {
        let own = signal.payload_guard();
        if own.is_first_answer_of_derived() && is_of_program() && cx.heap.may_deliver_abort() {
            own.expect_no_later_listener();
        }
        Some(value)
    } else if [0, current_id(VirtualMachine::get())].contains(&seats::owner()) {
        Some(signal.stand_in_if_any())
    } else {
        let _locker = Locker::cell(value);
        signal.payload_guard().across_threads.inherited_stand_in()
    };
    let own = own.and_then(|it| if_undelivered(&cx.heap, it));
    let Some(own) = own.filter(|_| is_of_program()) else {
        return Ok(());
    };
    if cx.heap.may_deliver_abort() {
        return deliver(cx, own);
    }
    if !own.payload_guard().links().is_seen.replace(true) {
        deliver_soon(&cx.heap, own);
    }
    Ok(())
}

/// If it is a signal of this thread, and something that follows it has yet to be told.
fn if_undelivered<'a>(heap: &JsHeap<'a>, value: JSValue) -> Option<Object<'a>> {
    if value.belongs_to_another_thread() {
        return None;
    }
    let own: Object<'a> = JsLocal::new(heap, value).as_wrapper()?;
    let signal = own.payload_guard();
    let has_later = signal.with_later_listeners(|it| it.has_new || !it.derived_with_new.is_empty());
    has_later
        .unwrap_or_else(|| !signal.aborted() && signal.is_followed())
        .then_some(own)
}

/// Those of one VM that are under way, each with the ID of its thread and the signals that it has aborted so far.
#[derive(Default)]
pub(crate) struct AbortDeliveries(RefCell<Vec<(u64, Vec<Weak<AbortSignal>>)>>);

/// Of a signal that [`deliver`] has aborted. A caller of the reader may have been told `false`, and be about to listen.
/// So listeners that are new get the event too, until a microtask that runs before those that the delivery has queued.
#[derive(Default)]
pub(super) struct LaterListeners {
    /// By address, the callbacks from before and right after each dispatch.
    known: HashMap<usize, WeakValue>,
    /// Listeners with a lower id are in `known`.
    next_id: u64,
    /// No dispatch is under way. What a listener adds gets no event.
    is_open: bool,
    has_new: bool,
    is_propagation_stopped: bool,
    /// The signal that was read, if this one would not be aborted without that.
    derived_from: Option<Weak<AbortSignal>>,
    derived_with_new: Vec<Weak<AbortSignal>>,
}

/// The ids of those that were not known.
#[cold]
fn note_listeners<'a>(heap: &JsHeap<'a>, own: Object<'a>, is_open: bool) -> Vec<u64> {
    let (signal, mut ids) = (own.payload_guard(), Vec::new());
    let Some(first) = signal.with_later_listeners(|later| {
        (later.is_open, later.has_new) = (is_open, false);
        later.next_id
    }) else {
        return ids;
    };
    EventTarget::for_each_listener(own.base(), heap, EventName::Abort, first, &mut |id, it| {
        let callback = WeakValue::new(it.as_value());
        signal.with_later_listeners(|later| {
            later.next_id = id + 1;
            let before = later.known.insert(it.address(), callback);
            ids.extend(before.is_none_or(|it| it.get(heap).is_none()).then_some(id));
        });
    });
    ids
}

/// For the owner. It returns what [`publish`] does.
#[inline(never)]
pub(super) fn will_abort<'a>(
    heap: &JsHeap<'a>,
    own: Object<'a>,
    reason: JsLocal<'a>,
) -> Option<JsLocal<'a>> {
    if let Some(index) = delivery_of_this_thread() {
        let signal = own.payload_guard();
        let mut deliveries = VirtualMachine::get().abort_deliveries.0.borrow_mut();
        let derived_from = deliveries[index].1.first().cloned();
        deliveries[index].1.push(Weak::clone(&signal.this));
        drop(deliveries);
        let later = LaterListeners {
            derived_from,
            ..Default::default()
        };
        signal
            .links()
            .later_listeners
            .replace(Some(Box::new(later)));
        note_listeners(heap, own, false);
    }
    publish(heap, own, reason)
}

/// The innermost.
fn delivery_of_this_thread() -> Option<usize> {
    let vm = VirtualMachine::get();
    (vm.abort_deliveries.0.borrow().iter()).rposition(|it| it.0 == current_id(vm))
}

/// Ahead of the task, and like that without an async context.
#[cold]
fn deliver<'a>(cx: &mut JsScope<'a>, own: Object<'a>) -> Outcome {
    let (vm, thread) = (VirtualMachine::get(), Owner::of(own.to_js()));
    let mut is_first = false;
    with_backlog(&thread, &mut |backlog| {
        /// Relaxed: it only has to differ from the last few of this thread.
        static LAST: AtomicU16 = AtomicU16::new(0);
        while backlog.window == 0 {
            backlog.window = LAST.fetch_add(1, Ordering::Relaxed);
        }
        is_first = !core::mem::replace(&mut backlog.has_microtask, true);
    });
    if is_first {
        cx.heap.queue_delivery_of_seen_aborts();
    }
    (vm.abort_deliveries.0.borrow_mut()).push((current_id(vm), Vec::new()));
    let outcome = cx.with_async_context(Some(JsLocal::UNDEFINED), |cx| {
        let signal = own.payload_guard();
        if signal.aborted() {
            tell_later_listeners(cx, &signal)
        } else {
            catch_up(cx, own)
        }
    });
    let index = delivery_of_this_thread().expect("native frames keep a Thread on its VM");
    let (_, aborted) = vm.abort_deliveries.0.borrow_mut().remove(index);
    for signal in aborted.iter().filter_map(Weak::upgrade) {
        if let Some(it) = signal.object(&cx.heap) {
            note_listeners(&cx.heap, it, true);
        }
    }
    with_backlog(&thread, &mut |backlog| {
        for signal in &aborted {
            prune(&mut backlog.delivered, |it| it.strong_count() > 0);
            backlog.delivered.push(Weak::clone(signal));
        }
    });
    outcome
}

/// By the task or by `abort()`, after which no listener expects the event.
#[cold]
#[inline(never)]
pub(super) fn abort_again(cx: &mut JsScope<'_>, signal: &AbortSignal) -> Outcome {
    if signal.with_later_listeners(|it| it.is_open) != Some(true) {
        return Ok(());
    }
    let outcome = tell_later_listeners(cx, signal);
    signal.expect_no_later_listener();
    outcome
}

fn tell_later_listeners(cx: &mut JsScope<'_>, signal: &AbortSignal) -> Outcome {
    let derived = signal.with_later_listeners(|it| core::mem::take(&mut it.derived_with_new));
    dispatch_to_later_listeners(cx, signal)?;
    (derived.iter().flatten().filter_map(Weak::upgrade))
        .try_for_each(|it| dispatch_to_later_listeners(cx, &it))
}

fn dispatch_to_later_listeners(cx: &mut JsScope<'_>, signal: &AbortSignal) -> Outcome {
    let mut progress = Progress::default();
    let has_new = signal.with_later_listeners(|later| {
        progress.is_propagation_stopped = later.is_propagation_stopped;
        later.has_new
    });
    let (Some(true), Some(own), Some(realm)) = (
        has_new,
        signal.object(&cx.heap),
        signal.context.realm(&cx.heap),
    ) else {
        return Ok(());
    };
    let ids = note_listeners(&cx.heap, own, false);
    let event = Event::create(realm, EventName::Abort);
    let result = [true, false].into_iter().try_for_each(|captures| {
        ids.iter().try_for_each(|&id| {
            progress.go_to(id, captures);
            EventTarget::fire_from(own.base(), cx, event, &mut progress)
        })
    });
    if progress.is_propagation_stopped {
        signal.did_stop_propagation();
    }
    note_listeners(&cx.heap, own, true);
    signal.did_lose_observer();
    result.map_err(|Stopped| Terminated::Listener)
}

#[cold]
fn deliver_soon<'a>(heap: &JsHeap<'a>, own: Object<'a>) {
    let mut is_first = false;
    with_backlog(&Owner::of(own.to_js()), &mut |backlog| {
        is_first = !core::mem::replace(&mut backlog.has_microtask, true);
        prune(&mut backlog.seen, |it| it.strong_count() > 0);
        backlog.seen.push(Weak::clone(&own.payload_guard().this));
    });
    if is_first {
        heap.queue_delivery_of_seen_aborts();
    }
}

impl AbortSignal {
    /// `f` allocates no cell.
    fn with_later_listeners<R>(&self, f: impl FnOnce(&mut LaterListeners) -> R) -> Option<R> {
        (self
            .links
            .get()?
            .later_listeners
            .borrow_mut()
            .as_deref_mut())
        .map(f)
    }

    #[inline(never)]
    pub(super) fn has_later_listener(&self) -> bool {
        self.has_js_listener.get() && self.with_later_listeners(|it| it.has_new) == Some(true)
    }

    #[inline(never)]
    pub(super) fn did_add_listener(&self) {
        let source = self.with_later_listeners(|it| {
            let is_first = it.is_open && !core::mem::replace(&mut it.has_new, true);
            it.derived_from.as_ref().filter(|_| is_first)?.upgrade()
        });
        let note = |it: &mut LaterListeners| it.derived_with_new.push(Weak::clone(&self.this));
        if source
            .flatten()
            .is_some_and(|it| it.with_later_listeners(note).is_none())
        {
            self.expect_no_later_listener();
        }
    }

    /// One that replaces another keeps its id, and is no `Change`.
    #[cold]
    pub(super) fn will_set_handler(&self) {
        self.with_later_listeners(|it| it.next_id = 0);
        self.did_add_listener();
        self.did_gain_observer();
    }

    #[cold]
    pub(super) fn did_stop_propagation(&self) {
        self.with_later_listeners(|it| it.is_propagation_stopped = true);
    }

    #[inline(never)]
    pub(super) fn expect_no_later_listener(&self) {
        if (self.links.get()).is_some_and(|it| it.later_listeners.take().is_some()) {
            self.did_lose_observer();
        }
    }

    /// Then no caller has been told `false`, and the reader deals with the abort.
    fn is_first_answer_of_derived(&self) -> bool {
        !self.across_threads.has_answered_false.get()
            && self
                .with_later_listeners(|it| it.derived_from.is_some() && it.is_open && !it.has_new)
                == Some(true)
    }

    /// The reason of an abort that script can know of, even if it has other event loops to pass before it gets here.
    #[cold]
    #[inline(never)]
    pub fn reason_on_its_way(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let heap = JsHeap::from_global(global);
        let of_signal = |signal: &AbortSignal| {
            // A stand-in can have been taken over, and its original can be a stand-in too.
            let mut next = signal.this_value.try_get()?;
            loop {
                let object = JsLocal::new(heap, next).as_signal_of_any_thread()?;
                if let Some(reason) = published_reason(heap, object) {
                    return Some(reason.to_js());
                }
                let is_stand_in =
                    (object.payload_guard().across_threads.is_stand_in).load(Ordering::Acquire);
                next = is_stand_in.then(|| js_EventTarget::first_kept_get_cached(next))??;
            }
        };
        of_signal(self).or_else(|| {
            (self.links.get()?.sources.borrow().iter()).find_map(|it| of_signal(&*it.0.upgrade()?))
        })
    }

    /// An abort crosses threads through JS objects, so passive followers and dependents count too.
    pub(super) fn is_followed(&self) -> bool {
        self.has_listener()
            || !self.followers.is_empty()
            || self.pending.get() > 0
            || self.links.get().is_some_and(|links| {
                !links.listeners_to_remove.borrow().is_empty()
                    || !links.algorithms.borrow().is_empty()
                    || !links.dependents.borrow().is_empty()
            })
    }
}

impl AbortSignalRef {
    pub(crate) fn is_aborting_inside_read() -> bool {
        delivery_of_this_thread().is_some()
    }

    pub(crate) fn abort_window() -> u32 {
        let all = VirtualMachine::get().abort_backlogs.0.lock();
        (all.get(&seats::owner())).map_or(0, |it| it.window.into())
    }

    pub(crate) fn has_seen_aborts() -> bool {
        let all = VirtualMachine::get().abort_backlogs.0.lock();
        (all.get(&seats::owner())).is_some_and(|it| !it.seen.is_empty())
    }

    /// The microtask. The end of an `asyncHold()` queues another.
    pub(crate) fn deliver_seen_aborts(cx: &mut JsScope<'_>) -> JsResult<()> {
        let may_deliver = cx.heap.may_deliver_abort();
        let mut all = VirtualMachine::get().abort_backlogs.0.lock();
        let Some(backlog) = all.get_mut(&seats::owner()) else {
            return Ok(());
        };
        backlog.has_microtask = false;
        if !may_deliver {
            return Ok(());
        }
        let (seen, delivered) = (
            core::mem::take(&mut backlog.seen),
            core::mem::take(&mut backlog.delivered),
        );
        drop(all);
        let mut outcome = Ok(());
        for signal in delivered.iter().filter_map(Weak::upgrade) {
            outcome = outcome.and_then(|()| dispatch_to_later_listeners(cx, &signal));
            signal.expect_no_later_listener();
        }
        outcome.map_err(|_| Stopped.throw(cx.global()))?;
        for signal in seen.iter().filter_map(Weak::upgrade) {
            if let Some(value) = signal.this_value.try_get()
                && let Some(own) = if_undelivered(&cx.heap, value)
            {
                deliver(cx, own).map_err(|_| Stopped.throw(cx.global()))?;
            }
            signal.links().is_seen.set(false);
        }
        Ok(())
    }

    /// One that need not be kept alive again, or else `undefined`.
    pub(crate) fn find_stand_in<'a>(&self, original: Object<'a>, heap: &JsHeap<'a>) -> JSValue {
        let (vm, owner) = (VirtualMachine::get(), seats::owner());
        let locker = Locker::cell(original.to_js());
        let reason = published_reason(heap, original);
        let found = self.across_threads.with_stand_ins_of(vm, |stand_ins| {
            let own = stand_ins.by_owner.get(&owner).copied();
            if own.is_some() || reason.is_some() {
                return own;
            }
            let reused = stand_ins.take_unneeded(vm)?;
            stand_ins.by_owner.put(owner, reused);
            Some(reused)
        });
        drop(locker);
        let has_missed = || self.across_threads.has_missed_abort();
        let reason = reason.filter(|_| found.is_none() && !has_missed());
        (found.or_else(|| Some(Self::abort(heap, reason?).to_js()))).unwrap_or(JSValue::UNDEFINED)
    }

    pub(crate) fn create_stand_in<'a>(
        &self,
        original: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Object<'a> {
        let stand_in = AbortSignal::in_context(WeakDomContext::current(heap)).object_in(heap);
        EventTarget::stand_in_for(stand_in.base(), heap, original.base());
        (stand_in.payload_guard().across_threads.is_stand_in).store(true, Ordering::Release);
        let state = &self.across_threads;
        let locker = Locker::cell(original.to_js());
        let reason = published_reason(heap, original);
        if let Some(reason) = reason
            && !state.has_missed_abort()
        {
            drop(locker);
            return Self::abort(heap, reason);
        }
        state.with_stand_ins_of(VirtualMachine::get(), |stand_ins| {
            stand_ins.by_owner.put(seats::owner(), stand_in.to_js());
        });
        let _ = stand_in
            .payload_guard()
            .links()
            .follower
            .set(state.new_follower());
        drop(locker);
        if reason.is_some() {
            let own = stand_in.to_js();
            tell(&Owner::of(own), original.to_js(), News::Aborted(own));
        }
        stand_in
    }
}

enum News {
    /// With the signal or its stand-in, whichever belongs to the thread that is told.
    Aborted(JSValue),
    Followed(Arc<FollowerCount>),
}

/// What one task is to do for a thread. That of a pool may never return to its event loop, so this must not keep signals alive for good.
#[derive(Default)]
struct Backlog {
    task: std::sync::Weak<()>,
    /// Each with the signal, which keeps its stand-ins alive.
    unread: Vec<(Strong, News)>,
    /// Only for the thread itself. One that is followed keeps itself alive.
    to_abort: Vec<Weak<AbortSignal>>,
    /// Likewise. Script has read these where no listener could be called, as under a `Lock`.
    seen: Vec<Weak<AbortSignal>>,
    /// Likewise. These have [`LaterListeners`].
    delivered: Vec<Weak<AbortSignal>>,
    /// For `seen` and `delivered`.
    has_microtask: bool,
    /// Names the time from the first [`deliver`] to the task. 0 before that.
    window: u16,
}

/// Those of one VM, by owner. No cell is allocated under the lock.
#[derive(Default)]
pub(crate) struct AbortBacklogs(Guarded<HashMap<u64, Backlog>>);

#[inline(never)]
fn with_backlog(thread: &Owner, change: &mut dyn FnMut(&mut Backlog)) {
    thread.with_abort_backlogs(|all| {
        let mut all = all.0.lock();
        let backlog = all.entry(thread.id).or_default();
        change(backlog);
        // Under the lock, so that it is ahead of what any thread posts after an abort.
        if backlog.task.strong_count() == 0 {
            let (owner, _token) = (thread.id, Arc::new(()));
            backlog.task = Arc::downgrade(&_token);
            thread.post::<AbortCatchUpTask>(Box::new(AbortCatchUpTask::Backlog { owner, _token }));
        }
    });
}

#[inline(never)]
fn tell(thread: &Owner, signal: JSValue, news: News) {
    let mut entry = Some((Strong::create(signal, VirtualMachine::get().global()), news));
    with_backlog(thread, &mut |backlog| backlog.unread.extend(entry.take()));
}

/// Calls no script. Gives what is to be aborted.
#[inline(never)]
fn read_news(signal: &Strong, news: News) -> Option<Weak<AbortSignal>> {
    let value = match news {
        News::Aborted(own) => own,
        News::Followed(_) => signal.get(),
    };
    let own = value.payload_in_this_vm(js::from_js_of_any_thread)?;
    if own.aborted() {
        return None;
    }
    let to_abort = match news {
        News::Aborted(_) => {
            own.links().is_in_backlog.set(true);
            Some(Weak::clone(&own.this))
        }
        News::Followed(count) => {
            own.across_threads.is_followed_elsewhere.set(true);
            let mut followed = VirtualMachine::get().followed_signals.0.borrow_mut();
            prune(&mut followed, |(signal, count)| {
                let Some(signal) = signal.upgrade() else {
                    return false;
                };
                let is_followed = !count.try_reset();
                signal.across_threads.is_followed_elsewhere.set(is_followed);
                signal.did_lose_observer();
                is_followed
            });
            followed.push((Weak::clone(&own.this), count));
            None
        }
    };
    own.did_gain_observer();
    to_abort
}

/// Before a push, so that the length stays in proportion to what is needed.
fn prune<T>(list: &mut Vec<T>, is_needed: impl FnMut(&T) -> bool) {
    if list.len() == list.capacity() {
        list.retain(is_needed);
        list.shrink_to(list.len() * 2);
        list.reserve_exact(list.len());
    }
}

#[inline(never)]
fn abort_later(id: u64, own: &Weak<AbortSignal>) {
    let vm = VirtualMachine::get().handle_ref().clone();
    with_backlog(&Owner { vm, id }, &mut |backlog| {
        prune(&mut backlog.to_abort, |it| it.strong_count() > 0);
        backlog.to_abort.push(Weak::clone(own));
    });
}

/// `signal` has a new JS object. The backlog of a thread only grows by such signals, so this keeps it short.
#[inline(never)]
pub(super) fn did_create_object<'a>(heap: &JsHeap<'a>, signal: &AbortSignal, object: Object<'a>) {
    // The original and the stand-ins of an earlier object went with it.
    (signal.across_threads.is_stand_in).store(false, Ordering::Release);
    if let Some(mut stand_ins) = signal.across_threads.stand_ins.take() {
        stand_ins.0.clear();
        signal.across_threads.stand_ins.set(Some(stand_ins));
    }
    if signal.aborted() {
        publish(heap, object, signal.reason(heap));
    }
    let (vm, id) = (VirtualMachine::get(), seats::owner());
    let mut all = vm.abort_backlogs.0.lock();
    let unread = all.get_mut(&id).map(|it| core::mem::take(&mut it.unread));
    drop(all);
    for (signal, news) in unread.unwrap_or_default() {
        if let Some(own) = read_news(&signal, news) {
            abort_later(id, &own);
        }
    }
}

pub enum AbortCatchUpTask {
    Backlog { owner: u64, _token: Arc<()> },
    Timeout(alarms::WeakTimeout),
}

impl BoxedTask for AbortCatchUpTask {
    const TAG: TaskTag = task_tag::AbortCatchUp;

    fn release_unrun(self: Box<Self>) {}

    /// Script is called in the context of each listener.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl AbortCatchUpTask {
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        match self {
            Self::Backlog { owner, .. } => run_backlog(global, owner),
            Self::Timeout(timeout) => crate::AbortSignalTimeout::run_on_heir(&timeout, global),
        }
    }
}

#[inline(never)]
fn run_backlog(global: &JSGlobalObject, owner: u64) -> JsResult<()> {
    let mut all = VirtualMachine::get().abort_backlogs.0.lock();
    let mut backlog = all.remove(&owner).unwrap_or_default();
    drop(all);
    for (signal, news) in backlog.unread {
        backlog.to_abort.extend(read_news(&signal, news));
    }
    backlog.to_abort.append(&mut backlog.seen);
    backlog.to_abort.append(&mut backlog.delivered);
    let mut left = backlog.to_abort.iter();
    let outcome = JsScope::of(global, |cx| {
        for signal in left.by_ref().filter_map(Weak::upgrade) {
            let outcome = (signal.object(&cx.heap)).map_or(Ok(()), |own| catch_up(cx, own));
            signal.expect_no_later_listener();
            outcome?;
        }
        Outcome::Ok(())
    });
    // A timeout of `node:vm` is not the end.
    if VirtualMachine::get().script_allowed() {
        left.for_each(|own| abort_later(owner, own));
    }
    outcome.map_err(|_| Stopped.throw(global))
}
