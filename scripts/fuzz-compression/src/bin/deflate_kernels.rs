//! Whatever safe code passes to `bun_highway::deflate`. For the release profile, in which numbers wrap.
#![no_main]
#![feature(core_io_borrowed_buf)]

use std::array::from_fn;
use std::hash::{Hash, Hasher};
use std::io::BorrowedBuf;
use std::iter::repeat_n;

use bun_highway::deflate::*;
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded};
use fuzz_compression::deflate::{Random, data, near, zlib};
use fuzz_compression::{
    Choices, Trace, assert_written, exact, fuzz, hash, print_for_comparison, print_for_mutants,
};

fuzz!(run);

const BORDERS: &[usize] = &[
    0, 8, 16, 32, 64, 128, 256, 288, 512, 1536, 2048, 8192, 8480, 32768,
];

fn raw(tokens: &[Token]) -> &[u32] {
    // SAFETY: it is transparent.
    unsafe { std::slice::from_raw_parts(tokens.as_ptr().cast(), tokens.len()) }
}

fn check_tokens(batch: &Batch<'_>, tokens: &[Token], parsed: &Parsed) {
    let (bytes, mut at) = (batch.bytes, batch.parsed.start as usize);
    let is_in_reach =
        |at: usize, distance| distance <= (at - FRONT).min(batch.max_distance as usize);
    for &token in raw(tokens) {
        if let literal @ ..256 = token % 512 {
            let len = if token >> 23 == 511 { 1 } else { 2 };
            assert_eq!(
                bytes[at..at + len],
                [literal as u8, (token >> 23) as u8][..len]
            );
            assert!(token >> 9 & 0x3FFF == 0 && (len == 1 || token >> 31 == 0));
            at += len;
        } else {
            let (len, scaled) = (
                token as usize % 512 - 253,
                f32::from_bits((token & !511) >> 1) as usize,
            );
            let distance = scaled / 2 + !scaled % 2;
            assert!(is_in_reach(at, distance));
            assert_eq!(
                raw(&[Token::for_match(len as u32, distance as u32)]),
                [token]
            );
            assert_eq!(bytes[at..at + len], bytes[at - distance..][..len]);
            at += len;
        }
    }
    assert!(at == parsed.position as usize && parsed.position <= batch.end);
    assert!(is_in_reach(at, parsed.run_distance as usize));
}

fn frequencies(choices: &mut Choices<'_>) -> Frequencies {
    let (mut random, kind, used, most) = (
        Random::from(choices),
        choices.below(5),
        choices.len(8),
        choices.len(16),
    );
    let mut fibonacci = (1, 1);
    let mut all = from_fn(|_| match kind {
        _ if random.below(256) >= used => 0,
        0 => most as u16,
        1 => random.below(most) as u16,
        2 => (most >> random.below(16)) as u16,
        3 => 1 + (most >> (16 - random.next().leading_zeros().min(16))) as u16,
        _ => {
            fibonacci = (fibonacci.1, (fibonacci.0 + fibonacci.1) % most);
            fibonacci.0 as u16
        }
    });
    while !choices.is_empty() {
        all[choices.below(320)] = choices.len(16) as u16;
    }
    all
}

