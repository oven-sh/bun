//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. What follows a signal
//! (listeners, a `fetch()`) is a thread's own, so a thread other than the owner attaches that to a
//! *stand-in*: a signal of its own, which a task aborts. Of the signal itself it only uses [`State`]
//! and [`Deadlines`].

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::rc::Weak;
use std::sync::Arc;

use bun_collections::{ArrayHashMap, HashMap};
use bun_core::{Timespec, TimespecMockMode};
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_threading::Guarded;

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope, WeakWrapper};
use crate::js_threads::{Locker, Owner, alarms, job, seats};
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonAbortReason, JSGlobalObject, JSValue, JsResult, Stopped, Strong, VmHandle, WeakDomContext,
};

/// Changed under the lock of the JS object.
#[derive(Default)]
pub(super) struct State {
    /// The JS object has its final `reason`.
    is_published: AtomicBool,
    /// Its links are there, and any thread may read their `deadlines`.
    has_deadlines: AtomicBool,
    /// A thread has seen one of them pass. `aborted` cannot allocate, so whoever needs the reason publishes it.
    has_timed_out: AtomicBool,
    /// Only for the owner: as far as it knows, another thread follows it.
    is_followed_elsewhere: Cell<bool>,
    /// A thread that was told `aborted === false` by a signal that is not its own remembers this until its job ends (`job`). If it adds its
    /// first listener after the abort, it could not know of that, so it gets the event. 0 until there is one. Changed without the
    /// lock: only a thread that has seen it relies on it.
    id: AtomicU64,
    stand_ins: Cell<Option<Box<StandIns>>>,
}

#[derive(Default)]
struct StandIns(Vec<StandInsOfVm>, Arc<FollowerCount>, Dependents);

/// The results of `AbortSignal.any()`, on any thread, that are published along with a signal.
type Dependents = Vec<WeakWrapper<AbortSignalRef>>;

/// The timer of `AbortSignal.timeout()` needs the event loop of its owner, so other threads look at the clock.
struct Deadline {
    time: u64,
    owner: (usize, u64),
    signal: WeakWrapper<AbortSignalRef>,
}

pub(super) struct Deadlines(Vec<Deadline>);

fn current_owner() -> (usize, u64) {
    let vm = core::ptr::from_ref(VirtualMachine::get());
    (vm.addr(), seats::owner())
}

#[inline(never)]
#[optimize(size)]
pub(super) fn did_create_timeout(object: Object<'_>) {
    let signal = object.payload_guard();
    if let Some(time) = signal.real_timeout() {
        signal.set_deadlines(vec![Deadline {
            time: time.ns(),
            owner: current_owner(),
            signal: object.downgrade(),
        }]);
    }
}

#[inline(never)]
#[optimize(size)]
pub(super) fn did_create_dependent<'a>(heap: &JsHeap<'a>, object: Object<'a>) {
    let signal = object.payload_guard();
    let mut deadlines = Vec::<Deadline>::new();
    let mut reason = None;
    for (source, _) in &*signal.links().sources.borrow() {
        let Some(own) = source.upgrade().and_then(|it| it.object(heap)) else {
            continue;
        };
        let source = original_or_self(heap, own);
        let payload = source.payload_guard();
        for deadline in payload.deadlines() {
            let Some(signal) = deadline.signal.get(heap).map(Object::downgrade) else {
                continue;
            };
            let copy = Deadline {
                signal,
                ..*deadline
            };
            match deadlines.iter_mut().find(|it| it.owner == copy.owner) {
                Some(kept) if kept.time <= copy.time => {}
                Some(kept) => *kept = copy,
                None => deadlines.push(copy),
            }
        }
        let dependent = object.downgrade();
        let _locker = Locker::cell(source.to_js());
        reason = reason.or_else(|| published_reason(heap, source));
        let mut all = payload.across_threads.stand_ins.take().unwrap_or_default();
        // As `prune`, in less code.
        if all.2.len() == all.2.capacity() {
            let mut live = 0;
            for index in 0..all.2.len() {
                all.2.swap(live, index);
                live += usize::from(all.2[live].get(heap).is_some());
            }
            all.2.truncate(live);
            all.2.reserve(live);
        }
        all.2.push(dependent);
        payload.across_threads.stand_ins.set(Some(all));
    }
    signal.set_deadlines(deadlines);
    if let Some(reason) = reason {
        publish(heap, object, reason);
    }
}

