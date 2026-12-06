//! `trackUnmanagedFds` of `node:worker_threads`: Node's `Environment::unmanaged_fds_`.
//! https://github.com/nodejs/node/blob/v26.3.0/src/env.cc#L1936-L1952

use bun_collections::DynamicBitSet;
use bun_sys::{Fd, FdExt as _};

use crate::JsCell;

/// The descriptor numbers that `fs.open()` gave the script of this thread and that no `fs.close()` took back.
/// `None`: the thread does not track, which is every thread but a Worker that was asked to.
#[derive(Default)]
pub struct UnmanagedFds(JsCell<Option<DynamicBitSet>>);

impl UnmanagedFds {
    /// The thread tracks from here on. Before its script runs.
    pub(crate) fn start_tracking(&self) {
        self.0.set(Some(DynamicBitSet::default()));
    }

    #[inline]
    pub fn is_tracking(&self) -> bool {
        self.0.get().is_some()
    }

    /// `fs.open()` gives `fd` to script.
    #[inline]
    pub fn add(&self, fd: Fd) {
        if self.is_tracking() {
            self.insert(fd);
        }
    }

    /// Script called `fs.close(fd)`. As in Node, the number leaves at the call, whatever becomes of the close.
    #[inline]
    pub fn remove(&self, fd: Fd) {
        if self.is_tracking() {
            self.erase(fd);
        }
    }

    #[inline(never)]
    fn insert(&self, fd: Fd) {
        let number = fd.crt() as usize;
        self.0.with_mut(|numbers| {
            let Some(numbers) = numbers else { return };
            if number >= numbers.bit_length() {
                let bit_length = (number + 1).next_power_of_two().max(usize::BITS as usize);
                bun_core::handle_oom(numbers.resize(bit_length, false));
            }
            numbers.set(number);
        });
    }

    #[inline(never)]
    fn erase(&self, fd: Fd) {
        let number = fd.crt() as usize;
        self.0.with_mut(|numbers| {
            if let Some(numbers) = numbers
                && number < numbers.bit_length()
            {
                numbers.unset(number);
            }
        });
    }

    /// Closes what script left open: the last step of Node's `Environment::RunCleanup`. The thread runs no more script, and
    /// no other thread works on these numbers for it any more.
    pub(crate) fn close_all(&self) {
        let Some(numbers) = self.0.take() else { return };
        let mut left_open = numbers.iterator::<true, true>();
        while let Some(number) = left_open.next() {
            close_fd_of_script(Fd::from_crt(number as i32));
        }
    }
}

/// Closes a descriptor that script has the number of, for an owner that outlived the script. The answer is ignored, as
/// Node ignores it: script can have closed the number itself, on any thread.
pub fn close_fd_of_script(fd: Fd) {
    #[cfg(not(windows))]
    bun_standalone_graph::forget_descriptor(fd);
    let _ = fd.close_without_ebadf_report();
}
