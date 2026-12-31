//! Raw Linux syscalls (no libc trampoline).
//!
//! Every function here issues the kernel
//! syscall directly (inline asm, or libc's thin `syscall(2)`) instead of
//! going through glibc's `open(3)`/`read(3)`/etc wrappers. This eliminates the
//! PLT hop, the `errno` TLS write, and the pthread cancellation-point check
//! that glibc adds to every blocking syscall.
//!
//! Return convention: `Result<T, i32>` where the `Err` arm is the *positive*
//! kernel errno (e.g. `libc::EINTR == 4`). Callers map this straight into
//! `bun_sys::Error::from_code_int(e, tag)` — same shape as the existing
//! `Maybe<T>` plumbing, just without the `last_errno()` round-trip.
//!
//! EINTR retry is handled here so callers don't need to loop.
//!
//! Android: bionic is just another userspace libc on the same Linux kernel —
//! every raw syscall here is identical. Rust splits `target_os` into
//! `linux`/`android`, so the gate must list both.
#![cfg(any(target_os = "linux", target_os = "android"))]

use core::ffi::c_char;
use core::mem::MaybeUninit;

use crate::{Fd, IoVec, IoVecMut, Mode};
use bun_core::ZStr;

// ──────────────────────────────────────────────────────────────────────────
// Glue
// ──────────────────────────────────────────────────────────────────────────

#[inline]
fn c_path(path: &ZStr) -> *const c_char {
    debug_assert!(
        !bun_core::strings::contains_char(path, 0),
        "interior NUL would truncate the C view",
    );
    path.as_ptr()
}

/// Read the calling thread's `errno`. Canonical target_os→symbol ladder lives
/// in `bun_core::ffi` (already a safe wrapper over `__errno_location()`), so
/// this is just a local re-export — no caller obligation.
#[inline(always)]
fn errno() -> i32 {
    bun_core::ffi::errno()
}

#[inline(always)]
#[cfg(all(target_os = "linux", not(miri)))]
fn fd_register(fd: i32) -> usize {
    debug_assert!(fd >= 0 || fd == libc::AT_FDCWD, "invalid fd {fd}");
    fd as u32 as usize
}

/// For a syscall without a path. `-errno` on failure.
#[inline(always)]
#[cfg(all(target_os = "linux", not(miri)))]
unsafe fn syscall(number: libc::c_long, fd: i32, [b, c, d]: [usize; 3]) -> isize {
    let result;
    let a = fd_register(fd);
    // SAFETY: the caller passes what the syscall takes, and memory that it may read or write.
    unsafe {
        #[cfg(target_arch = "x86_64")]
        core::arch::asm!(
            "syscall", inlateout("rax") number as isize => result,
            in("rdi") a, in("rsi") b, in("rdx") c, in("r10") d,
            lateout("rcx") _, lateout("r11") _, options(nostack, preserves_flags),
        );
        #[cfg(target_arch = "aarch64")]
        core::arch::asm!(
            "svc 0", in("x8") number,
            inlateout("x0") a => result, in("x1") b, in("x2") c, in("x3") d,
            options(nostack, preserves_flags),
        );
    }
    result
}

/// [`syscall`] with a path. Gives up the registers that the kernel keeps: PRoot (Termux) leaves them changed.
#[inline(always)]
#[cfg(all(target_os = "linux", not(miri)))]
unsafe fn syscall_at(number: libc::c_long, dir: Fd, path: &ZStr, [c, d]: [usize; 2]) -> isize {
    let result;
    let dir = fd_register(dir.native());
    // SAFETY: as in `syscall`, and `path` is NUL-terminated.
    unsafe {
        #[cfg(target_arch = "x86_64")]
        core::arch::asm!(
            "syscall", inlateout("rax") number as isize => result,
            inlateout("rdi") dir => _, inlateout("rsi") c_path(path) => _, inlateout("rdx") c => _,
            inlateout("r10") d => _, lateout("r8") _, lateout("r9") _,
            lateout("rcx") _, lateout("r11") _, options(nostack, preserves_flags),
        );
        #[cfg(target_arch = "aarch64")]
        core::arch::asm!(
            "svc 0", inlateout("x8") number => _,
            inlateout("x0") dir => result, inlateout("x1") c_path(path) => _, inlateout("x2") c => _,
            inlateout("x3") d => _, lateout("x4") _, lateout("x5") _,
            options(nostack, preserves_flags),
        );
    }
    result
}

