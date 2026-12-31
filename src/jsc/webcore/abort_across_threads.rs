//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. A signal of `any()` derives that from
//! its *roots*, the signals that `any()` has not made. What follows a signal (listeners, a `fetch()`) is a thread's
//! own, so a thread other than the owner attaches that to a *stand-in*: a signal of its own, which a task aborts.
//! Script never sees a stand-in, and its owner never changes. Of another thread's signal only [`State`] is used.
//!
//! Until that task has run, the thread *is behind*. A source that polls `aborted` then ends early, so work that was
//! given the signal holds back its ordinary end, but no write or event. It leaves the failure to the task: script may
//! be under a Lock. Code that only listens can't hold back, so a signal of `any()` *reads late* on its own thread:
//! script sees it aborted when the task calls its listeners, and no call is refused before that. That ends
//! when another thread uses it, since what that one has seen must hold for the owner too.

use core::cell::{Cell, OnceCell, RefCell};
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::rc::{Rc, Weak};
use std::sync::{Arc, OnceLock};

use bun_collections::{ArrayHashMap, HashMap};
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_ptr::RefPtr;
use bun_spawn::Process;
use bun_sys::SignalCode;
use bun_threading::{Guarded, ResetEvent};

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope, Result, WeakValue};
use crate::generated_bindgen::event::EventName;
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
    /// Of a signal of `any()`. Relaxed: it only matters to an owner that has synchronized with that thread.
    is_used_elsewhere: AtomicBool,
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
    #[optimize(size)]
    fn set_stamp(&self) {
        static LAST: Guarded<u64> = Guarded::new(0);
        let mut last = LAST.lock();
        *last += 1;
        self.stamp.store(*last, Ordering::Release);
    }

    #[inline(never)]
    fn object<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        self.object
            .lock()
            .as_ref()?
            .get(heap)?
            .as_signal_of_any_thread()
    }

    #[optimize(size)]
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

/// Those of one VM.
#[derive(Default)]
pub(crate) struct FollowedSignals {
    /// They have `is_followed_elsewhere`.
    elsewhere: RefCell<Vec<(Weak<AbortSignal>, Arc<Root>)>>,
    maybe_idle: OnceCell<MaybeIdle>,
    pub(crate) children: Cell<Vec<Child>>,
}

/// A process that a signal or a stand-in is to kill.
pub(crate) struct Child {
    signal: Weak<AbortSignal>,
    killer: Killer,
    owner: u64,
    process: RefPtr<Process>,
    kill_signal: SignalCode,
    /// Many programs take a second `kill_signal` for a forced quit.
    was_killed: bool,
    was_killed_at_exit: bool,
}

#[derive(Clone, Copy)]
enum Killer {
    Follower,
    /// By id. Script can remove it.
    Listener(u64),
    /// The signal was aborted by the time that the child had started.
    NextTick,
}

impl Child {
    fn is_due(&self, heap: &JsHeap<'_>) -> bool {
        let behind = self.signal.upgrade().filter(|it| it.is_behind());
        match self.killer {
            Killer::Follower => behind.is_some(),
            Killer::Listener(id) => (behind.and_then(|it| it.object(heap)))
                .is_some_and(|it| it.base().payload_guard().has_listener_with_id(id)),
            Killer::NextTick => true,
        }
    }
}

impl VirtualMachine {
    /// Only once nothing can stop this thread's exit: script would take the end of such a child for an ordinary one.
    #[inline]
    pub fn kill_children_whose_abort_is_due(&self) {
        if crate::js_threads::enabled() {
            kill_due_children(self);
        }
    }

    /// `process.kill()`, for one that script may have given a signal.
    #[inline]
    pub fn kill_child(process: &Process, code: SignalCode) -> bun_sys::Result<()> {
        if crate::js_threads::enabled() {
            return kill_child(process, code);
        }
        process.kill(code.0)
    }
}

