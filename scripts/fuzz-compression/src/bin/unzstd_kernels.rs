//! The wrappers in src/highway/unzstd, with gigabytes of history, and with arguments that make no sense.
#![no_main]

use std::array::from_fn;

use bun_highway::unzstd::{
    CHUNK, CODES_MAX, Codes, HuffmanTable, Reader, Sequence, Sequences, Tables, Tape,
};
use bun_zstd_decoder::{XxHash64, read_huffman_weights, read_normalized_counts};
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded};
use fuzz_compression::zstd::model::{CODES, LOG_MAX, Table, base_and_bits};
use fuzz_compression::zstd::{Noise, Sparse, fill_stack, frames, reference};
use fuzz_compression::{Choices, exact, fuzz, print_for_mutants};

fuzz!(run);

/// Numbers that overflow only get as far as a check in the other builds.
const GOES_WILD: bool = !cfg!(debug_assertions);
/// Nothing that is initialized has it.
const POISON: u8 = 0xEE;

fn run(mut choices: Choices<'_>) {
    let (kind, seed) = (choices.byte(), choices.below(1 << 15));
    place_new_memory(seed as u64 % 2 * seed as u64);
    fill_new_memory(seed as u8, 1 << 16);
    fill_stack(POISON);
    let noise = &mut Noise::new(seed);
    match kind % 8 {
        0..3 => far_sequences(&mut choices, noise),
        3..5 => misused_sequences(&mut choices, noise),
        5..7 => literals(&mut choices, noise),
        _ if kind < 64 => hash_in_pieces(&mut choices, noise),
        _ => descriptions(&mut choices, noise),
    }
}

fn harmless_bytes(noise: &mut Noise, len: usize) -> Box<[u8]> {
    Box::from_iter((0..len).map(|_| noise.below(128) as u8))
}

fn poisoned(len: usize, capacity: usize) -> Vec<u8> {
    let mut vec = vec![POISON; capacity];
    vec.truncate(len);
    vec.fill(1);
    vec
}

fn any_number(noise: &mut Noise, near: usize) -> usize {
    match noise.below(16) {
        0 if GOES_WILD => usize::MAX >> noise.below(64),
        1 if GOES_WILD => near.wrapping_neg().wrapping_add(noise.below(64)),
        2 => noise.below(near + 1),
        3..8 => (near + noise.below(80)).saturating_sub(40),
        _ => near,
    }
}

fn codes(kind: usize, is_usual: bool, noise: &mut Noise) -> Codes {
    let (bases, bits): (Vec<_>, Vec<_>) = (0..CODES[kind])
        .map(|code| {
            let (base, bits) = base_and_bits(kind, code);
            let (prefix, other) = (noise.below(16 + 8 * kind), noise.below(17));
            if is_usual {
                ((base - kind / 2 * 3) as u32, bits as u8)
            } else {
                ((prefix << other) as u32, other as u8)
            }
        })
        .unzip();
    match kind {
        0 => Codes::literal_lengths(&bases, &bits),
        1 => Codes::OFFSETS,
        _ => Codes::match_lengths(&bases, &bits),
    }
}

fn tables(choices: &mut Choices<'_>, noise: &mut Noise, sets_all: bool) -> Box<Tables> {
    let mut tables = Tables::allocate().unwrap();
    for kind in 0..3 {
        let (style, usual) = (
            choices.byte(),
            [0; 3].map(|_| choices.below(CODES[kind] - [8, 0, 8][kind]) as u8),
        );
        let (log, codes) = (
            LOG_MAX[kind] - u32::from(style % 8),
            unguarded(|| codes(kind, style < 240, noise)),
        );
        let (mut symbols, mut counts, rarity) = ([0; _], [0; CODES_MAX], 8 << choices.below(8));
        for symbol in &mut symbols[..1 << log] {
            *symbol = if noise.below(rarity) == 0 {
                noise.below(CODES[kind]) as u8
            } else {
                noise.pick(&usual)
            };
            counts[usize::from(*symbol)] += 1;
        }
        match style / 8 % 16 {
            0 => tables.set_only(&codes, usual[0].into()),
            1 if !sets_all => {}
            2 => {
                let (counts, symbols) = (
                    counts.map(|_| noise.word() as i16),
                    symbols.map(|_| noise.word() as u8),
                );
                tables.fill(&codes, log, &counts, (&symbols, noise.word() as usize));
            }
            3 => tables.fill(
                &codes,
                log,
                &counts.map(|_| noise.word() as i16),
                (&symbols, 1),
            ),
            _ => tables.fill(&codes, log, &counts, (&symbols, 1)),
        }
    }
    tables.usual_match_len();
    if choices.byte() >= 240 {
        Box::new(std::hint::black_box(*tables))
    } else {
        tables
    }
}

