//! Expands a test case to something to compress.

use super::Noise;
use super::model::Dictionary;
use crate::Choices;

fn repeat(all: &mut Vec<u8>, distance: usize, len: usize) {
    let (from, end) = (all.len() - distance.clamp(1, all.len()), all.len() + len);
    while all.len() < end {
        all.extend_from_within(from..from + (end - all.len()).min(all.len() - from));
    }
}

/// By 12 bits of noise.
pub fn alphabet(choices: &mut Choices<'_>, dictionary: &Dictionary<'_>) -> [u8; 4096] {
    let (style, first, count) = (choices.byte(), choices.byte(), 256 - choices.below(256));
    let tree = dictionary.entropy.tree.as_ref();
    std::array::from_fn(|it| match (style % 8, tree) {
        (0, Some(tree)) => tree.rows[it % tree.rows.len()].0,
        (1, Some(tree)) => tree.rows[it % tree.rows.len() * count / 256].0,
        (..3, _) => b' ' + (it * it * (count % 95 + 1) >> 24) as u8,
        (3, _) if style >= 192 => (it % 256).min(count - 1) as u8,
        (3, _) => first.wrapping_add((it % count) as u8),
        (4, _) => first.wrapping_add((it * it * it * count >> 36) as u8),
        (5, _) => first.wrapping_add((it + 1).trailing_zeros() as u8 * (style / 16 + 1)),
        (6, _) => first.wrapping_add(if it < count { it as u8 } else { 0 }),
        _ => first.wrapping_mul(((it * count) >> 12) as u8),
    })
}

/// About `len_max` bytes at most. Some repeat what is in `dictionary`.
pub fn input(choices: &mut Choices<'_>, dictionary: &Dictionary<'_>, len_max: usize) -> Vec<u8> {
    let mut all = [&[0], dictionary.bytes].concat();
    let (start, log_max) = (all.len(), len_max.ilog2() as usize);
    let mut symbols = alphabet(choices, dictionary);
    while !choices.is_empty() && all.len() - start < len_max {
        let (kind, so_far) = (choices.byte(), all.len() - start);
        let len = match kind / 16 {
            0..4 => choices.len(9),
            4..6 => {
                (so_far + 1).next_multiple_of(1 << choices.below(log_max + 1)) - so_far
                    + choices.below(64)
            }
            6..8 => {
                (so_far + 64).next_multiple_of(1 << choices.below(log_max + 1))
                    - so_far
                    - choices.below(64)
            }
            _ => choices.len(log_max),
        };
        let (end, mut noise) = (all.len() + len, Noise::new(choices.byte().into()));
        let literals = |all: &mut Vec<u8>, noise: &mut Noise, len: usize| {
            all.extend((0..len).map(|_| symbols[noise.below(4096)]));
        };
        match kind % 16 {
            0 => all.extend((0..len % 32).map(|_| choices.byte())),
            1 => noise.append(&mut all, len),
            2 => literals(&mut all, &mut noise, len),
            3 => symbols = alphabet(choices, dictionary),
            4 => repeat(&mut all, choices.len(log_max), len),
            5 => repeat(
                &mut all,
                ((1 << choices.below(log_max + 1)) + choices.below(32)).saturating_sub(16),
                len,
            ),
            6 => repeat(
                &mut all,
                (so_far + choices.below(64)).saturating_sub(32),
                len,
            ),
            7 => repeat(&mut all, so_far + choices.len(18), len),
            8 | 9 => {
                let (words, longest) = (choices.len(12), 2 + choices.below(40));
                while all.len() < end {
                    let some = noise.below(words) + 1;
                    let word = noise.below(some);
                    literals(&mut all, &mut Noise::new(word), 1 + word % longest);
                }
            }
            10 | 11 => {
                let (distances, spacing) = ([0; 4].map(|_| choices.len(log_max)), choices.below(9));
                while all.len() < end {
                    let (distance, len, changed) = (
                        noise.pick(&distances),
                        noise.below(4 << spacing),
                        noise.below(4),
                    );
                    repeat(&mut all, distance, len);
                    literals(&mut all, &mut noise, changed);
                }
            }
            12 => {
                let (width, step, mut value) = (1 + choices.below(8), choices.len(20), 0usize);
                while all.len() < end {
                    value = value.wrapping_add(step + noise.below(1 + usize::from(kind / 16)));
                    all.extend(&value.to_le_bytes()[..width]);
                }
            }
            _ => {
                let (logs, shortest) = (
                    [9, log_max + 1, 9].map(|it| choices.below(it)),
                    2 + choices.below(8),
                );
                while all.len() < end {
                    let [len, distance, more] = logs.map(|it| {
                        if kind % 2 == 0 {
                            noise.len(it)
                        } else {
                            noise.below(1 << it)
                        }
                    });
                    literals(&mut all, &mut noise, len);
                    repeat(&mut all, distance, shortest + more);
                }
            }
        }
        all.truncate(end);
    }
    all.split_off(start)
}
