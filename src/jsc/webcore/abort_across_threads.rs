//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. A signal of `any()` derives that from
//! its *roots*, the signals that `any()` has not made. What follows a signal (listeners, a `fetch()`) is a thread's
//! own, so a thread other than the owner attaches that to a *stand-in*: a signal of its own, which a task aborts.
//! Script never sees a stand-in, and its owner never changes. Of another thread's signal only [`State`] is used.
//!
//! Until that task has run, the thread *is behind*. A source that polls `aborted` then ends early, so work that was
//! given the signal holds back its ordinary end. It leaves the failure to the task: script may be under a Lock.

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::rc::{Rc, Weak};
use std::sync::{Arc, OnceLock};

use bun_collections::{ArrayHashMap, HashMap};
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_threading::Guarded;

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope, Result, WeakValue};
use crate::js_threads::{Locker, Owner, alarms, job, runner, seats};
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonAbortReason, JSGlobalObject, JSValue, JsResult, MarkedList, Stopped, Strong, VmHandle,
    WeakDomContext,
};

#[derive(Default)]
pub(super) struct State {
    /// The JS object has its final `reason`. Released after that is stored, under the lock of the object.
    is_published: AtomicBool,
    /// Only for the owner: as far as it knows, another thread follows it.
    is_followed_elsewhere: Cell<bool>,
    /// Only for the owner, of a signal of `any()`.
    was_read_as_aborted: Cell<bool>,
    shared: OnceLock<Box<Shared>>,
}

/// What a signal has once another thread or `any()` has used it.
#[derive(Default)]
struct Shared {
    /// A thread that was told `aborted === false` by a signal that is not its own remembers this until its job ends (`job`).
    /// If it adds its first listener after the abort, it could not know of that, so it gets the event.
    id: OnceLock<u64>,
    /// Of a root. Set under the lock of the JS object.
    root: OnceLock<Arc<Root>>,
    /// Of a signal of `any()`. Set before script has it.
    roots: OnceLock<Box<[Arc<Root>]>>,
    /// Under the lock of the JS object. A root also has those of the signals that depend on it.
    stand_ins: Cell<Vec<StandInsOfVm>>,
}

impl Drop for Shared {
    /// The handle must not outlive the heap of its object.
    fn drop(&mut self) {
        if let Some(root) = self.root.get() {
            root.set_object(None);
        }
    }
}

#[derive(Default)]
struct Root {
    /// 0 until it is aborted. Released after `reason` is stored.
    stamp: AtomicU64,
    /// After an abort, the backlogs keep it alive until each dependent has copied its reason. No other lock is taken under this one.
    object: Guarded<Option<WeakValue>>,
    followers: FollowerCount,
}

impl Root {
    fn stamp(&self) -> u64 {
        self.stamp.load(Ordering::Acquire)
    }

    /// Under one lock, so that a thread that has seen a stamp sees all lower ones.
    fn set_stamp(&self) {
        static LAST: Guarded<u64> = Guarded::new(0);
        let mut last = LAST.lock();
        *last += 1;
        self.stamp.store(*last, Ordering::Release);
    }

    fn object<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        self.object
            .lock()
            .as_ref()?
            .get(heap)?
            .as_signal_of_any_thread()
    }

    fn set_object(&self, object: Option<Object<'_>>) {
        let new = object.map(|it| WeakValue::new(it.as_value().as_value()));
        let _old = core::mem::replace(&mut *self.object.lock(), new);
    }
}

/// How many stand-ins that a root aborts are followed. Its owner keeps a signal alive that can abort by itself while someone would notice.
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
pub(crate) struct FollowedSignals(RefCell<Vec<(Weak<AbortSignal>, Arc<Root>)>>);

/// What a stand-in has.
pub(super) struct Follower {
    roots: Box<[Arc<Root>]>,
    /// With its original and all of `roots`.
    is_listed: Cell<bool>,
    is_counted: Cell<bool>,
}

