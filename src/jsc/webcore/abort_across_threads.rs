//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. What follows a signal
//! (listeners, a `fetch()`) is a thread's own, so a thread other than the owner attaches that to a
//! *stand-in*: a signal of its own, which a task aborts. Of the signal itself it only uses [`State`].

use core::cell::Cell;
use core::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use bun_collections::ArrayHashMap;
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope, StrongWrapper};
use crate::js_ref::JsCellRefExt as _;
use crate::js_threads::{Locker, Owner, job, seats};
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonAbortReason, JSGlobalObject, JSValue, JsResult, Stopped, VmHandle, WeakDomContext,
};

/// Changed under the lock of the JS object.
#[derive(Default)]
pub(super) struct State {
    /// The JS object has its final `reason`.
    is_published: AtomicBool,
    has_stand_ins: AtomicBool,
    /// A thread that was told `aborted === false` by a signal that is not its own remembers this until its job ends (`job`). If it adds its
    /// first listener after the abort, it could not know of that, so it gets the event. 0 until there is one. Changed without the
    /// lock: only a thread that has seen it relies on it.
    id: AtomicU64,
    stand_ins: Cell<Option<Box<StandIns>>>,
}

#[derive(Default)]
struct StandIns(Vec<StandInsOfVm>);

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
    pub(super) fn has_stand_ins(&self) -> bool {
        self.has_stand_ins.load(Ordering::Relaxed)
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
    let state = &signal.payload_guard().across_threads;
    let locker = Locker::cell(signal.to_js());
    if let Some(earlier) = published_reason(heap, signal) {
        return Some(earlier);
    }
    js::set_reason(signal, heap, reason);
    state.is_published.store(true, Ordering::Release);
    let stand_ins = state.stand_ins.take();
    let owners: Vec<Owner> = (stand_ins.iter().flat_map(|all| &all.0))
        .flat_map(|it| {
            (it.by_owner.keys().iter()).map(|&id| Owner {
                vm: it.vm.clone(),
                id,
            })
        })
        .collect();
    state.stand_ins.set(stand_ins);
    drop(locker);
    for owner in owners {
        AbortCatchUpTask::post(heap, &owner, signal);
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
    if publish(&cx.heap, signal, reason).is_none() {
        AbortCatchUpTask::post(&cx.heap, &Owner::of(signal.to_js()), signal);
    }
    catch_up(cx, signal)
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

/// For `AbortSignal.any()`: the signal whose event this thread gets, and the reason if that is yet to come.
pub(super) fn to_depend_on(value: JSValue) -> (JSValue, Option<JSValue>) {
    if !crate::js_threads::enabled() || !js::is_instance(value) {
        return (value, None);
    }
    let heap = JsHeap::from_global(VirtualMachine::get().global());
    let own = of_this_thread(heap, value);
    let reason = reason_of_any_thread(value).filter(|_| !own.payload_guard().aborted());
    (own.to_js(), reason)
}

/// Brings the signal, or this thread's stand-in for it, up to date with [`State`].
fn catch_up<'a>(cx: &mut JsScope<'a>, signal: Object<'a>) -> Outcome {
    let own = of_this_thread(&cx.heap, signal.to_js());
    let own = own.payload_guard().ref_();
    match published_reason(&cx.heap, signal) {
        Some(reason) => own.abort_with(cx, reason),
        None => {
            own.did_gain_observer();
            Ok(())
        }
    }
}

impl AbortSignal {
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
        let aborted = state.is_published();
        if let Some(object) = self.this_value.try_get() {
            state.did_answer(object, aborted);
        }
        aborted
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
            bun_core::handle_oom(stand_ins.by_owner.put(seats::owner(), stand_in.to_js()));
        });
        let had_stand_ins = state.has_stand_ins.swap(true, Ordering::Relaxed);
        drop(locker);
        if reason.is_some() {
            AbortCatchUpTask::post(heap, &Owner::of(stand_in.to_js()), original);
            return stand_in;
        }
        // The owner keeps a signal alive that can abort by itself, once it knows that someone would notice.
        if !had_stand_ins {
            AbortCatchUpTask::post(heap, &Owner::of(original.to_js()), original);
        }
        stand_in
    }
}

pub struct AbortCatchUpTask(StrongWrapper<AbortSignalRef>);

impl BoxedTask for AbortCatchUpTask {
    const TAG: TaskTag = task_tag::AbortCatchUp;

    fn release_unrun(self: Box<Self>) {}

    /// Script is called in the context of each listener.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl AbortCatchUpTask {
    fn post<'a>(heap: &JsHeap<'a>, thread: &Owner, signal: Object<'a>) {
        thread.post::<Self>(Box::new(Self(StrongWrapper::in_heap(signal, heap))));
    }

    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let outcome = JsScope::of(global, |cx| catch_up(cx, self.0.get(&cx.heap)));
        outcome.map_err(|_| Stopped.throw(global))
    }
}