/// Any bytes are one. Runs of the same bits make for numbers near powers of 2.
fn stream(choices: &mut Choices<'_>, noise: &mut Noise, count: usize) -> Box<[u8]> {
    let (len, filler, share) = (
        choices.below(9 * count),
        choices.pick(&[0, 0xFF]),
        choices.below(9),
    );
    Box::from_iter((0..len).map(|_| {
        if noise.below(8) < share {
            filler
        } else {
            noise.word() as u8
        }
    }))
}

fn repeats(noise: &mut Noise) -> [u32; 3] {
    from_fn(|_| ((1 << noise.below(33)) - noise.below(2) + noise.below(2) * noise.len(6)) as u32)
}

/// What the history has at a position on the tape, or in front of it.
fn paint(position: isize) -> u8 {
    (position.wrapping_mul(0x9E37_79B9_7F4A_7C15_u64 as isize) >> 56) as u8
}

fn far_sequences(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (tables, count) = (tables(choices, noise, true), choices.len(8));
    let (src, repeats) = (stream(choices, noise, count), repeats(noise));
    let reader = || {
        Reader::new(
            [&tables; 3],
            (&src, (8 * src.len()).saturating_sub(count % 9)),
            count,
            repeats,
        )
    };
    let (mut singles, mut len) = (reader(), 0);
    let all = unguarded(|| Vec::from_iter(singles.by_ref()));
    // How far in front of the first sequence each match starts.
    let reaches = unguarded(|| {
        Vec::from_iter(all.iter().map(|it| {
            len += (it.literal_len + it.match_len) as usize;
            (it.offset as usize + it.match_len as usize).saturating_sub(len)
        }))
    });
    if len > 1 << 19 {
        return;
    }
    let (farthest, style) = (*reaches.iter().max().unwrap(), choices.byte());
    let mut near = |border: usize| (border + choices.below(160)).saturating_sub(80);
    let position = near(
        [
            noise.pick(&reaches),
            farthest,
            noise.len(12),
            1 << (27 + noise.below(6)),
        ][usize::from(style % 4)],
    );
    let missing =
        [farthest + 80, farthest + 80, farthest, noise.pick(&reaches)][usize::from(style / 4 % 4)];
    let detached_len = near(missing.saturating_sub(position)) + noise.below(2) * noise.len(31);
    // For so many sequences.
    let [fed, housed] = [(); 2].map(|()| &all[..count - noise.below(4) / 3 * noise.below(count)]);
    let capacity = position
        + housed
            .iter()
            .map(|it| (it.literal_len + it.match_len) as usize)
            .sum::<usize>();
    let capacity = near(capacity + 40).max(position);
    let literals_len = fed.iter().map(|it| it.literal_len as usize).sum::<usize>();
    let (end, padded) = (
        near(position + len + 70),
        harmless_bytes(noise, near(literals_len + 70) + CHUNK),
    );

    let start = near(
        [1 << 31, (1 << 31) - capacity % (1 << 30), 5 << 32, 5 << 32][usize::from(style / 16 % 4)],
    );
    let start = if style >= 128 {
        (start + capacity).next_multiple_of(4096) - capacity
    } else {
        start & !(noise.below(2) * 4095)
    };
    let gap = near(noise.pick(&[
        0,
        1 << 20,
        1 << 28,
        1 << 29,
        1 << 29,
        1 << 30,
        1 << 31,
        1 << 32,
    ]));
    let detached_end = match start.checked_sub(gap) {
        Some(end) if end > detached_len + (1 << 16) && style / 64 % 2 == 0 => end,
        _ => (start + gap).max(start + capacity + detached_len),
    };
    let detached_end = match noise.pick(&[0, 0, detached_end, detached_end - detached_len]) % 4096 {
        0 => detached_end,
        in_page if detached_end > start => detached_end - in_page + 4096,
        in_page => detached_end - in_page - 4096,
    };
    let (ranges, is_first) = (
        [
            start..start + capacity,
            detached_end - detached_len..detached_end,
        ],
        start < detached_end,
    );
    let (low, high) = (
        &ranges[usize::from(!is_first)],
        &ranges[usize::from(is_first)],
    );
    let mut parts = match high.start < low.end.max(low.start + 1) + 4096 {
        true => Sparse::near(&[low.start..high.end]),
        false => Sparse::near(&[low.clone(), high.clone()]),
    };
    let (low, high) = match &mut parts[..] {
        [low, high] => (low.bytes(), high.bytes()),
        both => both[0].bytes().split_at_mut(high.start - low.start),
    };
    let (tape, detached) = if is_first {
        (&mut low[..capacity], high)
    } else {
        (high, &mut low[..detached_len])
    };

    let (mut expected, mut literals) = (
        unguarded(|| Vec::with_capacity(len)),
        &padded[..padded.len() - CHUNK],
    );
    let is_valid = all.iter().all(|it| {
        let start = position + expected.len() + it.literal_len as usize;
        let Some(taken) = literals.split_off(..it.literal_len as usize) else {
            return false;
        };
        if start + it.match_len as usize > end.min(capacity)
            || !(1..=start + detached_len).contains(&(it.offset as usize))
        {
            return false;
        }
        expected.extend(taken);
        for from in (start as isize - it.offset as isize..).take(it.match_len as usize) {
            match from {
                ..0 => detached[detached_len - from.unsigned_abs()] = paint(from),
                _ if from < position as isize => tape[from as usize] = paint(from),
                _ => {}
            }
            expected.push(
                *expected
                    .get((from - position as isize) as usize)
                    .unwrap_or(&paint(from)),
            );
        }
        true
    });

    let mut groups = Sequences::new(reader(), position);
    loop {
        let skipped = groups.positions().0 * noise.below(2);
        let so_far = end.min(groups.positions().1 + noise.pick(&[len, len, len, 700]));
        groups.run(
            (&exact(&padded[skipped..]), skipped),
            detached,
            Tape::slice(tape),
            so_far,
        );
        let (taken, at) = groups.positions();
        assert!(expected.starts_with(&tape[position..at]));
        let Some(it) = groups.take() else { break };
        let after = at + (it.literal_len + it.match_len) as usize;
        let is_written =
            after <= end && Tape::slice(tape).write(at, &it, &padded[taken..], detached);
        let Some(bytes) = expected.get(at - position..after - position) else {
            return assert!(!is_written && !is_valid && at - position == expected.len());
        };
        if !is_written {
            tape[at..after].copy_from_slice(bytes);
        }
    }
    let groups = groups.into_reader();
    assert!(is_valid && tape[position..][..len] == expected);
    assert_eq!(
        (groups.bits_left(), groups.repeats()),
        (singles.bits_left(), singles.repeats())
    );
}

