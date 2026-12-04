//! LZMA and LZMA2.

use crate::filter::{MODE_FAST, MODE_NORMAL};
use crate::matches::Window;
use crate::model::*;
use crate::parser::{
    LITERAL, MAX_LOOKAHEAD, Optimizer, REPEATS, choose_greedily, matched_literal_bits,
};
use crate::{Error, Filter, Result, require};

struct RangeEncoder {
    low: u64,
    range: u32,
    /// A byte that a carry can still change, and how many there are with the 0xff bytes after it.
    held: u8,
    held_count: usize,
    out: Vec<u8>,
}

impl RangeEncoder {
    fn shift(&mut self) {
        if !(0xff00_0000..=0xffff_ffff).contains(&self.low) {
            let carry = (self.low >> 32) as u8;
            self.out.push(self.held.wrapping_add(carry));
            (1..self.held_count).for_each(|_| self.out.push(carry.wrapping_sub(1)));
            (self.held, self.held_count) = ((self.low >> 24) as u8, 0);
        }
        self.held_count += 1;
        self.low = (self.low & 0xff_ffff) << 8;
    }

    #[inline]
    fn normalize(&mut self) {
        if self.range < 1 << 24 {
            self.shift();
            self.range <<= 8;
        }
    }

    #[inline]
    fn flag(&mut self, probability: &mut Probability, is_set: bool) {
        self.normalize();
        let bound = (self.range >> PROBABILITY_BITS) * u32::from(*probability);
        if is_set {
            self.low += u64::from(bound);
            self.range -= bound;
            *probability -= *probability >> ADAPTATION_SHIFT;
        } else {
            self.range = bound;
            *probability += ((1 << PROBABILITY_BITS) - *probability) >> ADAPTATION_SHIFT;
        }
    }

    #[inline]
    fn tree(&mut self, probabilities: &mut [Probability], bits: u32, value: u32) {
        for node in (0..bits).rev().map(|shift| ((1 << bits) | value) >> shift) {
            self.flag(&mut probabilities[node as usize / 2], node & 1 != 0);
        }
    }

    fn reverse_tree(&mut self, probabilities: &mut [Probability], bits: u32, value: u32) {
        self.tree(probabilities, bits, value.reverse_bits() >> (32 - bits));
    }

    fn len(&mut self, lengths: &mut Lengths, context: usize, len: u32) {
        let len = len - MIN_MATCH_LEN;
        self.flag(&mut lengths.is_not_low, len >= 8);
        if len < 8 {
            return self.tree(&mut lengths.low[context], 3, len);
        }
        self.flag(&mut lengths.is_high, len >= 16);
        match len {
            ..16 => self.tree(&mut lengths.middle[context], 3, len - 8),
            _ => self.tree(&mut lengths.high, 8, len - 16),
        }
    }

    fn new_match(&mut self, model: &mut Model, context: usize, distance: u32, len: u32) {
        let (state, slot) = (model.state.index(), distance_slot(distance));
        self.flag(&mut model.is_match[state][context], true);
        self.flag(&mut model.is_repeat[state], false);
        self.len(&mut model.match_lengths, context, len);
        self.tree(&mut model.slots[distance_context(len)], 6, slot);
        if slot >= FIRST_ALIGNED_SLOT {
            for shift in (ALIGN_BITS..slot_range(slot).1).rev() {
                self.normalize();
                self.range >>= 1;
                self.low += u64::from(self.range * ((distance >> shift) & 1));
            }
            self.reverse_tree(&mut model.aligned, ALIGN_BITS, distance);
        } else if slot >= FIRST_SLOT_WITH_FOOTER {
            self.reverse_tree(
                &mut model.footers[slot as usize],
                slot_range(slot).1,
                distance,
            );
        }
        model.repeats = promoted(model.repeats, 3, distance);
        model.state = model.state.after_match();
    }

    fn repeat(&mut self, model: &mut Model, context: usize, index: u32, len: u32) {
        let state = model.state.index();
        self.flag(&mut model.is_match[state][context], true);
        self.flag(&mut model.is_repeat[state], true);
        for (i, probability) in (0..=index).zip(&mut model.is_older[state]) {
            self.flag(probability, index > i);
        }
        if index == 0 {
            self.flag(&mut model.is_long[state][context], len > 1);
        }
        if len == 1 {
            model.state = model.state.after_short_repeat();
        } else {
            self.len(&mut model.repeat_lengths, context, len);
            model.repeats = promoted(model.repeats, index, model.repeats[index as usize]);
            model.state = model.state.after_repeat();
        }
    }

