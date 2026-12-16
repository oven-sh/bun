use bun_core::{Timespec, TimespecMockMode};
use core::cell::Cell;

pub const PIPE_READ_BUFFER_SIZE: usize = 256 * 1024;
/// How much of the scratch stays resident between reads.
const KEPT_LENGTH: usize = 32 * 1024;

/// Per-loop scratch for blocking pipe/file reads. Chunks are delivered straight out of it, and a consumer may run user code that starts a nested read while still parsing the chunk, so only one borrower on the thread may hold it at a time.
pub struct PipeReadScratch {
    in_use: Cell<bool>,
    /// Not zeroed, so that the pages that nothing is read into stay untouched.
    buffer: Cell<Vec<u8>>,
    /// A second after the last large read, in monotonic nanoseconds, or 0.
    trim_ns: Cell<u64>,
}

impl PipeReadScratch {
    pub const fn new() -> Self {
        Self {
            in_use: Cell::new(false),
            buffer: Cell::new(Vec::new()),
            trim_ns: Cell::new(0),
        }
    }

    /// For a borrower that fills the spare capacity without growing the vector.
    pub fn note_filled(&self, len: usize) {
        if cfg!(any(target_os = "linux", target_os = "android")) && len > KEPT_LENGTH {
            self.trim_ns.set(now_ns() + 1_000_000_000);
        }
    }

    /// Gives back the pages that a large read left resident, once none has followed for a second. Returns when to ask again.
    #[inline]
    pub fn trim_if_due(&self) -> Option<u64> {
        let due = self.trim_ns.get();
        if due == 0 || self.in_use.get() {
            return None;
        }
        if now_ns() < due {
            return Some(due);
        }
        self.trim_ns.set(0);
        self.discard_grown_pages();
        None
    }

    #[cold]
    fn discard_grown_pages(&self) {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            let mut buffer = self.buffer.take();
            let page_size = bun_core::page_size();
            let spare = buffer.spare_capacity_mut();
            let base = spare.as_ptr() as usize;
            let start = (base + KEPT_LENGTH).next_multiple_of(page_size) - base;
            let end = ((base + spare.len()) & !(page_size - 1)).saturating_sub(base);
            if let Some(pages) = spare.get_mut(start..end) {
                // SAFETY: whole pages of spare capacity, which nothing borrows or reads.
                unsafe {
                    libc::madvise(pages.as_mut_ptr().cast(), pages.len(), libc::MADV_DONTNEED)
                };
            }
            self.buffer.set(buffer);
        }
    }

    /// `None` while a borrower further up the stack still holds the guard.
    pub fn claim(&self) -> Option<PipeReadScratchGuard<'_>> {
        if self.in_use.replace(true) {
            return None;
        }
        Some(PipeReadScratchGuard {
            scratch: self,
            buffer: self.buffer.take(),
        })
    }
}

fn now_ns() -> u64 {
    Timespec::now(TimespecMockMode::ForceRealTime).ns()
}

/// Exclusive claim on the scratch; released on drop.
pub struct PipeReadScratchGuard<'a> {
    scratch: &'a PipeReadScratch,
    buffer: Vec<u8>,
}

impl PipeReadScratchGuard<'_> {
    /// Empty, with capacity for `PIPE_READ_BUFFER_SIZE` bytes.
    pub fn empty_buffer(&mut self) -> &mut Vec<u8> {
        self.scratch.note_filled(self.buffer.len());
        self.buffer.clear();
        self.buffer.reserve_exact(PIPE_READ_BUFFER_SIZE);
        &mut self.buffer
    }
}

impl Drop for PipeReadScratchGuard<'_> {
    fn drop(&mut self) {
        self.scratch.note_filled(self.buffer.len());
        self.buffer.clear();
        self.scratch.buffer.set(core::mem::take(&mut self.buffer));
        self.scratch.in_use.set(false);
    }
}