fn misused_sequences(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (tables, count) = (
        [(); 2].map(|()| tables(choices, noise, false)),
        choices.len(8),
    );
    let (src, position, room) = (
        stream(choices, noise, count),
        choices.len(14),
        choices.len(15),
    );
    let end = any_number(noise, 8 * src.len());
    let reader = Reader::new(
        from_fn(|_| &*tables[noise.below(2)]),
        (&src, end),
        any_number(noise, count),
        repeats(noise),
    );
    let mut groups = Box::new(Sequences::new(reader, any_number(noise, position)));
    let (mut out, mut start) = (poisoned(position, position + room), 0);
    let [literals, mut detached] = [15, 12].map(|log| harmless_bytes(noise, choices.len(log)));
    let (mut literals, mut detached_len) = (&literals[..], detached.len());
    while !choices.is_empty() {
        let (taken, at) = groups.positions();
        match choices.byte() % 16 {
            0 => out = poisoned(at.min(1 << 16), at.min(1 << 16) + choices.len(14) - 1),
            1 => {
                let len = any_number(noise, at).min(out.len());
                out[len..].fill(POISON);
                out.truncate(len);
            }
            2 => out.resize(any_number(noise, at).min(out.capacity()), 2),
            3 => detached = harmless_bytes(noise, choices.len(12)),
            4 => detached_len = noise.below(detached.len()),
            5 => {
                literals = &literals[noise
                    .below(literals.len())
                    .max(literals.len().saturating_sub(choices.len(15)))..]
            }
            6 => start = noise.len(8),
            7 => groups = Box::new(std::hint::black_box(*groups)),
            8 => {
                let [literal_len, match_len, offset] =
                    [40, 40, at % (1 << 16)].map(|it| any_number(noise, it) as u32);
                let sequence = Sequence {
                    literal_len,
                    match_len,
                    offset,
                };
                Tape::vec(&mut out, start).write(
                    any_number(noise, at),
                    &sequence,
                    literals,
                    &detached,
                );
            }
            9..12 => {
                let Some(sequence) = groups.take() else {
                    continue;
                };
                if !Tape::vec(&mut out, start).write(at, &sequence, literals, &detached) {
                    out.resize(
                        groups
                            .positions()
                            .1
                            .saturating_add(start)
                            .min(out.capacity()),
                        3,
                    );
                }
            }
            _ => {
                let (skipped, end) = (any_number(noise, taken), any_number(noise, out.capacity()));
                let detached = &detached[detached.len().saturating_sub(detached_len)..];
                groups.run(
                    (literals, skipped),
                    detached,
                    Tape::vec(&mut out, start),
                    end,
                );
            }
        }
        assert!(out.len() <= out.capacity() && !out.contains(&POISON));
        print_for_mutants(|| reference::hash(&out));
    }
}

