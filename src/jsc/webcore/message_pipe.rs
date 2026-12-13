//! What two entangled ports share, on whichever threads they are.

use core::sync::atomic::{AtomicU8, Ordering};
use std::rc::{Rc, Weak};
use std::sync::Arc;

use bun_event_loop::ConcurrentTask::ConcurrentTask;
use bun_event_loop::{BoxedTask, ContextId, Posted, Task, TaskTag, task_tag};
use bun_threading::Guarded;

use super::envelope::{Envelope, Queue};
use super::message_port::MessagePort;
use crate::virtual_machine::VirtualMachine;
use crate::vm_handle::{VmBound, VmHandle};
use crate::{JSGlobalObject, JsResult};

#[derive(Default)]
struct State {
    inbox: Queue,
    owner: Option<Owner>,
}

/// Who is told that the other end has closed.
struct Owner {
    port: VmBound<Weak<MessagePort>>,
    delivery: Delivery,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Delivery {
    /// The owner is not told of messages.
    CloseOnly,
    /// The next message schedules a drain.
    Idle,
    DrainScheduled,
}

impl State {
    fn vm_of_owner(&self) -> Option<VmHandle> {
        self.owner.as_ref().map(|it| it.port.handle().clone())
    }

    fn owner_in(&self, vm: &VirtualMachine) -> Option<Rc<MessagePort>> {
        self.owner.as_ref()?.port.get(vm)?.upgrade()
    }

    fn schedule_drain(&mut self) -> Option<VmHandle> {
        let owner = (self.owner.as_mut()).filter(|it| it.delivery == Delivery::Idle)?;
        owner.delivery = Delivery::DrainScheduled;
        Some(owner.port.handle().clone())
    }

    fn is_drain_scheduled(&self) -> bool {
        (self.owner.as_ref()).is_some_and(|it| it.delivery == Delivery::DrainScheduled)
    }

    fn end_drain(&mut self) {
        if let Some(owner) = &mut self.owner
            && owner.delivery == Delivery::DrainScheduled
        {
            owner.delivery = Delivery::Idle;
        }
    }

    fn set_owner(&mut self, port: &Weak<MessagePort>) -> &mut Owner {
        self.owner.get_or_insert_with(|| Owner {
            port: VmBound::new(VirtualMachine::get(), Weak::clone(port)),
            delivery: Delivery::CloseOnly,
        })
    }

    /// `taken` goes back to where it was.
    fn release(&mut self, taken: Queue) {
        if let Some(owner) = self.owner.take() {
            drop(owner.port.into_inner(VirtualMachine::get()));
        }
        self.inbox.prepend(taken);
    }
}

#[repr(u8)]
#[derive(Clone, Copy)]
pub(super) enum Closed {
    /// The port was collected, which Node never does to one that is entangled.
    Collected = 1,
    ByRequest,
}

#[derive(Default)]
struct Side {
    state: Guarded<State>,
    /// A [`Closed`], or 0. It is written while `state` is locked.
    closed: AtomicU8,
}

impl Side {
    fn closed(&self) -> u8 {
        self.closed.load(Ordering::Acquire)
    }
}

/// One port at a time has it, or one [`TransferredPort`]. The threads of a worker also send on those of its output.
#[derive(Clone)]
pub(super) struct End {
    sides: Arc<[Side; 2]>,
    index: u8,
}

const _: fn() = || {
    fn assert_send<T: Send>() {}
    assert_send::<End>();
};

impl End {
    pub(super) fn pair() -> [Self; 2] {
        let sides = Arc::default();
        [0, 1].map(|index| Self {
            sides: Arc::clone(&sides),
            index,
        })
    }

    fn own(&self) -> &Side {
        &self.sides[usize::from(self.index & 1)]
    }

    fn other(&self) -> &Side {
        &self.sides[usize::from(!self.index & 1)]
    }

    fn other_end(&self) -> Self {
        Self {
            sides: Arc::clone(&self.sides),
            index: self.index ^ 1,
        }
    }

    pub(super) fn is_other_open(&self) -> bool {
        self.other().closed() == 0
    }

    pub(super) fn is_other_closed_by_request(&self) -> bool {
        self.other().closed() == Closed::ByRequest as u8
    }

    fn post(self, to: &VmHandle, news: News) {
        let task = Box::new(PipeTask {
            end: self,
            news,
            node: ConcurrentTask::default(),
        });
        if let Posted::Refused(task) = to.post_intrusive(task, |it| &mut it.node)
            && news == News::Messages
        {
            task.end.end_drain();
        }
    }

    /// To the other end.
    pub(super) fn send(&self, envelope: Envelope) {
        let mut other = self.other().state.lock();
        if !self.is_other_open() {
            drop(other);
            return;
        }
        other.inbox.push_back(envelope);
        let to_wake = other.schedule_drain();
        drop(other);
        if let Some(vm) = to_wake {
            self.other_end().post(&vm, News::Messages);
        }
    }

