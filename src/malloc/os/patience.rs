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

#[cfg(all(test, not(miri)))]
mod tests {
    use super::Patience;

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
}
