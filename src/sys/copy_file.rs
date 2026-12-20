// Transfer all the data between two file descriptors in the most efficient way.
// The copy starts at offset 0, the initial offsets are preserved.
// No metadata is transferred over.

use core::sync::atomic::{AtomicI32, Ordering};

#[cfg(not(windows))]
use crate::E;
#[cfg(not(windows))]
use crate::Fd;
#[cfg(not(any(target_os = "linux", target_os = "android")))]
use crate::Tag;
#[cfg(not(windows))]
use {bun_core::vec::BorrowedBuf, core::mem::MaybeUninit};

// `declare_scope!` uses the ident as both static name AND tag string, but
// `copy_file` would shadow `pub fn copy_file()` below. Hand-expand with the
// correct env-var tag and a non-colliding static name. (`scoped_log!` reads
// the `[tag]` prefix from `ScopedLogger::tagname` at runtime, so log lines
// still show `[copy_file]`.)
static debug: bun_core::output::ScopedLogger =
    bun_core::output::ScopedLogger::new("copy_file", bun_core::output::Visibility::Hidden);

#[cfg(windows)]
type InputType<'a> = &'a bun_core::WStr; // bun.OSPathSliceZ == [:0]const u16
#[cfg(not(windows))]
type InputType<'a> = Fd;
// lifetime param is unused on posix (Fd is Copy); kept so callers
// can write `InputType<'_>` uniformly across platforms.

// In a `bun install` with prisma, this reduces the system call count from ~18,000 to ~12,000
//
// The intended order here is:
// 1. ioctl_ficlone
// 2. copy_file_range
// 3. sendfile()
// 4. read() write() loop
//
// copy_file_range is supposed to do all the fast ways. It might be unnecessary
// to do ioctl_ficlone.
//
// sendfile() is a good fallback to avoid the read-write loops. sendfile() improves
// performance by moving the copying step to the kernel.
//
// On Linux, sendfile() can work between any two file descriptors which can be mmap'd.
// This means that it cannot work with TTYs and some special devices
// But it can work with two ordinary files
//
// on macOS and other platforms, sendfile() only works when one of the ends is a socket
// and in general on macOS, it doesn't seem to have much performance impact.
// `packed struct(u8)` with all-bool fields → bitflags!; field reads/writes
// reshaped to `.contains()`/`.insert()` below.
bitflags::bitflags! {
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct LinuxCopyFileState: u8 {
        /// This is the most important flag for reducing the system call count
        /// When copying files from one folder to another, if we see EXDEV once
        /// there's a very good chance we will see it for every file thereafter in that folder.
        /// So we should remember whether or not we saw it and keep the state for roughly one directory tree.
        const HAS_SEEN_EXDEV               = 1 << 0;
        const HAS_IOCTL_FICLONE_FAILED     = 1 << 1;
        const HAS_COPY_FILE_RANGE_FAILED   = 1 << 2;
        const HAS_SENDFILE_FAILED          = 1 << 3;
        /// Per-fd, not per-tree: cleared on entry to `copy_file_with_state`.
        const HAS_HINTED_SEQUENTIAL        = 1 << 4;
        // _: u3 padding
    }
}
impl Default for LinuxCopyFileState {
    fn default() -> Self {
        Self::empty()
    }
}

#[derive(Default, Clone, Copy)]
pub struct EmptyCopyFileState;

#[cfg(any(target_os = "linux", target_os = "android"))]
pub type CopyFileState = LinuxCopyFileState;
#[cfg(not(any(target_os = "linux", target_os = "android")))]
pub type CopyFileState = EmptyCopyFileState;

type CopyFileReturnType = crate::Result<()>;

