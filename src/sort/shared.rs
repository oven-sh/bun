use crate::index_sort;
use core::cmp::Ordering;

/// The sorts of slices, compiled once.
pub trait SharedSort<T> {
    fn shared_sort(&mut self)
    where
        T: Ord;
    fn shared_sort_by(&mut self, compare: impl FnMut(&T, &T) -> Ordering);
    /// As [`shared_sort_by`](Self::shared_sort_by). It sorts a short list without a call, and is larger.
    fn sort_short_by(&mut self, compare: impl FnMut(&T, &T) -> Ordering);
    /// For a comparison that isn't a total order, on which the standard library's sorts may panic. The result is that of Go's
    /// `slices.SortStableFunc`: the checker follows the Go version of TypeScript, some of whose comparisons are like that.
    fn shared_sort_by_as_go(&mut self, compare: impl FnMut(&T, &T) -> Ordering);
    fn shared_sort_by_key<K: Ord>(&mut self, key: impl FnMut(&T) -> K);
    /// Calls `key` once for each element.
    fn shared_sort_by_cached_key<K: Ord>(&mut self, key: impl FnMut(&T) -> K);
    fn shared_sort_unstable(&mut self)
    where
        T: Ord;
    fn shared_sort_unstable_by(&mut self, compare: impl FnMut(&T, &T) -> Ordering);
    fn shared_sort_unstable_by_key<K: Ord>(&mut self, key: impl FnMut(&T) -> K);
}

impl<T> SharedSort<T> for [T] {
    #[inline]
    fn shared_sort(&mut self)
    where
        T: Ord,
    {
        index_sort::sort_slice(self);
    }

    #[inline]
    fn shared_sort_by(&mut self, compare: impl FnMut(&T, &T) -> Ordering) {
        index_sort::sort_slice_by(self, compare);
    }

    #[inline]
    fn sort_short_by(&mut self, mut compare: impl FnMut(&T, &T) -> Ordering) {
        if self.len() > 20 {
            return self.shared_sort_by(compare);
        }
        let descents = self
            .array_windows()
            .take_while(|[a, b]| compare(b, a).is_lt())
            .count();
        self[..descents + usize::from(descents > 0)].reverse();
        for end in descents.max(1) + 1..self.len() {
            let mut at = end;
            while at > 0 && compare(&self[at], &self[at - 1]).is_lt() {
                self.swap(at - 1, at);
                at -= 1;
            }
        }
    }

    #[inline]
    fn shared_sort_by_as_go(&mut self, compare: impl FnMut(&T, &T) -> Ordering) {
        index_sort::go_stable_sort_slice_by(self, compare);
    }

    #[inline]
    fn shared_sort_by_key<K: Ord>(&mut self, key: impl FnMut(&T) -> K) {
        index_sort::sort_slice_by_key(self, key);
    }

    #[inline]
    fn shared_sort_by_cached_key<K: Ord>(&mut self, key: impl FnMut(&T) -> K) {
        index_sort::sort_slice_by_cached_key(self, key);
    }

    #[inline]
    fn shared_sort_unstable(&mut self)
    where
        T: Ord,
    {
        index_sort::sort_slice_unstable(self);
    }

    #[inline]
    fn shared_sort_unstable_by(&mut self, compare: impl FnMut(&T, &T) -> Ordering) {
        index_sort::sort_slice_unstable_by(self, compare);
    }

    #[inline]
    fn shared_sort_unstable_by_key<K: Ord>(&mut self, key: impl FnMut(&T) -> K) {
        index_sort::sort_slice_unstable_by_key(self, key);
    }
}
