//! Pool jobs and streams use a duplicate of the caller's descriptor.

use core::cell::Cell;
use core::ptr;
use core::sync::atomic::{AtomicBool, Ordering};
use std::collections::BTreeSet;
use std::sync::Arc;

use bun_core::Mutex;

use super::interrupt::{Interrupt, PendingRequest};
use super::kernel32::{ResetEvent, SetEvent};
use super::sync_io::Event;
use super::{HANDLE, named_pipe, nt};

/// What the users of a descriptor for a pipe, a console or another device share.
#[derive(Default)]
pub struct Device {
    has_stream_reader: AtomicBool,
    has_concurrent_reader: AtomicBool,
    requests: Mutex<Requests>,
}

#[derive(Default)]
struct Requests {
    is_closed: bool,
    /// On an overlapped handle.
    pending_reads: Vec<PendingRequest>,
    next_write: u64,
    queued_writes: BTreeSet<u64>,
    waiting_reads: Vec<WaitingRead>,
}

struct WaitingRead {
    first_later_write: u64,
    /// Stays open while it is listed.
    event: usize,
}

impl Device {
    pub fn add_stream_reader(&self) {
        if self.has_stream_reader.swap(true, Ordering::SeqCst) {
            self.mark_concurrent_reader();
        }
    }

    /// Records that another process or thread may read from it too, or keep it busy.
    pub fn mark_concurrent_reader(&self) {
        self.has_concurrent_reader.store(true, Ordering::SeqCst);
    }

    pub fn has_concurrent_reader(&self) -> bool {
        self.has_concurrent_reader.load(Ordering::SeqCst)
    }

    /// Best-effort check that a call will not block behind a concurrent reader. The caller has no request in progress on `pipe`.
    pub fn is_sole_reader(&self, pipe: HANDLE) -> bool {
        if !self.has_concurrent_reader() && !named_pipe::is_idle(pipe) {
            self.mark_concurrent_reader();
        }
        !self.has_concurrent_reader()
    }

    /// Ends the pending reads, as closing the only handle does.
    pub(super) fn close(&self) {
        let mut requests = self.requests.lock();
        requests.is_closed = true;
        requests.pending_reads.iter().for_each(|read| read.cancel());
    }
}

/// A synchronous handle runs one request at a time, and lets a new read pass a write that waits for its turn. This holds later reads back until it is dropped.
pub struct QueuedWrite {
    device: Arc<Device>,
    id: u64,
}

impl QueuedWrite {
    pub fn new(device: Arc<Device>) -> QueuedWrite {
        let mut requests = device.requests.lock();
        let id = requests.next_write;
        requests.next_write += 1;
        requests.queued_writes.insert(id);
        drop(requests);
        QueuedWrite { device, id }
    }
}

impl Drop for QueuedWrite {
    fn drop(&mut self) {
        let mut requests = self.device.requests.lock();
        requests.queued_writes.remove(&self.id);
        let next_write = requests.queued_writes.first().map_or(u64::MAX, |&id| id);
        requests.waiting_reads.retain(|read| {
            let is_released = read.first_later_write <= next_write;
            if is_released {
                SetEvent(ptr::without_provenance_mut(read.event));
            }
            !is_released
        });
    }
}

/// Ties the reads of a job to the caller's descriptor.
#[derive(Clone)]
pub struct ReadOrigin {
    device: Arc<Device>,
    /// For the job's first read. The others let one write go first.
    first_later_write: Cell<Option<u64>>,
}

impl ReadOrigin {
    pub fn new(device: Arc<Device>) -> ReadOrigin {
        let next_write = device.requests.lock().next_write;
        ReadOrigin {
            device,
            first_later_write: Cell::new(Some(next_write)),
        }
    }

    pub fn device(&self) -> &Arc<Device> {
        &self.device
    }

    pub(super) fn is_closed(&self) -> bool {
        self.device.requests.lock().is_closed
    }

    /// `wait` returns when `read` has ended.
    pub(super) fn wait_for_read(&self, read: PendingRequest, wait: impl FnOnce()) {
        let mut requests = self.device.requests.lock();
        if requests.is_closed {
            read.cancel();
        }
        requests.pending_reads.push(read);
        drop(requests);
        wait();
        let mut requests = self.device.requests.lock();
        requests.pending_reads.retain(|pending| *pending != read);
    }

    pub(super) fn wait_for_queued_writes(&self, file: HANDLE, interrupt: &Interrupt) {
        let first_later_write = self.first_later_write.take();
        let Some(&next_write) = self.device.requests.lock().queued_writes.first() else {
            return;
        };
        let first_later_write = first_later_write.unwrap_or(next_write + 1);
        if first_later_write <= next_write || nt::is_synchronous(file) != Ok(true) {
            return;
        }
        let Ok(event) = Event::acquire() else {
            return;
        };
        ResetEvent(event.raw());
        let address = event.raw().addr();
        let mut requests = self.device.requests.lock();
        if (requests.queued_writes.first()).is_none_or(|&id| first_later_write <= id) {
            return;
        }
        requests.waiting_reads.push(WaitingRead {
            first_later_write,
            event: address,
        });
        drop(requests);
        interrupt.wait_for_signal(&event);
        let mut requests = self.device.requests.lock();
        requests.waiting_reads.retain(|read| read.event != address);
    }
}
