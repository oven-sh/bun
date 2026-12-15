//! Pipes and consoles have no readiness polling on Windows, so jobs use blocking calls that can be cancelled.

use bun_core::vec::BorrowedCursor;
use bun_jsc::job::{CancelTokens, OwnedJob, Running};
use bun_sys::windows::InterruptibleIo;
use bun_sys::{self as sys, E, Fd, Tag};

/// NPFS copies a pending write into nonpaged pool.
const MAX_WRITE_LEN: usize = 64 * 1024 * 1024;

/// Runs `work`, off the work pool if it can block, and then finishes the job.
pub(super) fn run_and_finish<C: OwnedJob<Shared = CancelTokens>>(
    mut job: Running<C>,
    can_block: bool,
    work: impl FnOnce(&mut C::OffThread, &BlockingIo) + Send + 'static,
) {
    let task = move || {
        let io = BlockingIo(job.shared().clone());
        work(job.off(), &io);
        job.finish();
    };
    if can_block {
        bun_iocp::blocking::spawn(task);
    } else {
        task();
    }
}

pub(super) struct BlockingIo(CancelTokens);

impl BlockingIo {
    /// An overlapped device rejects a read without an offset.
    pub(super) fn read(
        &self,
        fd: Fd,
        buf: BorrowedCursor<'_, u8>,
        offset: Option<u64>,
    ) -> sys::Result<usize> {
        let io = InterruptibleIo(self.0.read.interrupt());
        let offset = offset.map(|offset| offset as i64);
        let result = self.0.read.run(|| io.read_buf(fd, buf, offset));
        result.unwrap_or_else(|| Err(sys::Error::from_code(E::ECANCELED, Tag::read)))
    }

    pub(super) fn write(&self, fd: Fd, bytes: &[u8]) -> sys::Result<usize> {
        let io = InterruptibleIo(self.0.write.interrupt());
        let bytes = &bytes[..bytes.len().min(MAX_WRITE_LEN)];
        let result = self.0.write.run(|| io.write(fd, bytes));
        result.unwrap_or_else(|| Err(sys::Error::from_code(E::ECANCELED, Tag::write)))
    }
}
