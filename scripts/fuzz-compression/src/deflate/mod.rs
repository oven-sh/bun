//! What the targets for DEFLATE share.

pub mod data;
pub mod streams;
pub mod threads;
pub mod zlib;

use crate::Choices;

/// So that a few bytes of a test case stand for many.
pub struct Random(u64);

impl Random {
    pub fn new(seed: usize) -> Self {
        Self((seed as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15))
    }

    pub fn from(choices: &mut Choices<'_>) -> Self {
        Self::new(choices.below(1 << 15))
    }

    pub fn next(&mut self) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 32) as u32
    }

    pub fn below(&mut self, count: usize) -> usize {
        ((u64::from(self.next()) * count as u64) >> 32) as usize
    }

    pub fn shuffle<T>(&mut self, items: &mut [T]) {
        for at in (1..items.len()).rev() {
            items.swap(at, self.below(at + 1));
        }
    }
}

/// One of `borders`, or a little beside it, or any length.
pub fn near(choices: &mut Choices<'_>, borders: &[usize], log_max: usize) -> usize {
    match choices.below(4) {
        0 => choices.len(log_max),
        1 => choices.pick(borders),
        2 => choices.pick(borders) + choices.len(5),
        _ => choices.pick(borders).saturating_sub(choices.len(5)),
    }
}
