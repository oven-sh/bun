#![no_main]
#![feature(alloc_slice_into_array)]
//! Whatever safe code passes to `bun_highway::{brotli, brotli_quick}`, the worst that happens is a panic.

use bun_highway::brotli::{self, Chunk, LEAF_SLACK, MATCH_CHUNK, MATCH_RING, MATCH_SCRATCH, Rung};
use bun_highway::brotli_quick::*;
use fuzz_compression::allocator::{fill_new_memory, place_new_memory, unguarded};
use fuzz_compression::brotli::{Program, Random, print_hash, reference, require, texts};
use fuzz_compression::{Choices, dump, exact, fuzz, race};
use std::array::from_fn;
use std::sync::LazyLock;

fuzz!(run);

fn run(mut choices: Choices<'_>) {
    std::panic::set_hook(Box::new(|it| dump(&[], &it.location())));
    race::plan(choices.below(1 << 39) as u64);
    fill_new_memory(choices.byte(), 4 << 20);
    place_new_memory(choices.byte().saturating_sub(128).into());
    let (kind, program) = (choices.byte(), choices.rest());
    _ = std::panic::catch_unwind(|| match kind % 16 {
        0 => find_switches(&mut Program(program)),
        1 => sort_leaves(&mut Program(program)),
        2 => compare(&mut Program(program)),
        3..6 => find_matches(&mut Program(program)),
        _ => quick(&mut Program(program)),
    });
}

fn numbers<T>(program: &mut Program<'_>, len: usize, convert: fn(usize) -> T) -> Box<[T]> {
    let (max, mut random) = (1 + program.any() / 2, program.random());
    (0..len).map(|_| convert(max - random.len(max))).collect()
}

fn text(program: &mut Program<'_>, max: usize) -> Vec<u8> {
    let mut text = Vec::new();
    unguarded(|| (0..program.byte() % 8).for_each(|_| texts::append_part(program, &mut text, max)));
    text
}

fn print(result: &dyn std::fmt::Debug) {
    print_hash(unguarded(|| format!("{result:?}")).as_bytes());
}

fn find_switches(program: &mut Program<'_>) {
    let [len, stride, groups, rows, spare] = [
        program.len() % 3000,
        program.any(),
        program.byte() % 6,
        program.len() % 3000,
        program.byte() % 4,
    ];
    let (symbols, costs) = (
        numbers(program, len, |it| it as u16),
        numbers(program, 16 * rows, |it| it as u16),
    );
    let mut bits = vec![[0; 2]; (len / stride.max(1) * groups + spare).saturating_sub(1)];
    brotli::find_switches(
        &symbols,
        stride,
        costs.as_chunks().0,
        groups,
        program.word() as u16,
        &mut bits,
    );
    print(&bits);
}

fn sort_leaves(program: &mut Program<'_>) {
    let [count, spare, more] = [program.word() % 720, program.byte() % 4, program.byte() % 4];
    let mut leaves = numbers(program, count + LEAF_SLACK - 1 + spare, |it| {
        (it as u64) << 32
    });
    (0..).zip(&mut leaves).for_each(|(index, it)| *it |= index);
    let (mut sorted, like_shell_sort) = (
        vec![0; count + LEAF_SLACK - 1 + more],
        program.byte() % 2 == 0,
    );
    if brotli::sort_leaves(&leaves, count, like_shell_sort, &mut sorted) {
        for gap in if like_shell_sort {
            &[132, 57, 23, 10, 4, 1][..]
        } else {
            &[1]
        } {
            for mut at in *gap..count {
                while at >= *gap && leaves[at] >> 32 < leaves[at - gap] >> 32 {
                    leaves.swap(at, at - gap);
                    at -= gap;
                }
            }
        }
        require(sorted[..count] == leaves[..count]);
    }
}

