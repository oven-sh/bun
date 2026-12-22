//! `BabyVec<T, A>` — growable array with `u32` length/capacity.
//!
//! `(ptr: [*]T, len: u32, cap: u32)` plus the allocator handle: 16 B with `Global`, and 24 B with
//! the `&'a MimallocArena` of [`ArenaVec`] (lifetime-checked allocator). That is 8 B smaller than
//! `Vec<T, A>`, which matters for AST node lists embedded in `Part` / `BundledAst` columns.
//!
//! `len`/`cap` are stored as `u32` (`usize` on the public API for ergonomics).
//! To grow past 2³² elements panics, or fails where it is fallible.

use core::alloc::{Allocator, Layout};
use core::mem::{ManuallyDrop, size_of};
use core::ops::{Deref, DerefMut, RangeBounds};
use core::ptr::{self, NonNull};
use core::{fmt, slice};
use std::alloc::Global;

use crate::{AllocError, ArenaVec, MimallocArena};

/// `Vec` with `u32` length/capacity. See module doc.
pub struct BabyVec<T, A: Allocator + Copy = Global> {
    ptr: NonNull<T>,
    len: u32,
    cap: u32,
    alloc: A,
}

const _: () = assert!(size_of::<BabyVec<u8>>() == 16);
const _: () = assert!(size_of::<ArenaVec<'static, u8>>() == 24);

// SAFETY: same as `Vec<T, A>` — `Send`/`Sync` follow `T` and the allocator
// handle (the raw `NonNull<T>` is the only auto-trait opt-out).
unsafe impl<T: Send, A: Allocator + Copy + Send> Send for BabyVec<T, A> {}
// SAFETY: as above; with `T: Sync` the owned `[T]` is shareable across threads.
unsafe impl<T: Sync, A: Allocator + Copy + Sync> Sync for BabyVec<T, A> {}

impl<T> BabyVec<T> {
    #[inline]
    pub const fn new() -> Self {
        Self::new_in(Global)
    }
}

impl<T> Default for BabyVec<T> {
    #[inline]
    fn default() -> Self {
        Self::new()
    }
}

/// It keeps the block, whose layout is that of `[T; len]`.
impl<T> From<Box<[T]>> for BabyVec<T> {
    #[inline]
    fn from(elements: Box<[T]>) -> Self {
        let len = u32::try_from(elements.len()).expect("BabyVec capacity overflow");
        BabyVec {
            ptr: Box::into_non_null(elements).cast(),
            len,
            cap: if Self::T_IS_ZST { u32::MAX } else { len },
            alloc: Global,
        }
    }
}

impl<T: Clone> Clone for BabyVec<T> {
    #[inline]
    fn clone(&self) -> Self {
        Box::<[T]>::from(self.as_slice()).into()
    }
}

impl<'a, T> ArenaVec<'a, T> {
    /// Re-tag the stored allocator handle. See [`crate::transfer_arena`].
    #[inline]
    pub(crate) fn set_allocator(&mut self, alloc: &'a MimallocArena) {
        self.alloc = alloc;
    }

    /// `Vec::leak` parity — forget the `BabyVec`, return the buffer as an
    /// arena-lifetime slice. Reclaimed when the arena resets/drops.
    #[inline]
    pub(crate) fn leak(self) -> &'a mut [T] {
        let me = ManuallyDrop::new(self);
        // SAFETY: `[ptr, ptr+len)` are `len` initialized `T` valid for `'a`
        // (the buffer is owned by `me.alloc`, which outlives `'a`).
        unsafe { slice::from_raw_parts_mut(me.ptr.as_ptr(), me.len as usize) }
    }

    /// The finished list of an AST node. Where possible it moves next to the nodes, and its buffer is reused.
    #[inline(never)]
    pub fn into_node_list(self) -> &'a mut [T]
    where
        T: Copy,
    {
        match crate::ast_alloc::alloc_in_sequence(
            self.alloc.heap_ptr(),
            Layout::for_value(self.as_slice()),
        ) {
            // SAFETY: a new block for `len` of `T`, which lives as long as the arena.
            Some(block) => unsafe {
                NonNull::slice_from_raw_parts(block.cast::<core::mem::MaybeUninit<T>>(), self.len())
                    .as_mut()
            }
            .write_copy_of_slice(self.as_slice()),
            None => self.leak(),
        }
    }
}

