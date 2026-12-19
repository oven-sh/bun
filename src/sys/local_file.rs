//! Tells whether a file can be used without waiting for anything but a disk. `stat()` does not do:
//! it waits for the server of a FUSE or network file system, and `/proc/kmsg` is a regular file.

use core::mem::MaybeUninit;
use std::sync::OnceLock;

use bun_core::ZStr;

use crate::linux_syscall::{self, ResolveFlags};
use crate::posix_impl::linux_statx::{STATX_SIZE, STATX_TYPE, statx};
use crate::{E, Fd, File, O, StatFS};

#[derive(Copy, Clone, PartialEq, Eq)]
pub struct Mount(u64, u32, u32);

fn may_be_traced() -> bool {
    static ANSWER: OnceLock<bool> = OnceLock::new();
    if let Some(answer) = ANSWER.get() {
        return *answer;
    }
    let answer = match File::read_from(Fd::cwd(), b"/proc/self/status") {
        Ok(status) => !bun_core::strings::contains(&status, b"\nTracerPid:\t0\n"),
        Err(error) if matches!(error.get_errno(), E::ENOENT | E::EACCES | E::EPERM) => true,
        // Others, like EMFILE, may be temporary.
        Err(_) => return true,
    };
    *ANSWER.get_or_init(|| answer)
}

/// An `O_PATH` descriptor, if the kernel need not ask the file system.
pub fn find_in_cache(path: &ZStr) -> Option<File> {
    // PRoot does not translate the path of `openat2()`, which then finds a file of the host.
    if may_be_traced() {
        return None;
    }
    let flags = O::PATH | O::CLOEXEC;
    let fd = linux_syscall::openat2(Fd::cwd(), path, flags, 0, ResolveFlags::CACHED).ok()?;
    Some(File::from_fd(fd))
}

/// Does not ask the file system either.
pub fn mount_and_size_if_regular(fd: Fd) -> Option<(Mount, u64)> {
    const AT_STATX_DONT_SYNC: i32 = 0x4000;
    const STATX_MNT_ID_UNIQUE: u32 = 0x4000;
    if linux_syscall::is_android_kernel() {
        return None;
    }
    let flags = libc::AT_EMPTY_PATH | AT_STATX_DONT_SYNC;
    let mask = STATX_TYPE | STATX_SIZE | STATX_MNT_ID_UNIQUE;
    let mut status = MaybeUninit::<statx>::zeroed();
    // SAFETY: a C string, and the kernel's struct, which only has integers.
    let status = unsafe {
        if libc::syscall(
            libc::SYS_statx,
            fd.native(),
            c"".as_ptr(),
            flags,
            mask,
            status.as_mut_ptr(),
        ) != 0
        {
            return None;
        }
        status.assume_init()
    };
    let mount = Mount(
        status.stx_mnt_id,
        status.stx_dev_major,
        status.stx_dev_minor,
    );
    (u32::from(status.stx_mode) & libc::S_IFMT == libc::S_IFREG).then_some((mount, status.stx_size))
}

/// This one asks. The answer holds for the whole [`Mount`].
pub fn is_on_local_file_system(fd: Fd) -> bool {
    const BTRFS: u32 = 0x9123_683e;
    const EXT: u32 = 0xef53;
    const F2FS: u32 = 0xf2f5_2010;
    const OVERLAY: u32 = 0x794c_7630;
    const TMPFS: u32 = 0x0102_1994;
    const XFS: u32 = 0x5846_5342;
    const ZFS: u32 = 0x2fc1_2fc1;
    let mut status: StatFS = bun_core::ffi::zeroed();
    // SAFETY: on 64-bit Linux, libc's struct is the kernel's.
    let result = unsafe { libc::syscall(libc::SYS_fstatfs, fd.native(), &raw mut status) };
    result == 0 && [BTRFS, EXT, F2FS, OVERLAY, TMPFS, XFS, ZFS].contains(&(status.f_type as u32))
}

/// The same file, whatever has its name by now. Fails instead of waiting for the holder of a lease.
pub fn reopen_for_reading(found: &File) -> Option<File> {
    let path = format!("/proc/self/fd/{}\0", found.fd().native());
    let path = ZStr::from_slice_with_nul(path.as_bytes());
    let fd =
        linux_syscall::openat(Fd::cwd(), path, O::RDONLY | O::NONBLOCK | O::CLOEXEC, 0).ok()?;
    Some(File::from_fd(fd))
}