#[inline(never)]
fn original_or_self<'a>(heap: &JsHeap<'a>, own: Object<'a>) -> Object<'a> {
    let signal = own.payload_guard();
    let follower = signal.links.get().and_then(|it| it.follower.get());
    follower.and_then(|it| it.original.get(heap)).unwrap_or(own)
}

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
    original: WeakWrapper<AbortSignalRef>,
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

    #[inline]
    pub(super) fn is_published(&self) -> bool {
        self.is_published.load(Ordering::Acquire)
    }

    #[inline]
    pub(super) fn is_followed_elsewhere(&self) -> bool {
        self.is_followed_elsewhere.get()
    }

    fn new_follower(&self, original: WeakWrapper<AbortSignalRef>) -> Box<Follower> {
        let all = self.stand_ins.take().unwrap_or_default();
        let (count, is_counted) = (Arc::clone(&all.1), Cell::new(false));
        self.stand_ins.set(Some(all));
        Box::new(Follower {
            original,
            count,
            is_counted,
        })
    }

    pub(super) fn did_answer(&self, object: JSValue, aborted: bool) {
        let id = self.id.load(Ordering::Relaxed);
        if (aborted && id == 0) || !object.belongs_to_another_thread() {
            return;
        }
        if aborted {
            return job::forget(id);
        }
        job::remember(if id != 0 { id } else { self.create_id() });
    }

    #[cold]
    fn create_id(&self) -> u64 {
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

pub(super) fn published_reason<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Option<JsLocal<'a>> {
    let is_published = signal.payload_guard().across_threads.is_published();
    is_published.then(|| js::reason(signal, heap).unwrap_or(JsLocal::UNDEFINED))
}

/// The reason if `signal`, or the one it stands in for, is aborted, also before the task that aborts it here has run.
pub(super) fn reason_for_consumer<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
) -> Option<JsLocal<'a>> {
    publish_timeout(heap, original_or_self(heap, signal));
    published_reason(heap, signal).or_else(|| {
        let original = EventTarget::original_of(signal.base(), heap)?;
        reason_of_any_thread(original).map(|it| JsLocal::new(heap, it))
    })
}

fn reason_of_any_thread(signal: JSValue) -> Option<JSValue> {
    js::reason_get_cached(signal).filter(|it| !it.is_undefined())
}

/// If it has been published before, the reason from then.
pub(super) fn publish<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
    reason: JsLocal<'a>,
) -> Option<JsLocal<'a>> {
    publish_timeout(heap, signal);
    publish_with_dependents(heap, signal, reason)
}

/// If a thread has seen one of its deadlines pass.
#[inline(never)]
#[optimize(size)]
pub(super) fn publish_timeout<'a>(heap: &JsHeap<'a>, signal: Object<'a>) {
    let payload = signal.payload_guard();
    if !payload.across_threads.is_published() && payload.has_timed_out(heap) {
        let timeout = payload.passed_timeout(heap).unwrap_or(signal);
        let reason = create_common_reason(heap, CommonAbortReason::Timeout);
        let earlier = publish_with_dependents(heap, timeout, reason);
        if earlier.is_none() {
            let value = timeout.to_js();
            tell(&Owner::of(value), value, News::Aborted(value));
        }
        // The thread that came first may not have got this far.
        publish_with_dependents(heap, signal, earlier.unwrap_or(reason));
    }
}

/// The owner of a dependent is not told, since it hears of the source.
#[inline(never)]
#[optimize(size)]
fn publish_with_dependents<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
    reason: JsLocal<'a>,
) -> Option<JsLocal<'a>> {
    let has_timed_out = |it: Object<'a>| it.payload_guard().has_timed_out(heap);
    let mut dependents = Dependents::new();
    let earlier = publish_alone(heap, signal, reason, &mut dependents);
    let mut index = 0;
    while let Some(next) = dependents.get(index) {
        index += 1;
        if let Some(next) = next.get(heap)
            && (has_timed_out(signal) || !has_timed_out(next))
        {
            publish_alone(heap, next, reason, &mut dependents);
        }
    }
    earlier
}

