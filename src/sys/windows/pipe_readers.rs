use core::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};

use super::{HANDLE, is_same_object, named_pipe};
use crate::{Fd, FdKind};

/// Who reads from a synchronous pipe.
#[derive(Default)]
pub struct PipeReaders {
    has_stream_reader: AtomicBool,
    has_concurrent_reader: AtomicBool,
}

static STDIN: LazyLock<Arc<PipeReaders>> = LazyLock::new(Arc::default);

fn is_stdin(fd: Fd) -> bool {
    match fd.kind() {
        FdKind::Crt => fd.crt() == 0,
        FdKind::System => is_same_object(fd, Fd::stdin()),
    }
}

impl PipeReaders {
    /// Shared by all users of stdin.
    pub fn of(fd: Fd) -> Arc<PipeReaders> {
        if is_stdin(fd) {
            Arc::clone(&STDIN)
        } else {
            Arc::default()
        }
    }

    pub fn add_stream_reader(&self) {
        if self.has_stream_reader.swap(true, Ordering::SeqCst) {
            self.mark_concurrent_reader();
        }
    }

    fn mark_concurrent_reader(&self) {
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

/// Records that another process or thread may read from `fd` too, or keep it busy.
pub fn mark_concurrent_reader(fd: Fd) {
    if is_stdin(fd) {
        STDIN.mark_concurrent_reader();
    }
}
