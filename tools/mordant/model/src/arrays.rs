//! Models of arrays.
use alloc::vec::Vec;
use core::net::Ipv6Addr;

/// Moves the value out. Built into the prover.
#[inline(never)]
fn take<T>(it: &mut T) -> T {
    // SAFETY: `array_next` takes each item once, and `array_into_iter` checked that the one left
    // behind has no drop code.
    unsafe { core::ptr::read(it) }
}
/// The items from `at` on, as the array type `A`. Built into the prover.
#[inline(never)]
fn array_at<T, A>(all: &mut [T], at: usize) -> &mut A {
    assert!(size_of::<A>() <= size_of_val(&all[at..]));
    // SAFETY: both callers pass `[T; N]` for `A`, and the slice has room for it.
    unsafe { &mut *all[at..].as_mut_ptr().cast() }
}
/// Calls `item` with each index in order. Built into the prover.
#[inline(never)]
fn build<T, const N: usize>(mut item: impl FnMut(usize) -> T) -> [T; N] {
    let mut all = Vec::with_capacity(N);
    while all.len() < N {
        all.push(item(all.len()));
    }
    // SAFETY: the buffer holds `N` items, and the `Vec` doesn't own them any more.
    unsafe {
        all.set_len(0);
        core::ptr::read(all.as_ptr().cast())
    }
}
/// The prover rejects types with drop code, because the model would drop moved items again.
#[inline(never)]
fn require_no_drop_code<T>() {
    assert!(!core::mem::needs_drop::<T>());
}

#[doc = "model: core::array::from_fn"]
#[expect(
    clippy::redundant_closure,
    reason = "the prover rejects a closure that changes what it owns here"
)]
pub fn array_from_fn<T, const N: usize, F: FnMut(usize) -> T>(mut f: F) -> [T; N] {
    build(|at| f(at))
}
#[doc = "model: core::slice::<impl [T]>::first_chunk_mut"]
pub fn first_chunk_mut<T, const N: usize>(all: &mut [T]) -> Option<&mut [T; N]> {
    (N <= all.len()).then(|| array_at(all, 0))
}
#[doc = "model: core::slice::<impl [T]>::last_chunk_mut"]
pub fn last_chunk_mut<T, const N: usize>(all: &mut [T]) -> Option<&mut [T; N]> {
    Some(array_at(all, all.len().checked_sub(N)?))
}
#[doc = "model: core::slice::<impl [T]>::split_last_chunk"]
pub fn split_last_chunk<T, const N: usize>(all: &[T]) -> Option<(&[T], &[T; N])> {
    Some((&all[..all.len().checked_sub(N)?], all.last_chunk()?))
}
#[doc = "model: core::array::iter::IntoIter"]
pub struct ArrayIntoIter<T, const N: usize> {
    all: [T; N],
    at: usize,
}
#[doc = "model: core::array::iter::<impl core::iter::traits::collect::IntoIterator for [T; N]>::into_iter"]
pub fn array_into_iter<T, const N: usize>(all: [T; N]) -> ArrayIntoIter<T, N> {
    require_no_drop_code::<T>();
    ArrayIntoIter { all, at: 0 }
}
#[doc = "model: <core::array::iter::IntoIter<T, N> as core::iter::traits::iterator::Iterator>::next"]
pub fn array_next<T, const N: usize>(it: &mut ArrayIntoIter<T, N>) -> Option<T> {
    if it.at < N {
        it.at += 1;
        Some(take(&mut it.all[it.at - 1]))
    } else {
        None
    }
}
#[doc = "model: core::net::ip_addr::Ipv6Addr::segments"]
pub fn segments(it: &Ipv6Addr) -> [u16; 8] {
    let all = it.octets();
    core::array::from_fn(|at| u16::from(all[2 * at]) * 256 + u16::from(all[2 * at + 1]))
}