#[inline(never)]
#[optimize(size)]
fn kill_child(process: &Process, code: SignalCode) -> bun_sys::Result<()> {
    let all = &VirtualMachine::get().followed_signals.children;
    let mut children = all.take();
    let child = (children.iter_mut())
        .find(|it| core::ptr::eq(it.process.as_ptr(), process) && it.kill_signal == code);
    let result = match child {
        // The steps of the abort go on while the thread unwinds.
        Some(child) if child.was_killed_at_exit => Ok(()),
        Some(child) => process.kill(code.0).inspect(|()| child.was_killed = true),
        None => process.kill(code.0),
    };
    all.set(children);
    result
}

/// Calls no script.
#[inline(never)]
#[optimize(size)]
fn kill_due_children(vm: &VirtualMachine) {
    let mut children = vm.followed_signals.children.take();
    for child in &mut children {
        // Another Thread of this VM can still catch up.
        if child.owner == seats::owner()
            && !child.was_killed
            && child.is_due(JsHeap::from_global(vm.global()))
            && child.process.kill_unless_reaped(child.kill_signal.0)
        {
            (child.was_killed, child.was_killed_at_exit) = (true, true);
        }
    }
    vm.followed_signals.children.set(children);
}

/// Stand-ins for `unlist_idle` to look at. The sweeper adds some, and can't change a signal's list itself.
type MaybeIdle = Rc<RefCell<Vec<Weak<AbortSignal>>>>;

/// What a stand-in has.
pub(super) struct Follower {
    roots: Box<[Arc<Root>]>,
    /// With its original and all of `roots`.
    is_listed: Cell<bool>,
    is_counted: Cell<bool>,
    is_of_dependent: bool,
    maybe_idle: MaybeIdle,
    is_in_maybe_idle: Cell<bool>,
}

impl Follower {
    #[inline(never)]
    fn may_be_idle(&self, stand_in: &AbortSignal) {
        if !self.is_in_maybe_idle.replace(true) {
            self.maybe_idle
                .borrow_mut()
                .push(Weak::clone(&stand_in.this));
        }
    }
}

#[inline(never)]
#[optimize(size)]
pub(super) fn did_gain_observer(signal: &AbortSignal) {
    let Some(follower) = signal.follower() else {
        return;
    };
    if follower.is_counted.get() || signal.aborted() || !signal.is_followed() {
        return;
    }
    let heap = JsHeap::from_global(VirtualMachine::get().global());
    let Some(object) = signal.object_of_any_thread(heap) else {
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
        follower.may_be_idle(signal);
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
    #[optimize(size)]
    fn prune(&mut self, of: Object<'_>) {
        // `publish` relies on the list to keep them alive.
        if of.payload_guard().across_threads.is_published() {
            return;
        }
        for &stand_in in core::mem::take(&mut self.all).values() {
            let signal =
                (stand_in.payload_in_this_vm(js::from_js_of_any_thread)).expect("a signal");
            // Its thread can still listen between the abort and its task, and it keeps nothing else alive.
            let is_of_live_thread = || {
                signal.follower().is_some_and(|it| !it.is_of_dependent)
                    && VirtualMachine::get()
                        .owners
                        .has_event_loop(Owner::of(stand_in).id)
            };
            // One reference is its JS object's. Any other is about to follow it.
            if !signal.aborted()
                && (signal.is_followed() || Rc::strong_count(&signal.0) > 1 || is_of_live_thread())
            {
                self.all.put(stand_in.0, stand_in);
            } else if let Some(follower) = signal.follower() {
                follower.is_listed.set(false);
            }
        }
        // `retain` would leave tombstones, which each miss then has to scan.
        for (&owner, &it) in core::mem::take(&mut self.by_owner).iter() {
            if self.all.contains(&it.0) {
                self.by_owner.insert(owner, it);
            }
        }
        self.length_to_prune_at = self.all.len() * 2 + 2;
        self.finished = 0;
        of.keep_stand_ins(self.all.values(), true);
    }
}

#[inline(never)]
#[optimize(size)]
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
#[optimize(size)]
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
    follower.may_be_idle(&own);
    if original.payload_guard().across_threads.is_aborted() {
        tell(&[stand_in.to_js()], &News::Aborted(None));
    }
}

