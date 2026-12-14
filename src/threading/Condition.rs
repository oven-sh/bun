//! Condition variable built on Bun's Mutex and Futex.
//!
//! Condition variables are used with a Mutex to efficiently wait for an arbitrary condition to occur.
//! It does this by atomically unlocking the mutex, blocking the thread until notified, and finally re-locking the mutex.
//! Condition can be statically initialized and is at most `size_of::<u64>()` large.
//!
//! Example:
//! ```ignore
//! static M: Mutex = Mutex::new();
//! static C: Condition = Condition::new();
//! static PREDICATE: AtomicBool = AtomicBool::new(false);
//!
//! fn consumer() {
//!     M.lock();
//!     // (unlock on scope exit)
//!
//!     while !PREDICATE.load(Relaxed) {
//!         C.wait(&M);
//!     }
//!     M.unlock();
//! }
//!
//! fn producer() {
//!     {
//!         M.lock();
//!         PREDICATE.store(true, Relaxed);
//!         M.unlock();
//!     }
//!     C.signal();
//! }
//!
//! let thread = std::thread::spawn(producer);
//! consumer();
//! thread.join();
//! ```
//!
//! Note that condition variables can only reliably unblock threads that are sequenced before them using the same Mutex.
//! This means that the following is allowed to deadlock:
//! ```text
//! thread-1: mutex.lock()
//! thread-1: condition.wait(&mutex)
//!
//! thread-2: // mutex.lock() (without this, the following signal may not see the waiting thread-1)
//! thread-2: // mutex.unlock() (this is optional for correctness once locked above, as signal can be called while holding the mutex)
//! thread-2: condition.signal()
//! ```

#[cfg(not(windows))]
use core::sync::atomic::AtomicU32;
#[cfg(any(not(windows), debug_assertions))]
use core::sync::atomic::Ordering;

#[cfg(not(windows))]
use crate::Futex;
use crate::Mutex;
use crate::guarded::GuardedLock;

#[derive(Default)]
pub struct Condition {
    impl_: Impl,
}

/// `parking_lot::Condvar` drop-in alias. Same type, different spelling so
/// migrated call sites can keep `Condvar::new()` / `notify_one()` / `notify_all()`.
pub type Condvar = Condition;

#[derive(thiserror::Error, strum::IntoStaticStr, Debug, Clone, Copy, PartialEq, Eq)]
pub enum TimeoutError {
    #[error("Timeout")]
    Timeout,
}

impl Condition {
    /// Const-init an empty condition variable. Required for
    /// `static` items — this is the `parking_lot::Condvar::new()` parity that
    /// `std::sync::Condvar` lacks.
    pub const fn new() -> Self {
        Self { impl_: Impl::new() }
    }

    /// Atomically releases the Mutex, blocks the caller thread, then re-acquires the Mutex on return.
    /// "Atomically" here refers to accesses done on the Condition after acquiring the Mutex.
    ///
    /// The Mutex must be locked by the caller's thread when this function is called.
    /// A Mutex can have multiple Conditions waiting with it concurrently, but not the opposite.
    /// It is undefined behavior for multiple threads to wait ith different mutexes using the same Condition concurrently.
    /// Once threads have finished waiting with one Mutex, the Condition can be used to wait with another Mutex.
    ///
    /// A blocking call to wait() is unblocked from one of the following conditions:
    /// - a spurious ("at random") wake up occurs
    /// - a future call to `signal()` or `broadcast()` which has acquired the Mutex and is sequenced after this `wait()`.
    ///
    /// Given wait() can be interrupted spuriously, the blocking condition should be checked continuously
    /// irrespective of any notifications from `signal()` or `broadcast()`.
    pub fn wait(&self, mutex: &Mutex) {
        match self.impl_.wait(mutex, None) {
            Ok(()) => {}
            Err(TimeoutError::Timeout) => unreachable!(), // no timeout provided so we shouldn't have timed-out
        }
    }

