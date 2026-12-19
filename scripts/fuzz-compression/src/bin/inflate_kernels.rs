//! Whatever safe code passes to `bun_highway::{inflate, zlib, checksums}`. For the release profile, in which numbers wrap.
#![no_main]
#![feature(core_io_borrowed_buf)]

use std::array::from_fn;
use std::cell::Cell;
use std::hash::{Hash, Hasher};
use std::io::BorrowedBuf;
use std::iter::repeat_n;
use std::mem::replace;

use bun_deflate::format::{PRECODE_ORDER, Slot, repeat_slot};
use bun_highway::checksums::{adler32, copy_and_adler32, copy_and_crc32, crc32};
use bun_highway::inflate::{
    Cursor, Distances, LANES, Lists, Litlens, ROWS, Scratch, Segment, Sheet, Tables, Usual,
    build_precode,
};
use bun_highway::zlib::{Appender, MATCH_SPAN, copy_match};
use fuzz_compression::allocator::{fill_new_memory, place_new_memory};
use fuzz_compression::deflate::streams::grow_tree;
use fuzz_compression::deflate::{Random, data, near, zlib};
use fuzz_compression::{Choices, Trace, exact, fuzz, fuzz_allow, fuzz_forbid, print_for_mutants};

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

fn entry(style: usize, random: &mut Random) -> u32 {
    let any = random.next();
    let mut field = |borders: &[u32], bits: u32| match random.below(8) {
        0 => random.next() >> (32 - bits),
        _ => borders[random.below(borders.len())],
    };
    let numbers = [
        0, 1, 2, 3, 6, 7, 31, 33, 63, 65, 0x1FF, 0x4000, 0x8000, 0xC000, 0xE000, 0xFFFF,
    ];
    let (number, bits) = (
        field(&numbers, 16) << 16,
        field(&[0, 1, 2, 5, 13, 15, 48, 63], 6),
    );
    match style {
        0 => any,
        1 => any & 0xFFFF_0000 | 1 << 8,
        2 => number | field(&[1, 2, 3, 32], 5) << 8 | bits,
        3 => number | field(&[0, 3, 31, 32, 33, 255], 8) << 8 | field(&[0, 0, 1, 2], 1) << 6 | bits,
        4 => number % 0x80_0000 | 255 << 8 | field(&[1, 2], 1) << 6 | bits,
        5 => field(&[0xC0, 0x1C0, 0, 0x100, 0x100, 0x200, 0x10340, 0x10380], 9) | bits,
        _ => number | field(&[0, 1, 2], 8) << 8 | field(&[0, 1, 2, 3], 2) << 6 | bits,
    }
}

fn lists<const N: usize>(choices: &mut Choices<'_>) -> Box<Lists<N>> {
    let (symbols, mut lens) = (Vec::from_iter(0..N - choices.below(N)), [0; N]);
    grow_tree(&symbols, &mut lens, 15, choices);
    let (style, mut random) = (choices.below(7), Random::from(choices));
    let count = |len| lens.iter().filter(|&&it| usize::from(it) == len).count();
    let mut lists = Box::new(Lists {
        entries: [[0; N]; 16],
        ends: from_fn(|len| (N * len + count(len)) as u16),
    });
    let change = usize::from(!choices.byte());
    for (len, entries) in lists.entries.iter_mut().enumerate() {
        entries[..count(len)].fill_with(|| match change {
            32..64 => (entry(style, &mut random) | 63) - len as u32,
            _ => entry(style, &mut random),
        });
    }
    match change {
        ..16 => lists.ends[change] = lists.ends[change].wrapping_add(number(choices) as u16),
        16..32 => {
            lists.ends = from_fn(|len| (N * len + (usize::from(len == change - 16) << len)) as u16)
        }
        // The fewest that need 10 bits behind a root of 9.
        64 => {
            lists.ends = from_fn(|len| {
                (N * len + [0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 17, 1, 1, 1, 1, 2][len]) as u16
            })
        }
        _ => {}
    }
    lists
}

fn bytes_of<T>(numbers: &T) -> &[u8] {
    // SAFETY: it has no padding.
    unsafe { std::slice::from_raw_parts((&raw const *numbers).cast(), size_of::<T>()) }
}

fn set_poisoned(bytes: &[u8], is_poisoned: bool) {
    [fuzz_allow, fuzz_forbid][usize::from(is_poisoned)](bytes.as_ptr(), bytes.len());
    assert!(is_poisoned || bytes.iter().all(|&it| it == 0));
}