#[inline(never)]
pub(super) fn did_gain_observer(signal: &AbortSignal) {
    let (follower, state) = (signal.follower(), &signal.across_threads);
    let is_news = follower.map_or_else(|| state.is_published(), |it| !it.is_counted.get());
    if !is_news || signal.aborted() || !signal.is_followed() {
        return;
    }
    let heap = JsHeap::from_global(VirtualMachine::get().global());
    let Some(object) = signal.object_of_any_thread(heap) else {
        return;
    };
    let Some(follower) = follower else {
        // See the end of `link_dependent`.
        if !signal.links().is_in_backlog.get() && state.has_missed_abort() {
            tell(&[object.to_js()], &News::Aborted);
        }
        return;
    };
    follower.is_counted.set(true);
    let unaware: Vec<_> = (follower.roots.iter().filter(|it| it.followers.add())).collect();
    for root in unaware {
        if let Some(object) = root.object(heap) {
            tell(&[object.to_js()], &News::Followed(Arc::clone(root)));
        }
    }
    ensure_listed(heap, object);
}

#[inline(never)]
pub(super) fn did_lose_observer(signal: &AbortSignal) {
    if let Some(follower) = signal.follower()
        && (signal.aborted() || !signal.is_followed())
        && follower.is_counted.take()
    {
        follower.roots.iter().for_each(|it| it.followers.remove());
    }
}

/// `keep_stand_ins` keeps them alive for as long as the signal that lists them. Only Threads of that VM change it.
struct StandInsOfVm {
    vm: VmHandle,
    /// By address.
    all: ArrayHashMap<usize, JSValue>,
    /// Those that stand in for the signal itself, for heirs.
    by_owner: HashMap<u64, JSValue>,
    length_to_prune_at: usize,
    /// About how many have become unneeded since it was pruned.
    finished: usize,
}

impl StandInsOfVm {
    /// One that is used again lists itself again.
    fn prune(&mut self, of: Object<'_>) {
        // `publish` relies on the list to keep them alive.
        if of.payload_guard().across_threads.is_published() {
            return;
        }
        for &stand_in in core::mem::take(&mut self.all).values() {
            let signal =
                (stand_in.payload_in_this_vm(js::from_js_of_any_thread)).expect("a signal");
            // One reference is its JS object's. Any other is about to follow it.
            if !signal.aborted() && (signal.is_followed() || Rc::strong_count(&signal.0) > 1) {
                self.all.put(stand_in.0, stand_in);
            } else if let Some(follower) = signal.follower() {
                follower.is_listed.set(false);
            }
        }
        self.by_owner.retain(|_, it| self.all.contains(&it.0));
        self.length_to_prune_at = self.all.len() * 2 + 2;
        self.finished = 0;
        of.keep_stand_ins(self.all.values(), true);
    }
}

#[inline(never)]
fn with_stand_ins(signal: Object<'_>, change: &mut dyn FnMut(&mut StandInsOfVm)) {
    let (vm, state) = (
        VirtualMachine::get().handle_ref(),
        &signal.payload_guard().across_threads,
    );
    let _locker = Locker::cell(signal.to_js());
    let mut all = state.shared().stand_ins.take();
    let index = (all.iter().position(|it| it.vm == *vm)).unwrap_or_else(|| {
        all.push(StandInsOfVm {
            vm: vm.clone(),
            all: ArrayHashMap::default(),
            by_owner: HashMap::default(),
            length_to_prune_at: 2,
            finished: 0,
        });
        all.len() - 1
    });
    change(&mut all[index]);
    state.shared().stand_ins.set(all);
}

/// Afterwards it is told of the abort, even if that has happened.
#[inline(never)]
fn ensure_listed<'a>(heap: &JsHeap<'a>, stand_in: Object<'a>) {
    // The reference keeps it from being pruned meanwhile.
    let own = stand_in.payload_guard().ref_();
    let Some(follower) = own.follower().filter(|it| !it.is_listed.get()) else {
        return;
    };
    let (original, value) = (original_or_self(heap, stand_in), stand_in.to_js());
    let owner = Owner::of(value).id;
    let roots = follower.roots.iter().filter_map(|it| it.object(heap));
    for signal in roots
        .filter(|it| it.to_js() != original.to_js())
        .chain([original])
    {
        with_stand_ins(signal, &mut |list| {
            if list.all.len() >= list.length_to_prune_at {
                list.prune(signal);
            }
            if !list.all.contains(&value.0) {
                signal.keep_stand_ins(&[value], false);
                list.all.put(value.0, value);
            }
            if signal.to_js() == original.to_js() {
                list.by_owner.insert(owner, value);
            }
        });
    }
    follower.is_listed.set(true);
    if original.payload_guard().across_threads.is_aborted() {
        tell(&[stand_in.to_js()], &News::Aborted);
    }
}