/// A root that lists an idle stand-in keeps its original alive, and through that itself, if it is a timeout.
#[inline(never)]
#[optimize(size)]
fn unlist_idle(heap: &JsHeap<'_>) {
    /// So that one that is followed again and again stays listed.
    const BATCH: usize = 64;
    let all = VirtualMachine::get().followed_signals.maybe_idle.get();
    let Some(all) = all.filter(|it| it.borrow().len() >= BATCH) else {
        return;
    };
    for stand_in in all.take() {
        // `prune` would keep it for the sake of this reference.
        let idle = stand_in.upgrade().and_then(|it| {
            let follower = it.follower()?;
            follower.is_in_maybe_idle.set(false);
            // So that a short list is pruned though it has idle ones of live threads.
            let weight = if follower.is_of_dependent { 16 } else { 1 };
            (!follower.is_counted.get()).then(|| (follower.roots.clone(), weight))
        });
        let (roots, weight) = idle.unwrap_or_default();
        for root in roots.iter().filter_map(|it| it.object(heap)) {
            with_stand_ins(root, &mut |list| {
                list.finished += weight;
                if list.finished * 2 >= list.all.len() {
                    list.prune(root);
                }
            });
        }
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

    /// It counts as a use by this thread.
    #[inline(never)]
    fn reads_late(&self, object: JSValue) -> bool {
        if !self.is_dependent() || self.is_used_elsewhere.load(Ordering::Relaxed) {
            return false;
        }
        let is_own = !object.belongs_to_another_thread();
        if !is_own {
            self.is_used_elsewhere.store(true, Ordering::Relaxed);
        }
        is_own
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
#[optimize(size)]
fn roots_of(signal: Object<'_>) -> Box<[Arc<Root>]> {
    let state = &signal.payload_guard().across_threads;
    state.reads_late(signal.to_js());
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
#[optimize(size)]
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

#[inline(never)]
fn original_or_self<'a>(heap: &JsHeap<'a>, own: Object<'a>) -> Object<'a> {
    (EventTarget::original_of(own.base(), heap).and_then(JsLocal::as_signal_of_any_thread))
        .unwrap_or(own)
}

/// The reason if `own`, or the signal it stands in for, reads as aborted, also before the task that aborts it here has run.
#[inline(never)]
pub(super) fn reason_for_consumer<'a>(heap: &JsHeap<'a>, own: Object<'a>) -> Option<JsLocal<'a>> {
    // A `Request` stands for the signal that it was given.
    if own
        .payload_guard()
        .links
        .get()
        .is_some_and(|it| it.is_substitute.get())
    {
        return published_reason(heap, own);
    }
    visible_reason(heap, original_or_self(heap, own))
}

/// As script on this thread sees it.
#[inline(never)]
pub(super) fn visible_reason<'a>(heap: &JsHeap<'a>, object: Object<'a>) -> Option<JsLocal<'a>> {
    let signal = object.payload_guard();
    published_reason(heap, object)
        .filter(|_| signal.aborted() || !signal.across_threads.reads_late(object.to_js()))
}

/// Gives the reason that counts, since another thread can have come first.
#[inline(never)]
#[optimize(size)]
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
    if !by_owner.is_empty() {
        let all = by_owner.values().concat();
        tell(&all, &News::Aborted((all.len() > 1).then(Arc::default)));
    }
    reason
}

/// `controller.abort()` on a thread other than the owner.
#[inline(never)]
#[optimize(size)]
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
        match visible_reason(heap, signal) {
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
#[optimize(size)]
pub(super) fn link_dependent<'a>(
    heap: &JsHeap<'a>,
    object: Object<'a>,
    sources: MarkedList<'_, Object<'a>>,
) -> Result<'a, ()> {
    let (signal, mut roots) = (object.payload_guard(), Vec::new());
    for source in (0..sources.len()).filter_map(|it| sources.get(it)) {
        if !source.payload_guard().across_threads.is_aborted() {
            for root in roots_of(source) {
                let count = || signal.links().live_sources.get();
                let own = root
                    .object(heap)
                    .map(|it| of_this_thread(heap, it).payload_guard());
                if let Some(own) = own.filter(|it| !it.aborted()) {
                    let before = count();
                    signal.add_source(&own);
                    roots.extend((count() > before).then_some(root));
                }
            }
        }
        // Also for an abort that came meanwhile, and may not have found it.
        if let Some(reason) = published_reason(heap, source) {
            let reason = publish(heap, object, reason);
            // One that this thread has made is about to abort it, also if it no longer reads late.
            let of_source = source.payload_guard();
            of_source.across_threads.reads_late(source.to_js());
            if source.to_js().belongs_to_another_thread()
                || of_source.aborted()
                || !of_source.across_threads.is_dependent()
            {
                signal.leave_sources();
                signal.is_aborted.store(true, Ordering::Relaxed);
                signal.set_reason(heap, reason);
                return Ok(());
            }
            signal.add_source(&of_source);
        }
    }
    signal.links().is_dependent.set(true);
    (signal.across_threads.shared().roots).get_or_init(|| roots.into());
    signal.keep_stores_of_sources(object, heap)
}

#[inline(never)]
pub(super) fn will_abort_dependents<'a>(
    heap: &JsHeap<'a>,
    signal: &AbortSignal,
    objects: MarkedList<'_, Object<'a>>,
) {
    if let Some(links) = signal.links.get() {
        for dependent in (links.dependents.borrow().iter()).filter_map(|(_, it)| it.upgrade()) {
            let links = dependent.links();
            links.awaits_its_steps.set(links.is_substitute.get());
            // `publish` can collect, and the timeout that has kept it is gone.
            dependent
                .object(heap)
                .into_iter()
                .for_each(|it| objects.push(it));
        }
    }
}

#[inline(never)]
#[optimize(size)]
pub(super) fn did_change_listeners<'a>(heap: &JsHeap<'a>, object: Object<'a>) {
    let signal = object.payload_guard();
    if let Some(links) = signal
        .links
        .get()
        .filter(|it| it.is_substitute.get() && !signal.aborted())
    {
        let id = &links.algorithm_for_listeners;
        if !signal.has_js_listener.get() {
            signal.remove_abort_algorithm(object, heap, id.take() as f64);
        } else if id.get() == 0
            && (signal.add_abort_algorithm(object, heap, object.as_value().as_value())).is_ok()
        {
            id.set(links.last_id.get());
        }
    }
    unlist_idle(heap);
}

