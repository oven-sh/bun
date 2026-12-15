//! Tables that take one type of index.

use core::marker::PhantomData;
use core::ops::{Deref, DerefMut, Index, IndexMut};

use bun_alloc::AllocError;

use crate::DynamicBitSet;

/// The position of a row in the tables that it indexes.
pub trait Id: Copy {
    fn from_index(index: usize) -> Self;
    fn index(self) -> usize;
}

/// Declares a `u32` that is an [`Id`]. It has the layout, order and hash of the number.
#[macro_export]
macro_rules! define_id {
    ($(#[$meta:meta])* $vis:vis struct $name:ident;) => {
        $(#[$meta])*
        #[repr(transparent)]
        #[derive(Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
        $vis struct $name(u32);

        impl $name {
            #[inline(always)]
            $vis const fn new(number: u32) -> Self {
                Self(number)
            }
            #[inline(always)]
            $vis const fn get(self) -> u32 {
                self.0
            }
            #[inline(always)]
            $vis const fn from_index(index: usize) -> Self {
                Self(index as u32)
            }
            #[inline(always)]
            $vis const fn index(self) -> usize {
                self.0 as usize
            }
            #[inline(always)]
            $vis fn range(
                indices: ::core::ops::Range<usize>,
            ) -> impl DoubleEndedIterator<Item = Self> + ExactSizeIterator + Clone {
                // An end that is known to fit lets the compiler index with the counter itself.
                (indices.start..Self::from_index(indices.end).index()).map(Self::from_index)
            }
            /// For `==` and `starts_with`, which the standard library only makes a `memcmp` for integers.
            #[inline(always)]
            $vis fn numbers(ids: &[Self]) -> &[u32] {
                ::bun_core::cast_slice(ids)
            }
            /// `ids.contains(&self)`, which the standard library only vectorises for integers.
            #[inline(always)]
            $vis fn is_in(self, ids: &[Self]) -> bool {
                Self::numbers(ids).contains(&self.0)
            }
        }

        impl $crate::id::Id for $name {
            #[inline(always)]
            fn from_index(index: usize) -> Self {
                Self::from_index(index)
            }
            #[inline(always)]
            fn index(self) -> usize {
                self.index()
            }
        }

        impl $crate::identity_context::IdentityHash for $name {
            #[inline(always)]
            fn identity_hash(self) -> u64 {
                self.0.into()
            }
        }

        ::bun_core::impl_pod!($name);

        $crate::__bun_sort::id_key! { $name, |id| id.0, |number| $name(number); }

        impl ::core::fmt::Display for $name {
            fn fmt(&self, f: &mut ::core::fmt::Formatter<'_>) -> ::core::fmt::Result {
                self.0.fmt(f)
            }
        }
    };
}

#[repr(transparent)]
pub struct IdSlice<I, T> {
    id: PhantomData<fn(I)>,
    rows: [T],
}

impl<I, T> IdSlice<I, T> {
    #[inline(always)]
    pub const fn new(rows: &[T]) -> &Self {
        // SAFETY: `Self` is a transparent `[T]`.
        unsafe { &*(core::ptr::from_ref(rows) as *const Self) }
    }

    #[inline(always)]
    pub const fn new_mut(rows: &mut [T]) -> &mut Self {
        // SAFETY: `Self` is a transparent `[T]`.
        unsafe { &mut *(core::ptr::from_mut(rows) as *mut Self) }
    }

    #[inline(always)]
    pub fn raw(&self) -> &[T] {
        &self.rows
    }

    #[inline(always)]
    pub fn raw_mut(&mut self) -> &mut [T] {
        &mut self.rows
    }
}

impl<I: Id, T> IdSlice<I, T> {
    #[inline(always)]
    pub fn get(&self, id: I) -> Option<&T> {
        self.rows.get(id.index())
    }

    #[inline(always)]
    pub fn get_mut(&mut self, id: I) -> Option<&mut T> {
        self.rows.get_mut(id.index())
    }

    /// Whether `id` names a row.
    #[inline(always)]
    pub fn has(&self, id: I) -> bool {
        id.index() < self.rows.len()
    }

    /// The id that the next row gets.
    #[inline(always)]
    pub fn next_id(&self) -> I {
        I::from_index(self.rows.len())
    }

    #[inline]
    pub fn ids(
        &self,
    ) -> impl DoubleEndedIterator<Item = I> + ExactSizeIterator + Clone + use<I, T> {
        (0..self.next_id().index()).map(I::from_index)
    }

    #[inline]
    pub fn iter_enumerated(
        &self,
    ) -> impl DoubleEndedIterator<Item = (I, &T)> + ExactSizeIterator + Clone {
        (self.rows.iter().enumerate()).map(|(index, row)| (I::from_index(index), row))
    }

    /// `iter_enumerated().skip(n)` walks the rows that it skips. This jumps over them.
    #[inline]
    pub fn iter_enumerated_from(&self, first: I) -> impl Iterator<Item = (I, &T)> {
        let rows = self.rows.iter().enumerate().skip(first.index());
        rows.map(|(index, row)| (I::from_index(index), row))
    }

    #[inline]
    pub fn iter_enumerated_mut(
        &mut self,
    ) -> impl DoubleEndedIterator<Item = (I, &mut T)> + ExactSizeIterator {
        (self.rows.iter_mut().enumerate()).map(|(index, row)| (I::from_index(index), row))
    }

    /// The id of the first row that `predicate` takes.
    #[inline]
    pub fn find_id(&self, predicate: impl FnMut(&T) -> bool) -> Option<I> {
        self.rows.iter().position(predicate).map(I::from_index)
    }
}

impl<I, T> Deref for IdSlice<I, T> {
    type Target = [T];
    #[inline(always)]
    fn deref(&self) -> &[T] {
        &self.rows
    }
}

impl<I, T> DerefMut for IdSlice<I, T> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut [T] {
        &mut self.rows
    }
}

impl<I: Id, T> Index<I> for IdSlice<I, T> {
    type Output = T;
    #[inline(always)]
    fn index(&self, id: I) -> &T {
        &self.rows[id.index()]
    }
}

impl<I: Id, T> IndexMut<I> for IdSlice<I, T> {
    #[inline(always)]
    fn index_mut(&mut self, id: I) -> &mut T {
        &mut self.rows[id.index()]
    }
}

impl<'a, I, T> IntoIterator for &'a IdSlice<I, T> {
    type Item = &'a T;
    type IntoIter = core::slice::Iter<'a, T>;
    #[inline(always)]
    fn into_iter(self) -> Self::IntoIter {
        self.rows.iter()
    }
}

impl<I, T> Default for &IdSlice<I, T> {
    #[inline(always)]
    fn default() -> Self {
        IdSlice::new(&[])
    }
}

pub struct IdVec<I, T> {
    id: PhantomData<fn(I)>,
    rows: Vec<T>,
}

impl<I, T> IdVec<I, T> {
    #[inline(always)]
    pub const fn new() -> Self {
        Self {
            id: PhantomData,
            rows: Vec::new(),
        }
    }

    #[inline(always)]
    pub fn with_capacity(capacity: usize) -> Self {
        Vec::with_capacity(capacity).into()
    }

    #[inline(always)]
    pub fn from_elem(row: T, len: usize) -> Self
    where
        T: Clone,
    {
        vec![row; len].into()
    }

    #[inline(always)]
    pub fn push(&mut self, row: T) {
        self.rows.push(row);
    }

    #[inline(always)]
    pub fn extend_from_fn(&mut self, len: usize, row: impl FnMut(usize) -> T) {
        bun_core::vec::extend_from_fn(&mut self.rows, len, row);
    }

    #[inline(always)]
    pub fn append(&mut self, rows: &mut Vec<T>) {
        self.rows.append(rows);
    }

    #[inline(always)]
    pub fn as_slice(&self) -> &IdSlice<I, T> {
        self
    }

    #[inline(always)]
    pub fn as_mut_slice(&mut self) -> &mut IdSlice<I, T> {
        self
    }

    #[inline(always)]
    pub fn capacity(&self) -> usize {
        self.rows.capacity()
    }

    #[inline(always)]
    pub fn reserve(&mut self, additional: usize) {
        self.rows.reserve(additional);
    }

    #[inline(always)]
    pub fn reserve_exact(&mut self, additional: usize) {
        self.rows.reserve_exact(additional);
    }

    #[inline(always)]
    pub fn resize(&mut self, len: usize, row: T)
    where
        T: Clone,
    {
        self.rows.resize(len, row);
    }

    #[inline(always)]
    pub fn truncate(&mut self, len: usize) {
        self.rows.truncate(len);
    }

    #[inline(always)]
    pub fn split_off(&mut self, len: usize) -> Vec<T> {
        self.rows.split_off(len)
    }

    #[inline(always)]
    pub fn clear(&mut self) {
        self.rows.clear();
    }

    #[inline(always)]
    pub fn as_mut_vec(&mut self) -> &mut Vec<T> {
        &mut self.rows
    }

    #[inline(always)]
    pub fn into_vec(self) -> Vec<T> {
        self.rows
    }
}

impl<I, T> Default for IdVec<I, T> {
    #[inline(always)]
    fn default() -> Self {
        Self::new()
    }
}

impl<I, T: Clone> Clone for IdVec<I, T> {
    #[inline(always)]
    fn clone(&self) -> Self {
        self.rows.clone().into()
    }
}

impl<I, T> From<Vec<T>> for IdVec<I, T> {
    #[inline(always)]
    fn from(rows: Vec<T>) -> Self {
        Self {
            id: PhantomData,
            rows,
        }
    }
}

impl<I, T> FromIterator<T> for IdVec<I, T> {
    #[inline(always)]
    fn from_iter<Rows: IntoIterator<Item = T>>(rows: Rows) -> Self {
        Vec::from_iter(rows).into()
    }
}

impl<I, T> Deref for IdVec<I, T> {
    type Target = IdSlice<I, T>;
    #[inline(always)]
    fn deref(&self) -> &IdSlice<I, T> {
        IdSlice::new(&self.rows)
    }
}

impl<I, T> DerefMut for IdVec<I, T> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut IdSlice<I, T> {
        IdSlice::new_mut(&mut self.rows)
    }
}

