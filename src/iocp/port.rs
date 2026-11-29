use core::any::Any;
use core::cell::{Cell, RefCell};
use core::cmp::Reverse;
use core::ffi::c_void;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::collections::{BinaryHeap, VecDeque};
use std::os::windows::io::OwnedHandle;
use std::rc::{Rc, Weak};
use std::sync::Arc;

use bun_core::{Timespec, TimespecMockMode};
use bun_ptr::CellExt as _;
use bun_threading::{Condition, Guarded};
use bun_windows_sys::Win32Error;

use crate::afd::{Readiness, Sockets};
use crate::request::Requests;
use crate::slab::{Slab, Token};
use crate::sys::{self, Packet, Timeout};
use crate::timer::Timer;

/// Completion keys.
pub(crate) mod key {
    pub(crate) const SOCKET: usize = 1;
    pub(crate) const REQUEST: usize = 2;
    pub(crate) const TIMER: usize = 3;
    pub(crate) const WAKE: usize = 4;
    pub(crate) const COMPLETER_RESULTS: usize = 5;
    pub(crate) const POLL_RETRY: usize = 6;
    /// A request on a file that is bound to the port.
    pub(crate) const FILE: usize = 7;
    /// A completed read whose callback is deferred.
    pub(crate) const DEFERRED_READ: usize = 8;
}

const BATCH_SIZE: usize = 128;

/// The part of a [`Port`] that other threads use.
pub(crate) struct Shared {
    pub(crate) handle: OwnedHandle,
    is_wake_pending: AtomicBool,
    is_parked: AtomicBool,
    completer_results: Guarded<Vec<(Token, Box<dyn Any + Send>)>>,
    pending_write_count: Guarded<usize>,
    writes_drained: Condition,
    pending_close_count: AtomicUsize,
}

impl Shared {
    pub(crate) fn push_result(&self, token: Token, result: Box<dyn Any + Send>) {
        let was_empty = {
            let mut results = self.completer_results.lock();
            results.push((token, result));
            results.len() == 1
        };
        if was_empty {
            sys::post_packet(&self.handle, key::COMPLETER_RESULTS, 0);
        }
    }

    pub(crate) fn is_parked(&self) -> bool {
        self.is_parked.load(Ordering::SeqCst)
    }
}

/// Makes a [`Port`] report [`Event::Wake`], from any thread.
pub struct Waker(Arc<Shared>);

impl Waker {
    pub fn wake(&self) {
        if !self.0.is_wake_pending.swap(true, Ordering::SeqCst) {
            sys::post_packet(&self.0.handle, key::WAKE, 0);
        }
    }
}

/// Counts a write on another thread as pending until it is dropped.
pub struct PendingWrite(Arc<Shared>);

impl Drop for PendingWrite {
    fn drop(&mut self) {
        let mut count = self.0.pending_write_count.lock();
        *count -= 1;
        if *count == 0 {
            self.0.writes_drained.notify_one();
        }
    }
}

/// Counts a file that another thread closes as open until it is dropped.
pub struct PendingClose(Waker);

impl Drop for PendingClose {
    fn drop(&mut self) {
        let count = &self.0.0.pending_close_count;
        if count.fetch_sub(1, Ordering::SeqCst) == 1 {
            self.0.wake();
        }
    }
}

/// The result of [`Port::wait_for_pending_writes`].
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum WriteProgress {
    Drained,
    /// Some writes finished before the timeout.
    Partial,
    Stalled,
}

/// What [`Port::dispatch`] passes to its caller.
pub enum Event {
    Wake,
    /// For a [`ReadinessHandler::UserData`](crate::ReadinessHandler::UserData).
    Socket(NonNull<c_void>, Readiness),
}