pub fn copy_file_with_state(
    in_: InputType<'_>,
    out: InputType<'_>,
    copy_file_state: &mut CopyFileState,
) -> CopyFileReturnType {
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    let _ = copy_file_state;
    #[cfg(target_os = "macos")]
    {
        let state = core::ptr::null_mut();
        // SAFETY: a null `copyfile_state_t` is documented as "use defaults".
        let rc = unsafe { libc::fcopyfile(in_.native(), out.native(), state, libc::COPYFILE_DATA) };

        match crate::get_errno(rc) {
            E::SUCCESS => return Ok(()),
            // The source file is not a directory, symbolic link, or regular file.
            // Try with the fallback path before giving up.
            E::EOPNOTSUPP => {}
            e => return Err(crate::Error::from_code(e, Tag::copyfile)),
        }
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        // Per-fd bit; the other bits persist across files in a tree walk.
        copy_file_state.remove(LinuxCopyFileState::HAS_HINTED_SEQUENTIAL);

        if can_use_ioctl_ficlone()
            && !copy_file_state.contains(LinuxCopyFileState::HAS_SEEN_EXDEV)
            && !copy_file_state.contains(LinuxCopyFileState::HAS_IOCTL_FICLONE_FAILED)
        {
            // We only check once if the ioctl is supported, and cache the result.
            // EXT4 does not support FICLONE.
            let rc = crate::linux::ioctl_ficlone(out, in_);
            // the ordering is flipped but it is consistent with other system calls.
            crate::syslog!("ioctl_ficlone({}, {}) = {}", in_, out, rc);
            match crate::get_errno(rc) {
                E::SUCCESS => return Ok(()),
                E::EXDEV => {
                    copy_file_state.insert(LinuxCopyFileState::HAS_SEEN_EXDEV);
                }

                // Don't worry about EINTR here.
                E::EINTR => {}

                errno if is_ficlone_unsupported(errno) => {
                    bun_core::scoped_log!(debug, "ioctl_ficlonerange is NOT supported");
                    CAN_USE_IOCTL_FICLONE_.store(-1, Ordering::Relaxed);
                    copy_file_state.insert(LinuxCopyFileState::HAS_IOCTL_FICLONE_FAILED);
                }
                _ => {
                    // Failed for some other reason
                    copy_file_state.insert(LinuxCopyFileState::HAS_IOCTL_FICLONE_FAILED);
                }
            }
        }

        // Try copy_file_range first as that works at the FS level and is the
        // most efficient method (if available).
        let mut offset: u64 = 0;
        'cfr_loop: loop {
            // The kernel checks the u64 value `offset+count` for overflow, use
            // a 32 bit value so that the syscall won't return EINVAL except for
            // impossibly large files (> 2^64-1 - 2^32-1).
            let amt = copy_file_range(
                in_.native(),
                out.native(),
                (i32::MAX - 1) as usize,
                0,
                copy_file_state,
            )?;
            // Terminate when no data was copied
            if amt == 0 {
                break 'cfr_loop;
            }
            offset += amt as u64;
        }
        let _ = offset;
        return Ok(());
    }

    #[cfg(target_os = "freebsd")]
    {
        // FreeBSD 13+ has copy_file_range(2). Unlike Linux, we don't need
        // kernel-version probing — our minimum is 14.0.
        loop {
            let rc = crate::freebsd::copy_file_range(
                in_.native(),
                None,
                out.native(),
                None,
                (i32::MAX - 1) as usize,
                0,
            );
            crate::syslog!(
                "copy_file_range({}, {}) = {}",
                in_.native(),
                out.native(),
                rc
            );
            match crate::get_errno(rc) {
                E::SUCCESS => {
                    if rc == 0 {
                        return Ok(());
                    }
                }
                // Cross-filesystem or unsupported fd type — fall back to r/w loop.
                E::EXDEV | E::EINVAL | E::EOPNOTSUPP | E::EBADF => break,
                E::EINTR => continue,
                e => return Err(crate::Error::from_code(e, Tag::copy_file_range)),
            }
        }
    }

    #[cfg(windows)]
    {
        return crate::windows::CopyFileW(in_, out, false)
            .map_err(|err| crate::Error::from_win32(err, Tag::copyfile));
    }

    #[cfg(not(any(target_os = "linux", target_os = "android", windows)))]
    {
        // macOS has no posix_fadvise; FreeBSD's matches Linux semantics.
        #[cfg(target_os = "freebsd")]
        let _ = crate::safe_libc::posix_fadvise(in_.native(), 0, 0, libc::POSIX_FADV_SEQUENTIAL);

        loop {
            {
                let amt =
                    copy_file_read_write_loop(in_.native(), out.native(), (i32::MAX - 1) as usize)?;
                if amt == 0 {
                    break;
                }
            }
        }

        return Ok(());
    }
}

