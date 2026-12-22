//! Ctrl+C for a process acting as a shell for foreground children (`bun run`,
//! `bun exec`, `bun x.sh`) — bash's wait-and-cooperative-exit. The terminal
//! delivers Ctrl+C to us and the children together (same pgroup / same
//! console), so while a foreground child is alive it is the child's to handle
//! and we only note that it happened; with none alive it kills us as usual.
//! Whether that Ctrl+C then ends *us* is decided by the caller from how the
//! job exited (`child_died_of_it` / `exit_like_child`). Like bash, nothing is
//! forwarded: a SIGINT sent to this pid alone does not reach the child.

use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};
#[cfg(unix)]
use core::{
    mem::MaybeUninit,
    sync::atomic::{AtomicI32, AtomicPtr},
};

use crate::process::Status;

/// Foreground children currently alive.
static CHILDREN: AtomicU32 = AtomicU32::new(0);
/// A Ctrl+C arrived while `CHILDREN > 0` and was left to them.
static RECEIVED: AtomicBool = AtomicBool::new(false);
/// How many have been left to children so far.
static COUNT: AtomicU32 = AtomicU32::new(0);

/// Process-lifetime; the handler is inert while no `Child` is alive. Not
/// inherited by children: a caught signal resets to `SIG_DFL` on exec, and a
/// console handler routine is per-process.
pub fn install() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        #[cfg(unix)]
        // SAFETY: zeroed sigaction + a handler fn is a valid disposition.
        unsafe {
            let mut sa: libc::sigaction = bun_core::ffi::zeroed();
            sa.sa_sigaction = handler as *const () as usize;
            sa.sa_flags = libc::SA_RESTART;
            libc::sigemptyset(&raw mut sa.sa_mask);
            libc::sigaction(libc::SIGINT, &raw const sa, core::ptr::null_mut());
        }
        #[cfg(windows)]
        {
            let _ = bun_sys::windows::SetConsoleCtrlHandler(Some(handler), bun_sys::windows::TRUE);
        }
    });
}

/// An open that the shell may be waiting in.
#[cfg(unix)]
struct Opening {
    dir: i32,
    path: *const core::ffi::c_char,
    /// Set by the handler: the other end of the FIFO, or `NO_PEER`.
    peer: AtomicI32,
}
#[cfg(unix)]
impl Opening {
    const PENDING: i32 = -1;
    const NO_PEER: i32 = -2;
}
/// Alive until its opener takes it out, or until `peer` is set by the handler that took it out.
#[cfg(unix)]
static OPENING: AtomicPtr<Opening> = AtomicPtr::new(core::ptr::null_mut());

/// `openat`, or `None` when a Ctrl+C that is left to the children arrived after `count()` had
/// returned `count_before`. bash opens a redirection in the forked child, which Ctrl+C ends. Here the
/// shell itself waits until a FIFO has its other end, so the handler opens that end, even if the wait
/// has yet to begin.
#[cfg(unix)]
pub fn interruptible_openat(
    dir: bun_sys::Fd,
    path: &bun_core::ZStr,
    flags: i32,
    mode: bun_sys::Mode,
    count_before: u32,
) -> Option<bun_sys::Result<bun_sys::Fd>> {
    let opening = Opening {
        dir: dir.native(),
        path: path.as_ptr(),
        peer: AtomicI32::new(Opening::PENDING),
    };
    let this = (&raw const opening).cast_mut();
    let null = core::ptr::null_mut();
    let claimed = OPENING.compare_exchange(null, this, Ordering::SeqCst, Ordering::SeqCst);
    // The handler counts first, so it either changes the count in time or finds `opening`.
    let opened = (count() == count_before).then(|| bun_sys::openat(dir, path, flags, mode));
    if claimed.is_err() || !OPENING.swap(null, Ordering::SeqCst).is_null() {
        return opened;
    }
    // The handler may still be running, on another thread.
    while opening.peer.load(Ordering::SeqCst) == Opening::PENDING {
        std::thread::yield_now();
    }
    let peer = opening.peer.load(Ordering::SeqCst);
    if peer != Opening::NO_PEER {
        drop(bun_sys::File::from_fd(bun_sys::Fd::from_native(peer)));
    }
    if let Some(Ok(fd)) = opened {
        drop(bun_sys::File::from_fd(fd));
    }
    None
}

