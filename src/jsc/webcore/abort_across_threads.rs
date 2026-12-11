//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. What follows a signal
//! (listeners, a `fetch()`) is a thread's own, so a thread other than the owner attaches that to a
//! *stand-in*: a signal of its own, which a task aborts. Of the signal itself it only uses [`State`].

use core::cell::Cell;
use core::sync::atomic::{AtomicBool, Ordering};

use bun_core::js_threads::SeatId;
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope, StrongWrapper};
use crate::js_threads::Locker;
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
    threads_to_tell: Cell<Option<Box<Threads>>>,
}

#[derive(Default)]
struct Threads(Vec<(VmHandle, SeatId)>);

impl State {
    #[inline]
    pub(super) fn is_published(&self) -> bool {
        self.is_published.load(Ordering::Acquire)
    }

    #[inline]
    pub(super) fn has_stand_ins(&self) -> bool {
        self.has_stand_ins.load(Ordering::Relaxed)
    }
}

pub(super) fn published_reason<'a>(heap: &JsHeap<'a>, signal: Object<'a>) -> Option<JsLocal<'a>> {
    let is_published = signal.payload_guard().across_threads.is_published();
    is_published.then(|| js::reason(signal, heap).unwrap_or(JsLocal::UNDEFINED))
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
    let threads = state.threads_to_tell.take();
    drop(locker);
    for (thread, seat) in threads.into_iter().flat_map(|it| it.0) {
        AbortCatchUpTask::post(heap, &thread, Some(seat), signal);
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
        AbortCatchUpTask::post(&cx.heap, &signal.owning_thread(), None, signal);
    }
    catch_up(cx, signal, None)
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
        match js::reason_get_cached(value).filter(|it| !it.is_undefined()) {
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

/// Brings the signal, or this thread's stand-in for it, up to date with [`State`].
fn catch_up<'a>(cx: &mut JsScope<'a>, signal: Object<'a>, seat: Option<SeatId>) -> Outcome {
    // If its Thread has ended, the task is left to another event loop of the VM.
    let mut own = signal;
    (seat.unwrap_or_else(SeatId::current)).visit(|| own = of_this_thread(&cx.heap, signal.to_js()));
    let own = own.payload_guard().ref_();
    match published_reason(&cx.heap, signal) {
        Some(reason) => own.abort_with(cx, reason),
        None => {
            own.did_gain_observer();
            Ok(())
        }
    }
}

impl AbortSignalRef {
    pub(crate) fn create_stand_in<'a>(
        &self,
        original: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Object<'a> {
        let state = &self.across_threads;
        let locker = Locker::cell(original.to_js());
        if let Some(reason) = published_reason(heap, original) {
            drop(locker);
            return Self::abort(heap, reason);
        }
        let mut threads = state.threads_to_tell.take().unwrap_or_default();
        let this_thread = (VirtualMachine::get().handle(), SeatId::current());
        if threads.0.last() != Some(&this_thread) {
            threads.0.push(this_thread);
        }
        state.threads_to_tell.set(Some(threads));
        let had_stand_ins = state.has_stand_ins.swap(true, Ordering::Relaxed);
        drop(locker);
        // The owner keeps a signal alive that can abort by itself, once it knows that someone would notice.
        if !had_stand_ins {
            AbortCatchUpTask::post(heap, &original.owning_thread(), None, original);
        }
        let stand_in = AbortSignal::in_context(WeakDomContext::current(heap)).object_in(heap);
        EventTarget::stand_in_for(stand_in.base(), heap, original.base());
        stand_in
    }
}

pub struct AbortCatchUpTask(StrongWrapper<AbortSignalRef>, Option<SeatId>);

impl BoxedTask for AbortCatchUpTask {
    const TAG: TaskTag = task_tag::AbortCatchUp;

    fn release_unrun(self: Box<Self>) {}

    /// Script is called in the context of each listener.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl AbortCatchUpTask {
    fn post<'a>(heap: &JsHeap<'a>, thread: &VmHandle, seat: Option<SeatId>, signal: Object<'a>) {
        drop(thread.post::<Self>(Box::new(Self(StrongWrapper::in_heap(signal, heap), seat))));
    }

    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let outcome = JsScope::of(global, |cx| catch_up(cx, self.0.get(&cx.heap), self.1));
        outcome.map_err(|_| Stopped.throw(global))
    }
}