fn compare(program: &mut Program<'_>) {
    let bytes = exact(&text(program, 1 << 12));
    let [a, b, mask] = [(); 3].map(|()| bytes.len().wrapping_sub(program.any()) as u32);
    let distances = [(); 4].map(|()| program.any() as i32);
    print(&[
        brotli::differences(&bytes, a, b),
        brotli::short_codes(&bytes, mask, a, (b as u16).to_le_bytes(), &distances),
        looks_binary(&bytes).into(),
    ]);
    let [at_a, at_b] = [a, b].map(|it| bytes.get(it as usize..it as usize + 32));
    let differs = |it| at_a.zip(at_b).is_none_or(|(a, b)| a[it] != b[it]);
    require(u64::from(brotli::differences(&bytes, a, b)) == bits(32, differs));
    inlined(program);
}

fn bits(count: usize, is_set: impl Fn(usize) -> bool) -> u64 {
    (0..count).map(|it| u64::from(is_set(it)) << it).sum()
}

fn array<T, const N: usize>(program: &mut Program<'_>, convert: fn(usize) -> T) -> Box<[T; N]> {
    numbers(program, N, convert).into_array().ok().unwrap()
}

/// Against plain loops.
fn inlined(program: &mut Program<'_>) {
    let [first, second] = [(); 2].map(|()| program.any() as i32);
    let [word, changes, bytes] = [(); 3].map(|()| array(program, |it| 88u8.wrapping_add(it as u8)));
    let spelled = |it: usize| word[it] ^ (changes[it] * u8::from(word[it].is_ascii_lowercase()));
    let bytes = Box::new(from_fn(|it| {
        if bytes[it] % 2 == 0 {
            spelled(it)
        } else {
            word[it]
        }
    }));
    let found = brotli::differences_in_case(&word, &changes, &bytes);
    require(u64::from(found) == bits(32, |it| spelled(it) != bytes[it]));

    let (all, tags) = (
        array(program, |it| it as u16),
        array(program, |it| it as u16),
    );
    let tags = Box::new(tags.map(|it| {
        if it % 2 == 0 {
            all[usize::from(it / 2 % 16)] >> 2
        } else {
            it
        }
    }));
    require(
        u64::from(brotli::tagged(&all, &tags)) == bits(16, |it| tags.contains(&(all[it] >> 2))),
    );

    let bar = |it| it as i32 % 2 * i32::MAX;
    let ([mut costs, added], barred) = (
        [(); 2].map(|()| array(program, |it| it as i32)),
        array(program, bar),
    );
    let (four, is_set) = (array(program, |it: usize| it as i32), second % 2 != 0);
    let lowered = from_fn(|it| {
        let own = four[if is_set { it.min(3) } else { 3 }];
        costs[it].min(own.wrapping_add(first).wrapping_add(added[it]) | barred[it])
    });
    brotli::lower(
        &mut costs,
        &added,
        &barred,
        &four,
        first,
        -i32::from(is_set),
    );
    require(*costs == lowered);

    let [a, b, barred] = [costs, added, barred].map(|it| Box::new(*it.first_chunk().unwrap()));
    let limit = a.iter().min().unwrap().wrapping_add(second % 2);
    require(brotli::all_above(&a, limit) == a.iter().all(|&it| it > limit));
    let sums = (0..8).map(|it| a[it].wrapping_add(b[it]) & !7 | it as i32 | barred[it]);
    require(Some(brotli::least_sum(&a, &b, &barred)) == sums.min());

    let distance = four[first as usize % 4].wrapping_add(second % 5);
    let codes = [0, 1].map(|it| [-1, 1, -2, 2, -3, 3].map(|by| four[it].wrapping_add(by)));
    let code = four
        .iter()
        .chain(codes.as_flattened())
        .position(|&it| it == distance);
    require(brotli::short_code_for(distance, &four) as usize == code.unwrap_or(32));
    let mut pushed = Box::new([0; 4]);
    brotli::push_front(&four, first, is_set, &mut pushed);
    require(
        *pushed
            == if is_set {
                [first, four[0], four[1], four[2]]
            } else {
                *four
            },
    );

    let row = |it: usize| [39, 40, 38, 0].map(|by| it.rotate_left(by) as i64);
    let [mut starts, mut matches] = [(); 2].map(|()| array(program, row));
    let (old, mut known) = (starts[0], Box::new(starts[0]));
    let new = Box::new(from_fn(|it| {
        if first >> it & 1 == 0 {
            old[it]
        } else {
            starts[1][it]
        }
    }));
    let same = brotli::replace_matches(&mut known, &new);
    require(u64::from(same) == bits(8, |it| old[it / 2] == new[it / 2]) && known == new);

    let (mut latest, mut summaries) = (matches[63], Box::new([0; 64]));
    let spread = starts.map(|it| {
        latest = from_fn(|class| latest[class].max(it[class]));
        latest
    });
    let expected: [_; 64] = from_fn(|it| {
        let place = first.wrapping_add(it as i32);
        let record = |classes| {
            spread[it][..classes]
                .iter()
                .fold(place, |most, &it| most.max((it >> 39) as i32))
        };
        let longer = bits(8, |it| it % 2 == 0 && record(it / 2 + 1) > record(it / 2));
        (record(4).wrapping_sub(place).wrapping_add(1), longer as u32)
    });
    let short = brotli::spread_matches(&mut starts, &mut matches, first, second, &mut summaries);
    require(
        *starts == [[0; 4]; 64]
            && *matches == spread
            && short == bits(64, |it| expected[it].0 < second),
    );
    require(*summaries == expected.map(|it| (it.0 as u32) << 8 | it.1));

    let [counts, old, signs, a, b, c] = [(); 6].map(|()| *array(program, |it| it as u32));
    let (signs, added) = (signs.map(|it: u32| (it % 2).wrapping_neg()), first as u32);
    let new: [_; 8] = from_fn(|it| counts[it].wrapping_add(added.wrapping_mul(signs[it] | 1)));
    let mask = if new.iter().all(|&it| it <= 0x7FFF) {
        0x7FFF
    } else {
        u32::MAX
    };
    let (mut products, mut sums) = (Box::new([0; 8]), Box::new([a, b, c]));
    brotli::tally(
        &Box::new([counts, old]),
        added,
        &Box::new(signs),
        mask,
        &mut products,
        &mut sums,
    );
    for (it, new) in new.into_iter().enumerate() {
        let exact = 16. * f64::from(new) * f64::from(new.max(1)).log2();
        require(
            new >> 20 != 0 || (exact - f64::from(products[it])).abs() <= 2. + f64::from(new) / 4.,
        );
        let used = b[it]
            .wrapping_add((new != 0).into())
            .wrapping_sub((counts[it] != 0).into());
        require(
            sums.map(|sum| sum[it])
                == [
                    a[it].wrapping_add(products[it]).wrapping_sub(old[it]),
                    used,
                    c[it].max(new),
                ],
        );
    }
    print(&products);
}

