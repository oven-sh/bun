//! All that passes between a worker and the thread that made it.

use core::cell::{Cell, RefCell};
use core::num::NonZeroU64;
use core::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use bun_core::{SharedString, String as BunString};
use bun_event_loop::ConcurrentTask::ConcurrentTask;
use bun_event_loop::{BoxedTask, ContextId, Posted, Task, TaskTag, task_tag};
use bun_threading::Guarded;

use super::envelope::{Envelope, Queue};
use super::error_event::ErrorEvent;
use super::event_target::{EventTarget, Target};
use super::global_scope::GlobalScope;
use super::message_port::MESSAGES_PER_TURN;
use super::structured_clone::{Message, Purpose};
use crate::bindgen::{JsHeap, JsLocal, JsScope};
use crate::generated_bindgen::event::EventName;
use crate::virtual_machine::VirtualMachine;
use crate::vm_handle::VmHandle;
use crate::web_worker::WorkerKind;
use crate::{
    BuiltinName, JSGlobalObject, JSObject, JSString, JsResult, Stopped, WeakDomContext,
    bun_cpu_profiler, bun_heap_profiler,
};

type Completion = Result<(), Stopped>;

#[derive(Default)]
pub(super) struct Inbox {
    queue: Queue,
    is_drain_scheduled: bool,
}

