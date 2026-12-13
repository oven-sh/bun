//! Sorts a list by a number that each element has: an id, a position, an address, or two or three of them side by side.
//!
//! [`index_sort`](crate::index_sort) is compiled once, and makes a call for every comparison. Here the code that sorts is compiled
//! once too, and makes none: the number of each element is asked for once, the numbers are sorted with the indices beside
//! them, and then the elements are moved to their places as bytes. A caller adds a loop that asks for the numbers.
//!
//! The sorts are stable.
use crate::index_sort::{self, move_to_places};
use core::cmp::{Ordering, Reverse};
use core::mem::MaybeUninit;

pub trait SortByNumber<T> {
    /// `list.sort_by_number(|it| (it.file, it.start))`
    fn sort_by_number<K: NumberKey>(&mut self, key: impl FnMut(&T) -> K);
    /// [`sort_by_number`](Self::sort_by_number) for lists that are short and sorted often: it sorts those without a call, and is
    /// larger.
    fn sort_short_by_number<K: NumberKey>(&mut self, key: impl FnMut(&T) -> K);
    /// [`sort_short_by_number`](Self::sort_short_by_number)
    fn sort_by_u32(&mut self, number: impl FnMut(&T) -> u32);
    /// [`sort_short_by_number`](Self::sort_short_by_number)
    fn sort_by_u64(&mut self, number: impl FnMut(&T) -> u64);
    /// `list.sort_by_number_then_by(|it| it.hash, |a, b| a.name.cmp(b.name))`: elements with the same number are in the order
    /// of `compare`.
    fn sort_by_number_then_by<K: NumberKey>(
        &mut self,
        key: impl FnMut(&T) -> K,
        compare: impl FnMut(&T, &T) -> Ordering,
    );
    /// Sorts a list of numbers, of ids, or of pairs of them.
    fn sort_numbers(&mut self)
    where
        T: NumberKey;
}

/// A key that is ordered as the number it makes.
pub trait NumberKey: Copy {
    /// How many bits the number has.
    const BITS: u32;

    fn number(self) -> u128;

    /// What makes the key out of the lower bits of its number, if it is known.
    const FROM_NUMBER: Option<fn(u128) -> Self> = None;

    /// [`SortByNumber::sort_numbers`]
    #[inline(never)]
    fn sort_list(list: &mut [Self]) {
        match Self::FROM_NUMBER {
            Some(from_number) if Self::BITS <= 64 => sort_numbers_alone(list, from_number),
            _ => list.sort_by_number(|it| *it),
        }
    }
}

/// For a type whose `Ord` is that of one number.
#[macro_export]
macro_rules! number_key {
    ($($type:ty: $number:ty, |$value:ident| $expression:expr;)*) => {$(
        impl $crate::NumberKey for $type {
            const BITS: u32 = <$number as $crate::NumberKey>::BITS;

            #[inline]
            fn number(self) -> u128 {
                let $value = self;
                <$number as $crate::NumberKey>::number($expression)
            }
        }
    )*};
}

/// For an id: a struct of one field, a `u32` or a `NonZeroU32`.
#[macro_export]
macro_rules! id_key {
    ($($type:ty, |$id:ident| $into_number:expr, |$number:ident| $from_number:expr;)*) => {$(
        impl $crate::NumberKey for $type {
            const BITS: u32 = 32;

            #[inline]
            fn number(self) -> u128 {
                let $id = self;
                <u32 as $crate::NumberKey>::number($into_number)
            }

            const FROM_NUMBER: Option<fn(u128) -> Self> = Some(|number| {
                let $number = number as u32;
                $from_number
            });

            #[inline]
            fn sort_list(list: &mut [Self]) {
                // SAFETY: the type is its field, which is ordered as the number is.
                unsafe { $crate::sort_list_of_ids(list) };
            }
        }
    )*};
}

/// # Safety
/// The elements are ordered as their 32 bits are.
#[doc(hidden)]
#[inline]
pub unsafe fn sort_list_of_ids<T: Copy>(list: &mut [T]) {
    // SAFETY: the caller's.
    sort_u32_list(unsafe { as_list_of::<u32, T>(list) });
}

/// # Safety
/// The bytes of a `T` are those of a `Number`. What is written to the list was in it.
#[inline]
unsafe fn as_list_of<Number, T: Copy>(list: &mut [T]) -> &mut [Number] {
    const { assert!(size_of::<T>() == size_of::<Number>()) };
    const { assert!(align_of::<T>() == align_of::<Number>()) };
    // SAFETY: the caller's.
    unsafe { core::slice::from_raw_parts_mut(list.as_mut_ptr().cast(), list.len()) }
}