fn find_matches(program: &mut Program<'_>) {
    let ring = exact(&text(program, 1 << 14));
    let rung = |_| Rung {
        length: 3 + program.byte() as u32 % 127,
        level: program.byte() as u32 % 21 / 4,
        start: program.byte() as u32,
        size_bits: program.byte() as u32 % 12,
        next: program.any() as u32,
    };
    let mut rungs: Box<[_]> = (0..ring.len() % 8 + 1).map(rung).collect();
    rungs.sort_by_key(|it| it.length);
    let len = rungs
        .iter()
        .map(|it| it.start + (1 << it.size_bits))
        .max()
        .unwrap() as usize
        - program.byte() / 250;
    let mut tables = numbers(program, len, |it| it as u64 % (1 << 32) * 0x1_0000_0001);
    let mut scratch = numbers(program, MATCH_SCRATCH, |it| {
        (it as u64).wrapping_mul(0x1_0001_0001_0001)
    });
    let (mut starts, mut from) = (Box::new([[0; 4]; MATCH_RING]), 0);
    while !program.0.is_empty() {
        let (wild, len) = (program.byte(), ring.len() as u32);
        let mut field = |bit: usize, usual: u32| {
            if wild >> bit & 1 == 0 {
                usual
            } else {
                usual.wrapping_sub(program.any() as u32)
            }
        };
        from = field(0, from);
        let chunk = Chunk {
            ring_mask: field(1, u32::MAX),
            from,
            to: field(2, from.wrapping_add(MATCH_CHUNK as u32)),
            floor: field(3, 0),
            end: field(4, len),
            origin: field(5, 0),
            max_distance: field(6, len),
            position_bits: field(7, 20) % 33,
            classes: [16, 256, 4096].map(|it| field(5, it) as i32),
        };
        let scratch = scratch.as_mut_array().unwrap();
        race::while_changing(&*ring, || {
            brotli::find_matches(&ring, &chunk, &mut rungs, &mut tables, scratch, &mut starts)
        });
        print(
            &starts
                .as_flattened()
                .iter()
                .fold(0, |all: i64, it| all.rotate_left(1) ^ it),
        );
        from = chunk.to;
    }
}