pub fn copy_file(in_: InputType<'_>, out: InputType<'_>) -> CopyFileReturnType {
    let mut state: CopyFileState = CopyFileState::default();
    copy_file_with_state(in_, out, &mut state)
}

/// The size of a block for `is_worth_cloning`, at most. NFS says up to 1 MB, and copies on the server.
#[cfg(any(target_os = "linux", target_os = "android"))]
pub const MOST_IN_ONE_BLOCK: u64 = 64 * 1024;

/// Whether a copy of the file should share its blocks, by `FICLONE` or `copy_file_range()`.
///
/// XFS keeps the caller waiting until the source is on the disk first, about 1 ms. So a file of at most one block that may
/// not be there yet is copied. Once it is, a clone takes half the time of a copy.
#[cfg(any(target_os = "linux", target_os = "android"))]
#[inline]
pub fn is_worth_cloning(source: &crate::Stat) -> bool {
    let size = source.st_size as u64;
    size == 0
        || size > (source.st_blksize as u64).min(MOST_IN_ONE_BLOCK)
        || !has_changed_lately(source.st_ctime as i64, bun_core::time::timestamp())
}

/// Both in seconds. `changed_at` is `st_ctime`: nothing can set that, where an unpacked file can be new and have a
/// modification time of years ago.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn has_changed_lately(changed_at: i64, now: i64) -> bool {
    // The kernel writes what is 30 seconds old, and looks for it every 5.
    const ON_DISK_AFTER: i64 = 60;
    // Where the clock was set back, it can be later than now. Nothing is known about such a file.
    (0..ON_DISK_AFTER).contains(&(now - changed_at))
}

static CAN_USE_COPY_FILE_RANGE: AtomicI32 = AtomicI32::new(0);

#[inline]
pub fn disable_copy_file_range_syscall() {
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        return;
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    CAN_USE_COPY_FILE_RANGE.store(-1, Ordering::Relaxed);
}

pub fn can_use_copy_file_range_syscall() -> bool {
    let result = CAN_USE_COPY_FILE_RANGE.load(Ordering::Relaxed);
    if result == 0 {
        // This flag mostly exists to make other code more easily testable.
        if bun_core::env_var::BUN_CONFIG_DISABLE_COPY_FILE_RANGE
            .get()
            .unwrap_or(false)
        {
            bun_core::scoped_log!(
                debug,
                "copy_file_range is disabled by BUN_CONFIG_DISABLE_COPY_FILE_RANGE"
            );
            CAN_USE_COPY_FILE_RANGE.store(-1, Ordering::Relaxed);
            return false;
        }

        if kernel_at_least(4, 5) {
            bun_core::scoped_log!(debug, "copy_file_range is supported");
            CAN_USE_COPY_FILE_RANGE.store(1, Ordering::Relaxed);
            return true;
        } else {
            bun_core::scoped_log!(debug, "copy_file_range is NOT supported");
            CAN_USE_COPY_FILE_RANGE.store(-1, Ordering::Relaxed);
            return false;
        }
    }

    result == 1
}

pub(crate) static CAN_USE_IOCTL_FICLONE_: AtomicI32 = AtomicI32::new(0);

/// Whether the file system or the kernel has no `FICLONE`. Any other error is about the two files: they are on different mounts
/// (`EXDEV`), the same file (`EINVAL`), or one is immutable (`EPERM`) or used for swapping (`ETXTBSY`).
#[cfg(any(target_os = "linux", target_os = "android"))]
pub fn is_ficlone_unsupported(errno: E) -> bool {
    // On Linux EOPNOTSUPP == ENOTSUP.
    matches!(errno, E::ENOTTY | E::ENOTSUP | E::ENOSYS)
}

