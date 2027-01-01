//! What the targets for Brotli share.

pub mod reference;
pub mod streams;
pub mod texts;

use crate::{Choices, IS_COMPARED, assert_written, hash};
use std::sync::LazyLock;

/// `FUZZ_MAX_LOG`: of the size of the data in a test case.
pub static MAX_LEN: LazyLock<usize> =
    LazyLock::new(|| 1 << std::env::var("FUZZ_MAX_LOG").map_or(20, |it| it.parse().unwrap()));

#[derive(Clone)]
pub struct Random(pub u64);

impl Random {
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mixed = (self.0 ^ self.0 >> 30).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        let mixed = (mixed ^ mixed >> 27).wrapping_mul(0x94D0_49BB_1331_11EB);
        mixed ^ mixed >> 31
    }

    pub fn below(&mut self, end: usize) -> usize {
        ((u128::from(self.next()) * end as u128) >> 64) as usize
    }

    /// In `1..=max`, where each order of magnitude is as likely.
    pub fn len(&mut self, max: usize) -> usize {
        let log = self.below(max.ilog2() as usize + 2);
        1 + self.below(max.min(1 << log))
    }

    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        for end in (2..=items.len()).rev() {
            items.swap(end - 1, self.below(end));
        }
    }
}

/// The front of a test case, and zeros after it.
pub struct Program<'a>(pub &'a [u8]);

impl Program<'_> {
    pub fn byte(&mut self) -> usize {
        self.0.split_off_first().copied().unwrap_or(0).into()
    }

    pub fn word(&mut self) -> usize {
        self.byte() | self.byte() << 8
    }

    pub fn random(&mut self) -> Random {
        Random(self.word() as u64)
    }

    /// Small, or else near a power of two.
    pub fn any(&mut self) -> usize {
        match self.byte() {
            small @ ..96 => small,
            ..160 => self.len(),
            log => 1usize
                .unbounded_shl(log as u32 % 65)
                .wrapping_add_signed((self.byte() as i8).into()),
        }
    }

    /// A number with an exponent, below `1 << 26`.
    pub fn len(&mut self) -> usize {
        let word = self.word();
        match word >> 12 {
            0 => word % 32,
            shift => (word % 4096 << (shift - 1)) >> (shift % 2 * 4),
        }
    }
}

/// The sizes of the buffers for a series of calls.
#[derive(Clone)]
pub struct Pieces {
    style: u8,
    first: usize,
    size: usize,
    random: Random,
    count: usize,
}

impl Pieces {
    pub fn new(choices: &mut Choices<'_>) -> Self {
        let style = choices.byte();
        let [first, size] = [choices.len(17), choices.len(17)];
        Self {
            style,
            first,
            size,
            random: Random(first as u64),
            count: 0,
        }
    }

    /// Of `left`, which may be a guess.
    pub fn next(&mut self, left: usize) -> usize {
        const MAX_SMALL: usize = 300;
        self.count += 1;
        let is_first = self.count == 1;
        let size = match self.style % 8 {
            _ if self.style >= 128 && self.random.below(4) == 0 => 0,
            0 | 1 => left,
            2 => self.size,
            3 => self.random.len(self.size),
            4 if is_first => self.first,
            5 if is_first => left.saturating_sub(self.first),
            4 | 5 => self.size % 64,
            6 if is_first => self.first - 1,
            6 => left,
            _ => 1 << self.size.ilog2(),
        };
        size.max(self.count.saturating_sub(MAX_SMALL) * (left / 64 + 1))
    }
}

/// For the targets that take a panic for a refusal.
#[track_caller]
pub fn require(holds: bool) {
    if !holds {
        eprintln!("failed at {}", std::panic::Location::caller());
        std::process::abort();
    }
}

pub fn print_hash(bytes: &[u8]) {
    assert_written(bytes);
    if *IS_COMPARED {
        println!("{} {:x}", bytes.len(), hash(bytes));
    }
}