macro_rules! unsigned_is_number_key {
    ($($type:ty $({ $sort_list:item })?)*) => {$(
        impl NumberKey for $type {
            const BITS: u32 = <$type>::BITS;

            #[inline]
            fn number(self) -> u128 {
                self as u128
            }

            const FROM_NUMBER: Option<fn(u128) -> Self> = Some(|number| number as $type);

            $(#[inline] $sort_list)?
        }
    )*};
}
unsigned_is_number_key! {
    u8
    u16
    u32 { fn sort_list(list: &mut [u32]) { sort_u32_list(list); } }
    u64 { fn sort_list(list: &mut [u64]) { sort_u64_list(list); } }
    u128 { fn sort_list(list: &mut [u128]) { sort_u128_list(list); } }
    usize {
        fn sort_list(list: &mut [usize]) {
            // SAFETY: both are 64 bits.
            sort_u64_list(unsafe { as_list_of::<u64, usize>(list) });
        }
    }
}

#[inline(never)]
fn sort_u32_list(list: &mut [u32]) {
    list.sort_unstable();
}

// The sorts of these two are compiled for `sort_and_move` anyway.
#[inline(never)]
fn sort_u64_list(list: &mut [u64]) {
    list.sort_unstable();
}

#[inline(never)]
fn sort_u128_list(list: &mut [u128]) {
    list.sort_unstable();
}

number_key! {
    char: u32, |it| it as u32;
    i32: u32, |it| it as u32 ^ 1 << 31;
    i64: u64, |it| number_of_signed(it);
}

impl NumberKey for bool {
    const BITS: u32 = 1;

    #[inline]
    fn number(self) -> u128 {
        self as u128
    }

    const FROM_NUMBER: Option<fn(u128) -> Self> = Some(|number| number & 1 != 0);
}

impl<K: NumberKey> NumberKey for Reverse<K> {
    const BITS: u32 = K::BITS;

    #[inline]
    fn number(self) -> u128 {
        (u128::MAX >> (128 - K::BITS)) - self.0.number()
    }
}

/// `None` is the least.
impl<K: NumberKey> NumberKey for Option<K> {
    const BITS: u32 = 1 + K::BITS;

    #[inline]
    fn number(self) -> u128 {
        self.map_or(0, |key| 1 << K::BITS | key.number())
    }
}

impl<K: NumberKey> NumberKey for [K; 2] {
    const BITS: u32 = 2 * K::BITS;

    #[inline]
    fn number(self) -> u128 {
        (self[0], self[1]).number()
    }
}

impl<A: NumberKey, B: NumberKey> NumberKey for (A, B) {
    const BITS: u32 = A::BITS + B::BITS;

    #[inline]
    fn number(self) -> u128 {
        self.0.number() << B::BITS | self.1.number()
    }

    const FROM_NUMBER: Option<fn(u128) -> Self> = match (A::FROM_NUMBER, B::FROM_NUMBER) {
        (Some(_), Some(_)) => Some(|number| {
            let a = const { A::FROM_NUMBER.unwrap() };
            let b = const { B::FROM_NUMBER.unwrap() };
            (a(number >> B::BITS), b(number))
        }),
        _ => None,
    };
}

impl<A: NumberKey, B: NumberKey, C: NumberKey> NumberKey for (A, B, C) {
    const BITS: u32 = A::BITS + <(B, C)>::BITS;

    #[inline]
    fn number(self) -> u128 {
        (self.0, (self.1, self.2)).number()
    }

    const FROM_NUMBER: Option<fn(u128) -> Self> = match <(A, (B, C))>::FROM_NUMBER {
        Some(_) => Some(|number| {
            let (a, (b, c)) = const { <(A, (B, C))>::FROM_NUMBER.unwrap() }(number);
            (a, b, c)
        }),
        None => None,
    };
}

/// What is sorted in place of the elements: the number of one, with its index below.
trait Entry: Copy {
    fn new(number: u128, index: u32) -> Self;

    fn allocate(len: usize) -> *mut Self;

    /// # Safety
    /// `allocate(len)` has returned `first`.
    unsafe fn free(first: *mut Self, len: usize);

    /// # Safety
    /// `first` points to `entries.len` values of `size` bytes, and the entry of each of them has been written.
    unsafe fn sort_and_move(entries: Entries<Self>, first: *mut MaybeUninit<u8>, size: usize);
}

/// So many entries need no memory from the heap.
const SHORT: usize = 32;

/// Room for entries, which is freed also if a key panics.
struct Entries<E: Entry> {
    first: *mut E,
    len: usize,
}

impl<E: Entry> Entries<E> {
    /// `short` has to outlive them.
    #[inline(always)]
    fn new(len: usize, short: &mut MaybeUninit<[E; SHORT]>) -> Entries<E> {
        let first = match len > SHORT {
            true => E::allocate(len),
            false => short.as_mut_ptr().cast(),
        };
        Entries { first, len }
    }
}

impl<E: Entry> Drop for Entries<E> {
    #[inline]
    fn drop(&mut self) {
        if self.len > SHORT {
            // SAFETY: `new` has allocated them.
            unsafe { E::free(self.first, self.len) };
        }
    }
}

macro_rules! is_entry {
    ($($entry:ty, |$number:ident, $index:ident| $new:expr;)*) => {$(
        impl Entry for $entry {
            #[inline(always)]
            fn new($number: u128, $index: u32) -> $entry {
                $new
            }

            #[inline(never)]
            fn allocate(len: usize) -> *mut $entry {
                Box::into_raw(Box::<[$entry]>::new_uninit_slice(len)).cast()
            }

            #[inline(never)]
            unsafe fn free(first: *mut $entry, len: usize) {
                // SAFETY: the caller's.
                drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(first, len)) });
            }

            #[inline(never)]
            unsafe fn sort_and_move(
                entries: Entries<$entry>,
                first: *mut MaybeUninit<u8>,
                size: usize,
            ) {
                assert!(u32::try_from(entries.len).is_ok());
                // SAFETY: the caller's.
                let list = unsafe { core::slice::from_raw_parts_mut(entries.first, entries.len) };
                if !list.is_sorted() {
                    list.sort_unstable();
                    // SAFETY: the caller's, and the list has each index once.
                    unsafe { move_to_places(list, first, size) };
                }
            }
        }
    )*};
}
is_entry! {
    u64, |number, index| number_of_pair(number as u32, index);
    u128, |number, index| number << 32 | index as u128;
    (u128, u32), |number, index| (number, index);
}