/// `$raw`, or `$libc` on Android, where people preload shims (#39060), and under Miri. `-errno` on failure.
macro_rules! raw_or_libc {
    ($raw:expr, $libc:expr $(,)?) => {
        cfg_select! {
            all(target_os = "linux", not(miri)) => $raw,
            _ => match $libc as isize {
                -1 => -(errno() as isize),
                result => result,
            },
        }
    };
}

#[inline(always)]
fn once(result: isize) -> Result<usize, i32> {
    usize::try_from(result).map_err(|_| -result as i32)
}

/// EINTR-retry a call that returns `-errno`.
#[inline(always)]
fn retry(mut f: impl FnMut() -> isize) -> Result<usize, i32> {
    loop {
        let result = f();
        if result != -(libc::EINTR as isize) {
            return once(result);
        }
    }
}

#[inline(always)]
fn to_fd(fd: usize) -> Fd {
    Fd::from_native(fd as i32)
}

// ──────────────────────────────────────────────────────────────────────────
// Hot path: open / openat / read / write / close / pread / pwrite
// ──────────────────────────────────────────────────────────────────────────

#[inline]
pub(crate) fn openat(dir: Fd, path: &ZStr, flags: i32, mode: Mode) -> Result<Fd, i32> {
    let mode = mode & !libc::S_IFMT;
    // SAFETY: `path` is NUL-terminated.
    retry(|| unsafe {
        raw_or_libc!(
            syscall_at(
                libc::SYS_openat,
                dir,
                path,
                [flags as u32 as usize, mode as usize]
            ),
            libc::openat(dir.native(), c_path(path), flags, mode),
        )
    })
    .map(to_fd)
}

/// Android's seccomp answers `openat2`/`fchmodat2` with SIGSYS; Termux runs the linux build.
pub(crate) fn is_android_kernel() -> bool {
    static CACHED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *CACHED.get_or_init(|| {
        let release = bun_core::ffi::c_field_bytes(&bun_core::ffi::cached_uname().release);
        cfg!(target_os = "android")
            || bun_core::strings::contains_case_insensitive_ascii(release, b"android")
            || bun_core::env_var::ANDROID_ROOT::get_not_empty().is_some_and(|root| {
                let linker = [root, b"/bin/linker64\0"].concat();
                faccessat(Fd::cwd(), ZStr::from_slice_with_nul(&linker), libc::F_OK).is_ok()
            })
    })
}

bitflags::bitflags! {
    /// `RESOLVE_*` of `<linux/openat2.h>`, which the `libc` crate lacks for Android.
    #[derive(Clone, Copy)]
    pub(crate) struct ResolveFlags: u64 {
        const NO_MAGICLINKS = 0x02;
        const NO_SYMLINKS = 0x04;
        const BENEATH = 0x08;
        const IN_ROOT = 0x10;
        const CACHED = 0x20;
    }
}

#[cfg(target_os = "linux")]
const _: () = assert!(
    ResolveFlags::NO_MAGICLINKS.bits() == libc::RESOLVE_NO_MAGICLINKS
        && ResolveFlags::NO_SYMLINKS.bits() == libc::RESOLVE_NO_SYMLINKS
        && ResolveFlags::BENEATH.bits() == libc::RESOLVE_BENEATH
        && ResolveFlags::IN_ROOT.bits() == libc::RESOLVE_IN_ROOT
        && ResolveFlags::CACHED.bits() == libc::RESOLVE_CACHED
);

