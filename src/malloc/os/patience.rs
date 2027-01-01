//! Windows refuses to commit while it grows the page file: <https://github.com/microsoft/mimalloc/issues/894>
//!
//! A limit that stays looks the same, so it is waited for only once.

use core::sync::atomic::{AtomicU32, AtomicU64, AtomicUsize};

use crate::cell::Plain;

/// In milliseconds.
const REMEMBERED_FOR: u64 = 60_000;

pub(super) struct Patience {
    /// The total that a wait was in vain for.
    limit: AtomicUsize,
    known_until: AtomicU64,
}

impl Patience {
    pub(super) const fn new() -> Patience {
        Patience {
            limit: AtomicUsize::new(0),
            known_until: AtomicU64::new(0),
        }
    }

    /// Repeats `attempt` while it returns `None`. `total` is the memory in use if it succeeds, give or take an eighth.
    pub(super) fn retry<T>(
        &self,
        total: usize,
        milliseconds: u64,
        mut attempt: impl FnMut() -> Option<T>,
    ) -> Option<T> {
        let mut deadline = None;
        loop {
            let (result, limit) = (attempt(), self.limit.get());
            if result.is_some() {
                if self.known_until.get() != 0 && total - total / 8 > limit {
                    self.known_until.set(0);
                }
                return result;
            }
            if milliseconds == 0 {
                return None;
            }
            let now = super::now();
            let is_known = now < self.known_until.get() && total >= limit - limit / 8;
            if is_known || now >= *deadline.get_or_insert(now + milliseconds) {
                self.limit.set(if is_known { limit } else { total });
                self.known_until.set(now + REMEMBERED_FOR);
                return None;
            }
            super::wait(&AtomicU32::new(0), 0, Some(20));
        }
    }
}

/// For a caller that cannot go on without the memory, whose `attempt` was just refused: the process may end here, so it
/// waits even for a limit that has stayed. It must hold no lock, since others may be about to free memory.
///
/// A thread that waited in vain and is still there could go on. `waits_from` is that thread's: when it may wait again.
pub(super) fn outlast<T>(
    milliseconds: u64,
    waits_from: &AtomicU64,
    mut attempt: impl FnMut() -> Option<T>,
) -> Option<T> {
    let start = super::now();
    if milliseconds == 0 || start < waits_from.get() {
        return None;
    }
    let deadline = start + milliseconds;
    while super::now() < deadline {
        super::wait(&AtomicU32::new(0), 0, Some(20));
        if let result @ Some(_) = attempt() {
            return result;
        }
    }
    waits_from.set(super::now() + REMEMBERED_FOR);
    None
}

#[cfg(all(test, not(miri)))]
mod tests {
    use core::sync::atomic::AtomicU64;

    use super::{Patience, outlast};

    fn outlasts_a_refusal(patience: &Patience, total: usize) -> bool {
        let mut results = [None, Some(())].into_iter();
        patience.retry(total, 10_000, || results.next()?).is_some()
    }

    #[test]
    fn only_a_limit_that_stayed_is_not_waited_for() {
        let patience = Patience::new();
        assert!(outlasts_a_refusal(&patience, 800));
        assert_eq!(patience.retry(800, 1, || None::<()>), None);
        assert!(!outlasts_a_refusal(&patience, 780));
        assert!(outlasts_a_refusal(&patience, 100));
        patience.retry(810, 0, || Some(()));
        assert!(!outlasts_a_refusal(&patience, 820));
        patience.retry(1000, 0, || Some(()));
        assert!(outlasts_a_refusal(&patience, 1100));
    }

    #[test]
    fn a_last_attempt_waits_for_a_limit_that_stayed() {
        let patience = Patience::new();
        let mut refusals_left = 4;
        let mut allocate = || {
            patience.retry(800, 1, || {
                let is_granted = refusals_left == 0;
                refusals_left -= usize::from(!is_granted);
                is_granted.then_some(())
            })
        };
        assert_eq!(allocate(), None);
        assert_eq!(allocate(), None);
        let waits_from = AtomicU64::new(0);
        assert_eq!(outlast(10_000, &waits_from, &mut allocate), Some(()));
        assert_eq!(outlast(0, &waits_from, || Some(())), None);
        assert_eq!(outlast(30, &waits_from, || None::<()>), None);
        assert_eq!(outlast(10_000, &waits_from, || Some(())), None);
        assert_eq!(outlast(10_000, &AtomicU64::new(0), || Some(())), Some(()));
    }
}