/// It is aborted, or has lost a listener. A root that lives long must not keep all that a burst of work has listed.
#[inline(never)]
pub(super) fn may_be_finished(heap: &JsHeap<'_>, signal: &AbortSignal) {
    const FEW: usize = 16;
    let Some(follower) = signal
        .follower()
        .filter(|it| it.roots.len() > 1 && !it.is_counted.get())
    else {
        return;
    };
    for root in follower.roots.iter().filter_map(|it| it.object(heap)) {
        with_stand_ins(root, &mut |list| {
            list.finished += 1;
            if list.finished > FEW.max(list.all.len() / 2) {
                list.prune(root);
            }
        });
    }
}

impl State {
    fn shared(&self) -> &Shared {
        self.shared.get_or_init(Box::default)
    }

    fn is_published(&self) -> bool {
        self.is_published.load(Ordering::Acquire)
    }

    /// A root is its own, once something needs that.
    fn roots(&self) -> Option<&[Arc<Root>]> {
        let shared = self.shared.get()?;
        (shared.root.get().map(core::slice::from_ref)).or_else(|| Some(shared.roots.get()?))
    }

    fn is_dependent(&self) -> bool {
        self.shared.get().is_some_and(|it| it.roots.get().is_some())
    }

    fn is_aborted(&self) -> bool {
        self.is_published()
            || self
                .roots()
                .unwrap_or_default()
                .iter()
                .any(|it| it.stamp() != 0)
    }

    #[inline]
    pub(super) fn is_followed_elsewhere(&self) -> bool {
        self.is_followed_elsewhere.get()
    }

    fn id(&self) -> Option<u64> {
        self.shared.get()?.id.get().copied()
    }

    pub(super) fn did_answer(&self, object: JSValue, aborted: bool) {
        if aborted {
            self.id().into_iter().for_each(job::forget);
            if !self.is_published() && !object.belongs_to_another_thread() {
                self.was_read_as_aborted.set(true);
            }
        } else if object.belongs_to_another_thread() {
            self.expect_event();
        }
    }

    fn expect_event(&self) {
        /// Relaxed: the ids only have to differ.
        static LAST: AtomicU64 = AtomicU64::new(0);
        job::remember(
            *self
                .shared()
                .id
                .get_or_init(|| LAST.fetch_add(1, Ordering::Relaxed)),
        );
    }

    /// Whether this thread has reason to expect the event of a signal that is aborted.
    fn has_missed_abort(&self) -> bool {
        self.id().is_some_and(job::remembers)
    }
}

#[inline(never)]
fn roots_of(signal: Object<'_>) -> Box<[Arc<Root>]> {
    let state = &signal.payload_guard().across_threads;
    if state.roots().is_none() {
        #[expect(
            clippy::arc_with_non_send_sync,
            reason = "the threads that use its handle share one heap"
        )]
        let root = Arc::new(Root::default());
        root.set_object(Some(signal));
        let _locker = Locker::cell(signal.to_js());
        if state.is_published() {
            root.set_stamp();
        }
        state.shared().root.get_or_init(|| Arc::clone(&root));
    }
    state.roots().unwrap_or_default().into()
}

#[inline(never)]
pub(super) fn published_reason<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Option<JsLocal<'a>> {
    let state = &signal.payload_guard().across_threads;
    if !state.is_aborted() {
        return None;
    }
    // This second look sees the lowest stamp that there will ever be.
    let roots = state
        .roots()
        .filter(|_| !state.is_published())
        .unwrap_or_default();
    let first = (roots.iter().filter(|it| it.stamp() != 0)).min_by_key(|it| it.stamp());
    let holder = first.and_then(|it| it.object(heap)).unwrap_or(signal);
    Some(js::reason(holder, heap).unwrap_or(JsLocal::UNDEFINED))
}