/// Also where they start, if `src` has so many below `end`. A row has a symbol and the length of its code.
fn symbols_below(
    rows: &[[u8; 2]],
    src: &[u8],
    mut end: usize,
    len: usize,
    out: &mut Vec<u8>,
) -> Option<usize> {
    for _ in 0..len {
        let bit = |back| {
            end.checked_sub(back)
                .map_or(Some(0), |at| Some(src.get(at / 8)? >> (at % 8) & 1))
        };
        let row = (1..=rows.len().checked_ilog2()? as usize)
            .try_fold(0, |row, back| Some(2 * row + usize::from(bit(back)?)))?;
        out.push(rows[row][0]);
        end = end.checked_sub(rows[row][1].into())?;
    }
    Some(end)
}

fn decode<const N: usize>(
    (table, rows, is_sound): Huffman<'_>,
    choices: &mut Choices<'_>,
    noise: &mut Noise,
) {
    let (room, position) = (choices.len(14), choices.len(6) - 1);
    let src = stream(choices, noise, room / 4 + 1);
    let border = |index: usize| 64 + (8 * src.len()).saturating_sub(64) * index / N;
    let mut bits = [0, 1].map(|end| from_fn::<_, N, _>(|it| any_number(noise, border(it + end))));
    for tries in 0..2 {
        let (mut out, at, len) = (
            poisoned(position, position + room),
            any_number(noise, position),
            any_number(noise, room),
        );
        let len = len >> (tries * choices.below(9) / 3);
        let (mut expected, mut left) = (Vec::new(), len.min(1 << 15));
        let starts = bits[1].map(|end| {
            let share = left.min(len.div_ceil(N));
            left -= share;
            unguarded(|| symbols_below(rows, &src, end, share, &mut expected))
        });
        if tries == 1 {
            bits[0] = starts.map(|it| it.unwrap_or(0));
        }
        let is_valid = table.decode_streams(
            &src,
            bits,
            (Tape::vec(&mut out, 0), at),
            len,
            noise.word() as usize,
        );
        assert!(
            out.len() <= out.capacity() && !out.contains(&POISON) && !(is_valid && rows.is_empty())
        );
        let fits =
            at <= position && len <= position + room - at && (N - 1) * len.div_ceil(N) <= len;
        if is_sound
            && bits[0].iter().all(|&it| N == 1 || it >= 64)
            && bits[1].iter().all(|&it| it <= 8 * src.len())
        {
            assert_eq!(is_valid, fits && starts == bits[0].map(Some));
            assert!(!is_valid || out[at..][..len] == expected);
        }
    }
}

type Huffman<'a> = (&'a HuffmanTable, &'a [[u8; 2]], bool);

