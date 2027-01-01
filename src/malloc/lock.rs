use core::sync::atomic::AtomicU32;
use core::sync::atomic::Ordering::{Acquire, Relaxed, Release};

use crate::cell::Plain;
use crate::os;

const LOCKED: u32 = 1;
const AWAITED: u32 = 2;
/// The number is the system's, because the thread had no record.
const HAS_SYSTEM_ID: u32 = 1 << 31;

/// Holds the `lock_number` of the thread that has it, above the two flags.
pub(crate) struct Lock(AtomicU32);

#[must_use]
pub(crate) struct Guard<'a>(Option<&'a Lock>);

#[inline]
fn token() -> u32 {
    match os::tls::get().lock_number.get() {
        0 => token_without_record(),
        number => (number << 2) | LOCKED,
    }
}

/// `LOCKED` alone names no thread.
#[cold]
#[inline(never)]
fn token_without_record() -> u32 {
    match os::thread_id() {
        port if os::IS_MACH => (port & !AWAITED) | LOCKED,
        id @ 1.. if id < HAS_SYSTEM_ID >> 2 => HAS_SYSTEM_ID | (id << 2) | LOCKED,
        _ => LOCKED,
    }
}

impl Lock {
    pub(crate) const fn new() -> Lock {
        Lock(AtomicU32::new(0))
    }

    #[inline]
    pub(crate) fn try_lock(&self) -> Option<Guard<'_>> {
        let result = self.0.compare_exchange(0, token(), Acquire, Relaxed);
        result.is_ok().then(|| Guard(Some(self)))
    }

    #[inline]
    pub(crate) fn lock(&self) -> Guard<'_> {
        self.try_lock().unwrap_or_else(|| self.wait())
    }

    fn is_held_by_this_thread(&self) -> bool {
        match self.0.get() & !AWAITED {
            0 | LOCKED => false,
            // The thread may have been given a record since.
            holder @ HAS_SYSTEM_ID.. => holder == token_without_record(),
            holder => holder == token(),
        }
    }

    #[cold]
    fn wait(&self) -> Guard<'_> {
        // The crash handler allocates, and it may have interrupted this thread in here.
        if self.is_held_by_this_thread() {
            return Guard(None);
        }
        let mut token = token();
        let mut spins = 0;
        loop {
            let state = self.0.get();
            if state == 0 {
                if self.0.compare_exchange(0, token, Acquire, Relaxed).is_ok() {
                    return Guard(Some(self));
                }
            } else if spins < 100 {
                spins += 1;
                core::hint::spin_loop();
            } else if os::were_other_threads_killed() {
                return Guard(None);
            } else if (self.0)
                .compare_exchange(state, state | AWAITED, Relaxed, Relaxed)
                .is_ok()
            {
                os::wait_for_lock(&self.0, state | AWAITED);
                token |= AWAITED;
            }
        }
    }

    /// Locks until `unlock`.
    #[cfg(unix)]
    pub(crate) fn hold(&self) {
        self.lock().0 = None;
    }

    #[inline]
    pub(crate) fn unlock(&self) {
        if self.0.swap(0, Release) & AWAITED != 0 {
            os::wake_for_lock(&self.0);
        }
    }
}

impl Drop for Guard<'_> {
    #[inline]
    fn drop(&mut self) {
        if let Some(lock) = self.0 {
            lock.unlock();
        }
    }
}

#[cfg(all(test, not(miri)))]
mod tests {
    extern crate std;

    use super::*;
    use crate::thread::Thread;

    fn on_new_thread(body: impl FnOnce() + Send) {
        std::thread::scope(|scope| scope.spawn(body).join().unwrap());
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn a_lock_holds_the_port_of_its_holder() {
        let check = || {
            let lock = Lock::new();
            let _guard = lock.lock();
            assert_eq!(lock.0.get() | AWAITED, os::thread_id());
        };
        on_new_thread(|| {
            check();
            Thread::current().unwrap();
            check();
        });
    }

    #[test]
    fn only_its_holder_enters_a_lock_again_with_or_without_a_record() {
        let lock = Lock::new();
        let check = || {
            assert!(lock.is_held_by_this_thread());
            assert!(lock.lock().0.is_none());
            on_new_thread(|| {
                assert!(!lock.is_held_by_this_thread());
                Thread::current().unwrap();
                assert!(!lock.is_held_by_this_thread());
            });
        };
        let hold = |has_record| {
            assert_eq!(os::tls::get().is_started(), has_record);
            let _guard = lock.lock();
            check();
            Thread::current().unwrap();
            check();
        };
        on_new_thread(|| {
            hold(false);
            hold(true);
            os::tls::get().end();
            hold(false);
        });
    }
}
