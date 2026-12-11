//! Shared-memory threads (`new Thread(fn)`), for the crates below `bun_jsc`.
//! `bun_jsc::js_threads` has the rest.

use core::marker::PhantomData;
use core::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

static REQUESTED: AtomicBool = AtomicBool::new(false);
static REFUSED: AtomicBool = AtomicBool::new(false);
static ENABLED: AtomicBool = AtomicBool::new(false);
static BLOCKING: OnceLock<BlockingHooks> = OnceLock::new();

/// Asks for threads. Has no effect once JavaScriptCore is initialized.
pub fn request() {
    REQUESTED.store(true, Ordering::Relaxed);
}

pub fn is_requested() -> bool {
    REQUESTED.load(Ordering::Relaxed) && !is_refused()
}

/// No threads, whatever is requested or `BUN_JSC_useJSThreads` says. Has no effect once
/// JavaScriptCore is initialized.
pub fn refuse() {
    REFUSED.store(true, Ordering::Relaxed);
}

pub fn is_refused() -> bool {
    REFUSED.load(Ordering::Relaxed)
}

/// `JSC::threadsEnabled()`. False until JavaScriptCore is initialized, and constant from then on.
#[inline(always)]
pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub struct BlockingHooks {
    /// Returns zero if there is nothing to undo.
    pub enter: fn() -> u64,
    pub leave: fn(u64),
}

/// For `bun_jsc::initialize`.
pub fn did_enable(hooks: BlockingHooks) {
    BLOCKING.get_or_init(|| hooks);
    ENABLED.store(true, Ordering::Release);
}

/// `JSC::BlockingScope`: around a wait or a system call that can take long, so that a collection
/// does not wait for it. Inside, nothing of the JavaScript heap may be used. Like a call to
/// JavaScript, it lets other threads change anything, and finalizers run when it ends. Does nothing
/// without threads, on a thread that has no VM, or inside another one.
#[must_use]
pub struct Blocking {
    token: u64,
    _this_thread_only: PhantomData<*const ()>,
}

impl Blocking {
    #[inline]
    pub fn enter() -> Self {
        Self {
            token: if enabled() { Self::enter_slow() } else { 0 },
            _this_thread_only: PhantomData,
        }
    }

    #[cold]
    fn enter_slow() -> u64 {
        BLOCKING.get().map_or(0, |hooks| (hooks.enter)())
    }

    #[cold]
    fn leave_slow(token: u64) {
        if let Some(hooks) = BLOCKING.get() {
            (hooks.leave)(token);
        }
    }
}

impl Drop for Blocking {
    #[inline]
    fn drop(&mut self) {
        if self.token != 0 {
            Self::leave_slow(self.token);
        }
    }
}