impl<T, A: Allocator + Copy> BabyVec<T, A> {
    const T_IS_ZST: bool = size_of::<T>() == 0;

    #[inline]
    pub const fn new_in(alloc: A) -> Self {
        BabyVec {
            ptr: NonNull::dangling(),
            len: 0,
            cap: if Self::T_IS_ZST { u32::MAX } else { 0 },
            alloc,
        }
    }

    #[inline]
    pub fn with_capacity_in(cap: usize, alloc: A) -> Self {
        let mut v = Self::new_in(alloc);
        if cap > 0 {
            v.grow_to(cap);
        }
        v
    }

    #[inline]
    pub fn allocator(&self) -> &A {
        &self.alloc
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.len as usize
    }
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }
    #[inline]
    pub fn capacity(&self) -> usize {
        self.cap as usize
    }

    #[inline]
    pub fn as_ptr(&self) -> *const T {
        self.ptr.as_ptr()
    }
    #[inline]
    pub fn as_slice(&self) -> &[T] {
        // SAFETY: `[ptr, ptr+len)` are `len` initialized `T` (struct invariant).
        unsafe { slice::from_raw_parts(self.ptr.as_ptr(), self.len as usize) }
    }
    #[inline]
    pub fn as_mut_slice(&mut self) -> &mut [T] {
        // SAFETY: as above; `&mut self` proves exclusive access.
        unsafe { slice::from_raw_parts_mut(self.ptr.as_ptr(), self.len as usize) }
    }

    /// `clear()` without dropping the elements.
    #[inline]
    pub fn forget_elements(&mut self) {
        self.len = 0;
    }

    #[inline]
    pub fn reserve(&mut self, additional: usize) {
        let need = self.len as usize + additional;
        if need > self.cap as usize {
            self.grow_to(need);
        }
    }

    /// `Vec::reserve_exact` parity.
    #[inline]
    pub fn reserve_exact(&mut self, additional: usize) {
        let need = self.len as usize + additional;
        if need > self.cap as usize {
            self.grow_exact(need);
        }
    }

    #[inline]
    pub fn try_reserve_exact(&mut self, additional: usize) -> Result<(), AllocError> {
        let need = (self.len as usize).saturating_add(additional);
        if need > self.cap as usize {
            return self.try_grow_exact(need);
        }
        Ok(())
    }

    #[inline]
    pub fn spare_capacity_mut(&mut self) -> &mut [core::mem::MaybeUninit<T>] {
        // SAFETY: the slots from `len` to `cap` are allocated, and nothing else refers to them.
        unsafe {
            let first = self.ptr.as_ptr().add(self.len as usize);
            core::slice::from_raw_parts_mut(first.cast(), (self.cap - self.len) as usize)
        }
    }

    #[inline]
    pub fn push(&mut self, value: T) {
        self.push_mut(value);
    }

    #[inline]
    pub fn push_mut(&mut self, value: T) -> &mut T {
        if self.len == self.cap {
            self.grow_to(self.len as usize + 1);
        }
        // SAFETY: `len < cap` after grow; slot is in-bounds and uninit. The write
        // initializes it, and the borrow of it lasts as long as that of `self`.
        let slot = unsafe {
            let slot = self.ptr.as_ptr().add(self.len as usize);
            slot.write(value);
            &mut *slot
        };
        self.len += 1;
        slot
    }

    #[inline]
    pub fn pop(&mut self) -> Option<T> {
        if self.len == 0 {
            return None;
        }
        self.len -= 1;
        // SAFETY: slot was initialized; ownership moves out, len already
        // decremented so it won't be dropped again.
        Some(unsafe { self.ptr.as_ptr().add(self.len as usize).read() })
    }

    pub fn insert(&mut self, index: usize, value: T) {
        let len = self.len as usize;
        assert!(index <= len, "BabyVec::insert index {index} > len {len}");
        if self.len == self.cap {
            self.grow_to(len + 1);
        }
        // SAFETY: `index <= len < cap` after grow; shifting `len - index`
        // initialized elements one slot right stays within `[0, cap)`.
        unsafe {
            let p = self.ptr.as_ptr().add(index);
            ptr::copy(p, p.add(1), len - index);
            p.write(value);
        }
        self.len += 1;
    }

    /// `Vec::remove` parity — order-preserving removal.
    pub fn remove(&mut self, index: usize) -> T {
        let len = self.len as usize;
        assert!(index < len, "BabyVec::remove index {index} >= len {len}");
        // SAFETY: `index < len`; the hole is read out before the tail
        // `[index+1, len)` is shifted down over it, then `len` shrinks by one.
        unsafe {
            let p = self.ptr.as_ptr().add(index);
            let v = p.read();
            ptr::copy(p.add(1), p, len - index - 1);
            self.len -= 1;
            v
        }
    }

    /// `Vec::append` parity — bitwise-move all elements from `other` to the
    /// end of `self`, leaving `other` empty.
    pub fn append(&mut self, other: &mut Self) {
        let n = other.len as usize;
        if n == 0 {
            return;
        }
        self.reserve(n);
        // SAFETY: `reserve` guarantees room for `n` more; `self`/`other` are
        // distinct (`&mut` × 2). Elements are bitwise-moved; `other.len` is
        // zeroed so it relinquishes ownership before `self` claims it.
        unsafe {
            ptr::copy_nonoverlapping(
                other.ptr.as_ptr(),
                self.ptr.as_ptr().add(self.len as usize),
                n,
            );
            other.len = 0;
            self.len += n as u32;
        }
    }

    /// Bitwise-move all elements from `src` to the *front* of `self`, leaving
    /// `src` empty.
    pub fn prepend_from(&mut self, src: &mut Self) {
        let src_len = src.len as usize;
        if src_len == 0 {
            return;
        }
        let dst_len = self.len as usize;
        self.reserve(src_len);
        // SAFETY: capacity holds `dst_len + src_len`; the right-shift memmove
        // and front copy together fully initialize `[0, dst_len+src_len)`.
        // `src.len` is zeroed before `self.len` is grown so no element is ever
        // owned by both.
        unsafe {
            let base = self.ptr.as_ptr();
            ptr::copy(base, base.add(src_len), dst_len);
            ptr::copy_nonoverlapping(src.ptr.as_ptr(), base, src_len);
            src.len = 0;
            self.len += src_len as u32;
        }
    }

    #[inline]
    pub fn truncate(&mut self, new_len: usize) {
        if new_len >= self.len as usize {
            return;
        }
        let drop_from = new_len;
        let drop_count = self.len as usize - new_len;
        self.len = new_len as u32;
        // SAFETY: `[drop_from, drop_from+drop_count)` were initialized; len
        // already shortened so a panic in a destructor doesn't double-drop.
        unsafe {
            ptr::drop_in_place(ptr::slice_from_raw_parts_mut(
                self.ptr.as_ptr().add(drop_from),
                drop_count,
            ));
        }
    }

    #[inline]
    pub fn clear(&mut self) {
        self.truncate(0);
    }

    /// `Vec::retain` parity — order-preserving.
    pub fn retain(&mut self, mut keep: impl FnMut(&T) -> bool) {
        let mut kept = 0;
        for i in 0..self.len() {
            if keep(&self[i]) {
                self.swap(kept, i);
                kept += 1;
            }
        }
        self.truncate(kept);
    }

    /// `vec.extract_if(start.., is_extracted).for_each(take)`
    #[inline]
    pub fn extract_if(
        &mut self,
        start: usize,
        mut is_extracted: impl FnMut(&T) -> bool,
        mut take: impl FnMut(T),
    ) {
        let (first, len) = (self.ptr.as_ptr(), self.len as usize);
        assert!(start <= len);
        self.len = start as u32;
        for index in start..len {
            // SAFETY: `self.len <= index < len`. What is at `index` is initialized, and `self` does not own it, so
            // it moves once, and a panic leaks it.
            unsafe {
                let element = first.add(index);
                if is_extracted(&*element) {
                    take(element.read());
                } else {
                    ptr::copy(element, first.add(self.len as usize), 1);
                    self.len += 1;
                }
            }
        }
    }

    /// Drain all elements. Only the full range is supported — the `RangeBounds`
    /// parameter exists for drop-in `ArenaVec` alias parity with `Vec::drain(..)`.
    /// No caller needs a partial drain.
    pub fn drain<R: RangeBounds<usize>>(&mut self, range: R) -> IntoIter<T, A> {
        use core::ops::Bound::*;
        // Const-folded for `..`; guards release builds against partial ranges.
        assert!(
            matches!(range.start_bound(), Unbounded | Included(0))
                && match range.end_bound() {
                    Unbounded => true,
                    Excluded(n) => *n == self.len as usize,
                    Included(n) => *n + 1 == self.len as usize,
                },
            "BabyVec::drain only supports the full range",
        );
        core::mem::replace(self, BabyVec::new_in(self.alloc)).into_iter()
    }

    pub fn extend_from_slice(&mut self, other: &[T])
    where
        T: Copy,
    {
        let n = other.len();
        self.reserve(n);
        // SAFETY: `reserve` guarantees `cap >= len + n`; the source/destination
        // ranges are disjoint (`other` borrows immutably, `self` exclusively).
        unsafe {
            ptr::copy_nonoverlapping(other.as_ptr(), self.ptr.as_ptr().add(self.len as usize), n);
            self.len += n as u32;
        }
    }

    /// Resizes the block to the length. An empty vector gives its block back.
    pub fn shrink_to_fit(&mut self) {
        if Self::T_IS_ZST || self.cap == self.len {
            return;
        }
        let old_layout = layout_of::<T>(self.cap);
        if self.len == 0 {
            // SAFETY: `cap != 0`, so `self.ptr` is a block that `self.alloc` allocated with
            // `old_layout`. It is not used again: `ptr` dangles and `cap` is 0 from here on.
            unsafe { self.alloc.deallocate(self.ptr.cast::<u8>(), old_layout) };
            self.ptr = NonNull::dangling();
            self.cap = 0;
            return;
        }
        let new_layout = layout_of::<T>(self.len);
        // SAFETY: `self.ptr` is a block that `self.alloc` allocated with `old_layout`, and
        // `new_layout.size() <= old_layout.size()`.
        let new_ptr = unsafe {
            self.alloc
                .shrink(self.ptr.cast::<u8>(), old_layout, new_layout)
        };
        self.ptr = new_ptr
            .unwrap_or_else(|_| crate::out_of_memory())
            .cast::<T>();
        self.cap = self.len;
    }

    /// The elements in a block of their exact size. They are copied only if the allocator moves
    /// the block to resize it.
    pub fn into_boxed_slice(mut self) -> Box<[T], A> {
        self.shrink_to_fit();
        let me = ManuallyDrop::new(self);
        let elements = ptr::slice_from_raw_parts_mut(me.ptr.as_ptr(), me.len as usize);
        // SAFETY: `elements` are `len` initialized `T`. After `shrink_to_fit` they fill a block
        // that `me.alloc` allocated with the layout of `[T; len]`, or there is no block and
        // `len` is 0 or `T` is zero-sized, for which a box frees nothing. `me` is not dropped.
        unsafe { Box::from_raw_in(elements, me.alloc) }
    }

    #[cold]
    fn grow_to(&mut self, at_least: usize) {
        assert!(at_least <= u32::MAX as usize, "BabyVec capacity overflow");
        if Self::T_IS_ZST {
            return;
        }
        // Same growth as `Vec`: max(2×cap, at_least, 4), capped at u32::MAX.
        let new_cap = (self.cap as usize * 2)
            .max(at_least)
            .max(4)
            .min(u32::MAX as usize);
        self.grow_exact(new_cap);
    }

    #[cold]
    fn grow_exact(&mut self, new_cap: usize) {
        if Self::T_IS_ZST {
            return;
        }
        assert!(new_cap <= u32::MAX as usize, "BabyVec capacity overflow");
        (self.try_grow_exact(new_cap)).unwrap_or_else(|_| crate::out_of_memory());
    }

    /// `new_cap` is above the capacity.
    #[cold]
    fn try_grow_exact(&mut self, new_cap: usize) -> Result<(), AllocError> {
        let new_layout = Layout::array::<T>(new_cap).or(Err(AllocError))?;
        let new_cap = u32::try_from(new_cap).or(Err(AllocError))?;
        let new_ptr = if self.cap == 0 {
            self.alloc.allocate(new_layout)
        } else {
            let old_layout = layout_of::<T>(self.cap);
            // SAFETY: `self.ptr` was returned by `self.alloc.allocate` (or
            // `grow`) with `old_layout`; `new_layout.size() >= old_layout.size()`.
            unsafe {
                self.alloc
                    .grow(self.ptr.cast::<u8>(), old_layout, new_layout)
            }
        };
        self.ptr = new_ptr.or(Err(AllocError))?.cast::<T>();
        self.cap = new_cap;
        Ok(())
    }
}