    /// From now on `port` is told of messages. `has_taken`: it has some that it has not dispatched.
    pub(super) fn attach(&self, port: &Weak<MessagePort>, has_taken: bool) {
        let mut state = self.own().state.lock();
        let owner = state.set_owner(port);
        if owner.delivery == Delivery::CloseOnly {
            owner.delivery = Delivery::Idle;
        }
        let has_messages = has_taken || !state.inbox.is_empty();
        let to_wake = has_messages.then(|| state.schedule_drain()).flatten();
        drop(state);
        if let Some(vm) = to_wake {
            self.clone().post(&vm, News::Messages);
        }
        self.tell_if_other_has_closed();
    }

    /// From now on `port` is told when the other end closes.
    pub(super) fn watch_other(&self, port: &Weak<MessagePort>) {
        let mut state = self.own().state.lock();
        if state.owner.is_none() {
            state.set_owner(port);
            drop(state);
            self.tell_if_other_has_closed();
        }
    }

    fn tell_if_other_has_closed(&self) {
        if self.is_other_open() {
            return;
        }
        let state = self.own().state.lock();
        let vm = state.vm_of_owner();
        let on_this_thread = VirtualMachine::get_or_null().and_then(|it| state.owner_in(it));
        drop(state);
        if let Some(port) = on_this_thread {
            port.release_object_unless_needed();
        }
        if let Some(vm) = vm {
            self.clone().post(&vm, News::OtherClosed);
        }
    }

    /// All that has arrived, into an empty queue.
    pub(super) fn take_all(&self, taken: &mut Queue) {
        core::mem::swap(taken, &mut self.own().state.lock().inbox);
    }

    /// As [`take_all`](Self::take_all). If nothing has arrived, the next message schedules a drain.
    pub(super) fn take_all_or_end_drain(&self, taken: &mut Queue) {
        let mut state = self.own().state.lock();
        core::mem::swap(taken, &mut state.inbox);
        if taken.is_empty() {
            state.end_drain();
        }
    }

    pub(super) fn end_drain(&self) {
        self.own().state.lock().end_drain();
    }

    pub(super) fn arrived(&self) -> usize {
        self.own().state.lock().inbox.len()
    }

    pub(super) fn has_something_to_drain(&self) -> bool {
        let state = self.own().state.lock();
        state.is_drain_scheduled() || !state.inbox.is_empty()
    }

    /// The messages wait for the next owner.
    pub(super) fn detach(&self, taken: Queue) -> TransferredPort {
        self.own().state.lock().release(taken);
        TransferredPort(Some(self.clone()))
    }

    /// The messages are dropped. The ports in them can have messages with ports, to any depth.
    pub(super) fn close(&self, how: Closed, taken: Queue) {
        let mut orphans = Vec::new();
        self.close_one(how, taken, &mut orphans);
        while let Some(end) = orphans.pop() {
            end.close_one(Closed::ByRequest, Queue::default(), &mut orphans);
        }
    }

    fn close_one(&self, how: Closed, taken: Queue, orphans: &mut Vec<End>) {
        let mut state = self.own().state.lock();
        state.release(taken);
        self.own().closed.store(how as u8, Ordering::Release);
        let dropped = core::mem::take(&mut state.inbox);
        drop(state);
        let ports = dropped.into_envelopes().flat_map(Envelope::into_ports);
        orphans.extend(ports.map(TransferredPort::into_end));
        self.other_end().tell_if_other_has_closed();
    }
}

/// A port between two owners. It is closed if it gets none.
pub(super) struct TransferredPort(Option<End>);

impl TransferredPort {
    pub(super) fn into_end(mut self) -> End {
        self.0.take().expect("only this and `drop` take it")
    }

    /// It has arrived where script cannot reach it.
    pub(super) fn abandon(self) {
        self.into_end().close(Closed::Collected, Queue::default());
    }

    pub(super) fn is_entangled_with(&self, end: &End) -> bool {
        (self.0.as_ref()).is_some_and(|it| Arc::ptr_eq(&it.sides, &end.sides))
    }
}

impl Drop for TransferredPort {
    fn drop(&mut self) {
        if let Some(end) = self.0.take() {
            end.close(Closed::ByRequest, Queue::default());
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum News {
    Messages,
    OtherClosed,
}

/// For the owner of an end, which can have changed meanwhile. One on another thread has got a task of its own.
pub struct PipeTask {
    end: End,
    news: News,
    node: ConcurrentTask,
}

impl BoxedTask for PipeTask {
    const TAG: TaskTag = task_tag::MessagePipe;
    fn release_unrun(self: Box<Self>) {}
    /// A listener is called in the context of the port.
    fn context(&self) -> ContextId {
        ContextId::NONE
    }
}

impl PipeTask {
    pub fn run(self: Box<Self>, global: &JSGlobalObject) -> JsResult<()> {
        let vm = global.bun_vm();
        let port = self.end.own().state.lock().owner_in(vm);
        let Some(port) = port else {
            return Ok(());
        };
        let result = match self.news {
            News::OtherClosed => port.other_closed(),
            News::Messages => port.drain(|| {
                (vm.event_loop()).enqueue_task_after_yield(Task::from_boxed(self));
            }),
        };
        result.map_err(|stopped| stopped.throw(global))
    }
}
