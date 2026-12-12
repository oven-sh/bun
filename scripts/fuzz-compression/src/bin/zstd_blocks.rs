//! What the encoder makes of sequences, for ones that no search of a small input would find.
#![no_main]
#![feature(
    adt_const_params,
    allocator_ext,
    hint_prefetch,
    stmt_expr_attributes,
    vec_push_within_capacity
)]
#![allow(
    dead_code,
    unused_imports,
    unexpected_cfgs,
    reason = "the rest of the encoder"
)]

use std::sync::LazyLock;

use bun_zstd_decoder::{Error, Output};
use fuzz_compression::allocator::{fill_new_memory, unguarded};
use fuzz_compression::zstd::model::{self, BLOCK_MAX, CODES, FRAME_MAGIC, base_and_bits};
use fuzz_compression::zstd::{Noise, frames, inputs, reference};
use fuzz_compression::{Choices, exact, fuzz, print_for_comparison};

#[path = "../../../../src/zstd/encoder"]
mod encoder {
    pub mod block;
    pub mod bytes;
    pub mod dictionary;
    pub mod entropy;
    pub mod levels;
    pub mod matches;
    pub mod parameters;
    pub mod post_split;
    pub mod sequences;
    pub mod sub_blocks;
    pub mod vec;
    pub mod window;
}
use block::{BlockWriter, Content};
use encoder::*;
use parameters::{Purpose, Request};
use sequences::{CodeCounts, OffsetValue, Repeats, Sequences};

fuzz!(run);

fn worst_case_len(len: usize) -> usize {
    bun_zstd::compress_bound(len).unwrap()
}

/// As far as the indices of the encoder go. Each megabyte is another view of the same two.
static FAR: LazyLock<&[u8]> = LazyLock::new(|| {
    let (mut noise, mut bytes, len) = (Noise::new(0), Vec::new(), window::INDEX_MAX as usize);
    noise.append(&mut bytes, 2 << 20);
    // SAFETY: it only replaces what it has mapped.
    unsafe {
        let file = libc::memfd_create(c"far".as_ptr(), 0);
        assert_eq!(
            libc::write(file, bytes.as_ptr().cast(), bytes.len()),
            2 << 20
        );
        let all = libc::mmap(
            0 as _,
            len + 4096,
            libc::PROT_NONE,
            libc::MAP_PRIVATE | libc::MAP_ANONYMOUS,
            -1,
            0,
        );
        for part in (0..len).step_by(1 << 20).map(|it| all.add(it)) {
            let (flags, from) = (
                libc::MAP_SHARED | libc::MAP_FIXED,
                4096 * noise.below(256) as i64,
            );
            assert_eq!(
                libc::mmap(part, 1 << 20, libc::PROT_READ, flags, file, from),
                part
            );
        }
        std::slice::from_raw_parts(all.cast(), len)
    }
});

/// Codes, each as often as it is to occur.
fn lottery(choices: &mut Choices<'_>, kind: usize) -> Vec<usize> {
    let mut codes = vec![choices.below(CODES[kind])];
    for _ in 0..choices.below(6) {
        let (first, count, times) = (choices.below(CODES[kind]), choices.len(6), choices.len(8));
        (first..CODES[kind].min(first + count))
            .for_each(|code| codes.resize(codes.len() + times, code));
    }
    codes
}

/// Appends what they stand for to `content`.
fn add_sequences(
    choices: &mut Choices<'_>,
    dictionary: &model::Dictionary<'_>,
    end: usize,
    content: &mut Vec<u8>,
    sequences: &mut Sequences,
    repeats: &mut Repeats,
) {
    let history = &dictionary.bytes[dictionary.bytes.len() - dictionary.content_len..];
    let (lotteries, symbols) = (
        [0, 1, 2].map(|it| lottery(choices, it)),
        inputs::alphabet(choices, dictionary),
    );
    let (style, mut noise) = (choices.byte(), Noise::new(choices.byte().into()));
    let count =
        (choices.len(16) - 1).min(0x7EFE + usize::from(style >> 3).pow(1 + u32::from(style >> 5)));
    for index in 0..if style / 8 % 4 == 0 {
        lotteries[count % 3].len()
    } else {
        count
    } {
        let [literal_len, value, match_len] = [0, 1, 2].map(|kind| {
            let codes = &lotteries[kind];
            let code = if style >> kind & 1 == 0 {
                noise.pick(codes)
            } else {
                codes[index * 7919 % codes.len()]
            };
            let (base, bits) = base_and_bits(kind, code);
            base + [
                noise.below(1 << bits),
                0,
                (1 << bits) - 1,
                noise.len(bits as usize),
            ][usize::from(style >> 6)]
        });
        let (at, value) = (content.len() + literal_len, OffsetValue(value as u32));
        let offset = repeats.resolve(value, literal_len != 0) as usize;
        if at + match_len > end || !(1..=history.len() + at).contains(&offset) {
            continue;
        }
        content.extend((0..literal_len).map(|_| symbols[noise.below(4096)]));
        for from in (history.len() + at - offset..).take(match_len) {
            content.push(
                *history
                    .get(from)
                    .unwrap_or_else(|| &content[from - history.len()]),
            );
        }
        sequences.push(literal_len as u32, value, match_len as u32);
        *repeats = repeats.after(value, literal_len != 0);
    }
}

