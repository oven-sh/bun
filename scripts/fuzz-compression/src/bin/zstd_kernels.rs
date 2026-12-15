//! The wrappers in src/highway/zstd*.rs, with tables that mislead and arguments that the encoder does not pass.
#![no_main]

use std::array::from_fn;

use bun_highway::zstd::{count_bytes, write_codes};
use bun_highway::zstd_ladder::{Counts, Ladder, Parser, Search, Work};
use bun_highway::zstd_stages::*;
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded};
use fuzz_compression::zstd::model::{Dictionary, Table, base_and_bits, repeats_after};
use fuzz_compression::zstd::{Noise, Sparse, fill_stack, inputs, reference};
use fuzz_compression::{Choices, exact, fuzz, print_for_comparison, race};

fuzz!(run);

fn run(mut choices: Choices<'_>) {
    let (kind, seed) = (choices.byte(), choices.below(1 << 15));
    place_new_memory(seed as u64 % 8 / 7 * seed as u64);
    fill_new_memory(seed as u8, 1 << 20);
    fill_stack(kind);
    let noise = &mut Noise::new(seed);
    race::plan(noise.word());
    match kind % 8 {
        0..3 => stages(&mut choices, noise),
        3..6 => ladder(&mut choices, noise),
        6 => tables(&mut choices, noise),
        _ if kind < 128 => streams(&mut choices, noise),
        _ => sequences(&mut choices, noise),
    }
}

fn input(choices: &mut Choices<'_>) -> Vec<u8> {
    let len_max = 1 << choices.pick(&[9, 11, 12, 13, 13, 14, 15, 17]);
    unguarded(|| inputs::input(choices, &Dictionary::raw(&[]), len_max))
}

fn any_number(noise: &mut Noise, near: usize) -> u32 {
    match noise.below(8) {
        0 => u32::MAX >> noise.below(32),
        1 => noise.len(32) as u32,
        2..5 => noise.below(near + 1) as u32,
        _ => (near + noise.below(16)).saturating_sub(8) as u32,
    }
}

/// The tables then point at places where only some of the bytes are the same, as after a collision of hashes.
fn falsify(history: &mut [u8], noise: &mut Noise) {
    for _ in 0..history.len() >> (3 + noise.below(8)) {
        history[noise.below(history.len())] ^= 1;
    }
}

/// Returns where they end. `sequences` have the number of literals, the value of the offset and the length of the match.
fn check(
    [older, prefix]: [&[u8]; 2],
    mut at: usize,
    sequences: impl Iterator<Item = [usize; 3]>,
    [before, after]: [[u32; 3]; 2],
    max_distance: usize,
) -> usize {
    let mut repeats = before.map(|it| it as usize);
    for [literal_len, value, match_len] in sequences {
        repeats = repeats_after(repeats, value, literal_len);
        at += literal_len;
        assert!(
            (1..=max_distance.min(older.len() + at)).contains(&repeats[0])
                && at + match_len <= prefix.len()
        );
        let earlier = older
            .iter()
            .chain(prefix)
            .skip(older.len() + at - repeats[0]);
        assert!(*race::IS_ON || earlier.zip(&prefix[at..][..match_len]).all(|(a, b)| a == b));
        at += match_len;
    }
    assert_eq!(repeats, after.map(|it| it as usize));
    at
}