#[inline]
pub fn disable_ioctl_ficlone() {
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        return;
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    CAN_USE_IOCTL_FICLONE_.store(-1, Ordering::Relaxed);
}

pub fn can_use_ioctl_ficlone() -> bool {
    let result = CAN_USE_IOCTL_FICLONE_.load(Ordering::Relaxed);
    if result == 0 {
        // This flag mostly exists to make other code more easily testable.
        if bun_core::env_var::BUN_CONFIG_DISABLE_ioctl_ficlonerange
            .get()
            .unwrap_or(false)
        {
            bun_core::scoped_log!(
                debug,
                "ioctl_ficlonerange is disabled by BUN_CONFIG_DISABLE_ioctl_ficlonerange"
            );
            CAN_USE_IOCTL_FICLONE_.store(-1, Ordering::Relaxed);
            return false;
        }

        if kernel_at_least(4, 5) {
            bun_core::scoped_log!(debug, "ioctl_ficlonerange is supported");
            CAN_USE_IOCTL_FICLONE_.store(1, Ordering::Relaxed);
            return true;
        } else {
            bun_core::scoped_log!(debug, "ioctl_ficlonerange is NOT supported");
            CAN_USE_IOCTL_FICLONE_.store(-1, Ordering::Relaxed);
            return false;
        }
    }

    result == 1
}

// Only the
// posix paths call the fns below, so c_int is sufficient here.
#[allow(non_camel_case_types)]
#[cfg(not(windows))]
type fd_t = core::ffi::c_int;

#[cfg(any(target_os = "linux", target_os = "android"))]
pub(crate) fn copy_file_range(
    in_: fd_t,
    out: fd_t,
    len: usize,
    flags: u32,
    copy_file_state: &mut CopyFileState,
) -> crate::Result<usize> {
    if can_use_copy_file_range_syscall()
        && !copy_file_state.contains(LinuxCopyFileState::HAS_SEEN_EXDEV)
        && !copy_file_state.contains(LinuxCopyFileState::HAS_COPY_FILE_RANGE_FAILED)
    {
        loop {
            let rc = crate::linux::copy_file_range(in_, out, None, len, flags);
            crate::syslog!("copy_file_range({}, {}, {}) = {}", in_, out, len, rc);
            match crate::get_errno(rc) {
                E::SUCCESS => return Ok(rc as usize),
                // these may not be regular files, try fallback
                E::EINVAL => {
                    copy_file_state.insert(LinuxCopyFileState::HAS_COPY_FILE_RANGE_FAILED);
                }
                // support for cross-filesystem copy added in Linux 5.3
                // and even then, it is frequently not supported.
                E::EXDEV => {
                    copy_file_state.insert(LinuxCopyFileState::HAS_SEEN_EXDEV);
                    copy_file_state.insert(LinuxCopyFileState::HAS_COPY_FILE_RANGE_FAILED);
                }
                // syscall added in Linux 4.5, use fallback
                // On Linux EOPNOTSUPP == ENOTSUP.
                E::ENOTSUP | E::ENOSYS => {
                    copy_file_state.insert(LinuxCopyFileState::HAS_COPY_FILE_RANGE_FAILED);
                    bun_core::scoped_log!(debug, "copy_file_range is NOT supported");
                    CAN_USE_COPY_FILE_RANGE.store(-1, Ordering::Relaxed);
                }
                E::EINTR => continue,
                _ => {
                    // failed for some other reason
                    copy_file_state.insert(LinuxCopyFileState::HAS_COPY_FILE_RANGE_FAILED);
                }
            }
            break;
        }
    }

    while !copy_file_state.contains(LinuxCopyFileState::HAS_SENDFILE_FAILED) {
        let rc = crate::linux::sendfile(out, in_, None, len);
        crate::syslog!("sendfile({}, {}, {}) = {}", in_, out, len, rc);
        match crate::get_errno(rc) {
            E::SUCCESS => return Ok(rc as usize),
            E::EINTR => continue,
            // these may not be regular files, try fallback
            E::EINVAL => {
                copy_file_state.insert(LinuxCopyFileState::HAS_SENDFILE_FAILED);
            }
            // This shouldn't happen?
            E::EXDEV => {
                copy_file_state.insert(LinuxCopyFileState::HAS_SEEN_EXDEV);
                copy_file_state.insert(LinuxCopyFileState::HAS_SENDFILE_FAILED);
            }
            // they might not support it
            // On Linux EOPNOTSUPP == ENOTSUP.
            E::ENOTSUP | E::ENOSYS => {
                copy_file_state.insert(LinuxCopyFileState::HAS_SENDFILE_FAILED);
            }
            _ => {
                // failed for some other reason, fallback to read-write loop
                copy_file_state.insert(LinuxCopyFileState::HAS_SENDFILE_FAILED);
            }
        }
        break;
    }

    if !copy_file_state.contains(LinuxCopyFileState::HAS_HINTED_SEQUENTIAL) {
        copy_file_state.insert(LinuxCopyFileState::HAS_HINTED_SEQUENTIAL);
        // The read/write loop below is called once per 32 KiB chunk; hint once
        // up front so the kernel doubles its readahead window. Best-effort.
        let _ = crate::safe_libc::posix_fadvise(in_, 0, 0, libc::POSIX_FADV_SEQUENTIAL);
    }

    copy_file_read_write_loop(in_, out, len)
}

