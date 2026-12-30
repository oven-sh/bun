//! Shared-memory threads (`new Thread(fn)`), for the crates below `bun_jsc`.
//! `bun_jsc::js_threads` has the rest.

use core::cell::Cell;
use core::marker::PhantomData;
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::OnceLock;

/// Relaxed: set from the command line, before any thread that reads it is started.
static REQUESTED: AtomicBool = AtomicBool::new(false);
/// Relaxed: set by the command, before any thread that reads it is started.
static REFUSED: AtomicBool = AtomicBool::new(false);
/// Loads are relaxed: it is set before any VM exists, so whoever has a VM or work from one sees it.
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

/// Odd if input has come since a scheduler last asked, so that most input only loads it. Relaxed: it is a hint.
/// `loop.c` of uSockets has its own [`did_receive_input`], to save a call for each read.
#[unsafe(export_name = "Bun__JSThreads__stateOfInput")]
static VERSION_OF_INPUT: AtomicU32 = AtomicU32::new(0);

/// From a socket, pipe or terminal, so somebody outside may be about to wait for a Thread.
#[inline]
pub fn did_receive_input() {
    if VERSION_OF_INPUT.load(Ordering::Relaxed) & 1 == 0 {
        VERSION_OF_INPUT.fetch_or(1, Ordering::Relaxed);
    }
}

/// Events that are input only after a quiet second. A build can cause a stream of them itself, and
/// would then be scheduled like a busy server.
pub struct RareInput {
    /// Relaxed: it is a hint.
    quiet_at_ms: AtomicU64,
}

/// Shared by all watchers, because a tool may have one for each file.
pub static FILE_CHANGES: RareInput = RareInput::new();
pub static SIGNALS: RareInput = RareInput::new();

impl RareInput {
    const fn new() -> Self {
        Self {
            quiet_at_ms: AtomicU64::new(0),
        }
    }

    pub fn did_receive(&self) {
        const QUIET_MS: u64 = 1000;
        if !enabled() {
            return;
        }
        let now = crate::current_work::milliseconds_now();
        if now >= self.quiet_at_ms.swap(now + QUIET_MS, Ordering::Relaxed) {
            did_receive_input();
        }
    }
}

#[unsafe(export_name = "Bun__JSThreads__versionOfInput")]
pub extern "C" fn version_of_input() -> u32 {
    let old = VERSION_OF_INPUT.load(Ordering::Relaxed);
    let even = old.wrapping_add(old & 1);
    if even != old {
        // It only fails if another caller has done the same.
        let _ = VERSION_OF_INPUT.compare_exchange(old, even, Ordering::Relaxed, Ordering::Relaxed);
    }
    even
}

/// What [`enabled`] will be for a program that runs from source.
pub fn is_on_from_source(has_flag: bool) -> bool {
    crate::env_var::BUN_JSC_useJSThreads::get().unwrap_or(has_flag)
}

/// The condition of `"exports"` and `"imports"` that matches in a program with threads.
pub const CONDITION: &[u8] = b"threads";

#[cold]
pub fn add_condition(conditions: &mut Vec<Box<[u8]>>) {
    if !conditions.iter().any(|it| **it == *CONDITION) {
        conditions.push(CONDITION.into());
    }
}

pub struct BlockingHooks {
    /// Returns zero if there is nothing to undo.
    pub enter: fn() -> u64,
    pub leave: fn(u64),
    pub visit_seat: fn(SeatId, &mut dyn FnMut()),
    /// The function returns the ID of the child, or zero.
    pub run_spawn: fn(&mut (dyn FnMut() -> i32 + Send)),
    pub run_write: fn(&mut (dyn FnMut() + Send)),
}

/// For a write to a pipe or a terminal, or opening a FIFO: the other end may be waiting for another thread.
/// It lets other threads run, like a call to JavaScript.
#[cold]
pub fn run_write<R: Send>(f: impl Fn() -> R + Sync) -> R {
    let mut result = None;
    (BLOCKING.get().expect("threads are enabled").run_write)(&mut || result = Some(f()));
    result.expect("it is called")
}

/// [`run_write`] for starting one child process.
#[cold]
pub fn run_spawn<E: Send>(f: impl Fn() -> Result<i32, E> + Sync) -> Result<i32, E> {
    let mut result = None;
    let mut spawn = || *result.insert(f()).as_ref().unwrap_or(&0);
    (BLOCKING.get().expect("threads are enabled").run_spawn)(&mut spawn);
    result.expect("it is called")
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

/// Names one of the event loops of the Threads that share a VM: see `bun_jsc::js_threads::seats`.
/// Any other thread only has the first. It is never 0 or 1.
#[derive(Copy, Clone, PartialEq, Eq)]
pub struct SeatId(pub u32);

#[thread_local]
static SEAT: Cell<SeatId> = Cell::new(SeatId::FIRST);
#[cfg(not(windows))]
#[thread_local]
pub static DID_MAKE_FILE_POLL: Cell<bool> = Cell::new(false);

impl Default for SeatId {
    fn default() -> Self {
        Self::FIRST
    }
}

impl SeatId {
    pub const FIRST: Self = Self(2);

    pub fn from_index(index: u32) -> Self {
        Self(Self::FIRST.0 + index)
    }

    pub fn index(self) -> u32 {
        self.0 - Self::FIRST.0
    }

    #[inline]
    pub fn current() -> Self {
        SEAT.get()
    }

    pub fn make_current(self) {
        SEAT.set(self);
    }

    /// Calls `f`, which must not run script, with this as the current event loop.
    #[inline]
    pub fn visit(self, mut f: impl FnMut()) {
        #[cold]
        #[inline(never)]
        fn visit_other(id: SeatId, mut f: impl FnMut()) {
            (BLOCKING.get().expect("threads are enabled").visit_seat)(id, &mut f);
        }

        if self == Self::current() {
            return f();
        }
        visit_other(self, f);
    }
}