/// Brings a signal or a stand-in of this thread up to date with what is published.
#[optimize(size)]
fn catch_up<'a>(cx: &mut JsScope<'a>, own: Object<'a>) -> Outcome {
    let signal = own.payload_guard().ref_();
    let reason = published_reason(&cx.heap, original_or_self(&cx.heap, own));
    let outcome = reason.map_or(Ok(()), |reason| signal.abort_with(cx, reason));
    unlist_idle(&cx.heap);
    outcome
}

impl AbortSignal {
    /// Unlike `ref_from_js`, for a caller that uses `js_reason_if_aborted` or `for_request`.
    #[inline]
    pub fn of_this_thread(global: &JSGlobalObject, value: JSValue) -> Option<AbortSignalRef> {
        let heap = JsHeap::from_global(global);
        let mut signal = JsLocal::new(heap, value).as_signal_of_any_thread()?;
        if crate::js_threads::enabled() {
            signal = of_this_thread(heap, signal);
        }
        Some(AbortSignalRef::clone(&signal.payload_guard()))
    }

    /// `request.signal`. That of a stand-in is a new dependent of its original, so that it reads late.
    #[inline(never)]
    #[optimize(size)]
    pub fn for_request(&self, global: &JSGlobalObject) -> JSValue {
        let heap = JsHeap::from_global(global);
        let original = original_or_self(heap, self.object_in(heap));
        let is_aborted = original.payload_guard().across_threads.is_aborted();
        if is_aborted || self.follower().is_none() {
            return original.to_js();
        }
        MarkedList::scope(|sources| {
            sources.push(original);
            let signal = AbortSignal::new(global);
            let object = signal.object_in(heap);
            signal.links().is_substitute.set(true);
            let is_root = !original.payload_guard().across_threads.is_dependent();
            signal.links().is_in_place_of_source.set(is_root);
            link_dependent(heap, object, sources)
                .map_or(original, |()| object)
                .to_js()
        })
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

    /// This signal, or one whose listener is to abort it or a source.
    #[inline(never)]
    fn lagging(&self) -> Option<AbortSignalRef> {
        let has_stamp = |it: &Follower| it.roots.iter().any(|it| it.stamp() != 0);
        let lags = |it: &Self| {
            if it.aborted() {
                return it.links.get().is_some_and(|it| it.awaits_its_steps.get());
            }
            it.across_threads.is_aborted() || it.follower().is_some_and(has_stamp)
        };
        let mut found = lags(self).then(|| self.ref_());
        if found.is_none() && !self.aborted() {
            self.for_each_outermost(&mut |it| {
                if let Some(it) = it.upgrade().filter(|it| lags(it)) {
                    found = Some(AbortSignalRef(it));
                }
            });
        }
        found
    }

    /// Those that abort it in the end. One can come several times.
    #[optimize(size)]
    fn for_each_outermost(&self, visit: &mut dyn FnMut(&Weak<Self>)) {
        match self.links.get() {
            Some(links) if links.is_dependent.get() => {
                if links.is_substitute.get() {
                    visit(&self.this);
                }
                (links.sources.borrow().iter())
                    .filter_map(|it| it.0.upgrade())
                    .for_each(|it| it.for_each_outermost(visit));
            }
            Some(links) if let Some(all) = links.outermost.get() => all.iter().for_each(visit),
            _ => visit(&self.this),
        }
    }

    /// At once, unless this thread is behind.
    #[inline(never)]
    #[optimize(size)]
    pub fn close_after_abort(&self, file: bun_sys::File) {
        if let Some(own) = self.lagging().and_then(|it| it.this_value.try_get()) {
            // The other thread may not have got to that yet.
            tell(&[own], &News::Aborted(None));
            let mut file = Some(file);
            with_backlog(&Owner::of(own), &mut |it| it.to_close.extend(file.take()));
        }
    }

    /// See [`Child`].
    #[inline]
    pub fn add_child_that_follows(&self, process: &RefPtr<Process>, kill_signal: SignalCode) {
        self.add_child(process, kill_signal, Killer::Follower);
    }

    /// `listener` is to kill it. In its place, `true` says that a tick is to, and `false` that the tick has come.
    #[inline]
    pub fn add_child_of_script<'a>(
        &self,
        heap: &JsHeap<'a>,
        process: &RefPtr<Process>,
        kill_signal: SignalCode,
        listener: JsLocal<'a>,
    ) {
        let killer = match listener.downcast() {
            Some(listener) => (self.object(heap))
                .and_then(|it| {
                    it.base()
                        .payload_guard()
                        .id_of_listener(heap, EventName::Abort, listener)
                })
                .map(Killer::Listener),
            None if listener.to_js() == JSValue::TRUE => Some(Killer::NextTick),
            None => {
                let all = &VirtualMachine::get().followed_signals.children;
                let mut children = all.take();
                (children
                    .iter_mut()
                    .filter(|it| it.process.as_ptr() == process.as_ptr()))
                .for_each(|it| it.was_killed = true);
                return all.set(children);
            }
        };
        if let Some(killer) = killer {
            self.add_child(process, kill_signal, killer);
        }
    }