#[inline]
pub(crate) fn openat2(
    dir: Fd,
    path: &ZStr,
    flags: i32,
    mode: Mode,
    resolve: ResolveFlags,
) -> Result<Fd, i32> {
    use bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH as DISABLED;
    if is_android_kernel() || DISABLED.get().unwrap_or(false) {
        return Err(libc::ENOSYS);
    }
    #[repr(C)]
    struct OpenHow {
        flags: u64,
        mode: u64,
        resolve: u64,
    }
    let how = OpenHow {
        flags: u64::from(flags as u32),
        mode: u64::from(mode & !libc::S_IFMT),
        resolve: resolve.bits(),
    };
    let (how, size) = (&raw const how, size_of::<OpenHow>());
    // SAFETY: `path` is NUL-terminated, and `how` is readable for `size` bytes.
    retry(|| unsafe {
        raw_or_libc!(
            syscall_at(
                libc::SYS_openat2,
                dir,
                path,
                [how.expose_provenance(), size]
            ),
            libc::syscall(libc::SYS_openat2, dir.native(), c_path(path), how, size),
        )
    })
    .map(to_fd)
}

#[inline]
pub(crate) fn read(fd: Fd, buf: &mut [MaybeUninit<u8>]) -> Result<usize, i32> {
    let (fd, ptr, len) = (fd.native(), buf.as_mut_ptr(), buf.len());
    // SAFETY: `buf` is writable for `len` bytes.
    retry(|| unsafe {
        raw_or_libc!(
            syscall(libc::SYS_read, fd, [ptr.expose_provenance(), len, 0]),
            libc::read(fd, ptr.cast(), len),
        )
    })
}

#[inline]
pub(crate) fn write(fd: Fd, buf: &[u8]) -> Result<usize, i32> {
    let (fd, ptr, len) = (fd.native(), buf.as_ptr(), buf.len());
    // SAFETY: `buf` is readable for `len` bytes.
    retry(|| unsafe {
        raw_or_libc!(
            syscall(libc::SYS_write, fd, [ptr.expose_provenance(), len, 0]),
            libc::write(fd, ptr.cast(), len),
        )
    })
}

#[inline]
pub(crate) fn pread(fd: Fd, buf: &mut [MaybeUninit<u8>], off: i64) -> Result<usize, i32> {
    let (fd, ptr, len) = (fd.native(), buf.as_mut_ptr(), buf.len());
    // SAFETY: `buf` is writable for `len` bytes.
    retry(|| unsafe {
        raw_or_libc!(
            syscall(
                libc::SYS_pread64,
                fd,
                [ptr.expose_provenance(), len, off as usize]
            ),
            libc::pread(fd, ptr.cast(), len, off),
        )
    })
}

#[inline]
pub(crate) fn pwrite(fd: Fd, buf: &[u8], off: i64) -> Result<usize, i32> {
    let (fd, ptr, len) = (fd.native(), buf.as_ptr(), buf.len());
    // SAFETY: `buf` is readable for `len` bytes.
    retry(|| unsafe {
        raw_or_libc!(
            syscall(
                libc::SYS_pwrite64,
                fd,
                [ptr.expose_provenance(), len, off as usize]
            ),
            libc::pwrite(fd, ptr.cast(), len, off),
        )
    })
}

/// `close(2)` — single shot, never retried (Linux may have already released
/// the fd on EINTR; retrying could close a racing thread's new fd). Returns
/// `Err(EBADF)` etc. on failure; callers only surface `EBADF`.
#[inline]
pub(crate) fn close(fd: i32) -> Result<(), i32> {
    // This is *not* the glibc `close(3)` wrapper: `syscall(2)`
    // is a thin register-shuffle + `syscall` instruction with no pthread
    // cancellation point and no per-call PLT entry beyond `syscall` itself.
    // glibc still translates the kernel `-errno` return into `-1`+TLS-errno,
    // so decode via `last_errno`-equivalent here.
    // Tests interpose `syscall()` to watch or fail this, `getdents64` and `epoll_ctl`.
    // SAFETY: raw `close(2)`; `fd` is caller-owned (or already invalid, which
    // is exactly the EBADF case we want to detect).
    let rc = unsafe { libc::syscall(libc::SYS_close, fd) };
    if rc == 0 { Ok(()) } else { Err(errno()) }
}

