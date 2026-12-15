//! A thread that waits on a port while the port's own thread runs other event loops.

use core::cell::Cell;
use std::sync::Arc;

use bun_threading::{Condition, Guarded};

use crate::blocking;
use crate::port::{Shared, key};
use crate::sys::{self, Packet, Timeout};

pub(crate) type Notify = Box<dyn FnOnce() + Send>;

#[derive(Default)]
pub(crate) struct Watcher {
    state: Guarded<State>,
    did_change: Condition,
}

#[derive(Default)]
enum Thread {
    #[default]
    Absent,
    /// With the port to watch, until it takes it.
    Running(Option<Arc<Shared>>),
}

impl Thread {
    fn take_port(&mut self) -> Option<Arc<Shared>> {
        match self {
            Self::Absent => None,
            Self::Running(port) => port.take(),
        }
    }
}

#[derive(Default)]
struct State {
    thread: Thread,
    is_dequeuing: bool,
    packet: Option<Packet>,
    /// Called under the lock, so never after `stop`.
    notify: Option<Notify>,
}

impl Watcher {
    pub(crate) fn try_start(self: &Arc<Self>, port: &Arc<Shared>, notify: Notify) -> bool {
        let mut state = self.state.lock();
        if matches!(state.thread, Thread::Absent) {
            let this = Arc::clone(self);
            // The system's pool has a limit, behind which a port would not be watched.
            if !blocking::try_spawn_dedicated(move || this.run()) {
                return false;
            }
        }
        state.thread = Thread::Running(Some(Arc::clone(port)));
        state.notify = Some(notify);
        drop(state);
        self.did_change.notify_all();
        true
    }

    fn run(&self) {
        const IDLE_TIMEOUT_NS: u64 = 1_000_000_000;

        let mut state = self.state.lock();
        loop {
            let Some(port) = state.thread.take_port() else {
                let result = (self.did_change).timed_wait_guarded(&mut state, IDLE_TIMEOUT_NS);
                if result.is_err() && matches!(state.thread, Thread::Running(None)) {
                    state.thread = Thread::Absent;
                    return;
                }
                continue;
            };
            state.is_dequeuing = true;
            drop(state);
            let packets = [Cell::new(Packet::EMPTY)];
            let count = sys::dequeue_packets(&port.handle, &packets, Timeout::Infinite);
            state = self.state.lock();
            state.is_dequeuing = false;
            state.packet = (count > 0).then(|| packets[0].get());
            match state.notify.take() {
                Some(notify) => notify(),
                None => self.did_change.notify_all(),
            }
        }
    }

    pub(crate) fn set_notify(&self, notify: Notify) {
        self.state.lock().notify = Some(notify);
    }

    pub(crate) fn notify(&self) {
        let mut state = self.state.lock();
        if let Some(notify) = state.notify.take() {
            notify();
        }
    }

    /// Returns the packet that it has taken from the port.
    pub(crate) fn stop(&self, port: &Shared) -> Option<Packet> {
        let mut state = self.state.lock();
        drop(state.thread.take_port());
        state.notify = None;
        if state.is_dequeuing {
            sys::post_packet(&port.handle, key::END_OF_WATCH, 0);
        }
        while state.is_dequeuing {
            self.did_change.wait_guarded(&mut state);
        }
        (state.packet.take()).filter(|packet| packet.key != key::END_OF_WATCH)
    }
}