fn literals(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (mut table, mut rows, mut is_sound) =
        (HuffmanTable::allocate().unwrap(), Vec::new(), false);
    while !choices.is_empty() {
        match choices.byte() % 16 {
            0..4 => {
                let (log, style) = (choices.below(15), choices.byte());
                let (mut counts, mut nodes, mut listed) = ([0; 16], 1, 0);
                for weight in (1..=log.min(12)).rev() {
                    let most = if weight == 1 {
                        2 * nodes
                    } else {
                        2 * nodes - 1
                    };
                    let count = if weight == 1 || nodes > 200 {
                        most
                    } else {
                        noise.below(most + 1) >> (style % 4)
                    };
                    (counts[weight], nodes) = (count as u32, 2 * nodes - count);
                }
                counts[noise.below(16)] += u32::from(style >= 250);
                let (symbols, mut weights) =
                    (from_fn(|it| (it % usize::from(POISON)) as u8), [0; 256]);
                rows.clear();
                let starts = from_fn(|weight| {
                    let start = listed % (2048 - 16 - counts[weight] as usize);
                    listed = start + counts[weight] as usize;
                    symbols[start..listed]
                        .iter()
                        .for_each(|&it| weights[usize::from(it)] = weight as u8);
                    for &symbol in symbols[start..listed]
                        .iter()
                        .filter(|_| (1..=log.min(12)).contains(&weight))
                    {
                        unguarded(|| {
                            rows.extend(vec![
                                [symbol, (log.min(12) + 1 - weight) as u8];
                                1 << (weight - 1)
                            ])
                        });
                    }
                    start as u16
                });
                if style / 4 % 4 == 0 {
                    weights = weights.map(|it| {
                        if noise.below(4) == 0 {
                            noise.word() as u8
                        } else {
                            it
                        }
                    });
                }
                weights[usize::from(POISON)] = 1;
                let is_complete = rows.len() == 1 << log.min(12);
                assert_eq!(
                    table.fill(log as u32, (&symbols, &starts, &counts), &weights),
                    is_complete
                );
                rows.retain(|_| is_complete);
                is_sound = is_complete
                    && style / 4 % 4 != 0
                    && counts.iter().sum::<u32>() <= POISON.into();
            }
            4 => table.add_pairs(any_number(noise, 9999), any_number(noise, 999)),
            5 => table.add_pairs(usize::MAX, 0),
            6 => decode::<2>((&table, &rows, is_sound), choices, noise),
            7 => decode::<3>((&table, &rows, is_sound), choices, noise),
            8 => decode::<8>((&table, &rows, is_sound), choices, noise),
            9..12 => decode::<1>((&table, &rows, is_sound), choices, noise),
            _ => decode::<4>((&table, &rows, is_sound), choices, noise),
        }
    }
}

fn hash_in_pieces(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (mut hash, mut all) = (XxHash64::new(), Vec::new());
    while !choices.is_empty() {
        let start = all.len();
        unguarded(|| noise.append(&mut all, choices.len(12) - 1));
        hash.update(&exact(&all[start..]));
    }
    assert_eq!(
        [hash.digest(), XxHash64::hash(&all)],
        [reference::hash(&all); 2]
    );
}

fn descriptions(choices: &mut Choices<'_>, noise: &mut Noise) {
    let (mut src, last) = (
        unguarded(|| frames::any_weights(choices, noise).unwrap_or(vec![0])),
        choices.byte(),
    );
    while !choices.is_empty() {
        let (at, byte) = (choices.below(src.len() + 9), choices.byte());
        src.get_mut(at)
            .map(|it| *it ^= byte)
            .unwrap_or_else(|| src.push(byte));
    }
    // The C library reads some of those that are cut off.
    let is_whole = |mut src| Table::read(&mut src, 15, |_| 256).is_ok();
    let (src, mut counts) = (exact(&src), vec![9; usize::from(last) + 1]);
    let ours = read_huffman_weights(&src)
        .map(|it| (it.weights[..it.symbol_count].to_vec(), it.table_log, it.len));
    let theirs = reference::huffman_weights(&src)
        .ok()
        .filter(|it| src[0] >= 128 || is_whole(&src[1..it.2]));
    assert_eq!(ours.ok(), theirs);
    let ours = read_normalized_counts(&src[1..], &mut counts);
    let theirs = reference::normalized_counts(&src[1..], last)
        .ok()
        .filter(|_| is_whole(&src[1..]));
    assert_eq!(
        ours.ok()
            .map(|it| (counts[..=it.max_symbol].to_vec(), it.table_log, it.len)),
        theirs
    );
}