impl<'a, I, T> IntoIterator for &'a IdVec<I, T> {
    type Item = &'a T;
    type IntoIter = core::slice::Iter<'a, T>;
    #[inline(always)]
    fn into_iter(self) -> Self::IntoIter {
        self.rows.iter()
    }
}

impl<'a, I, T> IntoIterator for &'a mut IdVec<I, T> {
    type Item = &'a mut T;
    type IntoIter = core::slice::IterMut<'a, T>;
    #[inline(always)]
    fn into_iter(self) -> Self::IntoIter {
        self.rows.iter_mut()
    }
}

/// One bit for each row.
pub struct IdSet<I> {
    id: PhantomData<fn(I)>,
    bits: DynamicBitSet,
}

impl<I> Default for IdSet<I> {
    #[inline(always)]
    fn default() -> Self {
        DynamicBitSet::default().into()
    }
}

impl<I> From<DynamicBitSet> for IdSet<I> {
    #[inline(always)]
    fn from(bits: DynamicBitSet) -> Self {
        Self {
            id: PhantomData,
            bits,
        }
    }
}

impl<I: Id> IdSet<I> {
    #[inline(always)]
    pub fn init_empty(len: usize) -> Result<Self, AllocError> {
        DynamicBitSet::init_empty(len).map(Self::from)
    }