fn stages(choices: &mut Choices<'_>, noise: &mut Noise) {
    let efforts = from_fn(|_| {
        let [flags, short_len, cut] = from_fn(|_| choices.byte());
        let [
            narrow_from,
            all_from,
            second_from,
            repeats_from,
            records_from,
        ] = from_fn(|_| {
            Some(choices.byte())
                .filter(|&it| it < 220)
                .map_or(u16::MAX, u16::from)
        });
        let (is_single, is_narrow, cut) = (
            flags % 4 == 0,
            flags / 4 % 2 == 0,
            if cut < 200 { cut % 3 } else { cut },
        );
        let short_len = match short_len {
            240..246 => 3 * (short_len - 240),
            _ => 4 + short_len % 5,
        };
        Effort {
            is_single,
            is_hasty: flags / 8 % 2 == 0,
            is_narrow,
            short_len,
            cut,
            wide_below: flags & 0xF0,
            narrow_from,
            all_from,
            second_from,
            repeats_from,
            records_from,
        }
    });
    let (style, block_log, max_distance) = (
        choices.byte(),
        choices.below(18),
        1 + (1 << 23) - choices.len(23),
    );
    let max_distance = max_distance >> choices.below(24);
    let mut tables = [(); 2].map(|()| vec![0u32; choices.len(15) + 2]);
    let mut all = input(choices);
    let (mut scratch, mut trend, mut start) = (Vec::with_capacity(SCRATCH_LEN), Trend::UNKNOWN, 0);
    let (mut first_index, mut repeats) = (
        noise.pick(&[INDEX_GAP, 0, (1 << INDEX_BITS) - all.len()]),
        [1, 4, 8],
    );
    while start < all.len() {
        let (len, known) = (
            (1 + all.len() / 32 + noise.below(1 << block_log)).min(all.len() - start),
            start >> noise.below(2),
        );
        if style >= 128 {
            falsify(&mut all[..start], noise);
        }
        let bytes = exact(&all[start - known..start + len]);
        match noise.below(8) + usize::from(style % 8) {
            0 => first_index = first_index.saturating_sub(noise.len(14)),
            1 => repeats = from_fn(|_| any_number(noise, known)),
            2 => scratch = Vec::from_iter((0..SCRATCH_LEN).map(|_| noise.len(32) as u32)),
            3 => tables
                .iter_mut()
                .flatten()
                .for_each(|it| *it = it.wrapping_sub(noise.len(9) as u32)),
            4 => tables
                .iter_mut()
                .flatten()
                .for_each(|it| *it = noise.word() as u32),
            5 if style % 32 == 5 => scratch = Vec::with_capacity(SCRATCH_LEN - noise.below(2)),
            6 if style % 32 == 6 => first_index += noise.below(2),
            _ => {}
        }
        let searcher = Searcher {
            bytes: &bytes,
            index: (first_index + start - known) as u32,
            max_distance: max_distance as u32,
            efforts: &efforts,
            tables: tables.each_mut().map(|it| &mut it[..]),
            scratch: &mut scratch,
        };
        start += len;
        if noise.below(8) == 0 {
            let from = any_number(noise, known) as usize;
            race::while_changing(&*bytes, || searcher.index(from));
            continue;
        }
        let [most, room] = [len / 4, len]
            .map(|it| it + SLACK - usize::from(style % 32 == 7 && noise.below(4) == 0));
        let (mut sequences, mut literals) = (
            Vec::<[u8; 12]>::with_capacity(most),
            Vec::with_capacity(room),
        );
        let (before, mut counts) = (
            repeats.map(|it| if it as usize > max_distance { 0 } else { it }),
            [0; 256],
        );
        let mut found = Found {
            sequences: &mut sequences,
            literals: &mut literals,
            counts: &mut counts,
            repeats: &mut repeats,
            trend: &mut trend,
        };
        let Some(end) = race::while_changing(&*bytes, || searcher.search(known, &mut found)) else {
            continue;
        };
        let (mut exact_counts, mut at, mut literals) = ([0; 256], known, &literals[..]);
        let numbers = sequences
            .iter()
            .map(|&[extra @ .., literal, offset, matched, count]| {
                let (mut extra, mut left) = (u64::from_le_bytes(extra), u32::from(count));
                let [literal_len, match_len, value] = [(0, literal), (2, matched), (1, offset)]
                    .map(|(kind, symbol)| {
                        exact_counts[usize::from(symbol)] += 1;
                        let (base, bits) = base_and_bits(kind, usize::from(symbol) - 64 * kind);
                        let added = extra % (1 << bits);
                        (extra, left) = (extra >> bits, left - bits);
                        base + added as usize
                    });
                let taken = literals.split_off(..literal_len).unwrap();
                assert!(
                    extra == 0 && left == 0 && (*race::IS_ON || bytes[at..].starts_with(taken))
                );
                at += literal_len + match_len;
                [literal_len, value, match_len]
            });
        let after = if sequences.is_empty() {
            before
        } else {
            repeats
        };
        // No window is too small for the periods that it looks for.
        assert!(
            check(
                [&[], &bytes],
                known,
                numbers,
                [before, after],
                max_distance.max(128)
            ) == end
                && literals.is_empty()
        );
        assert_eq!(counts.map(|it| it != 0), exact_counts.map(|it| it != 0));
        assert!(
            counts
                .chunks(64)
                .take(3)
                .all(|it| it.iter().sum::<u32>() as usize == sequences.len())
        );
        print_for_comparison(format_args!(
            "{:x}",
            reference::hash(sequences.as_flattened())
        ));
    }
}