#[cfg(not(windows))]
pub(crate) fn copy_file_read_write_loop(in_: fd_t, out: fd_t, len: usize) -> crate::Result<usize> {
    let mut stack_buf = [const { MaybeUninit::uninit() }; 8 * 4096];
    let adjusted_count = stack_buf.len().min(len);
    let mut buf = BorrowedBuf::from(&mut stack_buf[..adjusted_count]);
    let amt_read = crate::read_buf(Fd::from_native(in_ as _), buf.unfilled())?;
    let mut remain = buf.filled();
    while !remain.is_empty() {
        match crate::write(Fd::from_native(out as _), remain)? {
            0 => break,
            wrote => remain = &remain[wrote..],
        }
    }
    Ok(amt_read - remain.len())
}

/// Same probe as `bun_analytics::generate_header::generate_platform::kernel_version()`,
/// routed through `bun_core::linux_kernel_version()` so this crate stays leaf.
/// Compare is lexicographic on major→minor→patch, with patch defaulting to 0
/// in the comparand.
#[inline]
fn kernel_at_least(major: u32, minor: u32) -> bool {
    let v = bun_core::linux_kernel_version();
    (v.major, v.minor, v.patch) >= (major, minor, 0)
}

#[cfg(all(test, any(target_os = "linux", target_os = "android")))]
mod tests {
    use super::*;

    #[test]
    fn a_small_file_is_cloned_once_it_is_on_the_disk() {
        let now = bun_core::time::timestamp();
        let source = |size: i64, block: i64, changed_at: i64| {
            let mut stat: crate::Stat = bun_core::ffi::zeroed();
            stat.st_size = size;
            stat.st_blksize = block as _;
            stat.st_ctime = changed_at as _;
            stat
        };
        for changed_at in [now, now - 30] {
            assert!(!is_worth_cloning(&source(1, 4096, changed_at)));
            assert!(!is_worth_cloning(&source(4096, 4096, changed_at)));
            // More than one block, or a size that may be unknown.
            assert!(is_worth_cloning(&source(4097, 4096, changed_at)));
            assert!(is_worth_cloning(&source(0, 4096, changed_at)));
            assert!(!is_worth_cloning(&source(64 * 1024, 1 << 20, changed_at)));
            assert!(is_worth_cloning(&source(
                64 * 1024 + 1,
                1 << 20,
                changed_at
            )));
        }
        for changed_at in [now - 120, now - 86400, 0, now + 3600] {
            assert!(is_worth_cloning(&source(1, 4096, changed_at)));
            assert!(is_worth_cloning(&source(4096, 4096, changed_at)));
        }
    }
}
