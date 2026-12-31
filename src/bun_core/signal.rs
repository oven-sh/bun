use core::ffi::c_int;

use libc::{sighandler_t, sigset_t};

/// `SIG_DFL`.
#[repr(transparent)]
pub struct DefaultAction(libc::sigaction);

impl Default for DefaultAction {
    fn default() -> Self {
        const { assert!(libc::SIG_DFL == 0) };
        Self(crate::ffi::zeroed())
    }
}

/// What `sigaction` reads. It hides `sa_restorer`, a function pointer that safe code could call.
#[repr(transparent)]
pub struct CurrentAction(libc::sigaction);

impl Default for CurrentAction {
    fn default() -> Self {
        Self(crate::ffi::zeroed())
    }
}

impl CurrentAction {
    pub fn handler(&self) -> sighandler_t {
        self.0.sa_sigaction
    }

    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    pub fn flags(&self) -> c_int {
        self.0.sa_flags
    }
}

unsafe extern "C" {
    pub safe fn sigemptyset(set: &mut sigset_t) -> c_int;
    pub safe fn sigaddset(set: &mut sigset_t, sig: c_int) -> c_int;
    pub safe fn sigaction(
        sig: c_int,
        new: Option<&DefaultAction>,
        old: Option<&mut CurrentAction>,
    ) -> c_int;
}

/// The signals by which a person or another process ends this one, if it lets them.
const INTERRUPTIONS: [c_int; 5] = [
    libc::SIGINT,
    libc::SIGTERM,
    libc::SIGQUIT,
    libc::SIGHUP,
    libc::SIGXCPU,
];

/// Only replaces `from`: a signal that the program handles or ignores stays as it is.
///
/// # Safety
/// The kernel may call `to` at any time.
pub unsafe fn replace_interruption_handlers(from: sighandler_t, to: sighandler_t) {
    for signal in INTERRUPTIONS {
        let mut current = CurrentAction::default();
        if sigaction(signal, None, Some(&mut current)) != 0 || current.handler() != from {
            continue;
        }
        let mut action: libc::sigaction = crate::ffi::zeroed();
        action.sa_sigaction = to;
        action.sa_flags = libc::SA_RESTART;
        sigemptyset(&mut action.sa_mask);
        // SAFETY: both point to valid memory.
        unsafe { libc::sigaction(signal, &raw const action, core::ptr::null_mut()) };
    }
}

/// Skips the signals that libc keeps for itself, as glibc does since 2.34. Async-signal-safe.
pub fn raise(sig: c_int) {
    #[cfg(any(target_env = "gnu", target_os = "android"))]
    if (32..libc::SIGRTMIN()).contains(&sig) {
        return;
    }
    // SAFETY: any process can send the others, so whoever installed a handler expects them at any time.
    unsafe { libc::raise(sig) };
}

/// For the calling thread. Async-signal-safe.
pub fn unblock(sig: c_int) {
    let mut set: sigset_t = crate::ffi::zeroed();
    sigemptyset(&mut set);
    sigaddset(&mut set, sig);
    // SAFETY: it reads `set`, and takes null for the old mask.
    unsafe { libc::pthread_sigmask(libc::SIG_UNBLOCK, &raw const set, core::ptr::null_mut()) };
}