#[inline]
fn layout_of<T>(capacity: u32) -> Layout {
    Layout::array::<T>(capacity as usize).unwrap()
}

impl<T, A: Allocator + Copy> Drop for BabyVec<T, A> {
    #[inline]
    fn drop(&mut self) {
        // SAFETY: `[ptr, ptr+len)` are `len` initialized `T`.
        unsafe {
            ptr::drop_in_place(ptr::slice_from_raw_parts_mut(
                self.ptr.as_ptr(),
                self.len as usize,
            ));
        }
        if !Self::T_IS_ZST && self.cap != 0 {
            let layout = layout_of::<T>(self.cap);
            // SAFETY: `ptr` was allocated by `self.alloc` with `layout`.
            unsafe { self.alloc.deallocate(self.ptr.cast::<u8>(), layout) };
        }
    }
}

impl<T, A: Allocator + Copy> Deref for BabyVec<T, A> {
    type Target = [T];
    #[inline]
    fn deref(&self) -> &[T] {
        self.as_slice()
    }
}
impl<T, A: Allocator + Copy> DerefMut for BabyVec<T, A> {
    #[inline]
    fn deref_mut(&mut self) -> &mut [T] {
        self.as_mut_slice()
    }
}

impl<T, A: Allocator + Copy> Extend<T> for BabyVec<T, A> {
    fn extend<I: IntoIterator<Item = T>>(&mut self, iter: I) {
        let iter = iter.into_iter();
        let (lo, _) = iter.size_hint();
        self.reserve(lo);
        for v in iter {
            self.push(v);
        }
    }
}