/// An iteration of the loop is [`prepare`](Port::prepare), [`wait`](Port::wait) and [`dispatch`](Port::dispatch).
pub struct Port {
    pub(crate) shared: Arc<Shared>,
    pub(crate) sockets: Sockets,
    pub(crate) requests: Requests,
    timer: Timer,
    /// `batch[batch_pos..batch_len]` is dequeued and not dispatched yet.
    batch: [Cell<Packet>; BATCH_SIZE],
    batch_pos: Cell<usize>,
    batch_len: Cell<usize>,
    /// The last dequeue removed `BATCH_SIZE` packets, so the port may have more.
    is_batch_full: Cell<bool>,
    has_posted: Cell<bool>,
    /// Packets that are dispatched without another dequeue.
    deferred: RefCell<VecDeque<Packet>>,
    /// Appended to `deferred` at the start of `dispatch`.
    next_iteration: RefCell<VecDeque<Packet>>,
    /// `key::DEFERRED_READ` packets in both queues.
    deferred_read_count: Cell<usize>,
    /// Hangups that wait for those reads, each with the `deferred_round` in which it was queued.
    pending_hangups: RefCell<VecDeque<(Packet, u64)>>,
    deferred_round: Cell<u64>,
    /// `(due_ns, key, context)` of packets to defer.
    delayed: RefCell<BinaryHeap<Reverse<(u64, usize, usize)>>>,
    loop_ref_count: Cell<usize>,
    exit_handlers: RefCell<Slab<Cell<Option<Weak<dyn ExitHandler>>>>>,
    is_shutdown: Cell<bool>,
    is_thread_exiting: Cell<bool>,
}

pub(crate) fn now_ns() -> u64 {
    Timespec::now(TimespecMockMode::ForceRealTime).ns()
}

impl Port {
    pub fn new() -> Result<Rc<Port>, Win32Error> {
        Ok(Rc::new(Port {
            shared: Arc::new(Shared {
                handle: sys::create_port(u32::MAX)?,
                is_wake_pending: AtomicBool::new(false),
                is_parked: AtomicBool::new(false),
                completer_results: Guarded::default(),
                pending_write_count: Guarded::default(),
                pending_close_count: AtomicUsize::new(0),
                writes_drained: Condition::new(),
            }),
            sockets: Sockets::new(),
            requests: Requests::new(),
            timer: Timer::default(),
            batch: [const { Cell::new(Packet::EMPTY) }; BATCH_SIZE],
            batch_pos: Cell::new(0),
            batch_len: Cell::new(0),
            is_batch_full: Cell::new(false),
            has_posted: Cell::new(false),
            deferred: RefCell::default(),
            next_iteration: RefCell::default(),
            deferred_read_count: Cell::new(0),
            pending_hangups: RefCell::default(),
            deferred_round: Cell::new(0),
            delayed: RefCell::default(),
            loop_ref_count: Cell::new(0),
            exit_handlers: RefCell::new(Slab::new()),
            is_shutdown: Cell::new(false),
            is_thread_exiting: Cell::new(false),
        }))
    }

    pub fn waker(&self) -> Waker {
        Waker(Arc::clone(&self.shared))
    }

    pub fn add_pending_write(&self) -> PendingWrite {
        *self.shared.pending_write_count.lock() += 1;
        PendingWrite(Arc::clone(&self.shared))
    }

    pub fn add_pending_close(&self) -> PendingClose {
        let count = &self.shared.pending_close_count;
        count.fetch_add(1, Ordering::SeqCst);
        PendingClose(self.waker())
    }

    fn exit_handlers(&self) -> Vec<Rc<dyn ExitHandler>> {
        let handlers = self.exit_handlers.borrow();
        let upgrade = |handler: &Option<Weak<_>>| handler.as_ref()?.upgrade();
        (handlers.iter())
            .filter_map(|(_, slot)| slot.with_taken(|handler| upgrade(handler)))
            .collect()
    }

    /// For a loop that will not run again.
    pub fn finish_writes(&self) {
        for handler in self.exit_handlers() {
            handler.finish_write();
        }
    }

