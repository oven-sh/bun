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

/// For the calling thread. Async-signal-safe.
pub fn unblock(sig: c_int) {
    let mut set: sigset_t = crate::ffi::zeroed();
    sigemptyset(&mut set);
    sigaddset(&mut set, sig);
    // SAFETY: it reads `set`, and takes null for the old mask.
    unsafe { libc::pthread_sigmask(libc::SIG_UNBLOCK, &raw const set, core::ptr::null_mut()) };
}