fn original_or_self<'a>(heap: &JsHeap<'a>, own: Object<'a>) -> Object<'a> {
    (EventTarget::original_of(own.base(), heap).and_then(JsLocal::as_signal_of_any_thread))
        .unwrap_or(own)
}

/// The reason if `own`, or the signal it stands in for, is aborted, also before the task that aborts it here has run.
#[inline(never)]
pub(super) fn reason_for_consumer<'a>(heap: &JsHeap<'a>, own: Object<'a>) -> Option<JsLocal<'a>> {
    published_reason(heap, original_or_self(heap, own)).inspect(|_| did_refuse(heap))
}

/// Gives the reason that counts, since another thread can have come first.
#[inline(never)]
pub(super) fn publish<'a>(
    heap: &JsHeap<'a>,
    signal: Object<'a>,
    reason: JsLocal<'a>,
) -> JsLocal<'a> {
    let state = &signal.payload_guard().across_threads;
    let locker = Locker::cell(signal.to_js());
    let reason = published_reason(heap, signal).unwrap_or(reason);
    if state.is_published() {
        return reason;
    }
    js::set_reason(signal, heap, reason);
    let (mut its_own, mut of_dependents) = (Vec::new(), Vec::new());
    if let Some(shared) = state.shared.get() {
        shared.root.get().into_iter().for_each(|it| it.set_stamp());
        let lists = shared.stand_ins.take();
        for list in &lists {
            for &it in list.all.values() {
                let is_own = list.by_owner.get(&Owner::of(it).id) == Some(&it);
                (if is_own {
                    &mut its_own
                } else {
                    &mut of_dependents
                })
                .push(it);
            }
        }
        shared.stand_ins.set(lists);
    }
    state.is_published.store(true, Ordering::Release);
    drop(locker);
    let for_owner = Some(signal.to_js()).filter(|it| it.belongs_to_another_thread());
    // A thread is told of all that it has at once, so that no microtask runs between them.
    let mut by_owner = ArrayHashMap::<u64, Vec<JSValue>>::default();
    for it in for_owner.into_iter().chain(its_own).chain(of_dependents) {
        by_owner.entry(Owner::of(it).id).or_default().push(it);
    }
    (by_owner.values().iter())
        .flat_map(|all| all.chunk_by(|&a, &b| Owner::of(a).vm == Owner::of(b).vm))
        .for_each(|all| tell(all, &News::Aborted));
    reason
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
    publish(&cx.heap, signal, reason);
    let own = of_this_thread(&cx.heap, signal);
    catch_up(cx, own)
}

/// `signal` or its stand-in.
#[inline(never)]
fn of_this_thread<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Object<'a> {
    (JsLocal::new(heap, signal.to_js().or_stand_in()).as_wrapper())
        // An heir whose event loop has ended only keeps the inherited one for its listeners.
        .unwrap_or_else(|| {
            signal
                .payload_guard()
                .stand_in(signal, heap, JsLocal::UNDEFINED)
        })
}

