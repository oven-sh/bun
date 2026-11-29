//! Serializes pool jobs: jobs with the same [`Key`] run one at a time, in call order.

use core::cell::{Cell, RefCell, RefMut};
use std::collections::VecDeque;
use std::sync::Arc;

use bun_collections::ArrayHashMap;
use bun_core::Stdio;
use bun_iocp::PendingWrite;
use bun_jsc::JsThread;
use bun_jsc::job::UnscheduledJob;
use bun_sys::windows::{Device, QueuedWrite, ReadOrigin};
use bun_sys::{self as sys, Fd, File};
use bun_threading::Guarded;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Key {
    File(u64),
    Device(u64),
    /// Device reads are queued separately, so that writes do not wait for them.
    DeviceInput(u64),
    /// Paths that differ by links, 8.3 names or non-ASCII case get different keys.
    Path(u64),
}

impl Key {
    pub(crate) fn from_fd(fd: Fd) -> Key {
        let identity = sys::windows::fd_identity(fd);
        if sys::windows::is_disk_file(fd) {
            Key::File(identity)
        } else {
            Key::Device(identity)
        }
    }

    pub(crate) fn from_device_input(fd: Fd) -> Key {
        Key::DeviceInput(sys::windows::fd_identity(fd))
    }

    pub(crate) fn from_path(full_path: &[u8]) -> Key {
        Key::Path(bun_wyhash::hash_ascii_lowercase(0, full_path))
    }
}

pub(crate) enum Access {
    /// Later reads of the device wait for it.
    Write(Option<Arc<Device>>),
    Other,
}

#[derive(Default)]
struct JobQueue {
    /// The jobs behind the scheduled one. `None` while no job is scheduled.
    waiting: Guarded<Option<VecDeque<UnscheduledJob>>>,
}

#[derive(Default)]
pub(crate) struct IoOrder {
    queues: RefCell<ArrayHashMap<Key, Arc<JobQueue>>>,
    prune_threshold: Cell<usize>,
}

impl IoOrder {
    fn get_or_create_queue(&self, key: Key) -> RefMut<'_, Arc<JobQueue>> {
        RefMut::map(self.queues.borrow_mut(), |queues| {
            if queues.len() >= self.prune_threshold.get() {
                queues.retain(|_, queue| Arc::strong_count(queue) > 1);
                self.prune_threshold.set(64 + 2 * queues.len());
            }
            queues.entry(key).or_default()
        })
    }
}

/// Holds back the later jobs of a key. Dropping it schedules the next one.
pub(crate) struct OrderGuard {
    /// `None` once released.
    queue: Option<Arc<JobQueue>>,
    pending_write: Option<PendingWrite>,
    _queued_write: Option<QueuedWrite>,
}

impl OrderGuard {
    fn new(cx: &JsThread<'_>, queue: &Arc<JobQueue>, access: Access) -> OrderGuard {
        let (pending_write, queued_write) = match access {
            Access::Write(device) => (
                Some(cx.vm().uws_loop().port().add_pending_write()),
                device.map(QueuedWrite::new),
            ),
            Access::Other => (None, None),
        };
        OrderGuard {
            queue: Some(Arc::clone(queue)),
            pending_write,
            _queued_write: queued_write,
        }
    }

    /// The job returned by `create_job` must own the `OrderGuard`.
    pub(crate) fn enqueue_job(
        cx: &JsThread<'_>,
        key: Key,
        access: Access,
        create_job: impl FnOnce(OrderGuard) -> UnscheduledJob,
    ) {
        let io_order = &crate::jsc_hooks::runtime_state_of(cx.vm()).io_order;
        let queue = io_order.get_or_create_queue(key);
        let job = create_job(OrderGuard::new(cx, &queue, access));
        let mut waiting = queue.waiting.lock();
        if let Some(jobs) = &mut *waiting {
            return jobs.push_back(job);
        }
        *waiting = Some(VecDeque::new());
        drop(waiting);
        job.schedule();
    }

    /// For a task that is about to block: the next job does not wait for it to return.
    pub(crate) fn release_early(mut self) -> Option<PendingWrite> {
        self.pending_write.take()
    }

    /// Returns the next job, for [`Running::finish_before`](bun_jsc::job::Running::finish_before).
    pub(crate) fn release(mut self) -> Option<UnscheduledJob> {
        self.take_next()
    }

    fn take_next(&mut self) -> Option<UnscheduledJob> {
        let queue = self.queue.take()?;
        let mut waiting = queue.waiting.lock();
        let next = waiting.as_mut().and_then(VecDeque::pop_front);
        if next.is_none() {
            *waiting = None;
        }
        next
    }
}

impl Drop for OrderGuard {
    fn drop(&mut self) {
        if let Some(next) = self.take_next() {
            next.schedule();
        }
    }
}

/// A job's reference to a caller-supplied descriptor. A duplicate stays open after the caller closes its own.
pub(crate) enum RetainedFile {
    Duplicate {
        file: File,
        /// `None` for a disk file.
        origin: Option<ReadOrigin>,
    },
    Borrowed(Fd),
}

impl RetainedFile {
    pub(crate) fn new(fd: Fd) -> Self {
        let tag = fd.stdio_tag();
        let device = match tag {
            None | Some(Stdio::StdIn) => sys::windows::find_device(fd),
            Some(Stdio::StdOut | Stdio::StdErr) => None,
        };
        if let Some(device) = &device {
            device.mark_concurrent_reader();
        }
        if tag.is_some() {
            return Self::Borrowed(fd);
        }
        match sys::dup(fd) {
            Ok(duplicate) => Self::Duplicate {
                file: File::from_fd(duplicate),
                origin: device.map(ReadOrigin::new),
            },
            // A bad descriptor is reported by the job's own system call.
            Err(_) => {
                sys::windows::pin_fd_generation(fd).map_or_else(Self::default, Self::Borrowed)
            }
        }
    }

    pub(crate) fn origin(&self) -> Option<&ReadOrigin> {
        match self {
            Self::Duplicate { origin, .. } => origin.as_ref(),
            Self::Borrowed(_) => None,
        }
    }

    pub(crate) fn write_access(&self) -> Access {
        Access::Write(self.origin().map(|origin| Arc::clone(origin.device())))
    }
}

impl Default for RetainedFile {
    fn default() -> Self {
        Self::Borrowed(Fd::from_crt(-1))
    }
}

impl core::ops::Deref for RetainedFile {
    type Target = File;
    fn deref(&self) -> &File {
        match self {
            Self::Duplicate { file, .. } => file,
            Self::Borrowed(fd) => File::borrow(fd),
        }
    }
}