impl<T, A: Allocator + Copy> IntoIterator for BabyVec<T, A> {
    type Item = T;
    type IntoIter = IntoIter<T, A>;
    #[inline]
    fn into_iter(self) -> IntoIter<T, A> {
        let me = ManuallyDrop::new(self);
        IntoIter {
            ptr: me.ptr,
            idx: 0,
            len: me.len,
            cap: me.cap,
            alloc: me.alloc,
        }
    }
}

impl<'v, T, A: Allocator + Copy> IntoIterator for &'v BabyVec<T, A> {
    type Item = &'v T;
    type IntoIter = slice::Iter<'v, T>;
    #[inline]
    fn into_iter(self) -> slice::Iter<'v, T> {
        self.iter()
    }
}

impl<'v, T, A: Allocator + Copy> IntoIterator for &'v mut BabyVec<T, A> {
    type Item = &'v mut T;
    type IntoIter = slice::IterMut<'v, T>;
    #[inline]
    fn into_iter(self) -> slice::IterMut<'v, T> {
        self.iter_mut()
    }
}

/// Consuming iterator. Drops any unyielded tail and frees the buffer on drop.
pub struct IntoIter<T, A: Allocator + Copy> {
    ptr: NonNull<T>,
    idx: u32,
    len: u32,
    cap: u32,
    alloc: A,
}