    /// Atomically releases the Mutex, blocks the caller thread, then re-acquires the Mutex on return.
    /// "Atomically" here refers to accesses done on the Condition after acquiring the Mutex.
    ///
    /// The Mutex must be locked by the caller's thread when this function is called.
    /// A Mutex can have multiple Conditions waiting with it concurrently, but not the opposite.
    /// It is undefined behavior for multiple threads to wait ith different mutexes using the same Condition concurrently.
    /// Once threads have finished waiting with one Mutex, the Condition can be used to wait with another Mutex.
    ///
    /// A blocking call to `timed_wait()` is unblocked from one of the following conditions:
    /// - a spurious ("at random") wake occurs
    /// - the caller was blocked for around `timeout_ns` nanoseconds, in which `TimeoutError::Timeout` is returned.
    /// - a future call to `signal()` or `broadcast()` which has acquired the Mutex and is sequenced after this `timed_wait()`.
    ///
    /// Given `timed_wait()` can be interrupted spuriously, the blocking condition should be checked continuously
    /// irrespective of any notifications from `signal()` or `broadcast()`.
    pub(crate) fn timed_wait(&self, mutex: &Mutex, timeout_ns: u64) -> Result<(), TimeoutError> {
        self.impl_.wait(mutex, Some(timeout_ns))
    }

    /// Unblocks at least one thread blocked in a call to `wait()` or `timed_wait()` with a given Mutex.
    /// The blocked thread must be sequenced before this call with respect to acquiring the same Mutex in order to be observable for unblocking.
    /// `signal()` can be called with or without the relevant Mutex being acquired and have no "effect" if there's no observable blocked threads.
    pub fn signal(&self) {
        self.impl_.wake(Notify::One);
    }

    /// Unblocks all threads currently blocked in a call to `wait()` or `timed_wait()` with a given Mutex.
    /// The blocked threads must be sequenced before this call with respect to acquiring the same Mutex in order to be observable for unblocking.
    /// `broadcast()` can be called with or without the relevant Mutex being acquired and have no "effect" if there's no observable blocked threads.
    pub fn broadcast(&self) {
        self.impl_.wake(Notify::All);
    }

    // ── parking_lot::Condvar parity (guard-style API) ─────────────────────
    //
    // The base `wait` takes a bare `&Mutex`. Callers that hold a
    // `GuardedLock<'_, T>` instead use these overloads, which peel the inner
    // `&Mutex` out of the guard and forward. The mutex is unlocked for the
    // duration of the OS wait and re-locked before return, so the guard's
    // `Drop` (which unlocks once) remains balanced.
    //
    // `guard` is `&mut` so the protected `T` cannot be observed while the
    // mutex is released inside the wait — same contract as
    // `parking_lot::Condvar::wait(&mut MutexGuard<T>)`.

    /// [`wait`](Self::wait) for callers holding a [`GuardedLock`].
    pub fn wait_guarded<T>(&self, guard: &mut GuardedLock<'_, T, Mutex>) {
        self.wait(guard.mutex())
    }

    /// [`timed_wait`](Self::timed_wait) for callers holding a [`GuardedLock`].
    pub fn timed_wait_guarded<T>(
        &self,
        guard: &mut GuardedLock<'_, T, Mutex>,
        timeout_ns: u64,
    ) -> Result<(), TimeoutError> {
        self.timed_wait(guard.mutex(), timeout_ns)
    }

    /// Alias for [`signal`](Self::signal) — `parking_lot::Condvar` spelling.
    #[inline]
    pub fn notify_one(&self) {
        self.signal()
    }

    /// `count` calls of [`signal`](Self::signal) in one. The first thread that wakes may take the core from the caller,
    /// which then gets to the other calls late.
    #[inline]
    pub fn notify_many(&self, count: usize) {
        if count > 0 {
            self.impl_
                .wake(Notify::Many(u32::try_from(count).unwrap_or(u32::MAX)));
        }
    }

    /// Alias for [`broadcast`](Self::broadcast) — `parking_lot::Condvar` spelling.
    #[inline(never)]
    pub fn notify_all(&self) {
        self.broadcast()
    }
}

#[cfg(windows)]
type Impl = WindowsImpl;
#[cfg(not(windows))]
type Impl = FutexImpl;

// Stable Rust forbids enum const-generic params (`adt_const_params`), so
// `wake()` takes the notify mode at runtime; the two-variant match optimizes
// equivalently.
#[derive(PartialEq, Eq, Clone, Copy)]
enum Notify {
    One, // wake up only one thread
    Many(u32),
    All, // wake up all threads
}

#[cfg(windows)]
mod windows_impl {
    use super::*;
    use bun_sys::windows;
    use bun_sys::windows::kernel32;

    use bun_core::time::NS_PER_MS;