/// This is compiled for each list that is sorted.
#[optimize(size)]
#[inline(never)]
fn sort<T, E: Entry>(list: &mut [T], mut number: impl FnMut(&T) -> u128) {
    let len = list.len();
    if len < 2 {
        return;
    }
    let mut short = MaybeUninit::uninit();
    let entries = Entries::<E>::new(len, &mut short);
    for (element, index) in list.iter().zip(0..) {
        let entry = E::new(number(element), index);
        // SAFETY: there is room for `len` of them.
        unsafe { entries.first.add(index as usize).write(entry) };
    }
    // SAFETY: it is the list.
    unsafe { E::sort_and_move(entries, list.as_mut_ptr().cast(), size_of::<T>()) };
}

/// Where the numbers say everything, nothing has to be moved.
#[optimize(size)]
#[inline(never)]
fn sort_numbers_alone<K: NumberKey>(list: &mut [K], from_number: fn(u128) -> K) {
    let len = list.len();
    if len < 2 {
        return;
    }
    let mut short = MaybeUninit::uninit();
    let numbers = Entries::<u64>::new(len, &mut short);
    for (index, &key) in list.iter().enumerate() {
        // SAFETY: there is room for `len` of them.
        unsafe { numbers.first.add(index).write(key.number() as u64) };
    }
    // SAFETY: they have been written.
    sort_u64_list(unsafe { core::slice::from_raw_parts_mut(numbers.first, len) });
    for (index, key) in list.iter_mut().enumerate() {
        // SAFETY: there are `len` of them.
        *key = from_number(unsafe { numbers.first.add(index).read() } as u128);
    }
}

impl<T> SortByNumber<T> for [T] {
    #[inline]
    fn sort_short_by_number<K: NumberKey>(&mut self, mut key: impl FnMut(&T) -> K) {
        // The standard library does this up to 20 elements.
        if self.len() > const { if size_of::<T>() <= 16 { 20 } else { 8 } } {
            return self.sort_by_number(key);
        }
        for end in 1..self.len() {
            let moved = key(&self[end]).number();
            let mut at = end;
            while at > 0 && key(&self[at - 1]).number() > moved {
                self.swap(at - 1, at);
                at -= 1;
            }
        }
    }

    #[inline]
    fn sort_by_u32(&mut self, number: impl FnMut(&T) -> u32) {
        self.sort_short_by_number(number);
    }

    #[inline]
    fn sort_by_u64(&mut self, number: impl FnMut(&T) -> u64) {
        self.sort_short_by_number(number);
    }