/// What the assembly relies on.
fn check_links(tables: &Tables) {
    let (root_bits, links) = bytes_of(tables)[1 << 16..].split_at(2048);
    assert!(
        root_bits[0] <= 12
            && links
                .as_chunks()
                .0
                .iter()
                .all(|&it| u16::from_le_bytes(it) < 1 << 14)
    );
}

fn use_lanes(mut choices: Choices<'_>, input: &[u8], sheet: &mut Sheet<'_>, trace: &mut Trace) {
    // One part of each, so that an access beside it shows.
    let (Some(mut one), Some(mut other)) = (Scratch::<()>::new(), Scratch::<()>::new()) else {
        return;
    };
    let unused = [bytes_of(&one.tokens), bytes_of(&other.tables)];
    unused.iter().for_each(|it| set_poisoned(it, true));
    let (tables, tokens) = (&mut one.tables, &mut other.tokens);
    let mut cursors = [Cursor::at(0); LANES];
    let bit = |choices: &mut Choices<'_>| match choices.below(4) {
        0 => number(choices),
        _ => (8 * input.len()).saturating_sub(number(choices)),
    };
    while !choices.is_empty() {
        let (choices, end) = (&mut choices, sheet.position() + sheet.room());
        match choices.below(16) {
            0 => {
                let (litlens, distances): (Box<Litlens>, Box<Distances>) =
                    (lists(choices), lists(choices));
                let (input_len, shortest) = (number(choices) as u32, choices.len(5) as u32 - 1);
                tables
                    .build((&litlens, &distances), input_len, shortest, tokens)
                    .hash(trace);
                check_links(tables);
            }
            1 | 2 => {
                let (style, mut random) = (choices.below(7), Random::from(choices));
                let (lane, start, len) =
                    (choices.below(LANES), choices.below(ROWS), choices.len(9));
                let lane = &mut tokens.lanes()[lane];
                for (entries, bits) in lane.entries.iter_mut().zip(&mut lane.bits) {
                    for (to, bits) in entries.iter_mut().zip(bits).skip(start).take(len) {
                        (*to, *bits) = (
                            entry(style, &mut random),
                            random.next() | (random.next() % 2).wrapping_neg(),
                        );
                    }
                }
            }
            3 => cursors[choices.below(LANES)].bit = bit(choices),
            4 => {
                let furthest = cursors.iter().map(|it| it.bit).max().unwrap();
                let (start, most) = (number(choices) % 512, Tables::max_rows(input, furthest));
                let len =
                    [most / 3 * 3, most + 3, number(choices), 3 * choices.len(7)][choices.below(4)];
                tables
                    .look_up(
                        input,
                        &mut cursors,
                        tokens,
                        start..start.saturating_add(len),
                    )
                    .hash(trace);
            }
            5 => tables
                .look_up_one(number(choices) as u64, &mut cursors[choices.below(LANES)])
                .hash(trace),
            6 => tokens
                .seek(number(choices), from_fn(|_| number(choices)))
                .hash(trace),
            7 | 8 => {
                let row = |it: &mut Choices<'_>| {
                    if it.flag() {
                        number(it)
                    } else {
                        it.below(ROWS)
                    }
                };
                let segment = |it: &mut Choices<'_>| Segment {
                    lane: it.below(6),
                    start: row(it),
                    end: row(it),
                };
                let segments = Vec::from_iter((0..choices.below(8)).map(|_| segment(choices)));
                let written = tokens.write(&segments, sheet);
                (written.next, written.end, written.stops).hash(trace);
            }
            9 => {
                let [last, first, len] =
                    [255 - choices.byte(), choices.byte(), choices.byte() % 10];
                let usual = Box::new(Usual::new(&from_fn(|at| at as u8), last, first, len));
                let (mut bit, mut debt) = (bit(choices), 0);
                (
                    tables.write_literals(&usual, input, &mut bit, sheet, &mut debt),
                    bit,
                    debt,
                )
                    .hash(trace);
            }
            10 => {
                let lane = &tokens.lanes()[choices.below(LANES)];
                sheet
                    .push_literals(lane, number(choices)..number(choices))
                    .hash(trace);
            }
            11 => {
                let distances = [
                    number(choices),
                    sheet.position() + choices.below(3),
                    sheet.available() + choices.below(2),
                ];
                sheet
                    .copy(choices.pick(&distances), number(choices))
                    .hash(trace);
            }
            12 => (0..choices.len(9)).for_each(|it| _ = sheet.push(it as u8)),
            // The same row all over.
            13 | 14 => {
                let border = choices.pick(&[sheet.available(), sheet.position() + 4, 36, 20]);
                let distance = (2 * (border + 1).saturating_sub(choices.len(3)) as u32 + 1) << 16;
                let len = choices.pick(&[1, 2, 3, 32, 33, 254, 255]) << 8;
                let rows = [
                    [len; 2],
                    [distance | len | 0x40; 2],
                    [0x1FF_0080, distance | len | 0x40],
                    [0x1FF_0080 | len; 2],
                ];
                let row = choices.pick(&rows);
                tokens
                    .lanes()
                    .iter_mut()
                    .for_each(|lane| lane.entries = row.map(|it| [it; _]));
            }
            _ => {
                sheet.take_back(number(choices));
                sheet.prefetch();
            }
        }
        assert!(sheet.position() <= end);
        (
            sheet.position(),
            sheet.room(),
            sheet.available(),
            cursors.map(|it| it.bit),
        )
            .hash(trace);
    }
    unused.iter().for_each(|it| set_poisoned(it, false));
    (
        zlib::crc32(0, bytes_of(tokens)),
        zlib::crc32(0, bytes_of(tables)),
    )
        .hash(trace);
}

