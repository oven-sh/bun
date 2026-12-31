//! Each model returns the same result as std and leaves the same items in the iterator.

#![feature(iter_advance_by, slice_internals)]
#![allow(internal_features, reason = "two models stand for such items")]

use std::fmt::Debug;
use std::iter::from_fn;

use mordant_model::*;

/// Each list of up to four of these bytes.
fn lists() -> Vec<Vec<u8>> {
    let mut all = vec![vec![]];
    for at in 0..1 + 3 + 9 + 27 {
        all.extend([b'a', b'A', 0x80].map(|it| [&all[at][..], &[it]].concat()));
    }
    all
}

/// After each number of items taken from the front, and one or none from the back.
fn same<R: PartialEq + Debug>(
    model: impl Fn(&mut Iter<'_, u8>) -> R,
    real: impl Fn(&mut std::slice::Iter<'_, u8>) -> R,
) {
    for list in lists() {
        for taken in 0..2 * (list.len() + 2) {
            let (mut ours, mut theirs) = (iter_new(&list), list.iter());
            for _ in 0..taken / 2 {
                assert_eq!(iter_next(&mut ours), theirs.next());
            }
            if taken % 2 == 1 {
                assert_eq!(iter_next_back(&mut ours), theirs.next_back());
            }
            assert_eq!(model(&mut ours), real(&mut theirs));
            assert_eq!(iter_as_slice(&ours), theirs.as_slice());
        }
    }
}

#[test]
fn steps() {
    for n in [0, 1, 3, 4, usize::MAX] {
        same(|it| iter_nth(it, n).copied(), |it| it.nth(n).copied());
        same(
            |it| iter_nth_back(it, n).copied(),
            |it| it.nth_back(n).copied(),
        );
        same(|it| iter_advance_by(it, n), |it| it.advance_by(n));
        same(
            |it| (n < iter_len(it)).then(|| *iter_get(it, n)),
            |it| it.as_slice().get(n).copied(),
        );
    }
}

#[test]
fn counts() {
    same(|it| iter_size_hint(it), |it| it.size_hint());
    same(|it| iter_len(it), |it| it.len());
    same(|it| iter_count(iter_clone(it)), |it| it.clone().count());
    let digits = |sum: u64, &it: &u8| sum * 256 + u64::from(it);
    same(
        |it| iter_fold(iter_clone(it), 1, digits),
        |it| it.clone().fold(1, digits),
    );
}

#[test]
fn searches() {
    let is_a = |it: &u8| *it == b'a';
    same(|it| iter_all(it, is_a), |it| it.all(is_a));
    same(|it| iter_any(it, is_a), |it| it.any(is_a));
    same(|it| iter_position(it, is_a), |it| it.position(is_a));
    same(|it| iter_rposition(it, is_a), |it| it.rposition(is_a));
    same(
        |it| iter_find(it, |it| is_a(it)).copied(),
        |it| it.find(|it| is_a(it)).copied(),
    );
}

#[test]
fn whole_lists() {
    for one in lists() {
        assert_eq!(contains(&one, &b'A'), one.contains(&b'A'));
        assert_eq!(memchr(b'A', &one), core::slice::memchr::memchr(b'A', &one));
        assert_eq!(
            memrchr(b'A', &one),
            core::slice::memchr::memrchr(b'A', &one)
        );
        assert_eq!(is_ascii(&one), one.is_ascii());
        assert!(vec_iter(&one).eq(&one));
        for size in 1..6 {
            let mut ours = windows(&one, size);
            assert!(from_fn(|| windows_next(&mut ours)).eq(one.windows(size)));
        }
        for other in lists() {
            assert_eq!(compare(&one, &other), one.cmp(&other));
            assert_eq!(
                eq_ignore_ascii_case(&one, &other),
                one.eq_ignore_ascii_case(&other)
            );
        }
    }
}

#[test]
fn from_both_ends() {
    for list in lists() {
        for ends in 0..32u8 {
            let (mut changed, mut expected) = (list.clone(), list.clone());
            let (mut ours, mut theirs) = (iter_mut_new(&mut changed), expected.iter_mut());
            let (mut owned, mut real) = (vec_into_iter(list.clone()), list.clone().into_iter());
            for step in 0..5 {
                let (one, other) = if ends >> step & 1 == 0 {
                    assert_eq!(into_iter_next(&mut owned), real.next());
                    (iter_mut_next(&mut ours), theirs.next())
                } else {
                    assert_eq!(into_iter_next_back(&mut owned), real.next_back());
                    (iter_mut_next_back(&mut ours), theirs.next_back())
                };
                assert_eq!(one, other);
                one.into_iter().chain(other).for_each(|it| *it = step);
                assert_eq!(into_iter_size_hint(&owned), real.size_hint());
            }
            assert_eq!(changed, expected);
            assert!(vec_iter_mut(&mut changed).eq(&mut expected));
        }
    }
}

#[test]
fn bytes() {
    for byte in 0..=u8::MAX {
        assert_eq!(to_ascii_lowercase(&byte), byte.to_ascii_lowercase());
    }
}