fn new_ladder(choices: &mut Choices<'_>, next: u32) -> Ladder {
    let mut rungs = vec![(3 + choices.below(6) as u8, 0)];
    rungs.extend(
        (0..choices.below(11)).map(|_| (2 + choices.len(7).min(94) as u8, choices.below(6) as u8)),
    );
    let (mut ladder, log) = (
        Ladder::default(),
        choices.pick(&[0, 4, 8, 10, 12, 14, 16, 18]),
    );
    ladder.reset(
        &rungs,
        choices.below(32) as u32,
        choices.below(20) as u32,
        next,
    );
    ladder.make_room(|it| log >> (it % 2)).unwrap();
    ladder
}

fn ladder(choices: &mut Choices<'_>, noise: &mut Noise) {
    use Parser::*;
    const PARSERS: [Parser; 7] = [
        Brief,
        Linked,
        LinkedWithRepeats,
        LinkedExactly,
        OptimalOfOne,
        OptimalOfTwo,
        OptimalOfThree,
    ];
    let (style, block_log, mut parser) =
        (choices.byte(), choices.below(18), choices.pick(&PARSERS));
    let [max_distance, nice_len, caution, patience] =
        [31, 8, 7, 14].map(|log| choices.len(log) as u32 - 1);
    let (max_distance, mut index) = (
        max_distance | u32::MAX >> choices.below(32),
        any_number(noise, 1).wrapping_neg(),
    );
    let [mut own, mut attached] = [index, 1].map(|next| new_ladder(choices, next));
    let (mut all, lies) = (input(choices), noise.below(2) == 0);
    let older_len = noise.below(2) * noise.below(all.len() + 1);
    let (older, newer) = all.split_at_mut(older_len);
    let (mut work, mut repeats, mut start) = (Work::default(), [1, 4, 8], 0);
    work.make_room().unwrap();
    attached.fill(
        &exact(older),
        any_number(noise, 0) as usize..any_number(noise, older.len()) as usize,
        1,
        &mut work,
    );
    if lies {
        falsify(older, noise);
    }
    if style % 4 == 0 {
        own.copy_from(&attached).unwrap();
        index = 1 + older.len() as u32;
    }
    // Zeros in front of both.
    let padding = [30, 31].map(|log| {
        if style >= 224 {
            (5 << noise.below(log - 1)) - noise.len(2)
        } else {
            0
        }
    });
    let padded = |bytes: &[u8], padding: usize, end: usize| {
        let mut sparse = (padding != 0)
            .then(|| Sparse::near(&[end - padding - bytes.len()..end]))?
            .remove(0);
        sparse.bytes()[padding..].copy_from_slice(bytes);
        Some(sparse)
    };
    let (mut far, near) = (padded(older, padding[0], 0x30_0000_0000), exact(older));
    let (attached_index, older) = (
        1 + near.len() as u32,
        far.as_mut().map_or(&near[..], |it| it.bytes()),
    );
    let mut counts = Box::new(Counts {
        literals: [1; _],
        literal_lens: [1; _],
        match_lens: [1; _],
        offsets: [1; _],
    });
    while start < newer.len() {
        let len = (1 + newer.len() / 32 + noise.below(1 << block_log)).min(newer.len() - start);
        if lies {
            falsify(&mut newer[..start], noise);
        }
        let (mut far, near) = (
            padded(&newer[..start + len], padding[1], 0x40_0000_0000),
            exact(&newer[..start + len]),
        );
        let prefix = far.as_mut().map_or(&near[..], |it| it.bytes());
        let (first, log) = (prefix.len() - len, noise.below(33));
        match noise.below(8) + usize::from(style / 4 % 8) {
            0 => {
                index = index
                    .wrapping_add(noise.len(20) as u32)
                    .wrapping_sub(noise.len(20) as u32)
            }
            1 => repeats = from_fn(|_| any_number(noise, first)),
            2 => parser = noise.pick(&PARSERS),
            3 => own.make_room(|it| (log + it) as u32 % 19).unwrap(),
            4 => {
                let all = [
                    &mut counts.literals[..],
                    &mut counts.literal_lens,
                    &mut counts.match_lens,
                    &mut counts.offsets,
                ];
                all.into_iter()
                    .flatten()
                    .for_each(|it| *it = noise.len(log) as u32);
            }
            5 => {
                work = Work::default();
                work.make_room().unwrap();
            }
            6 if log == 0 => work = Work::default(),
            6 if log == 1 => own.reset(&[(4, 0)], 20, 4, index),
            _ => {}
        }
        let mut hints = Vec::from_iter((0..noise.len(5)).map(|_| {
            let at = first + noise.below(len);
            [at, at + 99, at + older.len()].map(|it| any_number(noise, it))
        }));
        if style / 32 % 2 == 0 {
            hints.sort();
        }
        let search = Search {
            prefix,
            start: first,
            index: index.wrapping_sub((first - start) as u32),
            older,
            attached: (style % 4 == 1).then_some((&attached, attached_index)),
            hints: &hints,
            max_distance,
            nice_len,
            caution,
            patience,
            parser,
        };
        start += len;
        let racing = &prefix[prefix.len() - start..];
        if noise.below(8) == 0 {
            race::while_changing(racing, || {
                own.fill(prefix, first..first + len, search.index, &mut work)
            });
            continue;
        }
        let (before, has_room) = (repeats, noise.below(16) != 0);
        let mut found =
            Vec::<[u32; 3]>::with_capacity(if has_room { len / 3 } else { noise.len(8) });
        let end = race::while_changing(racing, || {
            own.search(&search, &mut work, &mut counts, &mut repeats, &mut found)
        });
        assert!(found.len() <= found.capacity() && (first..=prefix.len()).contains(&end));
        if has_room {
            let numbers = found.iter().map(|&[literal_len, base, value]| {
                [literal_len, value, base + 3].map(|it| it as usize)
            });
            assert!(
                check(
                    [older, prefix],
                    first,
                    numbers,
                    [before, repeats],
                    max_distance.max(8) as usize
                ) == end
            );
        }
        print_for_comparison(format_args!("{found:?}"));
    }
}