fn lanes(mut choices: Choices<'_>, trace: &mut Trace) {
    let input = exact(&data::expand(Choices::new(choices.split_off(12)), 9000));
    let [len, start] = from_fn(|_| near(&mut choices, BORDERS, 16));
    let [end, available, max_distance, lap] = from_fn(|_| number(&mut choices));
    let [end, available, max_distance] =
        [end, available, max_distance].map(|it| choices.pick(&[it, usize::MAX]));
    let mut out = Vec::with_capacity(start + len);
    if choices.flag() {
        out.resize(start + len, 7);
        let largest = (out.len() + 1).saturating_sub(Sheet::LAP_SPARE_LEN + choices.below(3));
        let (start, lap) = (
            choices.pick(&[start, len, lap, 9]),
            choices.pick(&[lap, largest]),
        );
        let mut sheet = Sheet::slice(&mut out, start..end, available, max_distance, lap);
        use_lanes(choices, &input, &mut sheet, trace);
    } else {
        out.resize(start, 7);
        Sheet::behind(&mut out, end, available, max_distance, |it| match lap % 4 {
            0 => use_lanes(
                choices,
                &input,
                &mut replace(it, Sheet::slice(&mut [], 0..0, 0, 0, 0)),
                trace,
            ),
            _ => use_lanes(choices, &input, it, trace),
        });
    }
    out.hash(trace);
}

fn precode(mut choices: Choices<'_>) {
    let (mut symbols, mut lens) = (Vec::from_iter(0..19), [0; 19]);
    (0..19).for_each(|it| symbols.swap(it, choices.below(19)));
    grow_tree(&symbols[choices.below(19)..], &mut lens, 7, &mut choices);
    lens[choices.below(19)] ^= choices.pick(&[0, 0, 0, 1, 2, 7]);
    let packed = (PRECODE_ORDER.iter().rev()).fold(choices.byte().into(), |all: u64, &it| {
        all << 3 | u64::from(lens[usize::from(it)])
    });
    let by_len = (1..8).flat_map(|len| (0..19).filter(move |&it| lens[it] == len));
    let found = Vec::from_iter(by_len.flat_map(|it| repeat_n(it, 128 >> lens[it])));
    let Some(columns) = build_precode(packed, &mut Box::new_uninit()).copied() else {
        return assert!(found.len() != 128 || Scratch::<()>::new().is_none());
    };
    assert_eq!(found.len(), 128);
    for (index, symbol) in (0u8..).zip(found) {
        let (Slot { base, extra_bits }, len) = (repeat_slot(symbol), lens[symbol]);
        let repeated = if symbol > 16 { 0 } else { symbol as u8 };
        let row = from_fn(|it| columns[128 * it + usize::from(index.reverse_bits() / 2)]);
        assert_eq!(row, [len + extra_bits as u8, len, base as u8, repeated]);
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
        2 | 3 => checksums(choices),
        15 => precode(choices),
        kind => {
            let bytes = choices.rest();
            let play = |garbage| {
                fill_new_memory(garbage, 1 << 20);
                let mut trace = Trace::default();
                lanes(Choices::new(bytes), &mut trace);
                trace.finish()
            };
            let trace = play(1);
            print_for_mutants(|| trace);
            assert_ne!(trace, 0, "MemorySanitizer looks at it");
            assert!(
                kind % 2 != 0 || trace == play(2),
                "it depends on what was in memory"
            );
        }
    }
}