impl<T, A: Allocator + Copy> Iterator for IntoIter<T, A> {
    type Item = T;
    #[inline]
    fn next(&mut self) -> Option<T> {
        if self.idx == self.len {
            return None;
        }
        let i = self.idx as usize;
        self.idx += 1;
        // SAFETY: `i < len` and slot has not been read yet (idx monotone).
        Some(unsafe { self.ptr.as_ptr().add(i).read() })
    }
    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        let n = (self.len - self.idx) as usize;
        (n, Some(n))
    }
}
impl<T, A: Allocator + Copy> ExactSizeIterator for IntoIter<T, A> {}

impl<T, A: Allocator + Copy> Drop for IntoIter<T, A> {
    fn drop(&mut self) {
        // SAFETY: `[idx, len)` are the unyielded initialized elements.
        unsafe {
            ptr::drop_in_place(ptr::slice_from_raw_parts_mut(
                self.ptr.as_ptr().add(self.idx as usize),
                (self.len - self.idx) as usize,
            ));
        }
        if size_of::<T>() != 0 && self.cap != 0 {
            let layout = layout_of::<T>(self.cap);
            // SAFETY: buffer was allocated by `self.alloc` with `layout`.
            unsafe { self.alloc.deallocate(self.ptr.cast::<u8>(), layout) };
        }
    }
}

