//! Decides which symbols stand for the input.

use crate::matches::{Match, Window};
use crate::model::*;

pub(crate) const MAX_LOOKAHEAD: usize = 1 << 12;
pub(crate) const REPEATS: u32 = 4;
pub(crate) const LITERAL: u32 = u32::MAX;
const INFINITY: u32 = 1 << 30;
const SHORT_DISTANCES: usize = 128;

/// `LITERAL`, the index of a repeat or `REPEATS` more than a distance, and a length.
type Choice = (u32, u32);

fn take(window: &mut Window, source: u32, len: u32) -> Choice {
    window.skip(len - window.ahead as u32);
    (source, len)
}

/// The lengths of the repeats and the index of the longest one, unless the choice is obvious.
#[inline]
fn survey(
    window: &mut Window,
    repeats: [u32; 4],
    is_greedy: bool,
) -> Result<([u32; 4], usize), Choice> {
    if window.ahead == 0 {
        window.find();
    }
    let available = window.available().min(MAX_MATCH_LEN);
    if available < 2 {
        return Err((LITERAL, 1));
    }
    let lens = repeats.map(|distance| window.extend(window.position - 1, distance, 0, available));
    let enough = if is_greedy {
        window.nice_len
    } else {
        MAX_MATCH_LEN
    };
    let longest = (0..4)
        .rev()
        .max_by_key(|&i| lens[i].min(enough))
        .unwrap_or_default();
    match window.matches.last() {
        _ if lens[longest] >= window.nice_len => Err(take(window, longest as u32, lens[longest])),
        Some(last) if last.len >= window.nice_len => {
            Err(take(window, last.distance + REPEATS, window.longest))
        }
        _ => Ok((lens, longest)),
    }
}

pub(crate) fn choose_greedily(window: &mut Window, repeats: [u32; 4]) -> Choice {
    let (repeat, repeat_len) = match survey(window, repeats, true) {
        Ok((lens, longest)) => (longest as u32, lens[longest]),
        Err(choice) => return choice,
    };
    let is_much_closer = |near: u32, far: u32| near < far >> 7;
    let mut best = window.matches.pop().unwrap_or_default();
    while let Some(shorter) = (window.matches)
        .pop_if(|it| it.len + 1 == best.len && is_much_closer(it.distance, best.distance))
    {
        best = shorter;
    }
    let Match { len, distance } = best;
    if repeat_len >= 2
        && repeat_len + 1 + u32::from(distance > 1 << 9) + u32::from(distance > 1 << 15) >= len
    {
        return take(window, repeat, repeat_len);
    }
    if len < 2 || (len == 2 && distance >= 0x80) || window.available() <= 2 {
        return (LITERAL, 1);
    }
    window.find();
    let (next_len, limit) = (window.longest, (len - 1).max(2));
    let is_better = |next: &Match| {
        (next_len >= len && next.distance < distance)
            || (next_len == len + 1 && !is_much_closer(distance, next.distance))
            || next_len > len + 1
            || (next_len + 1 >= len && len >= 3 && is_much_closer(next.distance, distance))
    };
    let covers_the_rest =
        |&repeat: &u32| window.extend(window.position - 1, repeat, 0, limit) == limit;
    if window.matches.last().is_some_and(is_better) || repeats.iter().any(covers_the_rest) {
        return (LITERAL, 1);
    }
    take(window, distance + REPEATS, len)
}

/// In sixteenths of a bit.
static PRICES: [u8; 128] = {
    let mut prices = [0; 128];
    let mut i = 0;
    while i < 128 {
        let (mut power, mut bits, mut round) = (i as u32 * 16 + 8, 0, 0);
        while round < 4 {
            let excess = (power * power).ilog2().saturating_sub(15);
            (power, bits, round) = ((power * power) >> excess, bits * 2 + excess, round + 1);
        }
        prices[i] = (PROBABILITY_BITS * 16 - 15 - bits) as u8;
        i += 1;
    }
    prices
};

#[inline]
fn price(probability: Probability, is_set: bool) -> u32 {
    PRICES[usize::from((probability ^ u16::from(is_set).wrapping_neg()) >> 4) % 128].into()
}

#[inline]
fn tree_price(probabilities: &[Probability], bits: u32, value: u32) -> u32 {
    let nodes = (0..bits).map(|shift| ((1 << bits) | value) >> shift);
    nodes
        .map(|node| price(probabilities[node as usize / 2], node & 1 != 0))
        .sum()
}