    #[inline]
    fn sort_by_number<K: NumberKey>(&mut self, mut key: impl FnMut(&T) -> K) {
        const { assert!(K::BITS <= 128, "this key is too long for one number") };
        let number = |it: &T| key(it).number();
        match K::BITS {
            0..=32 => sort::<T, u64>(self, number),
            33..=96 => sort::<T, u128>(self, number),
            _ => sort::<T, (u128, u32)>(self, number),
        }
    }

    #[inline]
    fn sort_by_number_then_by<K: NumberKey>(
        &mut self,
        mut key: impl FnMut(&T) -> K,
        mut compare: impl FnMut(&T, &T) -> Ordering,
    ) {
        self.sort_by_number(&mut key);
        for same in self.chunk_by_mut(|a, b| key(a).number() == key(b).number()) {
            index_sort::sort_slice_by(same, &mut compare);
        }
    }

    #[inline]
    fn sort_numbers(&mut self)
    where
        T: NumberKey,
    {
        const { assert!(T::BITS <= 128, "these are too long for one number") };
        T::sort_list(self);
    }
}

/// The number by which `(high, low)` is ordered.
#[inline]
pub const fn number_of_pair(high: u32, low: u32) -> u64 {
    (high as u64) << 32 | low as u64
}

/// The unsigned number that is ordered as `value` is.
#[inline]
pub const fn number_of_signed(value: i64) -> u64 {
    value as u64 ^ 1 << 63
}

#[cfg(test)]
mod tests {
    use super::*;

    const MEDIUM: u32 = if cfg!(miri) { 30 } else { 100 };
    const LONG: u32 = if cfg!(miri) { 40 } else { 1000 };

    fn scrambled(length: u32) -> Vec<u32> {
        (0..length)
            .map(|index| index.wrapping_mul(2_654_435_761) % 97)
            .collect()
    }

    fn agrees_with_the_standard_library<T: Clone + PartialEq + core::fmt::Debug>(
        make: impl Fn(u32, u32) -> T,
        number: impl Fn(&T) -> u32,
    ) {
        for length in [0, 1, 2, 3, 7, 8, 9, 15, 16, 17, MEDIUM, LONG] {
            let list: Vec<T> = scrambled(length)
                .into_iter()
                .zip(0..)
                .map(|(number, index)| make(number, index))
                .collect();
            let mut expected = list.clone();
            expected.sort_by_key(&number);
            let mut by_u32 = list.clone();
            by_u32.sort_by_u32(&number);
            assert_eq!(by_u32, expected);
            let mut by_u64 = list.clone();
            by_u64.sort_by_u64(|element| u64::from(number(element)) << 20);
            assert_eq!(by_u64, expected);
            let mut by_u96 = list.clone();
            by_u96.sort_by_number(|element| (number(element), 0u64));
            assert_eq!(by_u96, expected);
            let mut by_u128 = list;
            by_u128.sort_by_number(|element| (u64::from(number(element)), 0u64));
            assert_eq!(by_u128, expected);
        }
    }

    #[test]
    fn elements_of_every_size_come_out_as_from_the_stable_sort_of_the_standard_library() {
        agrees_with_the_standard_library(|number, _| number, |&element| element);
        agrees_with_the_standard_library(
            |number, index| (number as u8, index as u16),
            |element| u32::from(element.0),
        );
        agrees_with_the_standard_library(|number, index| (number, index), |element| element.0);
        agrees_with_the_standard_library(
            |number, index| (number, index, index),
            |element| element.0,
        );
        agrees_with_the_standard_library(
            |number, index| (number, u64::from(index)),
            |element| element.0,
        );
        agrees_with_the_standard_library(
            |number, index| (number, u64::from(index), u64::from(index)),
            |element| element.0,
        );
        agrees_with_the_standard_library(|number, index| (number, [index; 9]), |element| element.0);
        agrees_with_the_standard_library(
            |number, index| (number, format!("{index} and a tail that lies on the heap")),
            |element| element.0,
        );
    }

    #[test]
    fn elements_with_the_same_number_are_compared() {
        for length in [0, 1, 2, 8, 9, MEDIUM, LONG] {
            let mut list: Vec<(u32, String)> = scrambled(length)
                .into_iter()
                .zip(0..)
                .map(|(number, index): (u32, u32)| (number % 5, (index * 7919 % 31).to_string()))
                .collect();
            let mut expected = list.clone();
            expected.sort();
            list.sort_by_number_then_by(|it| it.0, |a, b| a.1.cmp(&b.1));
            assert_eq!(list, expected);
        }
    }

