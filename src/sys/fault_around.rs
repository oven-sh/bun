//! Turns off fault-around, the kernel's mapping of 64 KB or more around each page of a file that is touched.
//!
//! The kernel maps one page at a time in a range that a userfaultfd has registered for write protection. Nothing is ever
//! protected, so no fault comes to the descriptor. Any file's mapping can be registered since Linux 6.7.

use crate::{Fd, File};

// <linux/userfaultfd.h>
const UFFD_USER_MODE_ONLY: libc::c_int = 1;
const UFFD_API: u64 = 0xaa;
const UFFD_FEATURE_WP_ASYNC: u64 = 1 << 15;
const UFFDIO_REGISTER_MODE_WP: u64 = 1 << 1;
const UFFDIO_API: u32 = 0xc018_aa3f;
const UFFDIO_REGISTER: u32 = 0xc020_aa00;

/// Holds until it is dropped.
pub struct NoFaultAround(File);

impl NoFaultAround {
    pub fn open() -> Option<Self> {
        // SAFETY: no pointer is passed. A seccomp filter may end the process for a call that it does not know.
        let descriptor = unsafe {
            if libc::prctl(libc::PR_GET_SECCOMP) != 0 {
                return None;
            }
            libc::syscall(libc::SYS_userfaultfd, libc::O_CLOEXEC | UFFD_USER_MODE_ONLY)
        };
        if descriptor < 0 {
            return None;
        }
        let file = File::from_fd(Fd::from_native(descriptor as _));
        let mut request = [UFFD_API, UFFD_FEATURE_WP_ASYNC, 0];
        // SAFETY: `request` is a `struct uffdio_api`.
        let result =
            unsafe { libc::ioctl(file.handle.native(), UFFDIO_API as _, &raw mut request) };
        (result == 0).then_some(Self(file))
    }

    /// A range that the kernel refuses stays as it is.
    pub fn add(&self, start: usize, size: usize) {
        let mut request = [start as u64, size as u64, UFFDIO_REGISTER_MODE_WP, 0];
        // SAFETY: `request` is a `struct uffdio_register`.
        unsafe {
            libc::ioctl(
                self.0.handle.native(),
                UFFDIO_REGISTER as _,
                &raw mut request,
            )
        };
    }
}