fn batches(mut choices: Choices<'_>, trace: &mut Trace) {
    let mut bytes = unguarded(|| data::expand(Choices::new(choices.split_off(60)), 60_000));
    let mut tables: [Table; MAX_TABLES + 1] = Default::default();
    let (mut links, mut stamp, mut position, mut price_per_byte) =
        (Links::default(), 0u32, FRONT, 300);
    let (mut scratch, mut ladder) = (
        Box::new_uninit_slice(SCRATCH_LEN),
        Box::new_uninit_slice(LADDER_LEN),
    );
    links.try_reserve(1 << 15).unwrap();
    for (table, gram_len) in tables.iter_mut().zip([4, 3, 5, 8, 12, 20, 24, 6]) {
        *table = Table {
            entries: vec![0; 1024],
            len: 1024,
            gram_len,
        };
    }
    for _ in 0..12 {
        let choices = &mut Choices::new(choices.split_off(48));
        match choices.below(16) {
            _ if choices.is_empty() => return,
            0 => {
                let (mut random, len, near) =
                    (Random::from(choices), choices.len(15), choices.len(17));
                let around = stamp
                    .wrapping_add(position as u32 + 99)
                    .wrapping_add(u32::from(choices.byte()) << 24);
                let entries = Vec::from_iter(
                    (1..len).map(|_| around.wrapping_sub(random.below(near) as u32)),
                );
                let (len, gram_len) = (choices.len(16) as u32 - 1, choices.byte());
                tables[choices.below(8)] = Table {
                    entries,
                    len,
                    gram_len,
                };
            }
            1 => {
                links = Links::default();
                links.try_reserve(choices.len(16)).unwrap();
            }
            2 => links.try_reserve(choices.len(16)).unwrap(),
            8 if choices.byte() > 200 => links = Links::default(),
            3 => links.clear(),
            4 => {
                stamp = (near(choices, BORDERS, 17) as u32).wrapping_mul(choices.pick(&[
                    1,
                    u32::MAX,
                    1 << 15,
                ]))
            }
            5 => position = FRONT + near(choices, BORDERS, 16),
            6 => {
                let len = near(choices, BORDERS, 16)
                    .min(bytes.len())
                    .min(position - FRONT);
                bytes.drain(..len);
                (position, stamp) = (position - len, stamp.wrapping_add(len as u32));
            }
            7 => price_per_byte = choices.len(16) as u16,
            _ => {}
        }
        let mut less = |it: usize, least: usize| match choices.below(3) {
            0 => it.saturating_sub(near(choices, BORDERS, 13)).max(least),
            _ => it,
        };
        position = position.min(bytes.len().saturating_sub(BACK));
        let start = less(
            position,
            position.saturating_sub(MAX_BATCH + MAX_OVERRUN).max(FRONT),
        );
        let end = less(
            (start + MAX_BATCH + MAX_OVERRUN).min(bytes.len().saturating_sub(BACK)),
            position,
        );
        let hashed = less(end.min(start + MAX_BATCH), start);
        let mut ends = [
            start,
            hashed,
            position,
            less(end, position),
            end,
            end + BACK,
            max_tokens(end - position),
        ];
        if let at @ ..14 = usize::from(!choices.byte()) {
            let by = choices.len(9);
            ends[at / 2] = (ends[at / 2] + at % 2 * 2 * by).saturating_sub(by);
        }
        let [start, hashed, from, to, end, len, room] = ends.map(|it| it as u32);
        let to = choices.pick(&[to, hashed.max(from)]);
        let batch = Batch {
            bytes: &exact(&bytes[..bytes.len().min(len as usize)]),
            hashed: start..hashed,
            parsed: from..to,
            end,
            ends_input: choices.flag(),
            expects_few_matches: choices.flag(),
            were_tokens_few: choices.flag(),
            is_hasty: choices.flag(),
            is_dense: choices.flag(),
            max_distance: [32768, near(choices, BORDERS, 15) as u32][choices.below(2)],
            stamp,
        };
        let (mut random, dearest) = (Random::from(choices), choices.len(8));
        let [distances, short, long] = from_fn(|_| from_fn(|_| random.below(dearest) as u8));
        let (kind, first, count) = (choices.below(8), choices.below(8), choices.below(9));
        let (depth, passes) = (
            choices.pick(&[0, 1, 2, 3, 10, 255]),
            choices.pick(&[0, 1, 2, 3, 9]),
        );
        let (links, is_known) = (
            choices.flag().then_some((&mut links, depth)),
            choices.flag(),
        );
        let known = frequencies(choices);
        let finder = match kind {
            0 => Finder::Nothing,
            1 => Finder::Runs,
            2 => Finder::Samples(&mut tables[first]),
            3 => Finder::Gaps(&mut tables[first]),
            4 => Finder::Everything {
                tables: &mut tables[first.min(count)..count],
                known: is_known.then_some(&known),
                price_per_byte: &mut price_per_byte,
                passes,
                ladder: ladder.first_chunk_mut().unwrap(),
            },
            _ => Finder::Tables(&mut tables[first.min(count)..count]),
        };
        let (mut tokens, scratch) = (
            Vec::with_capacity(room as usize),
            scratch.first_chunk_mut().unwrap(),
        );
        if let Some(parsed) = parse(
            &batch,
            finder,
            links,
            Costs {
                distances,
                short,
                long,
            },
            scratch,
            &mut tokens,
        ) {
            check_tokens(&batch, &tokens, &parsed);
            (
                raw(&tokens),
                parsed.candidates,
                parsed.run_distance,
                parsed.did_links_pay,
                price_per_byte,
            )
                .hash(trace);
            position = parsed.position as usize;
        }
        let distance = batch.max_distance;
        if let Some(stop) = end_of_run(batch.bytes, from..end, distance) {
            let is_alike =
                |at: &u32| batch.bytes[*at as usize] == batch.bytes[(at - distance) as usize];
            assert_eq!(stop - from, (from..end).take_while(is_alike).count() as u32);
        }
    }
}