    #[inline(never)]
    #[optimize(size)]
    fn add_child(&self, process: &RefPtr<Process>, kill_signal: SignalCode, killer: Killer) {
        let all = &VirtualMachine::get().followed_signals.children;
        let mut children = all.take();
        prune(&mut children, |it| !it.process.has_exited());
        children.push(Child {
            signal: Weak::clone(&self.this),
            killer,
            owner: seats::owner(),
            process: process.clone(),
            kill_signal,
            was_killed: false,
            was_killed_at_exit: false,
        });
        all.set(children);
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
    #[inline(never)]
    pub(super) fn aborted_for_this_thread(&self) -> bool {
        let state = &self.across_threads;
        let aborted = state.is_aborted();
        if let Some(object) = self.this_value.try_get() {
            if aborted && !self.aborted() && state.reads_late(object) {
                return false;
            }
            state.did_answer(object, aborted);
        }
        aborted
    }

    /// That of this thread. `cached` is what it has had before, or `undefined`.
    #[optimize(size)]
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
            /// With its entries in the lists, which keep it past a collection, so that only a full one frees it.
            const NATIVE_BYTES: usize = 1024;
            VirtualMachine::get()
                .global()
                .vm()
                .report_extra_memory(NATIVE_BYTES);
            let signal = AbortSignal::in_context(WeakDomContext::current(heap));
            let object = signal.object_in(heap);
            EventTarget::stand_in_for(object.base(), heap, original.base());
            let maybe_idle = &VirtualMachine::get().followed_signals.maybe_idle;
            let _ = (signal.links().follower).set(Box::new(Follower {
                roots: roots_of(original),
                is_listed: Cell::new(false),
                is_counted: Cell::new(false),
                maybe_idle: Rc::clone(maybe_idle.get_or_init(Rc::default)),
                is_in_maybe_idle: Cell::new(false),
                is_of_dependent: self.across_threads.is_dependent(),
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
        let (value, is_aborted) = (this.to_js(), self.across_threads.is_aborted());
        if on_another_thread {
            return is_aborted;
        }
        if !value.belongs_to_another_thread() {
            return self.is_behind();
        }
        // Not `of_this_thread`: an heir whose event loop has ended may still be using an inherited stand-in.
        is_aborted
            && (JsLocal::new(heap, value.or_stand_in()).as_signal_of_any_thread())
                .is_some_and(|it| it.payload_guard().is_behind())
    }

    /// A listener of `outer`, which is of this thread, is to abort it.
    #[optimize(size)]
    pub(crate) fn set_outer<'a>(&self, _: &JsHeap<'a>, outer: JsLocal<'a>) {
        if let Some(outer) = outer.as_signal_of_any_thread() {
            let mut all = Vec::<Weak<AbortSignal>>::new();
            outer.payload_guard().for_each_outermost(&mut |signal| {
                if !all.iter().any(|it| it.ptr_eq(signal)) {
                    all.push(Weak::clone(signal));
                }
            });
            let _ = self.links().outermost.set(all);
        }
    }
}

/// For the owner of a signal or a stand-in.
#[derive(Clone)]
enum News {
    /// Set once the other threads have been told too. Until then, what this one does about the abort could reach them first.
    Aborted(Option<Arc<ResetEvent>>),
    Followed(Arc<Root>),
}

/// What one task is to do for a thread. That of a pool may never return to its event loop, so this must not keep signals alive for good.
#[derive(Default)]
struct Backlog {
    task: std::sync::Weak<()>,
    unread: Vec<(Strong, News)>,
    /// Only for the thread itself. One that is followed keeps itself alive.
    to_abort: Vec<Weak<AbortSignal>>,
    /// After that.
    to_close: Vec<bun_sys::File>,
}

/// Those of one VM, by owner. No cell is allocated under the lock.
#[derive(Default)]
pub(crate) struct AbortBacklogs(Guarded<HashMap<u64, Backlog>>);

#[inline(never)]
#[optimize(size)]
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

/// Those of one owner are next to each other.
#[inline(never)]
#[optimize(size)]
fn tell(signals: &[JSValue], news: &News) {
    let global = VirtualMachine::get().global();
    // First, since this can collect, and a thread that waits for the others to be told does not stop for that.
    let mut batches = Vec::<(Owner, Vec<_>)>::new();
    for &signal in signals {
        let (owner, entry) = (
            Owner::of(signal),
            (Strong::create(signal, global), news.clone()),
        );
        match batches.last_mut() {
            Some((last, entries)) if last.id == owner.id && last.vm == owner.vm => {
                entries.push(entry)
            }
            _ => batches.push((owner, vec![entry])),
        }
    }
    for (owner, entries) in &mut batches {
        with_backlog(owner, &mut |backlog| backlog.unread.append(entries));
    }
    if let News::Aborted(Some(all_are_told)) = news {
        all_are_told.set();
    }
}

/// Calls no script. Gives what is to be aborted.
#[inline(never)]
#[optimize(size)]
fn read_news(signal: &Strong, news: News) -> Option<Weak<AbortSignal>> {
    let value = signal.get();
    let own = value.payload_in_this_vm(js::from_js_of_any_thread)?;
    if own.aborted() {
        return None;
    }
    let to_abort = match news {
        News::Aborted(all_are_told) => {
            all_are_told.iter().for_each(|it| it.wait());
            own.links().is_in_backlog.set(true);
            Some(Weak::clone(&own.this))
        }
        News::Followed(root) => {
            own.across_threads.is_followed_elsewhere.set(true);
            let mut followed = VirtualMachine::get()
                .followed_signals
                .elsewhere
                .borrow_mut();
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
#[optimize(size)]
fn prune<T>(list: &mut Vec<T>, is_needed: impl FnMut(&T) -> bool) {
    if list.len() == list.capacity() {
        list.retain(is_needed);
        list.shrink_to(list.len() * 2);
        list.reserve_exact(list.len());
    }
}

#[inline(never)]
#[optimize(size)]
fn abort_later(id: u64, own: &Weak<AbortSignal>) {
    let vm = VirtualMachine::get().handle_ref().clone();
    with_backlog(&Owner { vm, id }, &mut |backlog| {
        prune(&mut backlog.to_abort, |it| it.strong_count() > 0);
        backlog.to_abort.push(Weak::clone(own));
    });
}

/// `signal` has a new JS object. The backlog of a thread only grows by such signals, so this keeps it short.
#[inline(never)]
#[optimize(size)]
pub(super) fn did_create_object<'a>(heap: &JsHeap<'a>, signal: &AbortSignal, object: Object<'a>) {
    // Those of an earlier object went with it.
    if let Some(shared) = signal.across_threads.shared.get() {
        shared.stand_ins.take();
        (shared.root.get().into_iter()).for_each(|it| it.set_object(Some(object)));
    }
    if signal.aborted() {
        publish(heap, object, signal.reason(heap));
    }
    unlist_idle(heap);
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
    #[optimize(size)]
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let outcome = match self {
            Self::Timeout(timeout) => {
                return crate::AbortSignalTimeout::run_on_heir(&timeout, global);
            }
            Self::Backlog { owner, .. } => JsScope::of(global, |cx| run_backlog(cx, owner)),
        };
        outcome.map_err(|_| Stopped.throw(global))
    }
}

#[inline(never)]
#[optimize(size)]
fn run_backlog(cx: &mut JsScope<'_>, owner: u64) -> Outcome {
    let mut all = VirtualMachine::get().abort_backlogs.0.lock();
    let mut backlog = all.remove(&owner).unwrap_or_default();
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