fn any_counts<const N: usize>(choices: &mut Choices<'_>, noise: &mut Noise) -> ([u32; N], bool) {
    let (used, absent, log) = (N - choices.below(N), choices.below(9), choices.below(40));
    let log = if log < 33 { log % 14 } else { 4 * (log - 31) };
    let mut counts = from_fn(|it| {
        if it >= used || noise.below(8) < absent {
            0
        } else {
            1 + noise.len(log) as u32 / 2
        }
    });
    counts[noise.below(used)] = choices.len(17) as u32 - 1;
    (
        counts,
        counts.iter().map(|&it| u64::from(it)).sum::<u64>() <= 1 << 17,
    )
}

fn check_table<const N: usize>(choices: &mut Choices<'_>, noise: &mut Noise) {
    let ((counts, _), log, first) = (
        any_counts::<N>(choices, noise),
        choices.below(12) as u32,
        choices.below(9),
    );
    let (mut states, mut transforms, mut out) = (
        vec![0; first + (1 << log)],
        Box::new([[0u32; 2]; N]),
        Box::new([0; _]),
    );
    if let Some(len) = build_table(&counts, log, first, &mut states, &mut transforms, &mut out) {
        let mut description = &out[..len];
        let table = Table::read(&mut description, log, |_| N).unwrap();
        let mut rows = Vec::from_iter(0..table.rows.len());
        rows.sort_by_key(|&it| table.rows[it].symbol);
        assert!(
            description.is_empty()
                && rows
                    .iter()
                    .zip(&states[first..])
                    .all(|(a, &b)| a + (1 << log) == b.into())
        );
        assert!(
            (0..N).all(|it| (counts[it] != 0)
                == table.rows.iter().any(|row| usize::from(row.symbol) == it))
        );
    }
    print_for_comparison(format_args!("{out:?} {transforms:?}"));
}

