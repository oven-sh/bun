//! An `AbortSignal` that threads share.
//!
//! Whether it is aborted, and why, is *published* to all threads at once. What follows a signal
//! (listeners, a `fetch()`) is a thread's own, so a thread other than the owner attaches that to a
//! *stand-in*: a signal of its own, which a task aborts. Of the signal itself it only uses [`State`].

use core::cell::Cell;
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::collections::BTreeMap;

use bun_collections::ArrayHashMap;
use bun_event_loop::{BoxedTask, ContextId, TaskTag, task_tag};
use bun_threading::Guarded;

use super::{AbortSignal, AbortSignalRef, EventTarget, Object, Outcome, create_common_reason, js};
use crate::bindgen::{JsHeap, JsLocal, JsScope, StrongWrapper};
use crate::js_ref::JsCellRefExt as _;
use crate::js_threads::{Locker, Owner, runner::current_id, seats};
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
    /// In [`READERS`]. 0 if no other thread has read `aborted`.
    id_among_read: AtomicU32,
    stand_ins: Cell<Option<Box<StandIns>>>,
}

/// The threads that were told `aborted === false` by a signal that is not theirs. One that adds its first listener after the
/// abort could not know of it, so it gets the event. It is the last [`MOST_READERS`]: a check and the listener are in one task.
static READERS: Guarded<Readers> = Guarded::new(Readers {
    last_id: 0,
    times: BTreeMap::new(),
    latest: Vec::new(),
});
const MOST_READERS: u64 = 1 << 14;
static NUMBER_OF_READS: AtomicU64 = AtomicU64::new(0);

/// A signal and a thread.
type Reader = (u32, u64);

struct Readers {
    last_id: u32,
    times: BTreeMap<Reader, u64>,
    /// That of time `n` is at `n % MOST_READERS`.
    latest: Vec<Reader>,
}

impl Readers {
    fn add(&mut self, reader: Reader) -> u64 {
        if let Some(&time) = self.times.get(&reader)
            && is_recent(time)
        {
            return time;
        }
        let now = NUMBER_OF_READS.fetch_add(1, Ordering::Relaxed);
        if now < MOST_READERS {
            self.latest.push(reader);
        } else {
            let oldest = &mut self.latest[(now % MOST_READERS) as usize];
            let oldest = core::mem::replace(oldest, reader);
            if self.times.get(&oldest) == Some(&(now - MOST_READERS)) {
                self.times.remove(&oldest);
            }
        }
        self.times.insert(reader, now);
        now
    }
}

fn is_recent(time: u64) -> bool {
    NUMBER_OF_READS.load(Ordering::Relaxed) - time < MOST_READERS / 2
}

#[derive(Clone, Copy)]
struct Answer {
    reader: Reader,
    aborted: bool,
    time: u64,
}

/// What [`READERS`] has been told last, for a loop that polls a few signals. By the signal.
#[thread_local]
static LAST_ANSWERS: [Cell<Answer>; 4] = [const {
    Cell::new(Answer {
        reader: (0, 0),
        aborted: false,
        time: 0,
    })
}; 4];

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
        let thread = current_id(VirtualMachine::get());
        let mut id = self.id_among_read.load(Ordering::Relaxed);
        let last = LAST_ANSWERS[(id % 4) as usize].get();
        if id != 0 && last.reader == (id, thread) && last.aborted == aborted && is_recent(last.time)
        {
            return;
        }
        if (aborted && id == 0) || !object.belongs_to_another_thread() {
            return;
        }
        let mut readers = READERS.lock();
        id = self.id_among_read.load(Ordering::Relaxed);
        if id == 0 {
            id = readers.last_id.wrapping_add(1).max(1);
            readers.last_id = id;
            self.id_among_read.store(id, Ordering::Relaxed);
        }
        let reader = (id, thread);
        let time = if aborted {
            readers.times.remove(&reader);
            NUMBER_OF_READS.load(Ordering::Relaxed)
        } else {
            readers.add(reader)
        };
        drop(readers);
        LAST_ANSWERS[(id % 4) as usize].set(Answer {
            reader,
            aborted,
            time,
        });
    }

    /// Whether this thread has reason to expect the event of a signal that is aborted.
    fn has_missed_abort(&self) -> bool {
        let id = self.id_among_read.load(Ordering::Relaxed);
        let reader = (id, current_id(VirtualMachine::get()));
        id != 0 && READERS.lock().times.contains_key(&reader)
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
        let reason = reason.filter(|_| found.is_none() && !self.across_threads.has_missed_abort());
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