    fn literal(&mut self, model: &mut Model, position: u32, window: &Window) {
        let at = window.position - window.ahead;
        let previous = at.checked_sub(1).map_or(0, |at| window.bytes[at]);
        let context = model.literal_context(position, previous);
        self.flag(
            &mut model.is_match[model.state.index()][model.position_context(position)],
            false,
        );
        if model.state.follows_literal() {
            self.tree(&mut model.literals[context], 8, window.bytes[at].into());
        } else {
            for (index, bit) in
                matched_literal_bits(window.bytes[at], window.earlier(at, model.repeats[0]))
            {
                self.flag(&mut model.literals[context][index], bit);
            }
        }
        model.state = model.state.after_literal();
    }

    fn finish(&mut self) {
        self.normalize();
        (0..5).for_each(|_| self.shift());
        (self.low, self.range, self.held, self.held_count) = (0, u32::MAX, 0, 1);
    }
}

pub(crate) struct Encoder {
    pub(crate) window: Window,
    filter: Filter,
    model: Box<Model>,
    optimizer: Option<Box<Optimizer>>,
    coder: RangeEncoder,
    position: u32,
    chunk_len: usize,
    /// Nothing, the state, also the properties, or also the dictionary.
    chunk_resets: u8,
}

impl Encoder {
    pub(crate) fn new(filter: &Filter) -> Result<Self> {
        let is_valid = filter.bit_counts().is_some()
            && (MIN_MATCH_LEN..=MAX_MATCH_LEN).contains(&filter.nice_len)
            && matches!(filter.mode, MODE_FAST | MODE_NORMAL);
        require(is_valid, Error::Options)?;
        let (window, model) = (Window::new(filter)?, Model::new(filter));
        Ok(Self {
            optimizer: (filter.mode == MODE_NORMAL)
                .then(|| Optimizer::new(&model, window.nice_len)),
            window,
            filter: *filter,
            model,
            coder: RangeEncoder {
                low: 0,
                range: u32::MAX,
                held: 0,
                held_count: 1,
                out: Vec::new(),
            },
            position: 0,
            chunk_len: 0,
            chunk_resets: 3,
        })
    }

    fn encode_symbol(&mut self) {
        let (window, model) = (&mut self.window, &mut *self.model);
        let (source, len) = match &mut self.optimizer {
            _ if window.position == 0 => {
                window.skip(1);
                (LITERAL, 1)
            }
            Some(optimizer) => optimizer.choose(window, model, self.position),
            None => choose_greedily(window, model.repeats),
        };
        let context = model.position_context(self.position);
        match source {
            LITERAL => self.coder.literal(model, self.position, window),
            ..REPEATS => self.coder.repeat(model, context, source, len),
            _ => self.coder.new_match(model, context, source - REPEATS, len),
        }
        window.ahead -= len as usize;
        self.position = self.position.wrapping_add(len);
        self.chunk_len += len as usize;
    }

    fn end_chunk(&mut self, out: &mut Vec<u8>) {
        self.coder.finish();
        let mut len = core::mem::take(&mut self.chunk_len);
        if self.coder.out.len() < len {
            let control = (4 + u32::from(self.chunk_resets)) << 21;
            out.extend(&(control + len as u32 - 1).to_be_bytes()[1..]);
            out.extend(((self.coder.out.len() - 1) as u16).to_be_bytes());
            out.extend(self.filter.bit_counts().filter(|_| self.chunk_resets >= 2));
            out.append(&mut self.coder.out);
            self.chunk_resets = 0;
            return;
        }
        len += core::mem::take(&mut self.window.ahead);
        out.push(2 - self.chunk_resets / 3);
        out.extend(((len - 1) as u16).to_be_bytes());
        out.extend(&self.window.bytes[self.window.position - len..self.window.position]);
        self.coder.out.clear();
        self.chunk_resets = self.chunk_resets.clamp(1, 2);
        self.model = Model::new(&self.filter);
        if let Some(optimizer) = &mut self.optimizer {
            *optimizer = Optimizer::new(&self.model, self.window.nice_len);
        }
    }

    /// Uses up the window.
    pub(crate) fn run(&mut self, out: &mut Vec<u8>) {
        let is_chunked = self.filter.id == Filter::LZMA2;
        while self.window.can_encode() {
            self.encode_symbol();
            let is_full = self.chunk_len >= (1 << 21) - MAX_MATCH_LEN as usize
                || self.coder.out.len() + self.coder.held_count + 4
                    >= (1 << 16) - MAX_LOOKAHEAD - 1;
            if is_chunked && is_full {
                self.end_chunk(out);
            }
        }
        if !is_chunked {
            if self.window.is_complete {
                let context = self.model.position_context(self.position);
                self.coder
                    .new_match(&mut self.model, context, END_MARKER, MIN_MATCH_LEN);
                self.coder.finish();
            }
            out.append(&mut self.coder.out);
        } else if self.window.is_complete {
            if self.chunk_len > 0 {
                self.end_chunk(out);
            }
            out.push(0);
        }
    }
}