    // `&UnsafeCell<CONDITION_VARIABLE>` is ABI-identical to kernel32's
    // `PCONDITION_VARIABLE` (thin non-null pointer; `UnsafeCell` is
    // `#[repr(transparent)]`). Waking with no waiters is a documented no-op —
    // no state precondition — so `safe fn` discharges the link-time proof for
    // the wake pair. `SleepConditionVariableSRW` retains its raw-pointer
    // `kernel32::` form: it requires the SRW lock be held by the caller.
    #[link(name = "kernel32")]
    unsafe extern "system" {
        safe fn WakeConditionVariable(cv: &core::cell::UnsafeCell<windows::CONDITION_VARIABLE>);
        safe fn WakeAllConditionVariable(cv: &core::cell::UnsafeCell<windows::CONDITION_VARIABLE>);
    }

    pub(super) struct WindowsImpl {
        condition: core::cell::UnsafeCell<windows::CONDITION_VARIABLE>,
    }

    // SAFETY: CONDITION_VARIABLE is an OS-managed sync primitive designed for
    // concurrent access from multiple threads; all access goes through kernel32
    // calls which provide their own synchronization.
    unsafe impl Sync for WindowsImpl {}
    unsafe impl Send for WindowsImpl {}

    impl Default for WindowsImpl {
        fn default() -> Self {
            Self::new()
        }
    }

    impl WindowsImpl {
        pub(super) const fn new() -> Self {
            Self {
                condition: core::cell::UnsafeCell::new(windows::CONDITION_VARIABLE_INIT),
            }
        }

        pub(super) fn wait(&self, mutex: &Mutex, timeout: Option<u64>) -> Result<(), TimeoutError> {
            let mut timeout_overflowed = false;
            let mut timeout_ms: windows::DWORD = windows::INFINITE;

            if let Some(timeout_ns) = timeout {
                // Round the nanoseconds to the nearest millisecond,
                // then saturating cast it to windows DWORD for use in kernel32 call.
                let ms = timeout_ns.saturating_add(NS_PER_MS / 2) / NS_PER_MS;
                timeout_ms = windows::DWORD::try_from(ms).unwrap_or(windows::DWORD::MAX);

                // Track if the timeout overflowed into INFINITE and make sure not to wait forever.
                if timeout_ms == windows::INFINITE {
                    timeout_overflowed = true;
                    timeout_ms -= 1;
                }
            }

            #[cfg(debug_assertions)]
            {
                // The internal state of the DebugMutex needs to be handled here as well.
                mutex.impl_.locking_thread.store(0, Ordering::Relaxed);
            }
            // SAFETY: `condition` and `srwlock` are UnsafeCell-wrapped OS sync primitives;
            // kernel32 mutates them internally and provides its own synchronization. The
            // mutex is locked by the caller per this function's contract.
            let rc = unsafe {
                kernel32::SleepConditionVariableSRW(
                    self.condition.get(),
                    // The debug build's DebugMutex wraps an inner impl holding `srwlock`.
                    #[cfg(debug_assertions)]
                    {
                        mutex.impl_.impl_.srwlock.get()
                    },
                    #[cfg(not(debug_assertions))]
                    {
                        mutex.impl_.srwlock.get()
                    },
                    timeout_ms,
                    0, // the srwlock was assumed to acquired in exclusive mode not shared
                )
            };
            #[cfg(debug_assertions)]
            {
                // The internal state of the DebugMutex needs to be handled here as well.
                mutex
                    .impl_
                    .locking_thread
                    .store(crate::current_thread_id(), Ordering::Relaxed);
            }

            // Return TimeoutError::Timeout if we know the timeout elapsed correctly.
            if rc == windows::FALSE {
                // GetLastError returns DWORD; `Win32Error` is a u16 newtype — compare raw.
                debug_assert!(windows::GetLastError() == windows::Win32Error::TIMEOUT.0 as u32);
                if !timeout_overflowed {
                    return Err(TimeoutError::Timeout);
                }
            }
            Ok(())
        }

        pub(super) fn wake(&self, notify: Notify) {
            match notify {
                Notify::One => WakeConditionVariable(&self.condition),
                Notify::Many(count) => {
                    (0..count).for_each(|_| WakeConditionVariable(&self.condition));
                }
                Notify::All => WakeAllConditionVariable(&self.condition),
            }
        }
    }
}
#[cfg(windows)]
use windows_impl::WindowsImpl;