/// If `value` is a signal, one that this thread can follow, and that is aborted if script can tell that `value` is.
#[inline]
pub(super) fn to_follow(value: JSValue) -> JSValue {
    #[inline(never)]
    fn with_threads(value: JSValue) -> JSValue {
        let heap = JsHeap::from_global(VirtualMachine::get().global());
        let Some(signal) = JsLocal::new(heap, value).as_signal_of_any_thread() else {
            return value;
        };
        let own = of_this_thread(heap, signal);
        match reason_for_consumer(heap, own) {
            Some(reason) if !own.payload_guard().aborted() => {
                AbortSignalRef::abort(heap, reason).to_js()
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

/// The rest of `AbortSignal.any()`. `object` is new, and `sources` are of any thread.
#[inline(never)]
pub(super) fn link_dependent<'a>(
    cx: &mut JsScope<'a>,
    object: Object<'a>,
    sources: MarkedList<'_, Object<'a>>,
) -> Result<'a, ()> {
    let (signal, heap) = (object.payload_guard(), &cx.heap);
    let sources = || (0..sources.len()).filter_map(|it| sources.get(it));
    let aborted = || sources().filter(|it| it.payload_guard().across_threads.is_aborted());
    let mut roots = Vec::new();
    if aborted().next().is_none() {
        for root in sources().flat_map(roots_of) {
            let count = || signal.links().live_sources.get();
            if let Some(source) = root.object(heap).map(|it| of_this_thread(heap, it)) {
                let before = count();
                signal.add_source(&source.payload_guard());
                roots.extend((count() > before).then_some(root));
            }
        }
    }
    // Again, since an abort that came meanwhile may not have found it.
    let Some(reason) = aborted().find_map(|it| published_reason(heap, it)) else {
        signal.links().is_dependent.set(true);
        signal
            .across_threads
            .shared()
            .roots
            .get_or_init(|| roots.into());
        return signal.keep_stores_of_sources(object, heap);
    };
    let is_unexpected = |source: Object<'a>| {
        let state = &source.payload_guard().across_threads;
        let is_own = !source.to_js().belongs_to_another_thread();
        state.has_missed_abort()
            || (is_own
                && state.is_dependent()
                && !state.is_published()
                && !state.was_read_as_aborted.get())
    };
    if !aborted().all(is_unexpected) {
        return Ok(signal.abort_with(cx, reason).map_err(Stopped::from)?);
    }
    // This thread could not know. It gets the event if it listens before it has read `aborted`.
    signal.leave_sources();
    signal.links().was_created_aborted.set(true);
    publish(heap, object, reason);
    signal.across_threads.expect_event();
    Ok(())
}

/// Brings a signal or a stand-in of this thread up to date with what is published.
fn catch_up<'a>(cx: &mut JsScope<'a>, own: Object<'a>) -> Outcome {
    let signal = own.payload_guard().ref_();
    let reason = published_reason(&cx.heap, original_or_self(&cx.heap, own));
    let outcome = reason.map_or(Ok(()), |reason| signal.abort_with(cx, reason));
    may_be_finished(&cx.heap, &signal);
    outcome
}

impl AbortSignal {
    /// Unlike `ref_from_js`, for a caller that uses `js_reason_if_aborted` or `original`.
    #[inline]
    pub fn of_this_thread(global: &JSGlobalObject, value: JSValue) -> Option<AbortSignalRef> {
        let heap = JsHeap::from_global(global);
        let mut signal = JsLocal::new(heap, value).as_signal_of_any_thread()?;
        if crate::js_threads::enabled() {
            signal = of_this_thread(heap, signal);
        }
        Some(AbortSignalRef::clone(&signal.payload_guard()))
    }

    /// What it stands in for.
    pub fn original(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let heap = JsHeap::from_global(global);
        EventTarget::original_of(self.object(heap)?.base(), heap).map(JsLocal::to_js)
    }

    fn follower(&self) -> Option<&Follower> {
        Some(self.links.get()?.follower.get()?)
    }

