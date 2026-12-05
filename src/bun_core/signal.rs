use core::ffi::{c_int, c_uint, c_void};
use core::marker::PhantomData;
use core::ptr;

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

    pub fn flags(&self) -> c_int {
        self.0.sa_flags
    }
}

unsafe extern "C" {
    safe fn sigemptyset(set: &mut sigset_t) -> c_int;
    safe fn sigaddset(set: &mut sigset_t, sig: c_int) -> c_int;
    pub safe fn sigaction(
        sig: c_int,
        new: Option<&DefaultAction>,
        old: Option<&mut CurrentAction>,
    ) -> c_int;
    /// `SIGALRM` arrives in that many seconds. 0 cancels it.
    pub safe fn alarm(seconds: c_uint) -> c_uint;
    /// SAFETY: every signal of `set` is blocked.
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    pub fn sigwait(set: &sigset_t, sig: &mut c_int) -> c_int;
}

/// BunSignalActions.cpp tells Bun from a library by the return address, which a tail call from a handler would lose.
fn rule_out_tail_call<T>(result: T) {
    core::hint::black_box(result);
}

pub fn empty_set() -> sigset_t {
    let mut set = crate::ffi::zeroed();
    sigemptyset(&mut set);
    set
}

pub fn set_of(sig: c_int) -> sigset_t {
    let mut set = empty_set();
    sigaddset(&mut set, sig);
    set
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
    let set = set_of(sig);
    // SAFETY: it reads `set`, and takes null for the old mask.
    unsafe { libc::pthread_sigmask(libc::SIG_UNBLOCK, &raw const set, core::ptr::null_mut()) };
}

/// `sigprocmask`, until the result is dropped. POSIX leaves open what it does to other threads.
///
/// SAFETY: no instruction raises `sig`. The caller is no signal handler and drops the result before it returns.
pub unsafe fn block(sig: c_int) -> Blocked {
    let (set, mut previous) = (set_of(sig), empty_set());
    // SAFETY: it reads `set` and writes `previous`. The caller answers for `sig`.
    unsafe { libc::sigprocmask(libc::SIG_BLOCK, &raw const set, &raw mut previous) };
    Blocked(previous, PhantomData)
}

/// The mask that this thread had, so it is not `Send`.
#[must_use]
pub struct Blocked(sigset_t, PhantomData<*const ()>);

impl Drop for Blocked {
    fn drop(&mut self) {
        // SAFETY: it reads one `sigset_t`, the mask that the caller of `block` ran with and still may.
        rule_out_tail_call(unsafe {
            libc::sigprocmask(libc::SIG_SETMASK, &raw const self.0, ptr::null_mut())
        });
    }
}

pub type Handler = extern "C" fn(c_int);
/// The third argument is the `ucontext_t` of the code that was interrupted.
pub type HandlerWithInfo = unsafe extern "C" fn(c_int, &libc::siginfo_t, *mut c_void);

/// A `struct sigaction` whose handler has the signature that its flags say.
#[repr(transparent)]
pub struct Action(libc::sigaction);

impl Action {
    fn new(handler: sighandler_t, flags: c_int) -> Action {
        let mut action: libc::sigaction = crate::ffi::zeroed();
        action.sa_sigaction = handler;
        action.sa_flags = flags;
        action.sa_mask = empty_set();
        Action(action)
    }

    pub fn call(handler: Handler, flags: c_int) -> Action {
        Action::new(handler as sighandler_t, flags & !libc::SA_SIGINFO)
    }

    pub fn call_with_info(handler: HandlerWithInfo, flags: c_int) -> Action {
        Action::new(handler as sighandler_t, flags | libc::SA_SIGINFO)
    }

    /// `sig` waits while the handler runs.
    pub fn blocking(mut self, sig: c_int) -> Action {
        sigaddset(&mut self.0.sa_mask, sig);
        self
    }

    /// SAFETY: what this action does when `sig` arrives is sound at any point of any thread.
    pub unsafe fn install(&self, sig: c_int) {
        // SAFETY: it reads one `sigaction`. The caller answers for what it says.
        rule_out_tail_call(unsafe { libc::sigaction(sig, &raw const self.0, ptr::null_mut()) });
    }

    /// Returns the action that `sig` had. `None` if libc refuses the number.
    ///
    /// SAFETY: as [`Self::install`].
    pub unsafe fn replace(&self, sig: c_int) -> Option<Action> {
        let mut previous: libc::sigaction = crate::ffi::zeroed();
        // SAFETY: it reads one `sigaction` and writes `previous`. The caller answers for what it says.
        let rc = unsafe { libc::sigaction(sig, &raw const self.0, &raw mut previous) };
        (rc == 0).then_some(Action(previous))
    }
}

/// `signal` with `SIG_DFL`.
pub fn signal_default(sig: c_int) {
    // SAFETY: it has no handler.
    rule_out_tail_call(unsafe { libc::signal(sig, libc::SIG_DFL) });
}

/// From then on a write to a closed pipe or past the limit of the file size returns `EPIPE` or `EFBIG`.
pub fn ignore_for_failed_writes() {
    for sig in [libc::SIGPIPE, libc::SIGXFSZ] {
        // SAFETY: no handler, and no instruction raises either.
        unsafe { libc::signal(sig, libc::SIG_IGN) };
    }
}

/// Whether handlers with `SA_ONSTACK` run on the stack of the code that they interrupt on this thread.
pub fn lacks_alternate_stack() -> bool {
    let mut current = libc::stack_t {
        ss_sp: ptr::null_mut(),
        ss_flags: 0,
        ss_size: 0,
    };
    // SAFETY: it writes one `stack_t`.
    let rc = unsafe { libc::sigaltstack(ptr::null(), &raw mut current) };
    rc == 0 && current.ss_flags & libc::SS_DISABLE != 0
}

/// SAFETY: `stack` is writable, and nothing else uses it until this thread has ended or no longer has it.
pub unsafe fn set_alternate_stack(stack: *mut [u8]) -> bool {
    let stack = libc::stack_t {
        ss_sp: stack.cast(),
        ss_flags: 0,
        ss_size: stack.len(),
    };
    // SAFETY: the caller's contract.
    unsafe { libc::sigaltstack(&raw const stack, ptr::null_mut()) == 0 }
}

/// `false` if the system refuses, as while this thread runs there.
pub(crate) fn remove_alternate_stack() -> bool {
    let none = libc::stack_t {
        ss_sp: ptr::null_mut(),
        ss_flags: libc::SS_DISABLE,
        // macOS returns `ENOMEM` for less than `MINSIGSTKSZ`.
        ss_size: libc::SIGSTKSZ,
    };
    // SAFETY: it reads one `stack_t`, which names no memory.
    unsafe { libc::sigaltstack(&raw const none, ptr::null_mut()) == 0 }
}