#[inline(never)]
fn publish_alone<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
    reason: JsLocal<'a>,
    dependents: &mut Dependents,
) -> Option<JsLocal<'a>> {
    let state = &signal.payload_guard().across_threads;
    let locker = Locker::cell(signal.to_js());
    if let Some(earlier) = published_reason(heap, signal) {
        return Some(earlier);
    }
    js::set_reason(signal, heap, reason);
    state.is_published.store(true, Ordering::Release);
    let mut stand_ins = state.stand_ins.take();
    if let Some(all) = &mut stand_ins {
        dependents.append(&mut all.2);
    }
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
        publish_timeout(heap, original_or_self(heap, own));
        match reason_of_any_thread(value) {
            Some(reason) if !own.payload_guard().aborted() => {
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

impl AbortSignal {
    /// Its own, or of those of its sources the earliest of each thread.
    fn deadlines(&self) -> &[Deadline] {
        if !self.across_threads.has_deadlines.load(Ordering::Acquire) {
            return &[];
        }
        let deadlines = self.links.get().and_then(|it| it.deadlines.get());
        deadlines.map_or(&[], |it| &it.0)
    }

    #[inline(never)]
    #[optimize(size)]
    fn set_deadlines(&self, deadlines: Vec<Deadline>) {
        if !deadlines.is_empty() {
            let _ = self.links().deadlines.set(Box::new(Deadlines(deadlines)));
            (self.across_threads.has_deadlines).store(true, Ordering::Release);
        }
    }

    #[inline(never)]
    #[optimize(size)]
    fn passed_timeout<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        let mut timeouts = self.deadlines().iter().filter_map(|it| it.signal.get(heap));
        timeouts
            .find(|it| (it.payload_guard().across_threads.has_timed_out).load(Ordering::Acquire))
    }

    /// It stays so, even if the timeout is then cancelled and collected.
    #[inline(never)]
    fn has_timed_out(&self, heap: &JsHeap<'_>) -> bool {
        let has_timed_out = &self.across_threads.has_timed_out;
        if self.passed_timeout(heap).is_some() {
            has_timed_out.store(true, Ordering::Release);
        }
        has_timed_out.load(Ordering::Acquire)
    }

    /// Whether it has timed out. To the thread that set a timeout, it is a timer like any other.
    #[inline(never)]
    #[optimize(size)]
    pub(super) fn look_at_clock(&self) -> bool {
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        for it in self.deadlines() {
            if it.owner != current_owner()
                && Timespec::now(TimespecMockMode::ForceRealTime).ns() >= it.time
                && let Some(timeout) = it.signal.get(heap).map(Object::payload_guard)
            {
                (timeout.across_threads.has_timed_out).store(true, Ordering::Release);
            }
        }
        self.has_timed_out(heap)
    }

    fn is_followed(&self) -> bool {
        self.has_listener()
            || self.pending.get() > 0
            || self.links.get().is_some_and(|links| {
                !links.listeners_to_remove.borrow().is_empty()
                    || !links.algorithms.borrow().is_empty()
                    || !links.dependents.borrow().is_empty()
            })
    }
}

impl AbortSignalRef {
    /// `signal.aborted`, on any thread.
    pub(super) fn aborted_for_this_thread(&self) -> bool {
        let state = &self.across_threads;
        let aborted =
            state.is_published() || (!self.deadlines().is_empty() && self.look_at_clock());
        if let Some(object) = self.this_value.try_get() {
            state.did_answer(object, aborted);
        }
        aborted
    }

    /// One that need not be kept alive again, or else `undefined`.
    pub(crate) fn find_stand_in<'a>(&self, original: Object<'a>, heap: &JsHeap<'a>) -> JSValue {
        let (vm, owner) = (VirtualMachine::get(), seats::owner());
        publish_timeout(heap, original);
        let locker = Locker::cell(original.to_js());
        let reason = published_reason(heap, original);
        let found = self.across_threads.with_stand_ins_of(vm, |stand_ins| {
            let own = stand_ins.by_owner.get(&owner).copied();
            if own.is_some() || reason.is_some() {
                return own;
            }
            let reused = stand_ins.take_unneeded(vm)?;
            bun_core::handle_oom(stand_ins.by_owner.put(owner, reused));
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
        let (state, weak) = (&self.across_threads, original.downgrade());
        let locker = Locker::cell(original.to_js());
        let reason = published_reason(heap, original);
        if let Some(reason) = reason
            && !state.has_missed_abort()
        {
            drop(locker);
            return Self::abort(heap, reason);
        }
        state.with_stand_ins_of(VirtualMachine::get(), |stand_ins| {
            bun_core::handle_oom(stand_ins.by_owner.put(seats::owner(), stand_in.to_js()));
        });
        let _ = stand_in
            .payload_guard()
            .links()
            .follower
            .set(state.new_follower(weak));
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
    // Those of an earlier object went with it.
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
    let mut left = backlog.to_abort.iter();
    let outcome = JsScope::of(global, |cx| {
        for signal in left.by_ref().filter_map(Weak::upgrade) {
            if let Some(own) = signal.object(&cx.heap) {
                catch_up(cx, own)?;
            }
        }
        Outcome::Ok(())
    });
    // A timeout of `node:vm` is not the end.
    if VirtualMachine::get().script_allowed() {
        left.for_each(|own| abort_later(owner, own));
    }
    outcome.map_err(|_| Stopped.throw(global))
}