    /// Calls each handler once, including those that are registered meanwhile.
    pub fn stop_exit_handlers(&self) {
        loop {
            let handlers = self.exit_handlers();
            if handlers.is_empty() {
                return;
            }
            for (_, slot) in self.exit_handlers.borrow().iter() {
                slot.take();
            }
            handlers.into_iter().rev().for_each(ExitHandler::stop);
        }
    }

    /// For a thread that is about to exit.
    pub fn wait_for_pending_writes(&self) -> WriteProgress {
        const TIMEOUT_NS: u64 = 500_000_000;
        let deadline_ns = now_ns() + TIMEOUT_NS;
        let initial_count =
            *self.shared.pending_write_count.lock() + self.requests.thread_bound_write_count();
        while self.requests.thread_bound_write_count() > 0 && now_ns() < deadline_ns {
            let remaining_ns = deadline_ns.saturating_sub(now_ns());
            self.prefetch_packets(Timeout::Relative(remaining_ns.div_ceil(100) as i64));
        }
        let mut count = self.shared.pending_write_count.lock();
        while *count > 0 && now_ns() < deadline_ns {
            let remaining_ns = deadline_ns.saturating_sub(now_ns());
            let _ = self
                .shared
                .writes_drained
                .timed_wait_guarded(&mut count, remaining_ns);
        }
        match *count + self.requests.thread_bound_write_count() {
            0 => WriteProgress::Drained,
            final_count if final_count < initial_count => WriteProgress::Partial,
            _ => WriteProgress::Stalled,
        }
    }

    pub fn set_thread_exiting(&self) {
        self.is_thread_exiting.set(true);
    }

    pub fn is_thread_exiting(&self) -> bool {
        self.is_thread_exiting.get()
    }

    /// Whether any [`LoopRef`] is set.
    pub fn has_loop_refs(&self) -> bool {
        self.loop_ref_count.get() > 0
    }

    /// Whether a dropped request is still in flight. The kernel keeps its file open until the packet is dequeued.
    pub(crate) fn has_abandoned_requests(&self) -> bool {
        self.requests.has_abandoned()
    }

    /// Whether a file that was dropped is still open.
    pub fn has_closing_files(&self) -> bool {
        self.has_abandoned_requests() || self.shared.pending_close_count.load(Ordering::SeqCst) > 0
    }

    /// Does not count [`ReadinessHandler::UserData`](crate::ReadinessHandler::UserData).
    pub fn callback_count(&self) -> usize {
        self.requests.callback_count() + self.sockets.callback_count()
    }

    pub(crate) fn is_shutdown(&self) -> bool {
        self.is_shutdown.get()
    }

    pub(crate) fn defer(&self, packet: Packet) {
        self.enqueue(&self.deferred, packet);
    }

    pub(crate) fn defer_to_next_iteration(&self, packet: Packet) {
        if packet.key == key::DEFERRED_READ && !self.pending_hangups.borrow().is_empty() {
            self.defer(packet);
        } else {
            self.enqueue(&self.next_iteration, packet);
        }
    }

    pub(crate) fn has_deferred_batch(&self) -> bool {
        self.deferred.borrow().len() >= BATCH_SIZE
    }

    /// Whether a socket event can be dispatched ahead of the packets on the port.
    pub(crate) fn can_skip_queue(&self) -> bool {
        !self.is_batch_full.get() && self.next_iteration.borrow().len() < BATCH_SIZE
    }

    fn enqueue(&self, queue: &RefCell<VecDeque<Packet>>, packet: Packet) {
        self.deferred_read_count
            .update(|count| count + usize::from(packet.key == key::DEFERRED_READ));
        queue.borrow_mut().push_back(packet);
    }

    /// Orders `packet` after those that are already queued on the port.
    pub(crate) fn post(&self, packet: Packet) {
        sys::post_packet(&self.shared.handle, packet.key, packet.context);
        self.has_posted.set(true);
    }