    fn is_ordered_as_number<K: NumberKey + Ord + core::fmt::Debug>(keys: &[K]) {
        for a in keys {
            assert!(a.number() <= u128::MAX >> (128 - K::BITS), "{a:?}");
            for b in keys {
                assert_eq!(a.cmp(b), a.number().cmp(&b.number()), "{a:?} {b:?}");
            }
        }
    }

    #[test]
    fn keys_are_ordered_as_their_numbers() {
        is_ordered_as_number(&[0u8, 1, 255]);
        is_ordered_as_number(&[0, 7, usize::MAX]);
        is_ordered_as_number(&[i32::MIN, -1, 0, 1, i32::MAX]);
        is_ordered_as_number(&[i64::MIN, -1, 0, 1, i64::MAX]);
        is_ordered_as_number(&['\0', 'a', '\u{10FFFF}']);
        is_ordered_as_number(&[None, Some(0u32), Some(1), Some(u32::MAX)]);
        is_ordered_as_number(&[None, Some(Reverse(0u8)), Some(Reverse(255))]);
        is_ordered_as_number(&[0, 1, u64::MAX].map(|it| Reverse((it, u64::MAX - it))));
        is_ordered_as_number(&[[0, 1], [0, u64::MAX], [1, 0], [u64::MAX, 0]]);
        let mut triples = Vec::new();
        for a in [false, true] {
            for b in [0, 1, u32::MAX] {
                for c in [0, 1, u16::MAX] {
                    triples.push((a, Reverse(b), Some(c)));
                }
            }
        }
        is_ordered_as_number(&triples);
        let (mut a, mut b) = ([7u64, 3, u64::MAX, 0], [7u128, 3, u128::MAX, 0]);
        let (mut c, mut d) = ([7usize, 3, usize::MAX, 0], [7u32, 3, u32::MAX, 0]);
        a.sort_numbers();
        b.sort_numbers();
        c.sort_numbers();
        d.sort_numbers();
        assert_eq!((a, b), ([0, 3, 7, u64::MAX], [0, 3, 7, u128::MAX]));
        assert_eq!((c, d), ([0, 3, 7, usize::MAX], [0, 3, 7, u32::MAX]));

        #[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
        struct Id(core::num::NonZeroU32);
        id_key! {
            Id, |it| it.0.get() - 1, |number| Id(core::num::NonZeroU32::new(number + 1).unwrap());
        }
        let mut ids: Vec<Id> = (1..=MEDIUM)
            .map(|it| Id(core::num::NonZeroU32::new(it * 37 % 101).unwrap()))
            .collect();
        is_ordered_as_number(&ids);
        for len in [0, 1, 2, 30, MEDIUM] {
            let pairs = ids
                .iter()
                .rev()
                .take(len as usize)
                .map(|&id| (id.0.get() % 7 == 0, id));
            let mut pairs: Vec<(bool, Id)> = pairs.collect();
            let mut triples: Vec<(u8, u16, Id)> = pairs.iter().map(|it| (2, 3, it.1)).collect();
            let (mut expected_pairs, mut expected_triples) = (pairs.clone(), triples.clone());
            pairs.sort_numbers();
            triples.sort_numbers();
            expected_pairs.sort();
            expected_triples.sort();
            assert_eq!((pairs, triples), (expected_pairs, expected_triples));
        }
        ids.sort_numbers();
        assert!(ids.is_sorted());
        let expected = {
            let mut sorted = triples.clone();
            sorted.sort();
            sorted
        };
        triples.reverse();
        triples.sort_numbers();
        assert_eq!(triples, expected);
    }

    #[test]
    fn a_number_that_panics_leaves_the_list_as_it_was() {
        let mut texts: Vec<String> = scrambled(MEDIUM)
            .into_iter()
            .map(|number| number.to_string())
            .collect();
        let before = texts.clone();
        let mut left = MEDIUM / 2;
        let outcome = std::panic::catch_unwind(core::panic::AssertUnwindSafe(|| {
            texts.sort_by_u32(|text| {
                left -= 1;
                assert!(left > 0);
                text.len() as u32
            });
        }));
        assert!(outcome.is_err());
        assert_eq!(texts, before);
    }

    #[test]
    fn values_without_size_and_the_numbers_of_pairs() {
        [(); 20].sort_by_u32(|()| 0);
        assert!(number_of_pair(1, 0) > number_of_pair(0, u32::MAX));
        assert!(number_of_pair(7, 2) > number_of_pair(7, 1));
        assert!(number_of_signed(i64::MIN) < number_of_signed(-1));
        assert!(number_of_signed(-1) < number_of_signed(0));
        assert!(number_of_signed(0) < number_of_signed(i64::MAX));
    }
}