#[cfg(not(windows))]
#[derive(Default)]
struct FutexImpl {
    state: AtomicU32,
    epoch: AtomicU32,
}

#[cfg(not(windows))]
impl FutexImpl {
    const fn new() -> Self {
        Self {
            state: AtomicU32::new(0),
            epoch: AtomicU32::new(0),
        }
    }

    const ONE_WAITER: u32 = 1;
    const WAITER_MASK: u32 = 0xffff;

    const ONE_SIGNAL: u32 = 1 << 16;
    const SIGNAL_MASK: u32 = 0xffff << 16;

    fn wait(&self, mutex: &Mutex, timeout: Option<u64>) -> Result<(), TimeoutError> {
        // Acquire barrier ensures that a wake() which counts the waiter added below changes the epoch after this load.
        let epoch = self.epoch.load(Ordering::Acquire);
        let state = self.state.fetch_add(Self::ONE_WAITER, Ordering::Relaxed);
        debug_assert!(state & Self::WAITER_MASK != Self::WAITER_MASK);

        mutex.unlock();

        let result = match timeout {
            Some(_) => Futex::wait(&self.epoch, epoch, timeout).map_err(|_| TimeoutError::Timeout),
            None => {
                Futex::wait_forever(&self.epoch, epoch);
                Ok(())
            }
        };

        // Never sleep again for lack of a signal: a thread that began to wait after the wake() may have consumed ours.
        let leave = |state: u32| {
            state - Self::ONE_WAITER - (state & Self::SIGNAL_MASK).min(Self::ONE_SIGNAL)
        };
        // Acquire barrier ensures code before the wake() which added the signal happens before we decrement it and return.
        self.state
            .update(Ordering::Acquire, Ordering::Relaxed, leave);

        mutex.lock();
        result
    }