    /// Only finds the packet that was deferred last. Removing it saves the loop an iteration.
    pub(crate) fn pop_deferred_read(&self, token: Token) -> Option<Packet> {
        let packet = self.deferred.borrow_mut().pop_back_if(|packet| {
            packet.key == key::DEFERRED_READ && packet.context == token.to_raw()
        });
        self.deferred_read_count
            .update(|count| count - usize::from(packet.is_some()));
        packet
    }

    pub(crate) fn delay(&self, key: usize, token: Token, delay_ns: u64) {
        let entry = (now_ns() + delay_ns, key, token.to_raw());
        self.delayed.borrow_mut().push(Reverse(entry));
    }

    fn defer_due_packets(&self) {
        let mut delayed = self.delayed.borrow_mut();
        if delayed.is_empty() {
            return;
        }
        let now = now_ns();
        while let Some(&Reverse((due_ns, key, context))) = delayed.peek()
            && due_ns <= now
        {
            delayed.pop();
            self.defer(Packet::new(key, context));
        }
    }

    fn undispatched_count(&self) -> usize {
        let deferred_count = self.deferred.borrow().len() + self.next_iteration.borrow().len();
        self.batch_len.get() - self.batch_pos.get()
            + deferred_count
            + self.pending_hangups.borrow().len()
    }

    fn has_work(&self) -> bool {
        self.undispatched_count() > 0 || self.has_posted.get() || self.sockets.has_queued_updates()
    }

    /// Returns `true` if `wait` is known not to block.
    pub fn prepare(&self) -> bool {
        self.sockets.submit_updates(self);
        self.has_work()
    }

    /// Returns an upper bound on the number of events. Neither allocates nor frees.
    /// `start_ns` is the clock reading that the timeout was computed from.
    pub fn wait(&self, timeout_ns: Option<u64>, start_ns: Option<u64>) -> usize {
        // A callback is running the loop. The kernel does not deliver these packets again.
        if self.batch_pos.get() < self.batch_len.get() {
            return self.undispatched_count();
        }
        if timeout_ns == Some(0) || self.has_work() {
            self.fill_batch(Timeout::Zero);
        } else {
            self.shared.is_parked.store(true, Ordering::SeqCst);
            self.park(timeout_ns, start_ns);
            self.shared.is_parked.store(false, Ordering::SeqCst);
        }
        self.undispatched_count()
    }

    fn park(&self, timeout_ns: Option<u64>, start_ns: Option<u64>) {
        let mut now = now_ns();
        let next_due_ns = self
            .delayed
            .borrow()
            .peek()
            .map(|&Reverse((due_ns, ..))| due_ns);
        let deadline_ns = timeout_ns
            .map_or(u64::MAX, |timeout_ns| {
                start_ns.unwrap_or(now).saturating_add(timeout_ns)
            })
            .min(next_due_ns.unwrap_or(u64::MAX));
        loop {
            let timeout = if deadline_ns == u64::MAX {
                Timeout::Infinite
            } else {
                let remaining_ns = deadline_ns.saturating_sub(now);
                self.timer
                    .prepare_timeout(&self.shared.handle, now, remaining_ns)
            };
            if self.fill_batch(timeout) {
                return;
            }
            now = now_ns();
            if now >= deadline_ns {
                return;
            }
        }
    }

    /// Returns `false` if there is nothing to dispatch.
    fn fill_batch(&self, timeout: Timeout) -> bool {
        let removed_count = sys::dequeue_packets(&self.shared.handle, &self.batch, timeout);
        self.is_batch_full.set(removed_count == BATCH_SIZE);
        self.has_posted.set(false);
        let mut len = 0;
        for cell in &self.batch[..removed_count] {
            if let Some(packet) = self.preprocess_packet(cell.get()) {
                self.batch[len].set(packet);
                len += 1;
            }
        }
        self.batch_pos.set(0);
        self.batch_len.set(len);
        len > 0
    }