/// zlib has to accept them if they are for what a block may have.
fn codes(mut choices: Choices<'_>, trace: &mut Trace) {
    let (mut dynamic, is_legal) = (Box::new(Dynamic::UNMADE), choices.below(4) != 0);
    let mut codes = Box::new(Codes {
        first: [0; _],
        second: [0; _],
        end_of_block: 0,
    });
    for _ in 0..2 {
        let (is_made, count) = (is_legal || choices.flag(), choices.len(8));
        let mut frequencies = Box::new(frequencies(&mut Choices::new(choices.split_off(40))));
        let mut bits = Bits {
            value: u64::MAX,
            count,
        };
        if is_legal {
            _ = [286, 287, 318, 319].map(|reserved| frequencies[reserved] = 0);
            for (mut left, symbols) in [32766, 16383].into_iter().zip(frequencies.chunks_mut(288)) {
                for frequency in symbols {
                    *frequency = left.min(*frequency);
                    left -= *frequency;
                }
            }
            (frequencies[256], bits) = (1, Bits { value: 5, count: 3 });
        }
        sum(&frequencies)
            .map(|it| [it.symbols, it.different, it.times_log])
            .hash(trace);
        let planned = if is_made {
            dynamic.make(&frequencies)
        } else {
            0
        };
        let mut block = dynamic.start_block(&mut codes, &mut bits).to_vec();
        (
            planned,
            &block,
            bits.value,
            bits.count,
            codes.first,
            codes.second,
        )
            .hash(trace);
        if is_legal {
            let lengths = (0..29).map(|it| match it {
                ..8 => codes.first[256 + it] % 32,
                28 => codes.first[511] % 32,
                _ => (codes.first[256 + ((4 + it % 4) << (it / 4 - 1))] + 33 - it as u32 / 4) % 32,
            });
            let distances = (0..30).map(|it| {
                codes.second[256 + (it ^ usize::from(it < 2))] + 33 - (it as u32 / 2).max(1)
            });
            let lens = codes.first[..256]
                .iter()
                .chain([&codes.end_of_block])
                .copied();
            let lens = lens
                .chain(lengths)
                .chain([0; 2])
                .chain(distances)
                .zip(*frequencies);
            let symbol_bits: u32 = lens
                .map(|(len, frequency)| len % 32 * u32::from(frequency))
                .sum();
            assert_eq!(
                3 + planned,
                symbol_bits + (8 * block.len() + bits.count) as u32
            );
            let mut end = [0; 16];
            assert!(write(
                &[],
                &codes,
                BorrowedBuf::from(&mut end[..]).unfilled(),
                &mut bits
            ));
            block.extend(end);
            assert_eq!(
                zlib::Inflater::new(-15)
                    .unwrap()
                    .inflate(&mut &block[..], &mut [], 0)
                    .0,
                zlib::STREAM_END
            );
        }
    }
}