    fn wake(&self, notify: Notify) {
        let mut state = self.state.load(Ordering::Relaxed);
        loop {
            let waiters = (state & Self::WAITER_MASK) / Self::ONE_WAITER;
            let signals = (state & Self::SIGNAL_MASK) / Self::ONE_SIGNAL;

            // Reserves which waiters to wake up by incrementing the signals count.
            // Therefore, the signals count is always less than or equal to the waiters count.
            // We don't need to Futex.wake if there's nothing to wake up or if other wake() threads have reserved to wake up the current waiters.
            let wakeable = waiters - signals;
            if wakeable == 0 {
                return;
            }

            let to_wake = match notify {
                Notify::One => 1,
                Notify::Many(count) => count.min(wakeable),
                Notify::All => wakeable,
            };

            // Reserve the amount of waiters to wake by incrementing the signals count.
            // Release barrier ensures code before the wake() happens before the signal it posted and consumed by the wait() threads.
            let new_state = state + (Self::ONE_SIGNAL * to_wake);
            state = match self.state.compare_exchange_weak(
                state,
                new_state,
                Ordering::Release,
                Ordering::Relaxed,
            ) {
                Ok(_) => {
                    // Wake up the waiting threads we reserved above by changing the epoch value.
                    // NOTE: a waiting thread could miss a wake up if *exactly* ((1<<32)-1) wake()s happen between it observing the epoch and sleeping on it.
                    // This is very unlikely due to how many precise amount of Futex.wake() calls that would be between the waiting thread's potential preemption.
                    //
                    // Release barrier ensures the signal being added to the state happens before the epoch is changed.
                    // If not, the waiting thread could potentially deadlock from missing the epoch change:
                    //
                    // - T2: UPDATE(&epoch, 1) (reordered before the state change)
                    // - T1: e = LOAD(&epoch)
                    // - T1: UPDATE(&state, waiter)
                    // - T2: UPDATE(&state, signal) + FUTEX_WAKE(&epoch)
                    // - T1: FUTEX_WAIT(&epoch, e) (is reserved, so the next wake() skips it)
                    let _ = self.epoch.fetch_add(1, Ordering::Release);
                    // Once all are reserved wake() returns early, so a thread that began to wait since must not be woken in place of one of them.
                    let reserved_all = to_wake == wakeable;
                    Futex::wake(&self.epoch, if reserved_all { u32::MAX } else { to_wake });
                    return;
                }
                Err(s) => s,
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Guarded;

    #[test]
    fn notify_many_wakes_that_many() {
        // How many wait, and how many may go on
        let (state, condition) = (Guarded::new((0, 0)), Condition::default());
        std::thread::scope(|scope| {
            for _ in 0..5 {
                scope.spawn(|| {
                    let mut state = state.lock();
                    state.0 += 1;
                    while state.1 == 0 {
                        condition.wait_guarded(&mut state);
                    }
                    *state = (state.0 - 1, state.1 - 1);
                });
            }
            for (waiting, count) in [(5, 3), (2, 7)] {
                while state.lock().0 != waiting {
                    std::thread::yield_now();
                }
                state.lock().1 = count;
                condition.notify_many(count);
            }
        });
    }

    /// Fails where `wait_guarded` would hang.
    fn wait_for_wake_up<T>(condition: &Condition, guard: &mut GuardedLock<'_, T, Mutex>) {
        if cfg!(miri) {
            // It reports the deadlock.
            return condition.wait_guarded(guard);
        }
        let began = std::time::Instant::now();
        let _ = condition.timed_wait_guarded(guard, 30 * bun_core::time::NS_PER_S);
        assert!(began.elapsed().as_secs() < 30, "lost a wake-up");
    }

    #[test]
    fn notify_all_after_the_unlock_wakes_the_thread_whose_turn_it_is() {
        const THREADS: usize = 8;
        const TURNS: usize = if cfg!(miri) { 200 } else { 20_000 };

        let (turn, condition) = (&Guarded::new(0), &Condition::default());
        std::thread::scope(|scope| {
            for first in 0..THREADS {
                scope.spawn(move || {
                    for mine in (first..TURNS).step_by(THREADS) {
                        let mut turn = turn.lock();
                        while *turn != mine {
                            wait_for_wake_up(condition, &mut turn);
                        }
                        *turn += 1;
                        drop(turn);
                        condition.notify_all();
                    }
                });
            }
        });
    }

    const NOTIFY: [fn(&Condition); 3] = [
        Condition::notify_one,
        |condition| condition.notify_many(2),
        Condition::notify_all,
    ];

    /// `wake` runs with the lock held, and has to wake all three.
    fn with_three_waiters(wake: impl Fn(&Condition, &mut GuardedLock<'_, (u32, bool), Mutex>)) {
        for _ in 0..if cfg!(miri) { 5 } else { 50 } {
            // How many wait, and whether they may go on
            let (state, condition) = (Guarded::new((0, false)), Condition::default());
            std::thread::scope(|scope| {
                for _ in 0..3 {
                    scope.spawn(|| {
                        let mut state = state.lock();
                        state.0 += 1;
                        while !state.1 {
                            wait_for_wake_up(&condition, &mut state);
                        }
                    });
                }
                while state.lock().0 != 3 {
                    std::thread::yield_now();
                }
                let mut state = state.lock();
                state.1 = true;
                wake(&condition, &mut state);
            });
            #[cfg(not(windows))]
            assert_eq!(condition.impl_.state.load(Ordering::Relaxed), 0);
        }
    }

    #[test]
    fn a_later_wait_that_times_out_does_not_take_the_wake_up() {
        for (notify, calls) in NOTIFY.into_iter().zip([3, 2, 1]) {
            with_three_waiters(|condition, state| {
                for _ in 0..calls {
                    notify(condition);
                    let _ = condition.timed_wait_guarded(state, 0);
                }
            });
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn reserving_the_last_waiter_wakes_those_reserved_before() {
        for notify in NOTIFY {
            with_three_waiters(|condition, _| {
                // As if by wake()s whose `Futex::wake` goes to threads that begin to wait later
                let waiters = 3 * FutexImpl::ONE_WAITER;
                let reserved = condition.impl_.state.compare_exchange(
                    waiters,
                    waiters + 2 * FutexImpl::ONE_SIGNAL,
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                );
                assert_eq!(reserved, Ok(waiters));
                notify(condition);
            });
        }
    }

    #[test]
    fn a_wait_that_nothing_notifies_times_out() {
        let (nothing, condition) = (Guarded::new(()), Condition::default());
        for timeout_ns in [0, 1_000_000] {
            // It may wake up spuriously.
            let times_out =
                |_| (condition.timed_wait_guarded(&mut nothing.lock(), timeout_ns)).is_err();
            assert!((0..10).any(times_out));
        }
    }
}
