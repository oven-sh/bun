//! Compares the models of arrays with std.

use std::net::Ipv6Addr;

use mordant_model::*;

#[test]
fn first_and_last_chunks() {
    for length in 0..5 {
        let (mut ours, mut theirs) = (vec![0; length], vec![0; length]);
        let write = |it: Option<&mut [u8; 3]>| it.map(|it| *it = [1, 2, 3]);
        assert_eq!(
            write(first_chunk_mut(&mut ours)),
            write(theirs.first_chunk_mut())
        );
        assert_eq!(ours, theirs);
        let clear = |it: Option<&mut [u8; 2]>| it.map(|it| *it = [8, 9]);
        assert_eq!(
            clear(last_chunk_mut(&mut ours)),
            clear(theirs.last_chunk_mut())
        );
        assert_eq!(ours, theirs);
        assert_eq!(split_last_chunk::<_, 2>(&ours), theirs.split_last_chunk());
    }
}

#[test]
fn arrays_by_value() {
    let counted = || {
        let mut calls = 0;
        move |it: usize| {
            calls += 1;
            (calls, it)
        }
    };
    let all = [7, 200, 3, 90];
    let built: [_; 4] = array_from_fn(counted());
    assert_eq!(built, std::array::from_fn(counted()));
    let (mut ours, mut theirs) = (array_into_iter(all), all.into_iter());
    for _ in 0..6 {
        assert_eq!(array_next(&mut ours), theirs.next());
    }
}

#[test]
fn ipv6_segments() {
    let address = Ipv6Addr::new(0, 1, 0x100, 0xff, 0xff00, 0xffff, 0x1234, 0xfedc);
    assert_eq!(segments(&address), address.segments());
}
