//! Whatever safe code passes to `bun_highway::{zlib, checksums}`. For the release profile, in which numbers wrap.
#![no_main]
#![feature(core_io_borrowed_buf)]

use std::cell::Cell;
use std::io::BorrowedBuf;

use bun_highway::checksums::{adler32, copy_and_adler32, copy_and_crc32, crc32};
use bun_highway::zlib::{Appender, MATCH_SPAN, copy_match};
use fuzz_compression::allocator::place_new_memory;
use fuzz_compression::deflate::{Random, data, near, zlib};
use fuzz_compression::{Choices, exact, fuzz};

fuzz!(run);

const BORDERS: &[usize] = &[
    0, 8, 16, 32, 64, 258, 320, 352, 384, 400, 408, 432, 574, 862, 4096, 8192, 24000, 24352, 26000,
    32768, 33152, 33856, 65248, 65536,
];

fn number(choices: &mut Choices<'_>) -> usize {
    match choices.byte() {
        250.. => choices.pick(&[
            usize::MAX,
            usize::MAX / 2,
            1 << 63,
            1 << 32,
            1 << 31,
            usize::MAX - 7,
        ]),
        _ => near(choices, BORDERS, 16),
    }
}

fn appender(mut choices: Choices<'_>) {
    let mut expected = data::expand(Choices::new(choices.split_off(12)), 999);
    let mut vec = Vec::with_capacity(expected.len() + near(&mut choices, BORDERS, 12));
    vec.extend(&expected);
    let mut appender = Appender::new(&mut vec, number(&mut choices), number(&mut choices));
    while !choices.is_empty() {
        let (distance, len, room) = (number(&mut choices), number(&mut choices), appender.room());
        if choices.flag() {
            appender.push([1, 2, 3, 4], len);
            expected.extend((1..5).take(len).filter(|_| room >= 4));
        } else if appender.copy(distance, len) {
            data::repeat(&mut expected, distance, room - appender.room());
            assert!(len > 258 || len == room - appender.room());
        }
    }
    drop(appender);
    assert!(vec == expected);
}

fn spans(mut choices: Choices<'_>) {
    let (gap, len) = (choices.len(9) - 1, number(&mut choices));
    let distance = [gap, number(&mut choices)][choices.below(2)];
    let mut bytes = exact(&Vec::from_iter(
        (0..gap + MATCH_SPAN).map(|it| (it % 251) as u8),
    ));
    let mut expected = bytes[..gap].to_vec();
    let cells = Cell::from_mut(&mut *bytes).as_slice_of_cells();
    let (first, last) = (cells.first_chunk().unwrap(), cells.last_chunk().unwrap());
    if choices.flag() {
        return copy_match(last, first, distance, len, None);
    }
    copy_match(first, last, distance, len, Some(number(&mut choices)));
    if distance == gap && gap != 0 {
        data::repeat(&mut expected, gap, len.min(258));
        assert!(bytes.starts_with(&expected));
    }
}

fn checksums(mut choices: Choices<'_>) {
    const LENS: &[usize] = &[
        4, 16, 64, 128, 192, 384, 512, 608, 1152, 1248, 2048, 5552, 16384, 65536, 131_072,
    ];
    let (skipped, len, or) = (
        choices.below(64),
        near(&mut choices, LENS, 17),
        choices.pick(&[0, 0, 0xFE, 0xFF]),
    );
    let (mut random, highest) = (
        Random::from(&mut choices),
        65520 * u32::from(choices.flag()),
    );
    let bytes = exact(&Vec::from_iter(
        (0..skipped + len).map(|_| random.next() as u8 | or),
    ));
    let (bytes, crc) = (&bytes[skipped..], random.next());
    let adler = highest.max(crc % 65521) << 16 | highest.max(random.next() % 65521);
    let expected = [zlib::crc32(crc, bytes), zlib::adler32(adler, bytes)];
    assert_eq!([crc32(crc, bytes), adler32(adler, bytes)], expected);
    assert_eq!(bun_highway::adler32(bytes), zlib::adler32(1, bytes));
    let skipped = choices.below(64);
    for ((copy, start), expected) in [copy_and_crc32, copy_and_adler32]
        .into_iter()
        .zip([crc, adler])
        .zip(expected)
    {
        let mut out = Box::new_uninit_slice(skipped + len);
        let mut out = BorrowedBuf::from(&mut out[skipped..]);
        assert_eq!(copy(start, bytes, out.unfilled()), expected);
        assert!(out.filled() == bytes);
    }
}

fn run(mut choices: Choices<'_>) {
    place_new_memory(choices.byte().saturating_sub(200).into());
    match choices.below(16) {
        0 => appender(choices),
        1 => spans(choices),
        _ => checksums(choices),
    }
}
