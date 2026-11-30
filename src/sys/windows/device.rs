//! Streams use a duplicate of the caller's descriptor.

use core::sync::atomic::{AtomicBool, Ordering};

use super::{HANDLE, named_pipe};

/// What the users of a descriptor for a pipe, a console or another device share.
#[derive(Default)]
pub struct Device {
    has_stream_reader: AtomicBool,
    has_concurrent_reader: AtomicBool,
}

impl Device {
    pub fn add_stream_reader(&self) {
        if self.has_stream_reader.swap(true, Ordering::SeqCst) {
            self.mark_concurrent_reader();
        }
    }

    /// Records that another process or thread may read from it too, or keep it busy.
    pub(super) fn mark_concurrent_reader(&self) {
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
}