impl Inbox {
    /// False if it already is.
    fn schedule_drain(&mut self) -> bool {
        !core::mem::replace(&mut self.is_drain_scheduled, true)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Budget {
    OneTurn,
    /// The sender has ended.
    Unlimited,
}

/// With a microtask checkpoint after each message. Returns whether to go on in the next turn.
pub(super) fn drain<'a>(
    cx: &mut JsScope<'a>,
    context: &WeakDomContext,
    inbox: &Guarded<Inbox>,
    taken: &RefCell<Queue>,
    budget: Budget,
    stores: Option<JsLocal<'a>>,
    target: &dyn Fn(&JsHeap<'a>) -> Option<Target<'a>>,
) -> Result<bool, Stopped> {
    let mut left = MESSAGES_PER_TURN;
    loop {
        let mut queue = taken.borrow_mut();
        if queue.is_empty() {
            let mut inbox = inbox.lock();
            core::mem::swap(&mut *queue, &mut inbox.queue);
            inbox.is_drain_scheduled &= !queue.is_empty();
        }
        if left == 0 && !queue.is_empty() {
            return Ok(true);
        }
        let Some(envelope) = queue.pop_front() else {
            return Ok(false);
        };
        drop(queue);
        left -= usize::from(budget == Budget::OneTurn);
        if context.is_js_execution_forbidden() {
            return Ok(false);
        }
        let Some(target) = target(&cx.heap) else {
            envelope.discard();
            continue;
        };
        let event = envelope.into_event(cx, context)?;
        cx.with_async_context(stores, |cx| EventTarget::fire(target, cx, event))?;
        // Only that realm has a queue for `process.nextTick()`.
        JsScope::of(VirtualMachine::get().global(), |cx| cx.drain_microtasks())?;
    }
}

#[derive(Clone, Copy)]
pub(super) enum Question {
    HeapSnapshot,
    HeapStatistics,
    StartCpuProfile {
        interval_microseconds: u32,
        sample_limit: u32,
    },
    StopCpuProfile(Option<NonZeroU64>),
    CpuUsage,
}

pub(super) enum Answer {
    CpuProfile(Option<WorkerCpuProfile>),
    Text(BunString),
    HeapStatistics {
        size: usize,
        capacity: usize,
        extra: usize,
    },
    CpuUsage([u64; 2]),
}

/// In Node, a dropped handle samples until the worker exits: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/worker.js#L142
pub struct WorkerCpuProfile {
    worker: VmHandle,
    dropped: Arc<DroppedCpuProfiles>,
    /// `None` once the worker has been asked to stop it.
    pub(super) id: Cell<Option<NonZeroU64>>,
}

/// A task would be work, after which the worker emits `beforeExit` again.
#[derive(Default)]
struct DroppedCpuProfiles {
    ids: Guarded<Vec<NonZeroU64>>,
    /// Saves every turn of the worker's loop the lock.
    has_ids: AtomicBool,
}

impl DroppedCpuProfiles {
    fn push(&self, id: NonZeroU64) {
        let mut ids = self.ids.lock();
        ids.push(id);
        self.has_ids.store(true, Ordering::SeqCst);
    }

    fn take(&self) -> Vec<NonZeroU64> {
        if !self.has_ids.load(Ordering::SeqCst) {
            return Vec::new();
        }
        let mut ids = self.ids.lock();
        self.has_ids.store(false, Ordering::SeqCst);
        core::mem::take(&mut *ids)
    }
}

impl Drop for WorkerCpuProfile {
    fn drop(&mut self) {
        if let Some(id) = self.id.get() {
            self.dropped.push(id);
            self.worker.wake();
        }
    }
}

const EMPTY_CPU_PROFILE: &str =
    r#"{"nodes":[],"startTime":0,"endTime":0,"samples":[],"timeDeltas":[]}"#;

impl Question {
    fn answer(self, mailbox: &Mailbox, worker: &VirtualMachine) -> Answer {
        let vm = worker.jsc_vm();
        match self {
            Self::HeapSnapshot => Answer::Text(bun_heap_profiler::generate_heap_snapshot_v8(vm)),
            Self::HeapStatistics => Answer::HeapStatistics {
                size: vm.heap_size(),
                capacity: vm.heap_capacity(),
                extra: vm.extra_memory_size(),
            },
            Self::StartCpuProfile {
                interval_microseconds,
                sample_limit,
            } => {
                mailbox.discard_dropped_cpu_profiles(vm);
                let id = bun_cpu_profiler::start_profile_of_worker(
                    vm,
                    interval_microseconds,
                    sample_limit,
                );
                Answer::CpuProfile(id.map(|id| WorkerCpuProfile {
                    worker: worker.handle(),
                    dropped: Arc::clone(&mailbox.dropped_cpu_profiles),
                    id: Cell::new(Some(id)),
                }))
            }
            Self::StopCpuProfile(id) => Answer::Text(match id {
                Some(id) => bun_cpu_profiler::stop_profile_of_worker(vm, id),
                None => BunString::static_(EMPTY_CPU_PROFILE),
            }),
            Self::CpuUsage => Answer::CpuUsage(bun_sys::thread_cpu_usage().unwrap_or_default()),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Request {
    pub(super) id: u64,
    pub(super) question: Question,
}

pub(crate) enum ErrorReport {
    /// What the worker did not catch.
    Uncaught {
        message: BunString,
        value: Option<Box<ThrownValue>>,
    },
    /// The heap of the worker is full, so the parent makes the error.
    OutOfMemory,
    /// The thread was to start after the constructor had returned.
    FailedToStart,
    /// The thread has no event loop. It holds the name of the errno.
    InitFailed(&'static str),
}

impl ErrorReport {
    /// Dispatches `error` at the global scope. The report is for the `Worker`.
    pub(crate) fn uncaught<'a>(
        cx: &mut JsScope<'a>,
        kind: WorkerKind,
        mut message: BunString,
        error: JsLocal<'a>,
    ) -> (Self, Completion) {
        message.make_thread_shareable();
        let dispatched = dispatch_error_at_global_scope(cx, &message, error);
        let (value, cloned) = match kind {
            WorkerKind::Node => ThrownValue::new(cx, error),
            _ => (None, Ok(())),
        };
        (Self::Uncaught { message, value }, dispatched.and(cloned))
    }
}

pub(crate) struct ThrownValue {
    pub(super) clone: Message,
    /// Node keeps it, and a clone does not.
    pub(super) code: Option<SharedString>,
}

impl ThrownValue {
    fn new<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> (Option<Box<Self>>, Completion) {
        let mut clone = Message::empty();
        if let Err(failure) = clone.write(cx, value, Purpose::COPY, None) {
            return (None, failure.catch(cx));
        }
        let (code, completion) = match Self::code_of(cx, value) {
            Ok(code) => (code, Ok(())),
            Err(error) => (None, cx.catch(error)),
        };
        (Some(Box::new(Self { clone, code })), completion)
    }

    fn code_of<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<Option<SharedString>> {
        let Some(object) = value.downcast::<JSObject>() else {
            return Ok(None);
        };
        let code = object.get_if_exists(cx, BuiltinName::code)?;
        match code.and_then(JsLocal::as_string) {
            Some(code) => Ok(cx.heap.try_share_string(&*code.resolve(&cx.heap)?)),
            None => Ok(None),
        }
    }
}

pub(crate) struct Mailbox {
    worker_id: u32,
    parent: VmHandle,
    /// Set once the entry point has been evaluated, while `held_requests` is locked.
    worker: OnceLock<VmHandle>,
    to_worker: Guarded<Inbox>,
    held_requests: Guarded<Vec<Request>>,
    dropped_cpu_profiles: Arc<DroppedCpuProfiles>,
    pub(super) to_parent: Guarded<Inbox>,
    /// `[workerData, environmentData]`
    data: Guarded<Option<Envelope>>,
}

impl Mailbox {
    pub(super) fn new(worker_id: u32, parent: &VirtualMachine, data: Envelope) -> Self {
        Self {
            worker_id,
            parent: parent.handle(),
            worker: OnceLock::new(),
            to_worker: Guarded::default(),
            held_requests: Guarded::default(),
            dropped_cpu_profiles: Arc::default(),
            to_parent: Guarded::default(),
            data: Guarded::new(Some(data)),
        }
    }

    // ── for the parent ──

    pub(super) fn send_to_worker(&self, envelope: Envelope) {
        let mut inbox = self.to_worker.lock();
        inbox.queue.push_back(envelope);
        let to_wake = self.worker.get().filter(|_| inbox.schedule_drain());
        drop(inbox);
        if let Some(worker) = to_wake {
            ToWorker::Messages(Queue::default()).post(worker);
        }
    }

    /// False if there will be no answer.
    pub(super) fn ask(&self, request: Request) -> bool {
        let mut held = self.held_requests.lock();
        let Some(worker) = self.worker.get() else {
            held.push(request);
            return true;
        };
        drop(held);
        ToWorker::Request(request).post(worker)
    }

    pub(super) fn has_delivered(&self, profile: &WorkerCpuProfile) -> bool {
        Arc::ptr_eq(&self.dropped_cpu_profiles, &profile.dropped)
    }

    // ── for the worker ──

    fn post_to_parent(&self, news: ToParent) {
        let task = Box::new(ToParentTask {
            worker_id: self.worker_id,
            news,
            node: ConcurrentTask::default(),
        });
        drop(self.parent.post_intrusive(task, |it| &mut it.node));
    }

    pub(super) fn take_data(&self) -> Option<Envelope> {
        self.data.lock().take()
    }

    pub(super) fn send_to_parent(&self, envelope: Envelope) {
        let mut inbox = self.to_parent.lock();
        inbox.queue.push_back(envelope);
        let must_wake = inbox.schedule_drain();
        drop(inbox);
        if must_wake {
            self.post_to_parent(ToParent::Messages);
        }
    }

    pub(crate) fn thread_started(&self) {
        self.post_to_parent(ToParent::Online);
    }

    /// What has been held back is delivered now to a listener, or else left to one that is added in this turn.
    pub(crate) fn global_scope_started(&self, vm: &VirtualMachine) -> Completion {
        JsScope::of(vm.global(), |cx| {
            let settled = GlobalScope::entry_settled(cx);
            let mut held = self.held_requests.lock();
            let _ = self.worker.set(vm.handle());
            let backlog = ToWorker::Backlog(core::mem::take(&mut held));
            drop(held);
            settled?;
            let target = GlobalScope::existing_target(&cx.heap);
            let name = EventName::Message;
            if target.is_some_and(|it| it.payload_guard().has_listeners(&cx.heap, name)) {
                return backlog.deliver(self, cx, vm);
            }
            (vm.event_loop()).enqueue_task(Task::from_boxed(backlog.into_task()));
            Ok(())
        })
    }

    fn answer(&self, vm: &VirtualMachine, request: Request) {
        let mut answer = request.question.answer(self, vm);
        if let Answer::Text(text) = &mut answer {
            text.make_thread_shareable();
        }
        self.post_to_parent(ToParent::Answer(request.id, answer));
    }

    pub(crate) fn discard_dropped_cpu_profiles(&self, vm: &crate::VM) {
        for id in self.dropped_cpu_profiles.take() {
            bun_cpu_profiler::discard_profile_of_worker(vm, id);
        }
    }

    pub(crate) fn report(&self, error: ErrorReport) {
        self.post_to_parent(ToParent::Error(error));
    }

    /// Only the thread itself is left, if there was one.
    pub(crate) fn global_scope_destroyed(&self, exit_code: i32, stopped_by_parent: bool) {
        self.post_to_parent(ToParent::Destroyed {
            exit_code,
            stopped_by_parent,
        });
    }
}

fn dispatch_error_at_global_scope<'a>(
    cx: &mut JsScope<'a>,
    message: &BunString,
    error: JsLocal<'a>,
) -> Completion {
    let Some(target) = GlobalScope::existing_target(&cx.heap) else {
        return Ok(());
    };
    let message = string_or_empty(cx, message.clone())?;
    let event = ErrorEvent::create(&cx.heap, message, error);
    EventTarget::fire(target, cx, event)
}

pub(super) fn string_or_empty<'a>(
    cx: &mut JsScope<'a>,
    string: BunString,
) -> Result<JsLocal<'a, JSString>, Stopped> {
    cx.heap.create_string(string).or_else(|error| {
        let error = error.into_js_error(cx.global());
        cx.catch(error).map(|()| cx.heap.empty_string())
    })
}

pub(super) enum ToParent {
    Online,
    Messages,
    Error(ErrorReport),
    Answer(u64, Answer),
    Destroyed {
        exit_code: i32,
        stopped_by_parent: bool,
    },
}

pub struct ToParentTask {
    pub(super) worker_id: u32,
    pub(super) news: ToParent,
    node: ConcurrentTask,
}

impl BoxedTask for ToParentTask {
    const TAG: TaskTag = task_tag::WorkerToParent;
    fn release_unrun(self: Box<Self>) {}
    /// A listener is called in the context of the `Worker`.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

enum ToWorker {
    /// With those that the last turn has left.
    Messages(Queue),
    Request(Request),
    /// What the parent has sent while the entry point was loading.
    Backlog(Vec<Request>),
}

const _: fn() = || {
    fn assert_send<T: Send>() {}
    assert_send::<ToParent>();
    assert_send::<ToWorker>();
};

impl ToWorker {
    fn into_task(self) -> Box<ToWorkerTask> {
        let (news, node) = (self, ConcurrentTask::default());
        Box::new(ToWorkerTask { news, node })
    }

    fn post(self, worker: &VmHandle) -> bool {
        let posted = worker.post_intrusive(self.into_task(), |it| &mut it.node);
        matches!(posted, Posted::Queued)
    }

    fn deliver(self, mailbox: &Mailbox, cx: &mut JsScope<'_>, vm: &VirtualMachine) -> Completion {
        let taken = match self {
            Self::Messages(taken) => taken,
            Self::Request(request) => {
                mailbox.answer(vm, request);
                return Ok(());
            }
            Self::Backlog(requests) => {
                requests.into_iter().for_each(|it| mailbox.answer(vm, it));
                if !mailbox.to_worker.lock().schedule_drain() {
                    return Ok(());
                }
                Queue::default()
            }
        };
        let (context, taken) = (WeakDomContext::of_realm(&cx.heap), RefCell::new(taken));
        let (inbox, budget) = (&mailbox.to_worker, Budget::OneTurn);
        let target = &GlobalScope::existing_target;
        let has_more = drain(cx, &context, inbox, &taken, budget, None, target)?;
        if has_more {
            let task = Self::Messages(taken.into_inner()).into_task();
            (vm.event_loop()).enqueue_task_after_yield(Task::from_boxed(task));
        }
        Ok(())
    }
}

pub struct ToWorkerTask {
    news: ToWorker,
    node: ConcurrentTask,
}

impl BoxedTask for ToWorkerTask {
    const TAG: TaskTag = task_tag::ParentToWorker;
    fn release_unrun(self: Box<Self>) {}
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl ToWorkerTask {
    pub fn run(self: Box<Self>, global: &JSGlobalObject) -> JsResult<()> {
        let vm = global.bun_vm();
        let worker = vm.worker_ref().expect("only a worker gets it");
        let result = JsScope::of(global, |cx| self.news.deliver(&worker.mailbox, cx, vm));
        result.map_err(|stopped| stopped.throw(global))
    }
}