    #[inline]
    pub(super) fn object_of_any_thread<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        JsLocal::new(heap, self.this_value.try_get()?).as_signal_of_any_thread()
    }

    /// It is aborted, and the task that tells what follows it here has not run.
    #[inline(never)]
    pub fn is_behind(&self) -> bool {
        self.lagging().is_some()
    }

    /// This signal, or one whose listener is to abort it.
    fn lagging(&self) -> Option<AbortSignalRef> {
        let has_stamp = |it: &Follower| it.roots.iter().any(|it| it.stamp() != 0);
        if self.aborted()
            || self
                .links
                .get()
                .is_some_and(|it| it.was_created_aborted.get())
        {
            return None;
        }
        if self.across_threads.is_aborted() || self.follower().is_some_and(has_stamp) {
            return Some(self.ref_());
        }
        let links = self.links.get()?;
        let sources = links.sources.borrow();
        (links.outer.get().into_iter())
            .chain(sources.iter().map(|it| &it.0))
            .find_map(|it| it.upgrade()?.lagging())
    }

    /// Only those that call no script, such as a child process. True if it is behind.
    #[inline(never)]
    pub fn abort_silent_followers_if_behind(&self, global: &JSGlobalObject) -> bool {
        let heap = JsHeap::from_global(global);
        if let Some(own) = self.lagging().and_then(|it| it.object_of_any_thread(heap))
            && let Some(reason) = published_reason(heap, original_or_self(heap, own))
        {
            self.followers.abort(reason.to_js(), || true);
            return true;
        }
        false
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
        let aborted = state.is_aborted();
        if let Some(object) = self.this_value.try_get() {
            state.did_answer(object, aborted);
        }
        aborted
    }

    /// That of this thread. `cached` is what it has had before, or `undefined`.
    pub(crate) fn stand_in<'a>(
        &self,
        original: Object<'a>,
        heap: &JsHeap<'a>,
        cached: JsLocal<'a>,
    ) -> Object<'a> {
        let mut found = (cached.as_signal_of_any_thread()).filter(|it| {
            it.payload_guard().has_js_listener.get() || !it.to_js().belongs_to_another_thread()
        });
        if found.is_none() {
            runner::will_use_event_loop();
            with_stand_ins(original, &mut |list| {
                let listed = list.by_owner.get(&seats::owner());
                found = listed.and_then(|&it| JsLocal::new(heap, it).as_wrapper());
            });
        }
        let stand_in = found.unwrap_or_else(|| {
            let signal = AbortSignal::in_context(WeakDomContext::current(heap));
            let object = signal.object_in(heap);
            EventTarget::stand_in_for(object.base(), heap, original.base());
            let (roots, is_listed, is_counted) =
                (roots_of(original), Cell::new(false), Cell::new(false));
            let _ = (signal.links().follower).set(Box::new(Follower {
                roots,
                is_listed,
                is_counted,
            }));
            object
        });
        let own = stand_in.payload_guard();
        if !own.aborted() && own.follower().is_some_and(|it| !it.is_listed.get()) {
            match published_reason(heap, original) {
                Some(reason) if !self.across_threads.has_missed_abort() => {
                    own.is_aborted.store(true, Ordering::Relaxed);
                    own.set_reason(heap, reason);
                }
                _ => ensure_listed(heap, stand_in),
            }
        }
        stand_in
    }

    /// Whether it is aborted, and a listener has not been called yet. That of another thread is taken not to have been.
    #[inline(never)]
    pub(crate) fn is_abort_due<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        on_another_thread: bool,
    ) -> bool {
        let is_aborted = self.across_threads.is_aborted();
        if on_another_thread || (!is_aborted && this.to_js().belongs_to_another_thread()) {
            return is_aborted;
        }
        of_this_thread(heap, this).payload_guard().is_behind()
    }

    /// A listener of `outer`, which is of this thread, is to abort it.
    pub(crate) fn set_outer<'a>(&self, _: &JsHeap<'a>, outer: JsLocal<'a>) {
        if let Some(outer) = outer.as_signal_of_any_thread() {
            let _ = (self.links().outer).set(Weak::clone(&outer.payload_guard().this));
        }
    }

    /// The microtask of `did_refuse`.
    pub(crate) fn catch_up_if_spinning(cx: &mut JsScope<'_>) -> core::result::Result<(), Stopped> {
        let mut all = VirtualMachine::get().abort_backlogs.0.lock();
        let is_spinning = all.get_mut(&seats::owner()).is_some_and(|it| {
            it.has_microtask = false;
            it.rounds += 1;
            it.rounds >= Backlog::MAX_ROUNDS
        });
        drop(all);
        if is_spinning {
            run_backlog(cx, seats::owner())?;
        }
        Ok(())
    }
}

/// For the owner of a signal or a stand-in.
#[derive(Clone)]
enum News {
    Aborted,
    Followed(Arc<Root>),
}