fn tables(choices: &mut Choices<'_>, noise: &mut Noise) {
    check_table::<16>(choices, noise);
    check_table::<64>(choices, noise);
    print_for_comparison(format_args!(
        "{:?}",
        estimate_cost(&Box::new(any_counts(choices, noise).0))
    ));

    let ((counts, are_usual), limit) = (any_counts(choices, noise), choices.below(14) as u32);
    let used = 1 + counts.iter().rposition(|&it| it != 0).unwrap_or(0);
    let claimed = if choices.byte() < 240 {
        used
    } else {
        any_number(noise, 256) as usize
    };
    let (mut codes, mut lens, mut per_len) = (Box::new([0; _]), Box::new([0; _]), Box::new([0; _]));
    let longest = assign_codes(
        &Box::new(counts),
        claimed,
        limit,
        &mut codes,
        &mut lens,
        &mut per_len,
    );
    if are_usual
        && claimed == used
        && longest.is_some()
        && counts.iter().filter(|&&it| it != 0).count() > 1
    {
        assert!(lens.map(|it| it != 0) == counts.map(|it| it != 0) && longest <= Some(limit));
        assert_eq!(longest, lens.iter().max().map(|&it| it.into()));
        let mut next = 0u128;
        for len in (1..16).rev() {
            let symbols = Vec::from_iter((0..256).filter(|&it| lens[it] == len));
            assert_eq!(symbols.len(), per_len[usize::from(len)].into());
            for symbol in symbols {
                assert_eq!(u128::from(codes[symbol]), next | u128::from(len));
                next += 1 << (64 - len);
            }
        }
        assert_eq!(next, 1 << 64);
        print_for_comparison(format_args!("{lens:?}"));
    }
}

/// From the last symbol on, with the mark at the end.
fn coded(symbols: &[u8], codes: &[u64; 256]) -> Vec<u8> {
    let (mut out, mut bits, mut count) = (Vec::new(), 0, 0);
    for code in symbols
        .iter()
        .rev()
        .map(|&it| codes[usize::from(it)])
        .chain([1 << 63 | 1, 7])
    {
        (bits, count) = (bits | code >> (64 - code % 16) << count, count + code % 16);
        while count >= 8 {
            out.push(bits as u8);
            (bits, count) = (bits >> 8, count - 8);
        }
    }
    out
}

fn streams(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (longest, share, sample_log, are_valid) = (
        1 + choices.below(12),
        choices.below(40),
        choices.below(20),
        choices.flag(),
    );
    let bytes = input(choices);
    let bytes = exact(&bytes[noise.below(bytes.len() / 4 + 1)..bytes.len().min(1 << 17)]);
    let (mut counts, mut estimate) = ([0; 256], Box::new([9; _]));
    bytes.iter().for_each(|&it| counts[usize::from(it)] += 1);
    assert!(count_bytes(&bytes).is_none_or(|it| it == counts));
    if let Some([last, largest]) = estimate_counts(&bytes, sample_log as u32, &mut estimate) {
        assert!(
            estimate.map(|it| it != 0) == counts.map(|it| it != 0)
                && estimate.iter().max() == Some(&largest)
        );
        assert_eq!(Some(last as usize), counts.iter().rposition(|&it| it != 0));
        assert_eq!(
            largest as usize == bytes.len(),
            counts.contains(&(bytes.len() as u32))
        );
        print_for_comparison(format_args!("{estimate:?}"));
    }

    let codes = Box::new(from_fn(|_| {
        let len = longest - noise.below(2) * noise.below(longest);
        if are_valid {
            (noise.below(1 << len.min(11)) << (64 - len) | len) as u64
        } else {
            noise.word()
        }
    }));
    let mut out = vec![0; 1 + bytes.len() * share / 16 + noise.len(9)];
    if let Some(len) =
        write_literals(&bytes, &codes, &mut out).filter(|_| are_valid && longest < 12)
    {
        let streams = unguarded(|| {
            Vec::from_iter(
                bytes
                    .chunks(bytes.len().div_ceil(4))
                    .map(|it| coded(it, &codes)),
            )
        });
        assert!(
            streams[..3]
                .iter()
                .flat_map(|it| u16::try_from(it.len()).unwrap().to_le_bytes())
                .eq(out[..6].to_vec())
        );
        assert!(out[6..len] == streams.concat());
    }
    let short_codes = Box::new(codes.map(|it| (it >> 48 | it) as u16));
    if let Some(written) = write_codes(&bytes, &short_codes, &mut out).filter(|_| are_valid) {
        out[written.len as usize] = (written.bits | 1 << written.bit_count) as u8;
        assert!(out[..=written.len as usize] == unguarded(|| coded(&bytes, &codes)));
    }
}

