//! Lists that can do without the items of a file's function bodies. See `Files::trim_bodies`.

use super::{Fixed, FixedOwner, ListBlock};
use crate::session::Arena;
use std::marker::PhantomData;
use std::ops::{Deref, DerefMut, Index, IndexMut, Range, RangeFull};
use std::ptr::NonNull;

/// In code that's generic over a `Storage`, `get` is the slice's, which parses a trimmed file again. `item` doesn't.
pub trait Items<T>:
    DerefMut<Target = [T]> + IndexMut<usize, Output = T> + Index<RangeFull, Output = [T]> + Default
{
    fn item(&self, index: usize) -> Option<&T>;
}

impl<T> Items<T> for Vec<T> {
    #[inline(always)]
    fn item(&self, index: usize) -> Option<&T> {
        self.get(index)
    }
}

impl<T> Items<T> for Trimmable<'_, T> {
    #[inline(always)]
    fn item(&self, index: usize) -> Option<&T> {
        self.get(index)
    }
}

/// A trimmed list answers like the whole one. But to read an item that it left out, or to use it as a slice, parses
/// the file again.
pub struct Trimmable<'s, T>(Fixed<'s, T>);

struct Trimmed<'s, T> {
    len: usize,
    /// Sorted.
    runs: &'s [Run],
    kept: &'s [T],
    whole: &'s (dyn Fn() -> &'s [T] + Sync),
}

/// Consecutive items that are kept.
#[derive(Copy, Clone)]
pub(crate) struct Run {
    start: u32,
    end: u32,
    /// How many items are kept in front of it.
    offset: u32,
}

impl Run {
    pub(crate) fn indexes(&self) -> Range<usize> {
        self.start as usize..self.end as usize
    }

    /// Returns the runs of `true`.
    pub(crate) fn all_in(is_kept: impl Iterator<Item = bool>, arena: &Arena) -> &[Run] {
        let mut runs: Vec<Run> = Vec::new();
        let kept = (0u32..).zip(is_kept).filter(|it| it.1);
        for (offset, (index, _)) in (0u32..).zip(kept) {
            match runs.last_mut() {
                Some(last) if last.end == index => last.end += 1,
                _ => runs.push(Run {
                    start: index,
                    end: index + 1,
                    offset,
                }),
            }
        }
        arena.alloc_slice_copy(&runs)
    }

    /// Returns how many items are kept in front of the one at `index`, if that one is.
    pub(crate) fn find(runs: &[Run], index: usize) -> Option<usize> {
        let run = runs.get(runs.partition_point(|run| run.end as usize <= index))?;
        Some(run.offset as usize + index.checked_sub(run.start as usize)?)
    }
}

impl<T> Default for Trimmable<'_, T> {
    #[inline]
    fn default() -> Self {
        Trimmable(Fixed::default())
    }
}

impl<'s, T> From<Fixed<'s, T>> for Trimmable<'s, T> {
    #[inline(always)]
    fn from(whole: Fixed<'s, T>) -> Self {
        Trimmable(whole)
    }
}

impl<'s, T> Trimmable<'s, T> {
    #[inline(always)]
    fn trimmed(&self) -> Option<&Trimmed<'s, T>> {
        // SAFETY: only `trim` makes such a list, from a `&'s Trimmed`.
        (self.0.owner == FixedOwner::Trimmed).then(|| unsafe { self.0.first.cast().as_ref() })
    }

    #[inline(always)]
    pub fn len(&self) -> usize {
        self.trimmed().map_or(self.0.len(), |trimmed| trimmed.len)
    }

    #[inline(always)]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline(always)]
    pub fn get(&self, index: usize) -> Option<&T> {
        match self.0.get(index) {
            None if self.0.owner == FixedOwner::Trimmed => self.get_if_trimmed(index),
            item => item,
        }
    }

    #[cold]
    #[inline(never)]
    extern "rust-cold" fn get_if_trimmed(&self, index: usize) -> Option<&T> {
        let trimmed = self.trimmed().filter(|trimmed| index < trimmed.len)?;
        Some(match Run::find(trimmed.runs, index) {
            Some(at) => &trimmed.kept[at],
            None => &(trimmed.whole)()[index],
        })
    }

    #[cold]
    #[inline(never)]
    extern "rust-cold" fn index_trimmed(&self, index: usize) -> &T {
        let item = self.get_if_trimmed(index);
        item.unwrap_or_else(|| panic!("index {index} in a list of {}", self.len()))
    }

    #[cold]
    #[inline(never)]
    extern "rust-cold" fn whole(&self) -> &[T] {
        self.trimmed().map_or(&self.0, |trimmed| (trimmed.whole)())
    }

    /// The addresses that it takes up in its file's `ListBlock`. Call only for a file that has one.
    pub(crate) fn room_in_block(&self) -> Option<Range<usize>> {
        let start = self.0.as_ptr().expose_provenance();
        (self.0.owner == FixedOwner::Lent && !self.0.is_empty())
            .then(|| start..start + ListBlock::room_for(&self.0))
    }
}

impl<'s, T: Copy> Trimmable<'s, T> {
    /// Stops reading `room_in_block`, if it has any. `whole` returns the items that the list has now.
    pub(crate) fn trim(
        &mut self,
        runs: &'s [Run],
        whole: impl Fn() -> &'s [T] + Sync + 's,
        arena: &'s Arena,
    ) {
        if self.room_in_block().is_none() {
            return;
        }
        let mut kept = Vec::with_capacity(runs.iter().map(|run| run.indexes().len()).sum());
        for run in runs {
            kept.extend_from_slice(&self.0[run.indexes()]);
        }
        let trimmed = arena.alloc(Trimmed {
            len: self.0.len(),
            runs,
            kept: arena.alloc_slice_copy(&kept),
            whole: arena.alloc(whole),
        });
        const { assert!(align_of::<T>() <= align_of::<Trimmed<T>>()) };
        self.0 = Fixed {
            first: NonNull::from(trimmed).cast(),
            len: 0,
            owner: FixedOwner::Trimmed,
            held: PhantomData,
        };
    }
}

impl<T> Index<usize> for Trimmable<'_, T> {
    type Output = T;
    #[inline(always)]
    fn index(&self, index: usize) -> &T {
        match self.0.get(index) {
            Some(item) => item,
            None => self.index_trimmed(index),
        }
    }
}

impl<T> Index<Range<usize>> for Trimmable<'_, T> {
    type Output = [T];
    #[inline(always)]
    fn index(&self, indexes: Range<usize>) -> &[T] {
        &(**self)[indexes]
    }
}

impl<T> Index<RangeFull> for Trimmable<'_, T> {
    type Output = [T];
    #[inline(always)]
    fn index(&self, _: RangeFull) -> &[T] {
        self
    }
}

impl<T> IndexMut<usize> for Trimmable<'_, T> {
    #[inline(always)]
    fn index_mut(&mut self, index: usize) -> &mut T {
        &mut self.0[index]
    }
}

impl<T> Deref for Trimmable<'_, T> {
    type Target = [T];
    #[inline(always)]
    fn deref(&self) -> &[T] {
        match self.0.owner {
            FixedOwner::Trimmed => self.whole(),
            _ => &self.0,
        }
    }
}

impl<T> DerefMut for Trimmable<'_, T> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut [T] {
        debug_assert!(self.trimmed().is_none());
        &mut self.0
    }
}

impl<'a, T> IntoIterator for &'a Trimmable<'_, T> {
    type Item = &'a T;
    type IntoIter = std::slice::Iter<'a, T>;
    #[inline]
    fn into_iter(self) -> Self::IntoIter {
        self.iter()
    }
}