/// What one task is to do for a thread. That of a pool may never return to its event loop, so this must not keep signals alive for good.
#[derive(Default)]
struct Backlog {
    task: std::sync::Weak<()>,
    has_microtask: bool,
    /// How often script has awaited something after a call was refused, without letting the task run.
    rounds: u8,
    unread: Vec<(Strong, News)>,
    /// Only for the thread itself. One that is followed keeps itself alive.
    to_abort: Vec<Weak<AbortSignal>>,
}

impl Backlog {
    const MAX_ROUNDS: u8 = 64;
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
            let (owner, token) = (thread.id, Arc::new(()));
            backlog.task = Arc::downgrade(&token);
            thread.post::<AbortCatchUpTask>(Box::new(AbortCatchUpTask::Backlog { owner, token }));
        }
    });
}

/// They all have one owner.
#[inline(never)]
fn tell(signals: &[JSValue], news: &News) {
    let global = VirtualMachine::get().global();
    let mut entries: Vec<_> = (signals
        .iter()
        .map(|&it| (Strong::create(it, global), news.clone())))
    .collect();
    with_backlog(&Owner::of(signals[0]), &mut |backlog| {
        backlog.unread.append(&mut entries)
    });
}

/// A call fails because of an abort. Script that retries it until a listener has run would never let the task run.
#[inline(never)]
pub(super) fn did_refuse(heap: &JsHeap<'_>) {
    let mut all = VirtualMachine::get().abort_backlogs.0.lock();
    let backlog = all.get_mut(&seats::owner());
    let is_first = backlog.is_some_and(|it| !core::mem::replace(&mut it.has_microtask, true));
    drop(all);
    if is_first {
        heap.queue_abort_catch_up();
    }
}

/// Calls no script. Gives what is to be aborted.
#[inline(never)]
fn read_news(signal: &Strong, news: News) -> Option<Weak<AbortSignal>> {
    let value = signal.get();
    let own = value.payload_in_this_vm(js::from_js_of_any_thread)?;
    if own.aborted() {
        return None;
    }
    let to_abort = match news {
        News::Aborted => {
            own.links().is_in_backlog.set(true);
            Some(Weak::clone(&own.this))
        }
        News::Followed(root) => {
            own.across_threads.is_followed_elsewhere.set(true);
            let mut followed = VirtualMachine::get().followed_signals.0.borrow_mut();
            prune(&mut followed, |(signal, root)| {
                let Some(signal) = signal.upgrade() else {
                    return false;
                };
                let is_followed = !root.followers.try_reset();
                signal.across_threads.is_followed_elsewhere.set(is_followed);
                signal.did_lose_observer();
                is_followed
            });
            followed.push((Weak::clone(&own.this), root));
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
    if let Some(shared) = signal.across_threads.shared.get() {
        shared.stand_ins.take();
        (shared.root.get().into_iter()).for_each(|it| it.set_object(Some(object)));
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
    Backlog { owner: u64, token: Arc<()> },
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
        let outcome = match self {
            Self::Timeout(timeout) => {
                return crate::AbortSignalTimeout::run_on_heir(&timeout, global);
            }
            Self::Backlog { owner, token } => {
                // What comes from now on needs a new task.
                drop(token);
                JsScope::of(global, |cx| run_backlog(cx, owner))
            }
        };
        outcome.map_err(|_| Stopped.throw(global))
    }
}

#[inline(never)]
fn run_backlog(cx: &mut JsScope<'_>, owner: u64) -> Outcome {
    let mut all = VirtualMachine::get().abort_backlogs.0.lock();
    let mut backlog = all.remove(&owner).unwrap_or_default();
    if backlog.task.strong_count() > 0 {
        all.entry(owner).or_default().task = backlog.task;
    }
    drop(all);
    for (signal, news) in backlog.unread {
        backlog.to_abort.extend(read_news(&signal, news));
    }
    let mut left = backlog.to_abort.iter();
    let outcome = left
        .by_ref()
        .filter_map(Weak::upgrade)
        .try_for_each(|signal| {
            let own = signal.object(&cx.heap);
            own.map_or(Ok(()), |own| catch_up(cx, own))
        });
    // A timeout of `node:vm` is not the end.
    if VirtualMachine::get().script_allowed() {
        left.for_each(|own| abort_later(owner, own));
    }
    outcome
}