fn sequences(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (style, are_valid, bit_counts) = (
        choices.byte(),
        choices.flag(),
        [30, 63].map(|most| choices.below(128).min(most)),
    );
    let logs = [9, 8, 9].map(|most| {
        if style % 2 == 0 {
            most + u32::from(style >= 250)
        } else {
            noise.below(11) as u32
        }
    });
    let (mut ranges, mut fit) = (Box::new([[[0; 2]; 64]; 3]), true);
    for (ranges, log) in ranges.iter_mut().zip(logs) {
        let (mut left, mut sum) = (
            (1 << log)
                + if noise.below(16) == 0 {
                    noise.len(14)
                } else {
                    usize::from(style % 64 == 1)
                },
            0,
        );
        for range in ranges {
            let count = match style / 2 % 4 {
                0 => left.min(1),
                1 => left.min(1 + (1 << noise.below(5))),
                _ => noise.below(left.min(2000) + 1) >> noise.below(4),
            };
            let first = if noise.below(512) == 0 {
                2050 - noise.below(20) - count
            } else {
                noise.below(2033 - count)
            };
            (*range, left, sum) = ([first as u16, count as u16], left - count, sum + count);
        }
        fit &= log <= 9 && sum <= 1 << log;
    }
    let tables = Tables {
        next_states: &Box::new(from_fn(|_| noise.word() as u16)),
        ranges: &ranges,
        logs,
    };
    let sequences = Vec::from_iter((0..choices.below(300)).rev().map(|index| {
        let count =
            bit_counts[index / 64 % 2].saturating_sub(noise.below(1 + usize::from(style / 8 % 4)));
        let mut sequence: [u8; 12] = from_fn(|_| noise.word() as u8);
        if are_valid {
            sequence[..8].copy_from_slice(&(noise.word() % (1 << count)).to_le_bytes());
            sequence[8..].copy_from_slice(
                &[
                    noise.below(64),
                    64 + noise.below(64),
                    128 + noise.below(64),
                    count,
                ]
                .map(|it| it as u8),
            );
        }
        sequence
    }));
    let mut out = vec![0; 1 + choices.below(3000)];
    let position = if style >= 128 {
        any_number(noise, out.len()) as usize
    } else {
        noise.below(9)
    };
    let (bits, [bit_count, mut states @ ..]) = (noise.word(), [0; 4].map(|_| noise.word() as u32));
    let bits = if are_valid {
        bits % (1 << (bit_count % 8))
    } else {
        bits
    };
    let mut progress = Progress {
        position,
        bits,
        bit_count,
        states,
    };
    let left = write_sequences(&tables, &sequences, &mut out, &mut progress);
    assert!(
        left <= sequences.len()
            && progress.position <= out.len().max(position)
            && (fit || left == sequences.len())
    );
    if !are_valid || left == sequences.len() {
        return;
    }
    let mut expected = unguarded(|| Vec::with_capacity(1 << 15));
    let mut add = |bits: u64, count| expected.extend((0..count).map(|it| (bits >> it & 1) as u8));
    add(bits, bit_count % 8);
    for sequence in sequences[left..].iter().rev() {
        for kind in [1, 2, 0] {
            let ([first, count], size) = (
                ranges[kind][usize::from(sequence[8 + kind] % 64)].map(u32::from),
                1 << logs[kind],
            );
            let state = size + states[kind] % size;
            let width = (0..10).find(|it| state >> it < 2 * count);
            states[kind] = width.map_or(0, |it| {
                tables.next_states[(first + (state >> it) - count) as usize].into()
            });
            add(state.into(), width.unwrap_or(0));
        }
        add(
            u64::from_le_bytes(*sequence.first_chunk().unwrap()),
            sequence[11].into(),
        );
    }
    assert_eq!(
        expected.len(),
        8 * (progress.position - position) + progress.bit_count as usize
    );
    out[progress.position] = progress.bits as u8;
    assert!(
        expected
            .iter()
            .enumerate()
            .all(|(at, &bit)| out[position + at / 8] >> (at % 8) & 1 == bit)
    );
    assert_eq!(
        progress.states,
        from_fn(|kind| states[kind] % (1 << logs[kind]) + (1 << logs[kind]))
    );
}
