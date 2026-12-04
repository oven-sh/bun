//! What the encoder and the decoder keep in step.

use crate::Filter;

pub(crate) type Probability = u16;
pub(crate) const PROBABILITY_BITS: u32 = 11;
pub(crate) const ADAPTATION_SHIFT: u32 = 5;
const HALF: Probability = 1 << (PROBABILITY_BITS - 1);

pub(crate) const MIN_MATCH_LEN: u32 = 2;
pub(crate) const MAX_MATCH_LEN: u32 = 273;
pub(crate) const FIRST_SLOT_WITH_FOOTER: u32 = 4;
pub(crate) const FIRST_ALIGNED_SLOT: u32 = 14;
pub(crate) const ALIGN_BITS: u32 = 4;
pub(crate) const END_MARKER: u32 = u32::MAX;

/// The kinds of the last symbols.
#[derive(Clone, Copy, Default)]
pub(crate) struct State(u8);

impl State {
    #[inline]
    pub(crate) fn index(self) -> usize {
        usize::from(self.0 % 16)
    }

    #[inline]
    pub(crate) fn follows_literal(self) -> bool {
        self.0 < 7
    }

    #[inline]
    pub(crate) fn after_literal(self) -> Self {
        Self(self.0.saturating_sub(if self.0 < 10 { 3 } else { 6 }))
    }

    #[inline]
    pub(crate) fn after_match(self) -> Self {
        Self(if self.follows_literal() { 7 } else { 10 })
    }

    #[inline]
    pub(crate) fn after_repeat(self) -> Self {
        Self(if self.follows_literal() { 8 } else { 11 })
    }

    #[inline]
    pub(crate) fn after_short_repeat(self) -> Self {
        Self(if self.follows_literal() { 9 } else { 11 })
    }
}

#[inline]
pub(crate) fn distance_slot(distance: u32) -> u32 {
    match distance.checked_ilog2() {
        Some(log @ 1..) => 2 * log + ((distance >> (log - 1)) & 1),
        _ => distance,
    }
}

/// The least distance of a slot, and the number of bits that tell the rest.
#[inline]
pub(crate) fn slot_range(slot: u32) -> (u32, u32) {
    ((2 | (slot & 1)) << (slot / 2 - 1), slot / 2 - 1)
}

#[inline]
pub(crate) fn distance_context(len: u32) -> usize {
    (len - MIN_MATCH_LEN).min(3) as usize
}

/// Puts `distance` first, in place of the one at `index`.
#[inline]
pub(crate) fn promoted([a, b, c, d]: [u32; 4], index: u32, distance: u32) -> [u32; 4] {
    match index {
        0 => [distance, b, c, d],
        1 => [distance, a, c, d],
        2 => [distance, a, b, d],
        _ => [distance, a, b, c],
    }
}

pub(crate) struct Lengths {
    pub(crate) is_not_low: Probability,
    pub(crate) is_high: Probability,
    pub(crate) low: [[Probability; 8]; 16],
    pub(crate) middle: [[Probability; 8]; 16],
    pub(crate) high: [Probability; 256],
}

pub(crate) struct Model {
    pub(crate) state: State,
    pub(crate) repeats: [u32; 4],
    position_mask: u32,
    literal_mask: u32,
    literal_shift: u32,
    pub(crate) literals: Vec<[Probability; 0x300]>,
    pub(crate) is_match: [[Probability; 16]; 16],
    pub(crate) is_repeat: [Probability; 16],
    /// Whether the index of a repeat exceeds 0, 1 and 2.
    pub(crate) is_older: [[Probability; 3]; 16],
    pub(crate) is_long: [[Probability; 16]; 16],
    pub(crate) slots: [[Probability; 64]; 4],
    pub(crate) footers: [[Probability; 32]; 16],
    pub(crate) aligned: [Probability; 16],
    pub(crate) match_lengths: Lengths,
    pub(crate) repeat_lengths: Lengths,
}

impl Model {
    /// The bit counts are valid.
    pub(crate) fn new(filter: &Filter) -> Box<Self> {
        let lengths = || Lengths {
            is_not_low: HALF,
            is_high: HALF,
            low: [[HALF; 8]; 16],
            middle: [[HALF; 8]; 16],
            high: [HALF; 256],
        };
        let literal_bits = filter.literal_context_bits + filter.literal_position_bits;
        Box::new(Self {
            state: State::default(),
            repeats: [0; 4],
            position_mask: (1 << filter.position_bits) - 1,
            literal_mask: (1 << literal_bits) - 1,
            literal_shift: 8 - filter.literal_context_bits,
            literals: vec![[HALF; 0x300]; 1 << literal_bits],
            is_match: [[HALF; 16]; 16],
            is_repeat: [HALF; 16],
            is_older: [[HALF; 3]; 16],
            is_long: [[HALF; 16]; 16],
            slots: [[HALF; 64]; 4],
            footers: [[HALF; 32]; 16],
            aligned: [HALF; 16],
            match_lengths: lengths(),
            repeat_lengths: lengths(),
        })
    }

    #[inline]
    pub(crate) fn position_context(&self, position: u32) -> usize {
        (position & self.position_mask) as usize % 16
    }

    #[inline]
    pub(crate) fn literal_context(&self, position: u32, previous: u8) -> usize {
        ((((position << 8) | u32::from(previous)) >> self.literal_shift) & self.literal_mask)
            as usize
    }
}