/// Nearly everything that starts like a word passes for one.
static FORMATS: LazyLock<[Format; 4]> = LazyLock::new(|| {
    let dictionary = [reference::all_words(), &[0; 40]]
        .concat()
        .into_boxed_slice();
    let dictionary: &[u8; _] = Box::leak(dictionary).as_array().unwrap();
    from_fn(|seed| {
        let mut random = Random(seed as u64);
        let words = Box::leak(Box::new(Words {
            first_four: [[32; _]; _],
            buckets: [[(); _]; _].map(|row| row.map(|()| random.next() as u32)),
            next_four: [(); _].map(|()| {
                (random.next() as u32).unbounded_shr(8 * (2 + seed + random.below(3)) as u32)
            }),
            transforms: [[[(); _]; _]; _]
                .map(|it| it.map(|it| it.map(|()| 121 - random.len(121) as u8))),
            packed: [(); _].map(|()| {
                random.next() as u16 & !31
                    | [0, 4, 24, 3 + random.len(21) as u16][random.len(4) % 4]
            }),
            omit_last: [120; _],
        }));
        let few = (0..4096).map(|it| [0, 3, 6, 9].map(|shift| b" aA.e\xC3z0"[it >> shift & 7]));
        for four in dictionary
            .array_windows()
            .copied()
            .chain(few.filter(|_| seed % 2 == 0))
        {
            let four = u32::from_le_bytes(four) | 32;
            words.first_four[(four.wrapping_mul(0x1E35_A7BD) >> (32 - WORD_ROW_BITS)) as usize]
                [random.below(8)] = four;
        }
        Format::new(
            words,
            dictionary,
            &[[[(); _]; _]; _].map(|it| it.map(|it| it.map(|()| random.below(64) as u8))),
        )
    })
});