impl<T: fmt::Debug, A: Allocator + Copy> fmt::Debug for BabyVec<T, A> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.as_slice().fmt(f)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    #[test]
    fn grows_by_what_is_asked_for() {
        let mut list = BabyVec::new();
        for (value, capacity) in [(1u64, 1), (2, 2), (3, 3)] {
            list.try_reserve_exact(1).unwrap();
            list.push(value);
            assert_eq!(list.capacity(), capacity);
        }
        list.try_reserve_exact(5).unwrap();
        list.try_reserve_exact(2).unwrap();
        assert_eq!((&list[..], list.capacity()), (&[1, 2, 3][..], 8));
        list.shrink_to_fit();
        assert_eq!((&list[..], list.capacity()), (&[1, 2, 3][..], 3));
    }

    #[test]
    fn refuses_what_does_not_fit() {
        let mut list = BabyVec::from(Box::from([1u8]));
        for additional in [u32::MAX as usize, isize::MAX as usize, usize::MAX] {
            assert_eq!(list.try_reserve_exact(additional), Err(AllocError));
            assert_eq!((&list[..], list.capacity()), (&[1][..], 1));
        }
        let mut list = BabyVec::from(Box::from([()]));
        assert_eq!(list.try_reserve_exact(u32::MAX as usize - 1), Ok(()));
        assert_eq!(list.try_reserve_exact(u32::MAX as usize), Err(AllocError));
    }

    #[test]
    fn extracts_in_order() {
        for (start, kept, taken) in [
            (0, &[1, 3, 5][..], &[0, 2, 4, 6][..]),
            (3, &[0, 1, 2, 3, 5], &[4, 6]),
            (7, &[0, 1, 2, 3, 4, 5, 6], &[]),
        ] {
            let (mut list, mut extracted) = (BabyVec::new(), Vec::new());
            list.extend((0..7).map(Box::new));
            list.extract_if(start, |it| **it % 2 == 0, |it| extracted.push(*it));
            assert!(list.iter().map(|it| &**it).eq(kept));
            assert_eq!(extracted, taken);
        }
    }

    #[test]
    fn drops_each_element_once() {
        let counted = Rc::new(());
        let mut list = BabyVec::from(vec![Rc::clone(&counted); 5].into_boxed_slice());
        let copy = list.clone();
        assert_eq!((list.capacity(), copy.capacity()), (5, 5));
        assert_eq!(Rc::strong_count(&counted), 11);
        drop((list.remove(1), list.pop()));
        list.truncate(2);
        assert_eq!(Rc::strong_count(&counted), 8);
        let mut rest = copy.into_iter();
        drop(rest.next());
        drop(rest);
        assert_eq!(Rc::strong_count(&counted), 3);
        list.extend([Rc::clone(&counted), Rc::clone(&counted)]);
        list.extend(list.clone());
        assert_eq!((Rc::strong_count(&counted), list.len()), (9, 8));
        drop(core::mem::take(&mut list));
        drop(list.clone());
        assert_eq!((Rc::strong_count(&counted), list.capacity()), (1, 0));
    }
}
