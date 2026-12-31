//! Replacements for parts of std that use raw pointers. Each is assumed to behave as the item in
//! its `doc` attribute.
#![no_std]
#![allow(unused)]
#![allow(clippy::ptr_arg, reason = "the signatures are those of std")]
#![cfg_attr(
    mordant,
    allow(unused_pub, reason = "the prover finds each model by its doc comment")
)]
extern crate alloc;
use alloc::alloc::{Allocator, Global};
use alloc::vec::Vec;
use core::cmp::Ordering;
use core::num::NonZero;

mod arrays;
pub use arrays::*;

#[doc = "model: core::slice::iter::Iter"]
pub struct Iter<'a, T> {
    all: &'a [T],
    at: usize,
    end: usize,
}
impl<T> Iter<'_, T> {
    fn __mordant_invariant_0(&self) -> bool {
        self.at <= self.end && self.end <= self.all.len()
    }
}
#[doc = "model: core::slice::iter::Iter::<'a, T>::new"]
pub fn iter_new<'a, T>(all: &'a [T]) -> Iter<'a, T> {
    Iter {
        all,
        at: 0,
        end: all.len(),
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::next"]
pub fn iter_next<'a, T>(it: &mut Iter<'a, T>) -> Option<&'a T> {
    if it.at < it.end {
        it.at += 1;
        Some(&it.all[it.at - 1])
    } else {
        None
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::double_ended::DoubleEndedIterator>::next_back"]
pub fn iter_next_back<'a, T>(it: &mut Iter<'a, T>) -> Option<&'a T> {
    if it.at < it.end {
        it.end -= 1;
        Some(&it.all[it.end])
    } else {
        None
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::nth"]
pub fn iter_nth<'a, T>(it: &mut Iter<'a, T>, n: usize) -> Option<&'a T> {
    if n < it.end - it.at {
        it.at += n + 1;
        Some(&it.all[it.at - 1])
    } else {
        it.at = it.end;
        None
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::double_ended::DoubleEndedIterator>::nth_back"]
pub fn iter_nth_back<'a, T>(it: &mut Iter<'a, T>, n: usize) -> Option<&'a T> {
    if n < it.end - it.at {
        it.end -= n + 1;
        Some(&it.all[it.end])
    } else {
        it.end = it.at;
        None
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::size_hint"]
pub fn iter_size_hint<T>(it: &Iter<'_, T>) -> (usize, Option<usize>) {
    (it.end - it.at, Some(it.end - it.at))
}
#[doc = "model: <core::slice::iter::Iter<'_, T> as core::iter::traits::exact_size::ExactSizeIterator>::len"]
pub fn iter_len<T>(it: &Iter<'_, T>) -> usize {
    it.end - it.at
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::count"]
pub fn iter_count<T>(it: Iter<'_, T>) -> usize {
    it.end - it.at
}
#[doc = "model: core::slice::iter::Iter::<'a, T>::as_slice"]
pub fn iter_as_slice<'a, T>(it: &Iter<'a, T>) -> &'a [T] {
    &it.all[it.at..it.end]
}
#[doc = "model: <core::slice::iter::Iter<'_, T> as core::clone::Clone>::clone"]
pub fn iter_clone<'a, T>(it: &Iter<'a, T>) -> Iter<'a, T> {
    Iter {
        all: it.all,
        at: it.at,
        end: it.end,
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::advance_by"]
pub fn iter_advance_by<T>(it: &mut Iter<'_, T>, n: usize) -> Result<(), NonZero<usize>> {
    let step = n.min(it.end - it.at);
    it.at += step;
    match NonZero::new(n - step) {
        None => Ok(()),
        Some(left) => Err(left),
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::__iterator_get_unchecked"]
pub fn iter_get<'a, T>(it: &mut Iter<'a, T>, at: usize) -> &'a T {
    &it.all[it.at + at]
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::fold"]
pub fn iter_fold<'a, T, B, F: FnMut(B, &'a T) -> B>(mut it: Iter<'a, T>, init: B, mut f: F) -> B {
    let mut sum = init;
    while let Some(x) = iter_next(&mut it) {
        sum = f(sum, x);
    }
    sum
}

/// For `from <= to`, the first index in `from..to` that passes the test, or `to` if none does. It
/// is a builtin of the prover.
#[inline(never)]
pub fn first_where(from: usize, to: usize, mut test: impl FnMut(usize) -> bool) -> usize {
    let mut at = from;
    while at < to && !test(at) {
        at += 1;
    }
    at
}
fn behind<T>(it: &mut Iter<'_, T>, found: usize) -> bool {
    let is = found < it.end;
    it.at = if is { found + 1 } else { it.end };
    is
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::all"]
pub fn iter_all<'a, T, F: FnMut(&'a T) -> bool>(it: &mut Iter<'a, T>, mut f: F) -> bool {
    let all = it.all;
    let found = first_where(it.at, it.end, |at| !f(&all[at]));
    !behind(it, found)
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::any"]
pub fn iter_any<'a, T, F: FnMut(&'a T) -> bool>(it: &mut Iter<'a, T>, mut f: F) -> bool {
    let all = it.all;
    let found = first_where(it.at, it.end, |at| f(&all[at]));
    behind(it, found)
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::position"]
pub fn iter_position<'a, T, F: FnMut(&'a T) -> bool>(
    it: &mut Iter<'a, T>,
    mut f: F,
) -> Option<usize> {
    let (all, from) = (it.all, it.at);
    let found = first_where(it.at, it.end, |at| f(&all[at]));
    if behind(it, found) {
        Some(found - from)
    } else {
        None
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::find"]
pub fn iter_find<'a, T, F: FnMut(&&'a T) -> bool>(it: &mut Iter<'a, T>, mut f: F) -> Option<&'a T> {
    let all = it.all;
    let found = first_where(it.at, it.end, |at| f(&&all[at]));
    if behind(it, found) {
        Some(&all[found])
    } else {
        None
    }
}

/// The same borrow with a longer lifetime.
fn for_longer<'a, T: ?Sized>(it: &mut T) -> &'a mut T {
    // SAFETY: each caller passes a place in a slice that it borrows for `'a`, and moves its
    // position past that place.
    unsafe { &mut *core::ptr::from_mut(it) }
}
#[doc = "model: core::slice::iter::IterMut"]
pub struct IterMut<'a, T> {
    all: &'a mut [T],
    at: usize,
    end: usize,
}
#[doc = "model: core::slice::iter::IterMut::<'a, T>::new"]
pub fn iter_mut_new<'a, T>(all: &'a mut [T]) -> IterMut<'a, T> {
    let end = all.len();
    IterMut { all, at: 0, end }
}
#[doc = "model: <core::slice::iter::IterMut<'a, T> as core::iter::traits::iterator::Iterator>::next"]
pub fn iter_mut_next<'a, T>(it: &mut IterMut<'a, T>) -> Option<&'a mut T> {
    if it.at < it.end {
        it.at += 1;
        Some(for_longer(&mut it.all[it.at - 1]))
    } else {
        None
    }
}
#[doc = "model: <core::slice::iter::IterMut<'a, T> as core::iter::traits::double_ended::DoubleEndedIterator>::next_back"]
pub fn iter_mut_next_back<'a, T>(it: &mut IterMut<'a, T>) -> Option<&'a mut T> {
    if it.at < it.end {
        it.end -= 1;
        Some(for_longer(&mut it.all[it.end]))
    } else {
        None
    }
}
#[doc = "model: <core::slice::iter::Iter<'a, T> as core::iter::traits::iterator::Iterator>::rposition"]
pub fn iter_rposition<'a, T, F: FnMut(&'a T) -> bool>(
    it: &mut Iter<'a, T>,
    mut f: F,
) -> Option<usize> {
    let all = it.all;
    let end = behind_last_where(it.at, it.end, |at| f(&all[at]));
    it.end = if it.at < end { end - 1 } else { end };
    if it.at < end {
        Some(end - 1 - it.at)
    } else {
        None
    }
}
#[doc = "model: core::slice::<impl [T]>::contains"]
pub fn contains<T: PartialEq>(all: &[T], item: &T) -> bool {
    first_where(0, all.len(), |at| all[at] == *item) < all.len()
}
#[doc = "model: core::slice::memchr::memchr"]
pub fn memchr(byte: u8, text: &[u8]) -> Option<usize> {
    let found = first_where(0, text.len(), |at| text[at] == byte);
    if found < text.len() {
        Some(found)
    } else {
        None
    }
}
#[doc = "model: core::num::<impl u8>::to_ascii_lowercase"]
pub fn to_ascii_lowercase(byte: &u8) -> u8 {
    if byte.is_ascii_uppercase() {
        byte + 32
    } else {
        *byte
    }
}
#[doc = "model: core::slice::ascii::<impl [u8]>::eq_ignore_ascii_case"]
pub fn eq_ignore_ascii_case(one: &[u8], other: &[u8]) -> bool {
    one.len() == other.len()
        && first_where(0, one.len(), |at| !one[at].eq_ignore_ascii_case(&other[at])) == one.len()
}
#[doc = "model: core::slice::ascii::<impl [u8]>::is_ascii"]
pub fn is_ascii(text: &[u8]) -> bool {
    first_where(0, text.len(), |at| text[at] >= 0x80) == text.len()
}
#[doc = "model: core::slice::iter::Windows"]
pub struct Windows<'a, T> {
    rest: &'a [T],
    size: usize,
}
#[doc = "model: core::slice::<impl [T]>::windows"]
pub fn windows<T>(all: &[T], size: usize) -> Windows<'_, T> {
    assert!(size != 0);
    Windows { rest: all, size }
}
#[doc = "model: <core::slice::iter::Windows<'a, T> as core::iter::traits::iterator::Iterator>::next"]
pub fn windows_next<'a, T>(it: &mut Windows<'a, T>) -> Option<&'a [T]> {
    let found = it.rest.get(..it.size)?;
    it.rest = it.rest.get(1..)?;
    Some(found)
}
/// One past the last index in the range that passes the test, or the start of the range. Built into
/// the prover.
#[inline(never)]
pub fn behind_last_where(from: usize, to: usize, mut test: impl FnMut(usize) -> bool) -> usize {
    let mut end = to;
    while from < end && !test(end - 1) {
        end -= 1;
    }
    end
}
#[doc = "model: core::slice::memchr::memrchr"]
pub fn memrchr(byte: u8, text: &[u8]) -> Option<usize> {
    behind_last_where(0, text.len(), |at| text[at] == byte).checked_sub(1)
}
#[doc = "model: <&'a alloc::vec::Vec<T, A> as core::iter::traits::collect::IntoIterator>::into_iter"]
pub fn vec_iter<'a, T, A: Allocator>(all: &'a Vec<T, A>) -> core::slice::Iter<'a, T> {
    all.iter()
}
#[doc = "model: <&'a mut alloc::vec::Vec<T, A> as core::iter::traits::collect::IntoIterator>::into_iter"]
pub fn vec_iter_mut<'a, T, A: Allocator>(all: &'a mut Vec<T, A>) -> core::slice::IterMut<'a, T> {
    all.iter_mut()
}
#[doc = "model: alloc::vec::into_iter::IntoIter"]
pub struct IntoIter<T, A: Allocator = Global> {
    rest: Vec<T, A>,
}
#[doc = "model: <alloc::vec::Vec<T, A> as core::iter::traits::collect::IntoIterator>::into_iter"]
pub fn vec_into_iter<T, A: Allocator>(rest: Vec<T, A>) -> IntoIter<T, A> {
    IntoIter { rest }
}
#[doc = "model: <alloc::vec::into_iter::IntoIter<T, A> as core::iter::traits::iterator::Iterator>::next"]
pub fn into_iter_next<T, A: Allocator>(it: &mut IntoIter<T, A>) -> Option<T> {
    if it.rest.is_empty() {
        None
    } else {
        Some(it.rest.remove(0))
    }
}
#[doc = "model: <alloc::vec::into_iter::IntoIter<T, A> as core::iter::traits::double_ended::DoubleEndedIterator>::next_back"]
pub fn into_iter_next_back<T, A: Allocator>(it: &mut IntoIter<T, A>) -> Option<T> {
    it.rest.pop()
}
#[doc = "model: <alloc::vec::into_iter::IntoIter<T, A> as core::iter::traits::iterator::Iterator>::size_hint"]
pub fn into_iter_size_hint<T, A: Allocator>(it: &IntoIter<T, A>) -> (usize, Option<usize>) {
    (it.rest.len(), Some(it.rest.len()))
}
#[doc = "model: <A as core::slice::cmp::SliceOrd>::compare for u8"]
pub fn compare(one: &[u8], other: &[u8]) -> Ordering {
    let both = one.len().min(other.len());
    let found = first_where(0, both, |at| one[at] != other[at]);
    if found < both {
        one[found].cmp(&other[found])
    } else {
        one.len().cmp(&other.len())
    }
}