fn tokens(mut choices: Choices<'_>, trace: &mut Trace) {
    let (mut random, [shortest, more]) =
        (Random::from(&mut choices), from_fn(|_| choices.below(32)));
    let (len, shift) = (choices.len(12) - 1, choices.below(32));
    let are_valid = shift % 2 == 0;
    let mut code = |valid: [u32; 2]| {
        let code = random.next() & !31 | (shortest + random.below(more + 1)).min(31) as u32;
        let len = (code % 32).clamp(valid[0], valid[1]);
        if are_valid {
            code & !(u32::MAX >> len) & !31 | len
        } else {
            code
        }
    };
    let codes = Box::new(Codes {
        first: from_fn(|_| code([1, 20])),
        second: from_fn(|_| code([13, 27])),
        end_of_block: code([1, 15]),
    });
    let tokens = Box::from_iter(
        (0..len).map(|_| match [(); 2].map(|()| random.next() >> shift) {
            [len, distance] if are_valid => Token::for_match(3 + len % 256, 1 + distance % 32768),
            [len, distance] => Token::for_match(len, distance),
        }),
    );
    let mut frequencies = Box::new([0; _]);
    count(&tokens, &mut frequencies);
    let needed = codes.bits(&tokens) as usize / 8 + 16;
    let mut out = Box::new_uninit_slice(needed.saturating_sub(near(&mut choices, BORDERS, 12)));
    let held = choices.len(8) - 1;
    let value = if are_valid {
        (1 << (held % 16)) - 1
    } else {
        u64::MAX
    };
    let (mut out, mut bits) = (BorrowedBuf::from(&mut *out), Bits { value, count: held });
    let has_fitted = write(&tokens, &codes, out.unfilled(), &mut bits);
    assert!(has_fitted || out.capacity() < needed && out.len() == 0);
    assert_written(out.filled());
    (&frequencies, has_fitted, out.len(), bits.count).hash(trace);
    if !are_valid {
        return print_for_mutants(|| hash(out.filled()));
    }
    let sums = [
        &frequencies[257..286],
        &frequencies[288..318],
        &frequencies[..],
    ];
    assert_eq!(
        sums.map(|it| it.iter().sum::<u16>() as usize),
        [len, len, 2 * len]
    );
    if has_fitted {
        let pair = |&it: &u32| {
            [
                codes.first[it as usize % 512],
                codes.second[it as usize >> 23] | it >> 10 << 19,
            ]
        };
        let all = raw(&tokens)
            .iter()
            .flat_map(pair)
            .chain([codes.end_of_block]);
        let expected = all.flat_map(|code| (32 - code % 32..32).map(move |it| code >> it & 1));
        let written = out
            .filled()
            .iter()
            .flat_map(|&byte| (0..8).map(move |it| u32::from(byte >> it & 1)));
        let left = (0..bits.count).map(|it| (bits.value >> it & 1) as u32);
        assert!(
            written
                .chain(left)
                .eq(repeat_n(1, held % 16).chain(expected))
        );
    }
}

fn run(mut choices: Choices<'_>) {
    place_new_memory(choices.byte().saturating_sub(200).into());
    let (kind, plays_twice, bytes) = (choices.below(8), choices.below(4) == 1, choices.rest());
    let play = |garbage| {
        fill_new_memory(garbage, if plays_twice { 1 << 20 } else { SCRATCH_LEN });
        let mut trace = Trace::default();
        [tokens, codes, codes, batches][kind.min(3)](Choices::new(bytes), &mut trace);
        trace.finish()
    };
    let trace = play(1);
    assert_ne!(trace, 0, "MemorySanitizer looks at it");
    assert!(
        !plays_twice || trace == play(2),
        "it depends on what was in memory"
    );
    print_for_comparison(format_args!("{trace:016x}"));
}