/// The search in stages only promises which codes occur, and how many there are.
fn blur(counts: &mut CodeCounts, noise: &mut Noise) {
    for _ in 0..99 {
        let from = noise.below(192);
        let to = from / 64 * 64 + noise.below(64);
        let moved = if counts[to] == 0 {
            0
        } else {
            noise.below(counts[from] as usize) as u32
        };
        counts[from] -= moved;
        counts[to] += moved;
    }
}

fn run(mut choices: Choices<'_>) {
    let (way, mut request, mut noise) = (
        choices.byte(),
        Request::new(3),
        Noise::new(choices.byte().into()),
    );
    request.set(107, 1 + choices.below(9) as i32).unwrap();
    request.set(106, choices.below(2) as i32).unwrap();
    let tuning = request.tuning(None, Purpose::Frame { dictionary_len: 0 });
    let (block_max, target_len) = (BLOCK_MAX >> choices.below(8), 1339 + choices.len(14));
    let bytes = vec::shared(unguarded(|| frames::dictionary(&mut choices, 1 << 18))).unwrap();
    let bytes_or_far = if bytes.is_empty() {
        &FAR[choices.len(31) - 1..]
    } else {
        &bytes[..]
    };
    let Ok(dictionary) = unguarded(|| model::Dictionary::new(bytes_or_far)) else {
        return;
    };
    fill_new_memory(way, 1 << 20);
    let (mut writer, mut sequences) = (BlockWriter::new(), Sequences::new());
    let loaded = dictionary::Dictionary::new(&bytes, &Request::new(1)).unwrap();
    writer.entropy.copy_from(&loaded.entropy).unwrap();
    writer.repeats = loaded.repeats;

    let (mut frame, mut content) = unguarded(|| {
        (
            [&FRAME_MAGIC[..], &[0, 20 << 3]].concat(),
            Vec::with_capacity(9 * block_max),
        )
    });
    for number in 0.. {
        let (start, mut repeats) = (content.len(), writer.repeats);
        sequences.clear_for(block_max, 3).unwrap();
        for _ in 0..1 + choices.below(3) {
            let end = start + block_max;
            unguarded(|| {
                add_sequences(
                    &mut choices,
                    &dictionary,
                    end,
                    &mut content,
                    &mut sequences,
                    &mut repeats,
                )
            });
        }
        let matched_len = content.len() - start;
        let last_len = (choices.len(17) - 1)
            .max(7usize.saturating_sub(matched_len))
            .min(block_max - matched_len);
        let symbols = inputs::alphabet(&mut choices, &dictionary);
        content.extend((0..last_len).map(|_| symbols[noise.below(4096)]));
        let (bytes, is_last) = (exact(&content[start..]), choices.is_empty() || number == 8);

        let pieces = if way % 4 == 0 {
            (bytes.len() >> (way / 16)).clamp(2, 15)
        } else {
            0
        };
        sequences
            .finish(&bytes, matched_len as u32, pieces)
            .unwrap();
        if way % 4 != 0 && way >= 128 {
            blur(&mut sequences.counts, &mut noise);
        }
        let enough = worst_case_len(bytes.len()) + 3 * pieces;
        let mut room = vec![
            0;
            if noise.below(16) == 0 {
                noise.below(enough) >> noise.below(9)
            } else {
                enough
            }
        ];
        let mut out = Output::slice(&mut room);
        let (list, literals, counts) = (&sequences.list, sequences.literals(), &sequences.counts);
        let block = Content {
            bytes: &bytes,
            sequences: list,
            literals,
            counts,
            repeats,
        };
        let result = match way % 4 {
            0 => post_split::write(
                &mut writer,
                &bytes,
                &mut sequences,
                &tuning,
                is_last,
                &mut out,
            ),
            1 => sub_blocks::write(&mut writer, &block, &tuning, target_len, is_last, &mut out),
            _ => writer.write(&block, &tuning, is_last, &mut out),
        };
        let written = out.written();
        drop(out);
        if result == Err(Error::DstSizeTooSmall) && room.len() < enough {
            content.truncate(start);
            frame.extend([1, 0, 0]);
            break;
        }
        result.unwrap();
        assert!(written <= bytes.len() + 3 * pieces.max(1));
        unguarded(|| frame.extend(&room[..written]));
        writer.is_at_start = false;
        writer.distrust_offset_table();
        if is_last {
            break;
        }
    }

    unguarded(|| {
        let decoded = model::decode(&mut frame, &dictionary, content.len(), false);
        assert!(
            decoded.flaw.is_none() && !decoded.is_unorthodox && decoded.content == content,
            "{:?}",
            decoded.flaw
        );
        assert!(
            reference::decompress_with(dictionary.bytes, &frame, content.len()).unwrap() == content
        );
    });
    let (mut ours, dictionary) = (
        vec![0; content.len()],
        bun_zstd_decoder::Dictionary::new(dictionary.bytes).unwrap(),
    );
    bun_zstd_decoder::decompress(
        &exact(&frame),
        &mut Output::slice(&mut ours),
        Some(&dictionary),
    )
    .unwrap();
    assert!(ours == content);
    print_for_comparison(format_args!("{:x}", reference::hash(&frame)));
}