// ──────────────────────────────────────────────────────────────────────────
// stat family — write into `libc::stat` so the public `bun_sys::Stat` alias
// stays unchanged for downstream callers.
// ──────────────────────────────────────────────────────────────────────────

// The syscalls write the `struct stat` of the kernel's `asm/stat.h`, which every libc copies on x86_64 and aarch64.
const _: () = assert!(
    size_of::<libc::stat>()
        == cfg_select! {
            target_arch = "x86_64" => 144,
            target_arch = "aarch64" => 128,
        }
);

/// `f` has to fill its argument unless it fails.
#[inline(always)]
unsafe fn retry_stat(mut f: impl FnMut(*mut libc::stat) -> isize) -> Result<libc::stat, i32> {
    let mut stat = MaybeUninit::uninit();
    retry(|| f(stat.as_mut_ptr()))?;
    // SAFETY: `f` did not fail.
    Ok(unsafe { stat.assume_init() })
}

#[inline]
pub(crate) fn fstat(fd: Fd) -> Result<libc::stat, i32> {
    let fd = fd.native();
    // SAFETY: `out` is writable, and the call fills it.
    unsafe {
        retry_stat(|out| {
            raw_or_libc!(
                syscall(libc::SYS_fstat, fd, [out.expose_provenance(), 0, 0]),
                libc::fstat(fd, out),
            )
        })
    }
}

#[inline]
pub(crate) fn stat(path: &ZStr) -> Result<libc::stat, i32> {
    fstatat(Fd::cwd(), path, 0)
}

#[inline]
pub(crate) fn lstat(path: &ZStr) -> Result<libc::stat, i32> {
    fstatat(Fd::cwd(), path, libc::AT_SYMLINK_NOFOLLOW)
}

#[inline]
pub(crate) fn fstatat(dir: Fd, path: &ZStr, flags: i32) -> Result<libc::stat, i32> {
    // SAFETY: `path` is NUL-terminated. `out` is writable, and the call fills it.
    unsafe {
        retry_stat(|out| {
            raw_or_libc!(
                syscall_at(
                    libc::SYS_newfstatat,
                    dir,
                    path,
                    [out.expose_provenance(), flags as u32 as usize]
                ),
                libc::fstatat(dir.native(), c_path(path), out, flags),
            )
        })
    }
}

/// `faccessat(2)`, the syscall without a `flags` argument. Do not use glibc's
/// `faccessat()` for this: glibc 2.33+ issues `faccessat2` first even for
/// `flags == 0` and falls back on ENOSYS only, so a seccomp filter that
/// answers the newer call with any other errno (EPERM from a profile written
/// before Linux 5.8) fails every check. Bionic's is already flag-less.
#[inline]
pub(crate) fn faccessat(dir: Fd, path: &ZStr, mode: i32) -> Result<(), i32> {
    // SAFETY: `path` is NUL-terminated.
    retry(|| unsafe {
        raw_or_libc!(
            syscall_at(libc::SYS_faccessat, dir, path, [mode as u32 as usize, 0]),
            libc::faccessat(dir.native(), c_path(path), mode, 0),
        )
    })
    .map(drop)
}

// ──────────────────────────────────────────────────────────────────────────
// vectored I/O
//
// The raw pointer goes straight to the kernel via `libc::syscall`.
// `syscall(2)` is a thin
// register-shuffle (no PLT entry per call, no pthread cancellation point);
// glibc translates the kernel `-errno` to `-1`+TLS-errno, which `sys_retry`
// decodes.
// ──────────────────────────────────────────────────────────────────────────

/// EINTR-retry a raw `libc::syscall` returning a byte count. The closure
/// itself carries any FFI `unsafe`; the retry loop is pure control flow.
#[inline(always)]
fn sys_retry(mut f: impl FnMut() -> libc::c_long) -> Result<usize, i32> {
    loop {
        let rc = f();
        if rc >= 0 {
            return Ok(rc as usize);
        }
        let e = errno();
        if e == libc::EINTR {
            continue;
        }
        return Err(e);
    }
}