    #[inline(always)]
    pub fn clone(&self) -> Result<Self, AllocError> {
        self.bits.clone().map(Self::from)
    }

    #[inline(always)]
    pub fn resize(&mut self, len: usize, fill: bool) -> Result<(), AllocError> {
        self.bits.resize(len, fill)
    }

    #[inline(always)]
    pub fn raw(&self) -> &DynamicBitSet {
        &self.bits
    }

    #[inline(always)]
    pub fn bit_length(&self) -> usize {
        self.bits.bit_length()
    }

    #[inline(always)]
    pub fn count(&self) -> usize {
        self.bits.count()
    }

    #[inline(always)]
    pub fn is_set(&self, id: I) -> bool {
        self.bits.is_set(id.index())
    }

    #[inline(always)]
    pub fn is_set_allow_out_of_bound(&self, id: I, out_of_bounds: bool) -> bool {
        (self.bits).is_set_allow_out_of_bound(id.index(), out_of_bounds)
    }

    #[inline(always)]
    pub fn set(&mut self, id: I) {
        self.bits.set(id.index());
    }

    #[inline(always)]
    pub fn unset(&mut self, id: I) {
        self.bits.unset(id.index());
    }

    #[inline(always)]
    pub fn set_all(&mut self, value: bool) {
        self.bits.set_all(value);
    }

    #[inline(always)]
    pub fn toggle_all(&mut self) {
        self.bits.toggle_all();
    }

    #[inline(always)]
    pub fn eql(&self, other: &Self) -> bool {
        self.bits.eql(&other.bits)
    }

    #[inline(always)]
    pub fn subset_of(&self, other: &Self) -> bool {
        self.bits.subset_of(&other.bits)
    }

    #[inline(always)]
    pub fn copy_from(&mut self, other: &Self) {
        self.bits.copy_from(&other.bits);
    }

    #[inline(always)]
    pub fn set_range_value(&mut self, ids: core::ops::Range<I>, value: bool) {
        let (start, end) = (ids.start.index(), ids.end.index());
        (self.bits).set_range_value(crate::bit_set::Range { start, end }, value);
    }

    #[inline(always)]
    pub fn set_union(&mut self, other: &Self) {
        self.bits.set_union(&other.bits);
    }

    #[inline(always)]
    pub fn set_intersection(&mut self, other: &Self) {
        self.bits.set_intersection(&other.bits);
    }

    #[inline(always)]
    pub fn set_exclude(&mut self, other: &Self) {
        self.bits.set_exclude(&other.bits);
    }

    /// The ids that are set, lowest first.
    #[inline]
    pub fn iter(&self) -> impl Iterator<Item = I> {
        let mut bits = self.bits.iterator::<true, true>();
        core::iter::from_fn(move || bits.next().map(I::from_index))
    }
}