/// Ends the wait in `interruptible_openat`. Async-signal-safe.
#[cfg(unix)]
fn release_opening() {
    let opening = OPENING.swap(core::ptr::null_mut(), Ordering::SeqCst);
    if opening.is_null() {
        return;
    }
    // SAFETY: `opening` stays alive until `peer` is set, and `errno_ptr` is this thread's.
    unsafe {
        let errno = *bun_core::ffi::errno_ptr();
        let Opening { dir, path, .. } = *opening;
        let mut stat = MaybeUninit::<libc::stat>::uninit();
        let mut peer = Opening::NO_PEER;
        if libc::fstatat(dir, path, stat.as_mut_ptr(), 0) == 0
            && stat.assume_init_ref().st_mode & libc::S_IFMT == libc::S_IFIFO
        {
            let flags = libc::O_RDWR | libc::O_NONBLOCK | libc::O_CLOEXEC;
            let fd = libc::openat(dir, path, flags);
            if fd >= 0 {
                peer = fd;
            }
        }
        *bun_core::ffi::errno_ptr() = errno;
        (*opening).peer.store(peer, Ordering::SeqCst);
    }
}

#[cfg(unix)]
extern "C" fn handler(sig: core::ffi::c_int) {
    if CHILDREN.load(Ordering::SeqCst) > 0 {
        COUNT.fetch_add(1, Ordering::SeqCst);
        RECEIVED.store(true, Ordering::SeqCst);
        release_opening();
        return;
    }
    bun_core::Global::raise_default_action(sig);
}

#[cfg(windows)]
extern "system" fn handler(ctrl_type: bun_sys::windows::DWORD) -> bun_sys::windows::BOOL {
    if ctrl_type == bun_sys::windows::CTRL_C_EVENT && CHILDREN.load(Ordering::SeqCst) > 0 {
        COUNT.fetch_add(1, Ordering::SeqCst);
        RECEIVED.store(true, Ordering::SeqCst);
        return bun_sys::windows::TRUE;
    }
    bun_sys::windows::FALSE
}

/// A live foreground child. Enter before spawning so there is no window in
/// which a Ctrl+C kills us with the child already created.
pub struct Child(());
impl Child {
    pub fn enter() -> Self {
        CHILDREN.fetch_add(1, Ordering::SeqCst);
        Self(())
    }

    pub fn alive() -> u32 {
        CHILDREN.load(Ordering::SeqCst)
    }
}
impl Drop for Child {
    fn drop(&mut self) {
        CHILDREN.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Changes with each Ctrl+C that is left to the children.
pub fn count() -> u32 {
    COUNT.load(Ordering::SeqCst)
}

/// Whether a Ctrl+C was left to the children since the last call.
pub fn take_received() -> bool {
    RECEIVED.swap(false, Ordering::SeqCst)
}

/// `status` is that of a `Child` that just exited: did a Ctrl+C we left to it
/// kill it? (A child that raised SIGINT at itself with no Ctrl+C seen here is
/// just an exit status.)
pub fn child_died_of_it(status: &Status) -> bool {
    if !RECEIVED.load(Ordering::SeqCst) {
        return false;
    }
    #[cfg(unix)]
    return status.signal_code() == Some(bun_core::SignalCode::SIGINT);
    #[cfg(windows)]
    return matches!(status, Status::Exited(e) if e.raw == bun_sys::windows::STATUS_CONTROL_C_EXIT);
}

/// End this process the way a child killed by Ctrl+C ended.
pub fn exit_like_child() -> ! {
    #[cfg(unix)]
    bun_core::Global::raise_ignoring_panic_handler(bun_core::SignalCode::SIGINT);
    #[cfg(windows)]
    bun_core::Global::exit(bun_sys::windows::STATUS_CONTROL_C_EXIT);
}