fn reverse_tree_price(probabilities: &[Probability], bits: u32, value: u32) -> u32 {
    tree_price(probabilities, bits, value.reverse_bits() >> (32 - bits))
}

/// The bits of a byte that follows a match, with the indices of their probabilities.
#[inline]
pub(crate) fn matched_literal_bits(byte: u8, expected: u8) -> impl Iterator<Item = (usize, bool)> {
    let (byte, expected, mut offset) = (usize::from(byte) | 0x100, usize::from(expected), 0x100);
    (1..=8).map(move |shift| {
        let index = offset + ((expected << shift) & offset) + (byte >> (9 - shift));
        offset &= !((expected ^ byte) << shift);
        (index, (byte << shift) & 0x100 != 0)
    })
}

struct LengthPrices {
    prices: Vec<[u32; MAX_MATCH_LEN as usize + 1]>,
    uses_left: [u32; 16],
    max_len: u32,
}

impl LengthPrices {
    fn new(lengths: &Lengths, max_len: u32) -> Self {
        let mut prices = Self {
            prices: vec![[0; _]; 16],
            uses_left: [1; 16],
            max_len,
        };
        (0..16).for_each(|context| prices.will_use(lengths, context));
        prices
    }

    fn will_use(&mut self, lengths: &Lengths, context: usize) {
        self.uses_left[context] -= 1;
        if self.uses_left[context] > 0 {
            return;
        }
        self.uses_left[context] = self.max_len - 1;
        for (len, entry) in
            (0..self.max_len - 1).zip(&mut self.prices[context][MIN_MATCH_LEN as usize..])
        {
            *entry = price(lengths.is_not_low, len >= 8)
                + match len {
                    ..8 => tree_price(&lengths.low[context], 3, len),
                    8..16 => {
                        price(lengths.is_high, false)
                            + tree_price(&lengths.middle[context], 3, len - 8)
                    }
                    _ => price(lengths.is_high, true) + tree_price(&lengths.high, 8, len - 16),
                };
        }
    }
}

/// The cheapest known way to reach a position: up to three symbols that start at `origin`.
#[derive(Clone, Copy, Default)]
struct Step {
    price: u32,
    origin: u32,
    source: u32,
    len: u32,
    /// The length of the repeat that comes last, after a literal.
    tail_len: u32,
}

pub(crate) struct Optimizer {
    match_lengths: LengthPrices,
    repeat_lengths: LengthPrices,
    slots: [[u32; 64]; 4],
    short_distances: [[u32; SHORT_DISTANCES]; 4],
    aligned: [u32; 16],
    match_count: u32,
    aligned_count: u32,
    steps: Vec<Step>,
    contexts: Vec<(State, [u32; 4])>,
    /// In reverse.
    planned: Vec<Choice>,
}

/// A position that symbols can start from.
struct Origin<'a> {
    model: &'a Model,
    window: &'a Window,
    index: u32,
    at: usize,
    position: u32,
    available: u32,
}

impl Origin<'_> {
    #[inline]
    fn literal_price(&self, offset: u32, state: State, distance: u32) -> u32 {
        let (at, position) = (
            self.at + offset as usize,
            self.position.wrapping_add(offset),
        );
        let probabilities = &self.model.literals[self
            .model
            .literal_context(position, self.window.bytes[at - 1])];
        price(
            self.model.is_match[state.index()][self.model.position_context(position)],
            false,
        ) + match state.follows_literal() {
            true => tree_price(probabilities, 8, self.window.bytes[at].into()),
            false => matched_literal_bits(self.window.bytes[at], self.window.earlier(at, distance))
                .map(|(index, bit)| price(probabilities[index], bit))
                .sum(),
        }
    }

    /// Without the length.
    #[inline]
    fn repeat_price(&self, state: State, context: usize, index: u32, is_long: bool) -> u32 {
        let (model, state) = (self.model, state.index());
        price(model.is_match[state][context], true)
            + price(model.is_repeat[state], true)
            + (0..=index)
                .zip(model.is_older[state])
                .map(|(i, it)| price(it, index > i))
                .sum::<u32>()
            + if index == 0 {
                price(model.is_long[state][context], is_long)
            } else {
                0
            }
    }
}

