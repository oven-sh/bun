//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. What follows a signal
//! (listeners, a `fetch()`) is a thread's own, so a thread other than the owner attaches that to a
//! *stand-in*: a signal of its own, which a task aborts. Of the signal itself it only uses [`State`].

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::rc::Weak;
use std::sync::Arc;

use bun_collections::{ArrayHashMap, HashMap};
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_threading::Guarded;

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope};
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
    /// A thread that was told `aborted === false` by a signal that is not its own remembers this until its job ends (`job`). If it adds its
    /// first listener after the abort, it could not know of that, so it gets the event. 0 until there is one. Changed without the
    /// lock: only a thread that has seen it relies on it.
    /// Relaxed: it is only a key, and publishes nothing.
    id: AtomicU64,
    stand_ins: Cell<Option<Box<StandIns>>>,
}

#[derive(Default)]
struct StandIns(Vec<StandInsOfVm>, Arc<FollowerCount>, Notices);

/// The abort of one signal, for those that it will reach through the event loops of other threads.
#[derive(Default)]
struct Notice {
    /// No other lock is taken under this one.
    reason: Guarded<Option<Strong>>,
    /// Relaxed: it only keeps lists short.
    is_abandoned: AtomicBool,
}

/// Dropped when the signal is published, so a reason is only rooted while it is on its way.
#[derive(Default)]
struct Notices {
    own: Option<Arc<Notice>>,
    /// Of all that abort this signal, however indirectly.
    of_sources: Vec<Arc<Notice>>,
}

impl Drop for Notices {
    fn drop(&mut self) {
        if let Some(own) = &self.own {
            own.is_abandoned.store(true, Ordering::Relaxed);
        }
    }
}

/// For a new stand-in or dependent, which no other thread can reach yet.
#[inline(never)]
pub(super) fn follow_notices<'a>(
    heap: &JsHeap<'a>,
    new: &AbortSignal,
    sources: &mut dyn Iterator<Item = Object<'a>>,
    is_stand_in: bool,
) {
    let (mut list, mut known) = (Vec::new(), HashMap::<usize, ()>::default());
    for source in sources {
        let _locker = Locker::cell(source.to_js());
        if let Some(reason) = published_reason(heap, source) {
            let notice = Notice::default();
            *notice.reason.lock() = Some(reason.to_strong(heap));
            list.push(Arc::new(notice));
            continue;
        }
        let state = &source.payload_guard().across_threads;
        let mut all = state.stand_ins.take().unwrap_or_default();
        // A timeout that has no JS object is only published by its dependents, which a stand-in hears from later.
        let own = (is_stand_in || all.2.of_sources.is_empty())
            .then(|| Arc::clone(all.2.own.get_or_insert_default()));
        list.extend((all.2.of_sources.iter().cloned().chain(own)).filter(|it| {
            !it.is_abandoned.load(Ordering::Relaxed)
                && known.insert(Arc::as_ptr(it).addr(), ()).is_none()
        }));
        state.stand_ins.set(Some(all));
    }
    let mut all = Box::<StandIns>::default();
    all.2.of_sources = list;
    new.across_threads.stand_ins.set(Some(all));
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

    fn reason_of_source(&self) -> Option<JSValue> {
        let all = self.stand_ins.take()?;
        let reason =
            (all.2.of_sources.iter()).find_map(|it| it.reason.lock().as_ref().map(Strong::get));
        self.stand_ins.set(Some(all));
        reason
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

pub(super) fn published_reason<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Option<JsLocal<'a>> {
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
pub(super) fn publish<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
    reason: JsLocal<'a>,
) -> Option<JsLocal<'a>> {
    let state = &signal.payload_guard().across_threads;
    let locker = Locker::cell(signal.to_js());
    if let Some(earlier) = published_reason(heap, signal) {
        return Some(earlier);
    }
    js::set_reason(signal, heap, reason);
    let mut stand_ins = state.stand_ins.take();
    let mut notices = (stand_ins.as_mut()).map(|it| core::mem::take(&mut it.2));
    if let Some(own) = notices.as_mut().and_then(|it| it.own.take()) {
        let reason = reason.to_strong(heap);
        *own.reason.lock() = Some(reason);
    }
    state.is_published.store(true, Ordering::Release);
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

/// The reason of an abort that script can know of, even if it has other event loops to pass before it gets to `signal`.
#[inline(never)]
pub(super) fn reason_on_its_way<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Option<JsLocal<'a>> {
    let _locker = Locker::cell(signal.to_js());
    published_reason(heap, signal).or_else(|| {
        (signal.payload_guard().across_threads.reason_of_source()).map(|it| JsLocal::new(heap, it))
    })
}

impl AbortSignal {
    /// See [`reason_on_its_way`]. Work that follows a signal asks before it succeeds, since its input may have been cut short.
    #[cold]
    #[inline(never)]
    pub fn reason_on_its_way(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let heap = JsHeap::from_global(global);
        // Without a JS object no other thread can reach it. With one, it can be a stand-in that has been taken over.
        let Some(value) = self.this_value.try_get() else {
            return self.across_threads.reason_of_source();
        };
        reason_on_its_way(heap, JsLocal::new(heap, value).as_signal_of_any_thread()?)
            .map(JsLocal::to_js)
    }

    /// Only those that call no script.
    #[cold]
    pub fn abort_silent_followers_if_due(&self, global: &JSGlobalObject) {
        if !self.aborted()
            && let Some(reason) = self.reason_on_its_way(global)
        {
            self.followers.abort(reason, || true);
        }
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
    /// `signal.aborted`, on any thread.
    pub(super) fn aborted_for_this_thread(&self) -> bool {
        let state = &self.across_threads;
        let aborted = state.is_published();
        if let Some(object) = self.this_value.try_get() {
            state.did_answer(object, aborted);
        }
        aborted
    }

    /// `undefined` unless there is one that this thread's listeners have yet to hear of.
    pub(crate) fn undelivered_reason<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> JsLocal<'a> {
        let is_undelivered = |_: &JsLocal<'a>| {
            (JsLocal::new(heap, this.to_js().or_stand_in()).as_signal_of_any_thread())
                .is_some_and(|it| !it.payload_guard().aborted())
        };
        reason_on_its_way(heap, this)
            .filter(is_undelivered)
            .unwrap_or(JsLocal::UNDEFINED)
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
        follow_notices(
            heap,
            &stand_in.payload_guard(),
            &mut [original].into_iter(),
            true,
        );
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
