//! Pipes and consoles have no readiness polling on Windows, so jobs use blocking calls that can be cancelled.

use bun_core::vec::{BorrowedCursor, append_with};
use bun_jsc::job::{CancelTokens, OwnedJob, Running};
use bun_sys::windows::{InterruptibleIo, is_disk_file, named_pipe};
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

    /// Reads and drops the bytes in front of a slice of a pipe or a console, which cannot seek. Returns whether there are any behind them.
    pub(super) fn skip(&self, fd: Fd, mut count: u64) -> sys::Result<bool> {
        const CHUNK_SIZE: usize = 64 * 1024;
        if count == 0 || is_disk_file(fd) {
            return Ok(true);
        }
        let max_len = CHUNK_SIZE.min(named_pipe::max_transfer_len(fd.native())) as u64;
        let mut dropped = Vec::with_capacity(count.min(max_len) as usize);
        while count > 0 {
            dropped.clear();
            let len = count.min(max_len) as usize;
            let bytes_read = append_with(&mut dropped, len, |spare| self.read(fd, spare, Some(0)))?;
            if bytes_read == 0 {
                return Ok(false);
            }
            count -= bytes_read as u64;
        }
        Ok(true)
    }

    pub(super) fn write(&self, fd: Fd, bytes: &[u8]) -> sys::Result<usize> {
        let io = InterruptibleIo(self.0.write.interrupt());
        let bytes = &bytes[..bytes.len().min(MAX_WRITE_LEN)];
        let result = self.0.write.run(|| io.write(fd, bytes));
        result.unwrap_or_else(|| Err(sys::Error::from_code(E::ECANCELED, Tag::write)))
    }
}