impl Optimizer {
    pub(crate) fn new(model: &Model, nice_len: u32) -> Box<Self> {
        Box::new(Self {
            match_lengths: LengthPrices::new(&model.match_lengths, nice_len),
            repeat_lengths: LengthPrices::new(&model.repeat_lengths, nice_len),
            slots: [[0; _]; _],
            short_distances: [[0; _]; _],
            aligned: [0; _],
            match_count: u32::MAX / 2,
            aligned_count: u32::MAX / 2,
            steps: Vec::new(),
            contexts: Vec::new(),
            planned: Vec::new(),
        })
    }

    fn update_prices(&mut self, model: &Model) {
        if self.match_count >= 128 {
            self.match_count = 0;
            for (prices, probabilities) in self.slots.iter_mut().zip(&model.slots) {
                for (slot, entry) in (0..).zip(prices) {
                    let direct_bits = if slot < FIRST_ALIGNED_SLOT {
                        0
                    } else {
                        slot_range(slot).1 - ALIGN_BITS
                    };
                    *entry = tree_price(probabilities, 6, slot) + direct_bits * 16;
                }
            }
            for distance in 0..SHORT_DISTANCES as u32 {
                let slot = distance_slot(distance);
                let footer = match slot {
                    ..FIRST_SLOT_WITH_FOOTER => 0,
                    _ => reverse_tree_price(
                        &model.footers[slot as usize],
                        slot_range(slot).1,
                        distance,
                    ),
                };
                for (prices, slots) in self.short_distances.iter_mut().zip(&self.slots) {
                    prices[distance as usize] = slots[slot as usize] + footer;
                }
            }
        }
        if self.aligned_count >= 16 {
            self.aligned_count = 0;
            self.aligned =
                core::array::from_fn(|i| reverse_tree_price(&model.aligned, ALIGN_BITS, i as u32));
        }
    }

    #[inline]
    fn reach(&mut self, index: u32) {
        while self.steps.len() <= index as usize {
            self.steps.push(Step {
                price: INFINITY,
                ..Step::default()
            });
        }
    }

    #[inline]
    fn offer(&mut self, index: u32, step: Step) -> bool {
        let known = &mut self.steps[index as usize];
        let is_cheaper = step.price < known.price;
        if is_cheaper {
            *known = step;
        }
        is_cheaper
    }

    /// Tries `first`, which leads to `state`, followed by a literal and a repeat of `distance`.
    #[inline]
    fn offer_tail(&mut self, origin: &Origin, first: Step, state: State, distance: u32) {
        let start = first.len + 1;
        let limit = origin.available.min(start + origin.window.nice_len);
        let end = origin.window.extend(origin.at, distance, start, limit);
        if end >= start + MIN_MATCH_LEN && origin.index > 0 {
            let context = origin
                .model
                .position_context(origin.position.wrapping_add(start));
            let price = first.price
                + origin.literal_price(first.len, state, distance)
                + origin.repeat_price(state.after_literal(), context, 0, true)
                + self.repeat_lengths.prices[context][(end - start) as usize];
            self.reach(origin.index + end);
            self.offer(
                origin.index + end,
                Step {
                    price,
                    tail_len: end - start,
                    ..first
                },
            );
        }
    }