    /// Returns `None` if the dequeued packet needs no dispatch.
    fn preprocess_packet(&self, packet: Packet) -> Option<Packet> {
        match packet.key {
            key::TIMER => {
                self.timer.on_expire();
                None
            }
            key::SOCKET => self.sockets.accept_packet(packet.context).then_some(packet),
            _ => Some(packet),
        }
    }

    /// Dequeues packets, which makes the kernel write the results of their requests, and defers the dispatch. Returns `false` on timeout.
    pub(crate) fn prefetch_packets(&self, timeout: Timeout) -> bool {
        let packets = [const { Cell::new(Packet::EMPTY) }; BATCH_SIZE];
        let removed_count = sys::dequeue_packets(&self.shared.handle, &packets, timeout);
        for packet in packets[..removed_count].iter().map(Cell::get) {
            if let Some(packet) = self.preprocess_packet(packet) {
                self.defer(packet);
            }
        }
        removed_count > 0
    }

    pub fn dispatch(&self, on_event: impl Fn(Event)) {
        /// As in libuv, which also reads a pipe until it is empty.
        const MAX_ROUNDS: usize = 8;
        const MAX_READ_ROUNDS: usize = 1024;

        self.deferred
            .borrow_mut()
            .append(&mut self.next_iteration.borrow_mut());
        self.defer_due_packets();
        self.dispatch_deferred(&on_event);
        self.dispatch_batch(&on_event);
        self.prepare();
        for round in 0..MAX_READ_ROUNDS {
            if (round >= MAX_ROUNDS && !self.has_deferred_read())
                || !self.dispatch_deferred(&on_event)
            {
                break;
            }
        }
    }

    fn has_deferred_read(&self) -> bool {
        let deferred = self.deferred.borrow();
        deferred.iter().any(|it| it.key == key::DEFERRED_READ)
    }

    fn dispatch_batch(&self, on_event: &impl Fn(Event)) {
        while self.batch_pos.get() < self.batch_len.get() {
            let packet = self.batch[self.batch_pos.get()].get();
            self.batch_pos.update(|pos| pos + 1);
            self.dispatch_packet(packet, on_event);
        }
    }

    /// Covers only packets that were deferred before the call. Returns `false` if there were none.
    fn dispatch_deferred(&self, on_event: &impl Fn(Event)) -> bool {
        let count = self.deferred.borrow().len();
        for _ in 0..count {
            let Some(packet) = self.deferred.borrow_mut().pop_front() else {
                break;
            };
            self.dispatch_packet(packet, on_event);
        }
        self.deferred_round
            .update(|round| round + u64::from(count > 0));
        while let Some(packet) = self.take_due_hangup() {
            self.requests.complete(self, packet);
        }
        count > 0
    }

    fn should_queue_hangup(&self, packet: Packet) -> bool {
        (self.deferred_read_count.get() > 0 || !self.pending_hangups.borrow().is_empty())
            && self.requests.is_hangup(packet)
    }

    fn queue_hangup(&self, packet: Packet) {
        if self.pending_hangups.borrow().is_empty() {
            let mut deferred = self.deferred.borrow_mut();
            self.next_iteration.borrow_mut().retain(|&queued| {
                let is_read = queued.key == key::DEFERRED_READ;
                if is_read {
                    deferred.push_back(queued);
                }
                !is_read
            });
        }
        self.pending_hangups
            .borrow_mut()
            .push_back((packet, self.deferred_round.get()));
    }

    fn take_due_hangup(&self) -> Option<Packet> {
        /// Enough to drain what a pipe holds. An unrelated pipe may never run out of data.
        const MAX_WAIT_ROUNDS: u64 = 4;
        let is_due = |queued_round| {
            self.deferred_read_count.get() == 0
                || self.deferred_round.get() > queued_round + MAX_WAIT_ROUNDS
        };
        let hangup = self
            .pending_hangups
            .borrow_mut()
            .pop_front_if(|&mut (_, queued_round)| is_due(queued_round));
        hangup.map(|(packet, _)| packet)
    }