/// Raw `readv(2)`.
#[inline]
pub(crate) fn readv(fd: Fd, vecs: &[IoVecMut<'_>]) -> Result<usize, i32> {
    let (raw, n) = (IoVecMut::as_raw(vecs), vecs.len());
    // SAFETY: `n` buffers, which may be written.
    sys_retry(|| unsafe { libc::syscall(libc::SYS_readv, fd.native(), raw, n) })
}

/// Raw `writev(2)`.
#[inline]
pub(crate) fn writev(fd: Fd, vecs: &[IoVec<'_>]) -> Result<usize, i32> {
    let (raw, n) = (IoVec::as_raw(vecs), vecs.len());
    // SAFETY: `n` buffers, which may be read.
    sys_retry(|| unsafe { libc::syscall(libc::SYS_writev, fd.native(), raw, n) })
}

/// As in glibc's `LO_HI_LONG`. On LP64 the kernel's `pos_from_hilo` shifts it out.
#[inline(always)]
fn high_half(off: i64) -> libc::c_long {
    ((off as u64) >> 32) as libc::c_long
}

/// Raw `preadv(2)`.
#[inline]
pub(crate) fn preadv(fd: Fd, vecs: &[IoVecMut<'_>], off: i64) -> Result<usize, i32> {
    let (raw, n) = (IoVecMut::as_raw(vecs), vecs.len());
    let hi = high_half(off);
    // SAFETY: `n` buffers, which may be written.
    sys_retry(|| unsafe { libc::syscall(libc::SYS_preadv, fd.native(), raw, n, off, hi) })
}

/// Raw `pwritev(2)`.
#[inline]
pub(crate) fn pwritev(fd: Fd, vecs: &[IoVec<'_>], off: i64) -> Result<usize, i32> {
    let (raw, n) = (IoVec::as_raw(vecs), vecs.len());
    let hi = high_half(off);
    // SAFETY: `n` buffers, which may be read.
    sys_retry(|| unsafe { libc::syscall(libc::SYS_pwritev, fd.native(), raw, n, off, hi) })
}

// ──────────────────────────────────────────────────────────────────────────
// Linux-only kernel features (epoll / pidfd / copy_file_range / sendfile /
// getdents64). These keep the *libc-convention* return shape (`-1` on error
// with thread-local errno set) so existing callers in `bun_io`/`bun_runtime`
// that decode via `GetErrno for isize` continue to work unchanged. The syscall
// itself is raw; glibc's `syscall(2)` trampoline writes thread-local errno on
// `-errno` returns, which callers decode via `GetErrno for isize`.
// ──────────────────────────────────────────────────────────────────────────

/// Raw `read(2)` — libc-convention return (for `linux::read`).
#[inline]
pub(crate) fn read_raw(fd: i32, buf: &mut [u8]) -> isize {
    // SAFETY: `buf` is writable for `buf.len()` bytes; the kernel validates `fd`.
    unsafe { libc::syscall(libc::SYS_read, fd, buf.as_mut_ptr(), buf.len()) as isize }
}

/// Raw `epoll_ctl(2)` — libc-convention return.
///
/// # Safety
/// As for `linux::epoll_ctl`.
#[inline]
pub(crate) unsafe fn epoll_ctl(
    epfd: i32,
    op: i32,
    fd: i32,
    event: Option<&libc::epoll_event>,
) -> i32 {
    let event = event.map_or(core::ptr::null(), core::ptr::from_ref);
    // SAFETY: the kernel validates `epfd`/`op`/`fd`; `event` is live, or null, which is
    // EFAULT for every `op` but CTL_DEL. The caller answers for `event.u64`.
    unsafe { libc::syscall(libc::SYS_epoll_ctl, epfd, op, fd, event) as i32 }
}

/// Raw `sendfile(2)` — libc-convention return.
#[inline]
pub(crate) fn sendfile(out_fd: i32, in_fd: i32, offset: Option<&mut i64>, count: usize) -> isize {
    // libc 0.2.186 omits `SYS_sendfile` from its aarch64 syscall tables (gnu,
    // musl, *and* android — every other arch has it). The
    // generic-syscall ABI (aarch64/riscv64/loongarch64) places `sendfile` at
    // 71; the legacy ABIs that *do* have the constant differ, so the polyfill
    // is aarch64-only and the rest still come from `libc`.
    #[cfg(target_arch = "aarch64")]
    const SYS_SENDFILE: libc::c_long = 71;
    #[cfg(not(target_arch = "aarch64"))]
    const SYS_SENDFILE: libc::c_long = libc::SYS_sendfile;

    let offset = offset.map_or(core::ptr::null_mut(), core::ptr::from_mut);
    // SAFETY: the kernel validates the fds; `offset` is null or live.
    unsafe { libc::syscall(SYS_SENDFILE, out_fd, in_fd, offset, count) as isize }
}

/// Where `copy_file_range` reads and writes, in place of the file positions. It advances both.
#[derive(Default)]
pub struct CopyOffsets {
    input: i64,
    output: i64,
}

/// Raw `copy_file_range(2)` — libc-convention return.
#[inline]
pub(crate) fn copy_file_range(
    in_: i32,
    out: i32,
    offsets: Option<&mut CopyOffsets>,
    len: usize,
    flags: u32,
) -> isize {
    let (off_in, off_out) = match offsets {
        Some(offsets) => (&raw mut offsets.input, &raw mut offsets.output),
        None => (core::ptr::null_mut(), core::ptr::null_mut()),
    };
    // SAFETY: the kernel validates the fds; each offset is null or live.
    unsafe {
        libc::syscall(
            libc::SYS_copy_file_range,
            in_,
            off_in,
            out,
            off_out,
            len,
            flags as libc::c_long,
        ) as isize
    }
}

/// As [`copy_file_range`], but only the input has a place of its own: `out` is written at its file position.
#[inline]
pub fn copy_file_range_from(in_: i32, position: &mut i64, out: i32, len: usize) -> isize {
    let off_out = core::ptr::null_mut::<i64>();
    // SAFETY: the kernel validates the fds; `position` is live.
    unsafe {
        libc::syscall(
            libc::SYS_copy_file_range,
            in_,
            &raw mut *position,
            out,
            off_out,
            len,
            0 as libc::c_long,
        ) as isize
    }
}

/// `pidfd_open(2)` — `Result` shape (caller maps to `bun_sys::Error`).
#[inline]
pub(crate) fn pidfd_open(pid: i32, flags: u32) -> Result<Fd, i32> {
    if pid <= 0 {
        return Err(libc::EINVAL);
    }
    // SAFETY: the kernel validates both.
    once(unsafe {
        raw_or_libc!(
            syscall(libc::SYS_pidfd_open, pid, [flags as usize, 0, 0]),
            libc::syscall(libc::SYS_pidfd_open, pid, flags),
        )
    })
    .map(to_fd)
}

#[inline]
pub(crate) fn pidfd_send_signal(pidfd: Fd, signal: u8) -> Result<(), i32> {
    let (fd, signal) = (pidfd.native(), usize::from(signal));
    // SAFETY: the kernel validates both, and the `siginfo_t` is null.
    once(unsafe {
        raw_or_libc!(
            syscall(libc::SYS_pidfd_send_signal, fd, [signal, 0, 0]),
            libc::syscall(libc::SYS_pidfd_send_signal, fd, signal, 0usize, 0usize),
        )
    })
    .map(drop)
}

/// `getdents64(2)` into a caller-provided byte buffer — libc-convention return
/// (matches the existing `WrappedIterator` parser which decodes the raw
/// `linux_dirent64` records itself).
#[inline]
pub(crate) fn getdents64(fd: Fd, buf: &mut [MaybeUninit<u8>]) -> isize {
    let (fd, ptr) = (libc::c_long::from(fd.native()), buf.as_mut_ptr());
    // SAFETY: `buf` is writable for `buf.len()` bytes; the kernel validates `fd`.
    unsafe { libc::syscall(libc::SYS_getdents64, fd, ptr, buf.len()) as isize }
}