    fn explore(&mut self, origin: &Origin) {
        let Origin {
            model,
            window,
            index,
            at,
            ..
        } = *origin;
        let ((state, repeats), base) = (
            self.contexts[index as usize],
            self.steps[index as usize].price,
        );
        let context = model.position_context(origin.position);
        let step = |price, source, len| Step {
            price,
            origin: index,
            source,
            len,
            tail_len: 0,
        };
        let literal = step(
            base + origin.literal_price(0, state, repeats[0]),
            LITERAL,
            1,
        );
        let is_cheaper = self.offer(index + 1, literal);
        let next = &mut self.steps[index as usize + 1];
        if window.earlier(at, repeats[0]) != window.bytes[at] {
            if !is_cheaper {
                self.offer_tail(origin, step(base, LITERAL, 0), state, repeats[0]);
            }
        } else if next.source != 0 && next.tail_len == 0 {
            let price = base + origin.repeat_price(state, context, 0, false);
            if price + u32::from(index == 0) <= next.price {
                *next = step(price, 0, 1);
            }
        }

        let (limit, mut len) = (origin.available.min(window.nice_len), MIN_MATCH_LEN);
        for (source, distance) in (0..).zip(repeats) {
            let longest = window.extend(at, distance, 0, limit);
            if longest >= MIN_MATCH_LEN {
                let base = base + origin.repeat_price(state, context, source, true);
                let mut last = literal;
                self.reach(index + longest);
                for len in MIN_MATCH_LEN..=longest {
                    last = step(
                        base + self.repeat_lengths.prices[context][len as usize],
                        source,
                        len,
                    );
                    self.offer(index + len, last);
                }
                self.offer_tail(origin, last, state.after_repeat(), distance);
                len = if source == 0 { longest + 1 } else { len };
            }
        }

        let base = base
            + price(model.is_match[state.index()][context], true)
            + price(model.is_repeat[state.index()], false);
        for &Match {
            len: longest,
            distance,
        } in &window.matches
        {
            let longest = longest.min(limit);
            if longest >= len {
                let distance_prices: [u32; 4] = core::array::from_fn(|i| {
                    match self.short_distances[i].get(distance as usize) {
                        Some(&price) => price,
                        None => {
                            self.slots[i][distance_slot(distance) as usize % 64]
                                + self.aligned[distance as usize % 16]
                        }
                    }
                });
                let mut last = literal;
                self.reach(index + longest);
                for len in len..=longest {
                    let price = distance_prices[distance_context(len)]
                        + self.match_lengths.prices[context][len as usize];
                    last = step(base + price, distance + REPEATS, len);
                    self.offer(index + len, last);
                }
                self.offer_tail(origin, last, state.after_match(), distance);
                len = longest + 1;
            }
        }
    }

    fn context_after(&self, step: Step) -> (State, [u32; 4]) {
        let (state, repeats) = self.contexts[step.origin as usize];
        let (state, repeats) = match (step.source, step.len) {
            (_, 0) => (state, repeats),
            (LITERAL, _) => (state.after_literal(), repeats),
            (_, 1) => (state.after_short_repeat(), repeats),
            (index @ ..REPEATS, _) => (
                state.after_repeat(),
                promoted(repeats, index, repeats[index as usize]),
            ),
            (source, _) => (state.after_match(), promoted(repeats, 3, source - REPEATS)),
        };
        (
            if step.tail_len > 0 {
                state.after_literal().after_repeat()
            } else {
                state
            },
            repeats,
        )
    }

    fn plan(&mut self, window: &mut Window, model: &Model, position: u32) {
        if window.ahead == 0 {
            self.update_prices(model);
        }
        match survey(window, model.repeats, false) {
            Ok((lens, longest))
                if lens[0] == 0 && lens[longest].max(window.longest) < MIN_MATCH_LEN =>
            {
                return self.planned.push((LITERAL, 1));
            }
            Ok(_) => {}
            Err(choice) => return self.planned.push(choice),
        }
        self.contexts.clear();
        self.contexts.push((model.state, model.repeats));
        self.steps.clear();
        self.steps.push(Step::default());
        self.reach(1);
        let mut index = 0;
        loop {
            let available = window.available().min(MAX_LOOKAHEAD as u32 - 1 - index);
            let position = position.wrapping_add(index);
            self.explore(&Origin {
                model,
                window,
                index,
                at: window.position - 1,
                position,
                available,
            });
            index += 1;
            if index as usize + 1 == self.steps.len() {
                break;
            }
            window.find();
            if window.longest >= window.nice_len {
                break;
            }
            self.contexts
                .push(self.context_after(self.steps[index as usize]));
        }
        while index > 0 {
            let step = self.steps[index as usize];
            if step.tail_len > 0 {
                self.planned.extend([(0, step.tail_len), (LITERAL, 1)]);
            }
            self.planned
                .extend((step.len > 0).then_some((step.source, step.len)));
            index = step.origin;
        }
    }

    pub(crate) fn choose(&mut self, window: &mut Window, model: &Model, position: u32) -> Choice {
        if self.planned.is_empty() {
            self.plan(window, model, position);
        }
        let (source, len) = self.planned.pop().unwrap_or((LITERAL, 1));
        let context = model.position_context(position);
        if len > 1 && source < REPEATS {
            self.repeat_lengths.will_use(&model.repeat_lengths, context);
        } else if len > 1 {
            self.match_lengths.will_use(&model.match_lengths, context);
            self.match_count += 1;
            self.aligned_count += u32::from(source - REPEATS >= SHORT_DISTANCES as u32);
        }
        (source, len)
    }
}
