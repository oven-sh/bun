//! A small program that writes something to compress.

use super::{Random, near};
use crate::Choices;

const LENS: &[usize] = &[
    3, 4, 8, 16, 32, 64, 128, 258, 288, 512, 516, 2048, 4096, 5000, 6656, 8192, 8480, 16384, 16960,
    32506, 32768, 65535,
];

pub fn repeat(out: &mut Vec<u8>, distance: usize, len: usize) {
    let (start, end) = (out.len() - distance, out.len() + len);
    while out.len() < end {
        out.extend_from_within(start..out.len().min(start + end - out.len()));
    }
}

pub fn expand(mut choices: Choices<'_>, max: usize) -> Vec<u8> {
    let mut out = Vec::new();
    while !choices.is_empty() && out.len() < max {
        let (kind, len) = (choices.byte(), near(&mut choices, LENS, 17));
        let (kind, end) = (
            if kind < 230 { kind % 10 } else { 10 },
            max.min(out.len() + len),
        );
        let mut random = Random::from(&mut choices);
        match kind {
            // Like what is in front of the input, and in tables that are clear.
            0 if len % 4 == 0 => out.resize(end, choices.pick(&[0, 0, 255])),
            0 => out.extend((0..len % 64).map(|_| choices.byte())),
            1 if !out.is_empty() => {
                let distance = near(&mut choices, LENS, 16).clamp(1, out.len());
                repeat(&mut out, distance, len);
            }
            1 | 2 => {
                let (first, count) = (choices.byte(), 1 + usize::from(choices.byte()));
                out.resize_with(end, || first.wrapping_add(random.below(count) as u8));
            }
            // Frequencies that make long codewords.
            3 => {
                let (first, spread) = (choices.byte(), 1 + choices.below(8));
                let mut rank =
                    || random.next().leading_zeros() as usize * spread + random.below(spread);
                out.resize_with(end, || first.wrapping_add(rank() as u8));
            }
            // Words, of which some are common.
            4 | 5 => {
                let (words, longest, letters) = (
                    choices.len(12),
                    1 + choices.len(5),
                    choices.pick(&[2, 4, 10, 26, 64, 256]),
                );
                while out.len() < end {
                    let most = 1 + random.below(words);
                    let mut word = Random::new(random.below(most));
                    out.extend(
                        (0..1 + word.below(longest)).map(|_| (97 + word.below(letters)) as u8),
                    );
                    out.extend((kind == 4).then_some(b' '));
                }
            }
            // Matches with noise between them.
            6 | 7 => {
                let [gap, longest, furthest] = [6, 9, 16].map(|log| choices.len(log));
                let is_exact = choices.flag();
                while out.len() < end {
                    out.extend((0..1 + random.below(gap)).map(|_| random.next() as u8));
                    let less = |it: usize, random: &mut Random| {
                        it - if is_exact { 0 } else { random.below(it) }
                    };
                    let distance = less(furthest, &mut random).min(out.len());
                    repeat(&mut out, distance, less(longest, &mut random));
                }
            }
            // Records with a counter.
            8 => {
                let (width, step) = (choices.len(6), choices.len(16) as u32);
                let mut counter = random.next();
                while out.len() < end {
                    counter = counter.wrapping_add(step);
                    out.extend(counter.to_le_bytes().into_iter().chain(0..64).take(width));
                }
            }
            // A match at each position, which is not the rest of the one before.
            10 => {
                let (letters, gram_len): (usize, _) =
                    choices.pick(&[(16, 3), (24, 3), (8, 4), (6, 5), (4, 6), (3, 8)]);
                let (mut before, mut last) = (vec![0; letters.pow(gram_len)], 0);
                while out.len() < end {
                    let next = last * letters + random.below(letters);
                    let (first, gram) = (1 + next / before.len(), next % before.len());
                    if before[gram] != first || random.below(64) == 0 {
                        (before[gram], last) = (first, gram);
                        out.push((gram % letters * 11) as u8);
                    }
                }
            }
            // A copy with flaws.
            _ => {
                let (start, gap) = (out.len(), choices.len(10));
                out.push(0);
                let distance = near(&mut choices, LENS, 16).clamp(1, out.len());
                repeat(&mut out, distance, len);
                out[start..]
                    .iter_mut()
                    .step_by(gap)
                    .for_each(|it| *it = random.next() as u8);
            }
        }
        out.truncate(end);
    }
    out
}
