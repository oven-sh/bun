//! Turns a test case into something to compress.

use super::{Program, reference};

/// Appends to `out`, which may have a dictionary, as long as it is shorter than `max`.
pub fn append_part(program: &mut Program<'_>, out: &mut Vec<u8>, max: usize) {
    let (kind, len) = (program.byte(), program.len());
    let border = 1 << (10 + kind % 16);
    let len = match kind / 16 {
        14 => (border - out.len() % border + len % 64).saturating_sub(32),
        _ => len,
    };
    let end = max.min(out.len() + len);
    let repeat = |out: &mut Vec<u8>, distance: usize, end: usize| {
        let start = out.len().saturating_sub(distance);
        while (start + 1..end).contains(&out.len()) {
            out.extend_from_within(start..out.len().min(start + end - out.len()));
        }
    };
    if kind < 32 {
        out.extend_from_slice(program.0.split_off(..program.0.len().min(len)).unwrap());
        out.truncate(end);
        return;
    }
    let (size, mut random) = (1 + program.len(), program.random());
    let (low, span) = (random.below(256), random.len(256));
    while out.len() < end {
        let before = out.len();
        match kind / 16 {
            2 if kind % 16 == 15 => repeat(out, size * 32, end),
            2 | 14 => repeat(out, size, end),
            3 => repeat(out, (border + size % 64).saturating_sub(48), end),
            4 => out.extend((before..end).map(|_| random.next() as u8)),
            5 => out.extend((before..end).map(|_| (low + random.below(span)) as u8)),
            6 => out.extend((before..end).map(|_| (low + random.len(span)) as u8)),
            7 if kind % 2 == 0 => out
                .push((low + random.below(span) * usize::from(random.below(16) <= size % 8)) as u8),
            7 => out
                .extend((before..end).map(|_| (low as u32 + random.next().trailing_zeros()) as u8)),
            8 => out.extend_from_slice(&reference::all_words()[size % 120_000..]),
            9 => {
                let length = 3 + random.len(21);
                let bits = reference::index_bits(length);
                let transform = random.len(reference::TRANSFORMS) - 1;
                reference::append_word(
                    length,
                    transform << bits | random.below(size.min(1 << bits)),
                    out,
                );
            }
            10 | 11 => {
                out.extend(
                    (0..random.len(1 << kind % 8) - 1).map(|_| (low + random.below(span)) as u8),
                );
                let distance = if kind % 16 < 8 {
                    random.len(size)
                } else {
                    1 + random.below(size)
                };
                repeat(out, distance, out.len() + random.len(4 << kind / 2 % 12));
            }
            12 => {
                repeat(out, size, before + random.len(1 << kind % 16));
                out.push(random.next() as u8);
            }
            13 => {
                let value = (before / (1 + kind % 8) * size + random.below(span)) as u64;
                out.extend_from_slice(&value.to_le_bytes()[..1 + kind % 8]);
            }
            _ => {
                let letter =
                    char::from_u32((size % 0x2_0000 + random.len(span * 4)) as u32).unwrap_or(' ');
                out.extend_from_slice(letter.encode_utf8(&mut [0; 4]).as_bytes());
            }
        }
        if out.len() == before {
            out.push(low as u8);
        }
    }
    out.truncate(end);
}
