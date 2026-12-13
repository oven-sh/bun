//! bun_threading crate root — thin re-exports.

#[path = "Condition.rs"]
pub mod condition;
#[path = "Futex.rs"]
pub mod futex;
#[path = "Mutex.rs"]
pub mod mutex;
#[path = "ResetEvent.rs"]
pub mod reset_event;
#[path = "RwLock.rs"]
pub mod rwlock;
#[path = "Semaphore.rs"]
pub mod semaphore;
#[path = "ThreadPool.rs"]
pub mod thread_pool;
pub mod work_pool;

pub mod guarded;
pub mod io_thread_pool;
pub mod signal_ring;
pub mod unbounded_queue;
#[path = "WaitGroup.rs"]
pub mod wait_group;

// ─── re-exports ───────────────────────────────────────────────────────────

pub use condition::{Condition, Condvar};
/// `Futex` re-exported as a capitalized module alias so callers can write
/// `Futex::wait`, `Futex::wake`.
pub use futex as Futex;
pub use guarded::Guarded;
pub use mutex::{Mutex, MutexGuard};
pub use reset_event::ResetEvent;
pub use rwlock::RwLock;
pub use semaphore::Semaphore;
pub use signal_ring::SignalRing;
pub use thread_pool::ThreadPool;
pub use unbounded_queue::{Link, Linked, UnboundedQueue};
pub use wait_group::WaitGroup;
pub use work_pool::{IntrusiveWorkTask, OwnedTask, WorkPool};

/// Returns a non-zero OS thread id.
/// Used by `Mutex` debug deadlock detection and `Condition` (Windows).
///
/// Delegates to the tier-0 implementation in
/// [`bun_safety::thread_id::current`] (which uses `pthread_threadid_np` on
/// Darwin / `pthread_getthreadid_np` on FreeBSD / `gettid` on Linux),
/// widened to `u64` so callers can store it
/// in an `AtomicU64` regardless of the platform's native `ThreadId` width.
#[inline]
pub fn current_thread_id() -> u64 {
    bun_safety::thread_id::current() as u64
}

/// # Safety
/// See `bun_core::fork::overwrite`.
pub unsafe fn did_fork() {
    for pool in [&work_pool::POOL, &io_thread_pool::POOL] {
        // SAFETY: fn contract.
        pool.get().inspect(|pool| unsafe { pool.forget_threads() });
    }
}

/// For a thread whose work should only use processors that would otherwise be idle. It can't be undone on Linux.
pub fn lower_current_thread_priority() {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    // SAFETY: no pointers. On Linux, `who == 0` is the calling thread.
    unsafe {
        libc::setpriority(libc::PRIO_PROCESS, 0, 19);
    }
    #[cfg(target_os = "macos")]
    // SAFETY: no pointers.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
}
