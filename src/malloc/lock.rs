use core::sync::atomic::AtomicU32;
use core::sync::atomic::Ordering::{Acquire, Relaxed, Release};

use crate::cell::Plain;
use crate::os;

const LOCKED: u32 = 1;
const AWAITED: u32 = 2;

/// Holds the number of the thread that has it, above the two flags.
pub(crate) struct Lock(AtomicU32);

#[must_use]
pub(crate) struct Guard<'a>(Option<&'a Lock>);

#[inline]
fn token() -> u32 {
    (os::tls::get().number.get() << 2) | LOCKED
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

    #[cold]
    fn wait(&self) -> Guard<'_> {
        let mut token = token();
        // The crash handler allocates, and it may have interrupted this thread in here.
        if token != LOCKED && self.0.get() & !AWAITED == token {
            return Guard(None);
        }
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
                os::wait(&self.0, state | AWAITED, None);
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
            os::wake(&self.0);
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