    fn dispatch_packet(&self, packet: Packet, on_event: &impl Fn(Event)) {
        match packet.key {
            key::SOCKET => self.sockets.complete(self, packet.context, on_event),
            key::POLL_RETRY => self.sockets.retry_poll(packet.context),
            key::REQUEST | key::FILE if self.should_queue_hangup(packet) => {
                self.queue_hangup(packet);
            }
            key::REQUEST | key::FILE => self.requests.complete(self, packet),
            key::DEFERRED_READ => {
                self.deferred_read_count.update(|count| count - 1);
                self.requests.complete(self, packet);
            }
            key::WAKE => {
                self.shared.is_wake_pending.store(false, Ordering::SeqCst);
                on_event(Event::Wake);
            }
            key::COMPLETER_RESULTS => {
                let results = core::mem::take(&mut *self.shared.completer_results.lock());
                for (token, result) in results {
                    self.requests.complete_with_result(self, token, result);
                }
            }
            _ => {}
        }
    }

    /// Cancels every request that is not detached. No callback runs from now on.
    pub fn shutdown(&self) {
        const TIMEOUT_NS: u64 = 10_000_000_000;

        self.is_shutdown.set(true);
        self.sockets.deregister_all();
        self.requests.abandon_all();
        let deadline_ns = now_ns() + TIMEOUT_NS;
        loop {
            self.dispatch(|_| {});
            let remaining_ns = deadline_ns.saturating_sub(now_ns());
            if self.requests.has_detached() {
                self.fill_batch(Timeout::Infinite);
            } else if remaining_ns > 0 && self.has_io_in_flight() {
                self.fill_batch(Timeout::Relative(remaining_ns.div_ceil(100) as i64));
            } else {
                break;
            }
        }
    }

    /// Valid only during `shutdown`.
    fn has_io_in_flight(&self) -> bool {
        self.sockets.has_polls_in_flight() || self.has_closing_files()
    }
}

impl Drop for Port {
    fn drop(&mut self) {
        if !self.is_shutdown() {
            self.shutdown();
        }
        self.sockets.leak_in_flight();
        self.requests.leak_in_flight();
    }
}

/// A user of a port that has to act when the loop ends.
pub trait ExitHandler {
    /// Does the write that waits for another thread, if it cannot block.
    fn finish_write(self: Rc<Self>);
    /// Releases whatever is kept alive while waiting for an event.
    fn stop(self: Rc<Self>);
}

/// Lists an [`ExitHandler`] until it is dropped.
pub struct ExitRegistration {
    port: Rc<Port>,
    token: Token,
}

impl ExitRegistration {
    pub fn new(port: &Rc<Port>, handler: Weak<dyn ExitHandler>) -> ExitRegistration {
        let (token, slot) = port.exit_handlers.borrow_mut().acquire();
        slot.set(Some(handler));
        let port = Rc::clone(port);
        ExitRegistration { port, token }
    }
}

impl Drop for ExitRegistration {
    fn drop(&mut self) {
        let mut handlers = self.port.exit_handlers.borrow_mut();
        if let Some(slot) = handlers.get(self.token) {
            slot.take();
        }
        handlers.release(self.token);
    }
}

/// Keeps the loop of a port alive while it is set.
pub struct LoopRef {
    port: Rc<Port>,
    is_set: Cell<bool>,
}

impl LoopRef {
    pub fn new(port: &Rc<Port>) -> LoopRef {
        LoopRef {
            port: Rc::clone(port),
            is_set: Cell::new(false),
        }
    }

    pub fn set(&self, value: bool) {
        if self.is_set.replace(value) != value {
            self.port
                .loop_ref_count
                .update(|count| if value { count + 1 } else { count - 1 });
        }
    }
}

impl Drop for LoopRef {
    fn drop(&mut self) {
        self.set(false);
    }
}