fn settings(program: &mut Program<'_>) -> Settings {
    let (gram, postfix_bits) = (
        3 + program.byte() % 6,
        [(); 3].map(|()| program.byte() as u32 % 4),
    );
    let (direct_codes, groups) = (
        program.byte().saturating_sub(135) as u32,
        [48, 48, 51, 30 + program.byte() as u32 % 32],
    );
    let wild = program.word();
    let mut bit = 0;
    let mut field = |usual: u32| {
        bit += 1;
        if wild >> bit & 1 == 0 {
            usual
        } else {
            program.any() as u32
        }
    };
    Settings {
        table_bits: [field(12) % 17, field(13) % 17, field(14) % 17],
        grams: [gram, gram + wild % (25 - gram), 24 - wild / 7 % (25 - gram)].map(|it| it as u32),
        table_count: 1 + wild as u32 % 3,
        landmark_bits: field(8) % 12,
        seam_bits: field(8) % 12,
        sparsity: [0, 0, 0, 3, 4, 5][wild / 3 % 6],
        few_matches: field(8),
        repeat_gain: field(32),
        word_toll: field(0),
        join_toll: field(6) % 256,
        position_bits: 12 + field(10) % 19,
        max_backward: 512 + field(1 << 22) % ((1 << 30) - 512),
        first_word: field(1),
        postfix_bits,
        direct_codes,
        distance_symbols: postfix_bits
            .map(|it| 544.min(16 + direct_codes + (groups[gram % 4] << it))),
        distance_symbol_bits: [wild as u32 % 12; 3],
        max_trees: 8 - wild as u32 / 5 % 8,
        min_insert: field(0) % 1025,
        haste: field(40) % 1026,
        max_size: field(790),
    }
}

fn quick(program: &mut Program<'_>) {
    let mut spare = Spare::default();
    let texts = [(); 2].map(|()| text(program, 1 << 17));
    while !program.0.is_empty() {
        let (format, distances) = (program.byte(), [(); 4].map(|()| program.any() as u32));
        let mut compressor = Compressor::new(&FORMATS[format % 4], distances, format < 128, spare);
        compressor.configure(&settings(program)).unwrap();
        let (mut layout, mut base, mut at) = ([0; 2], 0, 0);
        loop {
            let (step, len) = (program.byte(), program.len());
            let text = &texts[step / 224];
            let end = (at + len).min(text.len().saturating_sub(PADDING_AFTER));
            let bytes = exact(&text[..text.len().min(end + PADDING_AFTER)]);
            let [origin, dictionary_end] = layout;
            let input = Input {
                bytes: &bytes,
                origin,
                dictionary_end,
                base,
                stream_offset: (format as u32 % 8 / 7) << (format / 8),
            };
            let write = |compressor: &mut Compressor, ready: &Ready| {
                if ready.is_compressible {
                    let mut out = Vec::with_capacity(compressor.max_written() + 1);
                    out.extend([0; 2]);
                    compressor.write(len, &mut out, 8 + step % 8);
                    print_hash(&out);
                }
            };
            match step % 16 {
                0 => break,
                1 if compressor.is_paused() => compressor.configure(&settings(program)).unwrap(),
                2 if compressor.is_paused() => compressor.shrink(),
                _ if compressor.is_paused() => {
                    at = if step % 4 == 0 {
                        len % (text.len() + 1)
                    } else {
                        at
                    };
                    layout = [step / 16 % 4, step / 64]
                        .map(|it| [0, 0, at, at.saturating_sub(program.len())][it]);
                    compressor
                        .resume(at, [usize::MAX, text.len(), at + len][step % 3])
                        .unwrap();
                }
                1 => compressor.forget_distances(),
                2 => base = (program.any() as u64).wrapping_sub(at as u64),
                3 => compressor.pause(),
                4 | 5 => {
                    let start = origin.max(MIN_BEFORE) + program.len() % 4096 * (step % 2);
                    race::while_changing(&*bytes, || compressor.index(&input, start.min(end)..end));
                }
                kind => race::while_changing(&*bytes, || {
                    while let Some(ready) = compressor.parse(&input, end) {
                        write(&mut compressor, &ready);
                    }
                    at = end;
                    if kind >= 11 {
                        at += [0, PADDING_AFTER, len % PADDING_AFTER][kind % 3];
                        loop {
                            let ready = compressor.close(&input, at);
                            write(&mut compressor, &ready);
                            if ready.end == at {
                                break;
                            }
                        }
                    }
                    if kind >= 13 {
                        compressor.pause();
                    }
                }),
            }
        }
        spare = compressor.into_spare();
    }
}
