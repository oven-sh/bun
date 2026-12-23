//! The script of [`tokens`](crate::tokens) for sequences that are short, or so far apart that a search is slow.
//!
//! A row of the table of longest common subsequences goes up by 0 or 1 from one token of `b` to the next, so it is one
//! bit per token. A token of `a` that is frequent in `b` makes the next row 64 bits at a time (Hyyrö, "Bit-parallel
//! LCS-length computation revisited", 2004). A rare one only moves a 1 for each match (Hunt and Szymanski, 1977).

use core::ops::Range;

use crate::Hunk;

const NOT_FREQUENT: u16 = u16::MAX;
/// What a match of a rare token costs, in words of a row: it is somewhere else in memory each time.
const MATCH_COST: usize = 4;
const MIN_LOG: usize = 1 << 16;
/// With fewer words of masks for each token of `a`, [`Matches::guess`] costs about as much as it saves.
const GUESS_FROM: usize = 96;
/// How many words [`Matches::guess`] keeps before the place that it follows, and adds after it.
const MARGIN: usize = 4;

/// Where each token is in `b`.
pub(crate) struct Matches {
    words: usize,
    /// `places[starts[token]..starts[token + 1]]`, in order.
    starts: Vec<u32>,
    places: Vec<u32>,
    /// By token: which row of `masks` has a 1 where it is. At most 64 × `MATCH_COST` tokens are frequent.
    frequent: Vec<u16>,
    /// Empty until [`Self::mark`].
    masks: Vec<u64>,
}

struct Row {
    bits: Vec<u64>,
    /// Matches in the words before this one are not looked at.
    from: usize,
    /// Each has a 1 for each word of the one before it, or of `bits`, that may not be 0. The last is at most one word.
    summaries: Vec<Vec<u64>>,
    /// `bits` changed without them: they are filled with 1s before they are read.
    are_summaries_stale: bool,
}

impl Row {
    fn new(bits: Vec<u64>, from: usize) -> Self {
        let lengths = core::iter::successors(Some(bits.len()), |&words| {
            (words > 1).then(|| words.div_ceil(64))
        });
        let summaries = lengths.skip(1).map(|words| vec![u64::MAX; words]).collect();
        Self {
            bits,
            from,
            summaries,
            are_summaries_stale: false,
        }
    }

    /// No words yet, and room for `words`. Matches after the last word are not looked at.
    fn empty(words: usize) -> Self {
        let mut row = Self::new(vec![0; words], 0);
        row.bits.clear();
        row
    }

    fn goes_up(&self, at: usize) -> bool {
        self.bits[at / 64] >> (at % 64) & 1 == 1
    }

    fn flip(&mut self, at: usize) {
        self.bits[at / 64] ^= 1 << (at % 64);
    }

    fn set(&mut self, mut at: usize) {
        for level in core::iter::once(&mut self.bits).chain(&mut self.summaries) {
            let before = level[at / 64];
            level[at / 64] |= 1 << (at % 64);
            // The levels above already say so.
            if before != 0 {
                break;
            }
            at /= 64;
        }
    }

    /// `mask` has a 1 for each match. True if the row has one more 1 than before.
    #[inline(always)]
    fn advance(&mut self, mask: &[u64]) -> bool {
        self.are_summaries_stale = true;
        if self.bits.len() - self.from >= 8 {
            return self.advance_long(mask);
        }
        let mut carry = false;
        let mut next = |bits, mask| next_word(bits, mask, &mut carry);
        let (mask_pairs, last_mask) = mask[self.from..self.bits.len()].as_chunks::<2>();
        let (pairs, last) = self.bits[self.from..].as_chunks_mut::<2>();
        for (bits, mask) in pairs.iter_mut().zip(mask_pairs) {
            *bits = [next(bits[0], mask[0]), next(bits[1], mask[1])];
        }
        if let ([bits], [mask]) = (last, last_mask) {
            *bits = next(*bits, *mask);
        }
        carry
    }

    /// Out of line: where the result is not used, the loop compiles to slower code.
    #[inline(never)]
    fn advance_long(&mut self, mask: &[u64]) -> bool {
        let mut carry = 0;
        let (mask_fours, last_masks) = mask[self.from..self.bits.len()].as_chunks::<4>();
        let (fours, last) = self.bits[self.from..].as_chunks_mut::<4>();
        for (bits, mask) in fours.iter_mut().zip(mask_fours) {
            *bits = next_words(*bits, mask, &mut carry);
        }
        for (bits, mask) in last.iter_mut().zip(last_masks) {
            [*bits] = next_words([*bits], &[*mask], &mut carry);
        }
        carry != 0
    }
}

#[inline]
fn next_word(bits: u64, mask: u64, carry: &mut bool) -> u64 {
    let either = bits | mask;
    let difference;
    (difference, *carry) = bits.borrowing_sub(either ^ bits, *carry);
    difference & either
}

/// `carry` is 0 or all 1s. Moved in and out by subtractions, it stays in the flag of the processor from word to word.
#[inline]
fn next_words<const N: usize>(bits: [u64; N], mask: &[u64; N], carry: &mut u64) -> [u64; N] {
    let mut flag = 0u64.overflowing_sub(*carry).1;
    let next = core::array::from_fn(|word| next_word(bits[word], mask[word], &mut flag));
    *carry = 0u64.borrowing_sub(0, flag).0;
    next
}

/// Keeps all rows. `b` has at most 64 × `WORDS` tokens, so `% WORDS` only spares the bounds checks.
pub(crate) fn diff_short<const WORDS: usize>(a: &[u32], b: &[u32], distinct: usize) -> Vec<Hunk> {
    debug_assert!(b.len() <= 64 * WORDS);
    let mut table = vec![[0u64; WORDS]; distinct + 1 + a.len()];
    let (masks, rows) = table.split_at_mut(distinct);
    for (at, &token) in b.iter().enumerate() {
        masks[token as usize][at / 64 % WORDS] |= 1 << (at % 64);
    }
    let mut row = rows[0];
    for (next, &token) in rows[1..].iter_mut().zip(a) {
        let (mask, mut carry) = (masks[token as usize], false);
        row = core::array::from_fn(|word| next_word(row[word], mask[word], &mut carry));
        *next = row;
    }

    let goes_up = |x: usize, at: usize| rows[x][at / 64 % WORDS] >> (at % 64) & 1 == 1;
    let mut hunks = Vec::with_capacity(16);
    let (mut x, mut y) = (a.len(), b.len());
    loop {
        let (a_hi, b_hi) = (x, y);
        while y > 0 && !goes_up(x, y - 1) {
            y -= 1;
        }
        while x > 0 && (y == 0 || goes_up(x - 1, y - 1)) {
            x -= 1;
        }
        if (x, y) != (a_hi, b_hi) {
            let (a_lo, b_lo) = (x, y);
            hunks.push(Hunk {
                a_lo,
                a_hi,
                b_lo,
                b_hi,
            });
        }
        if y == 0 {
            hunks.reverse();
            return hunks;
        }
        (x, y) = (x - 1, y - 1);
    }
}

/// The first 1 of `bits` from `from` on.
fn next_one(bits: &[u64], summaries: &mut [Vec<u64>], from: usize) -> Option<usize> {
    let mut word = from / 64;
    let mut ones = bits.get(word)? & (u64::MAX << (from % 64));
    while ones == 0 {
        let (summary, above) = summaries.split_first_mut()?;
        word = next_one(summary, above, word + 1)?;
        ones = *bits.get(word)?;
        if ones == 0 {
            // After a frequent token the summaries are all 1s, and many consecutive words can be 0.
            let (unknown, shift) = (&mut summary[word / 64], word % 64);
            let run = bits[word..]
                .iter()
                .take((*unknown >> shift).trailing_ones() as usize);
            let zeros = run.take_while(|&&it| it == 0).count();
            *unknown &= !(u64::MAX >> (64 - zeros) << shift);
            word += zeros - 1;
        }
    }
    Some(word * 64 + ones.trailing_zeros() as usize)
}

impl Matches {
    pub(crate) fn new(b: &[u32], distinct: usize) -> Self {
        let words = b.len().div_ceil(64);
        let mut starts = vec![0u32; distinct + 1];
        for &token in b {
            starts[token as usize] += 1;
        }
        let (mut frequent, mut rows, mut end) = (vec![NOT_FREQUENT; distinct], 0, 0);
        for (count, row) in starts.iter_mut().zip(&mut frequent) {
            if *count as usize * MATCH_COST > words {
                *row = rows;
                rows += 1;
            }
            end += *count;
            *count = end;
        }
        starts[distinct] = end;
        let mut places = vec![0u32; b.len()];
        for (at, &token) in b.iter().enumerate().rev() {
            let start = &mut starts[token as usize];
            *start -= 1;
            places[*start as usize] = at as u32;
        }
        Self {
            words,
            starts,
            places,
            frequent,
            masks: Vec::new(),
        }
    }

    fn places(&self, token: u32) -> &[u32] {
        let token = token as usize;
        &self.places[self.starts[token] as usize..self.starts[token + 1] as usize]
    }

    /// At least the words that [`Self::advance`] logs.
    fn row_cost(&self, token: u32) -> usize {
        if self.frequent[token as usize] == NOT_FREQUENT {
            self.places(token).len() * MATCH_COST
        } else {
            self.words
        }
    }

    /// In words of a row.
    pub(crate) fn cost(&self, a: &[u32]) -> usize {
        a.iter().map(|&token| self.row_cost(token)).sum()
    }

    /// Every script has an edit for each time that a token occurs more often than on the other side.
    pub(crate) fn least_edits(&self, a: &[u32]) -> usize {
        let mut counts = vec![0u32; self.frequent.len()];
        for &token in a {
            counts[token as usize] += 1;
        }
        let counts = counts.iter().zip(self.starts.array_windows());
        let surplus = |(&in_a, &[from, to]): (&u32, &[u32; 2])| in_a.abs_diff(to - from) as usize;
        counts.map(surplus).sum()
    }

    /// The row after `token`. With `LOG`, what [`Self::go_back`] needs is pushed to `log`. True if it has one more 1.
    fn advance<const LOG: bool>(&self, row: &mut Row, token: u32, log: &mut Vec<u64>) -> bool {
        let frequent = self.frequent[token as usize];
        if frequent != NOT_FREQUENT {
            if LOG {
                log.extend_from_slice(&row.bits[row.from..]);
            }
            return row.advance(&self.masks[usize::from(frequent) * self.words..]);
        }
        if core::mem::take(&mut row.are_summaries_stale) {
            row.summaries.iter_mut().for_each(|it| it.fill(u64::MAX));
        }
        // The first match in a run of 0s takes the 1 that ends the run.
        let mut from = row.from * 64;
        for &at in self.places(token) {
            let at = at as usize;
            if at >= row.bits.len() * 64 {
                break;
            }
            if at < from || row.goes_up(at) {
                continue;
            }
            let one = next_one(&row.bits, &mut row.summaries, at);
            row.set(at);
            if LOG {
                log.push(at as u64);
                log.extend(one.map(|one| one as u64));
            }
            let Some(one) = one else { return true };
            row.flip(one);
            from = one + 1;
        }
        false
    }

    /// The row after all `tokens`, first made at least `words` long, or as long as `b`. Returns how many more 1s it has.
    fn advance_within(&self, row: &mut Row, words: usize, tokens: &[u32]) -> usize {
        let words = words.min(self.words).max(row.bits.len());
        row.bits.resize(words, 0);
        let gained = |&token| usize::from(self.advance::<false>(row, token, &mut Vec::new()));
        tokens.iter().map(gained).sum()
    }

    /// The edits of some script, so no fewer than those of the shortest. It keeps to an eighth of a row and two margins.
    fn guess(&self, a: &[u32], cost: usize) -> usize {
        let tokens = a.len() + self.places.len();
        let is_frequent = |&&token: &&u32| self.frequent[token as usize] != NOT_FREQUENT;
        let frequent_cost = a.iter().filter(is_frequent).count() * self.words;
        // Narrow rows save little on rare tokens.
        if frequent_cost < (GUESS_FROM * a.len()).max(cost / 4 * 3) {
            return tokens;
        }
        let mut row = Row::empty(self.words);
        let (mut ones, mut place, mut ahead) = (0, 0, 0);
        for (x, part) in (0..).step_by(64).zip(a.chunks(64)) {
            // So few matches in a quarter of `a` mostly mean that the place is wrong or that little can be left out.
            if 4 * x >= a.len() && 2 * ones * a.len() < x * a.len().min(self.places.len()) {
                return tokens;
            }
            // The place is where words stop having 5/8 (40/64) of the 1s that a word of the rest gets at the rate so far.
            let expected = (ones + 64) * (a.len() - x) / (x + 64) * 40;
            let rest = 64 * (self.words - row.from);
            let (mut best, mut missing) = ((0, row.from), 0);
            for (at, word) in row.bits.iter().enumerate().skip(row.from) {
                missing += expected as isize - (rest * word.count_ones() as usize) as isize;
                best = best.min((missing, at + 1));
            }
            // Staying can mean that `b` has much inserted here.
            ahead = if best.1 > place {
                ahead / 2
            } else {
                ahead + 16
            };
            place = best.1;
            row.from = row.from.max(place.saturating_sub(MARGIN));
            let words = place + MARGIN + ahead.min(self.words / 8);
            ones += self.advance_within(&mut row, words, part);
        }
        tokens - 2 * ones
    }

    fn go_back(&self, row: &mut Row, token: u32, logged: &[u64]) {
        if self.frequent[token as usize] == NOT_FREQUENT {
            logged.iter().for_each(|&at| row.flip(at as usize));
        } else {
            row.bits[row.from..].copy_from_slice(logged);
        }
    }

    fn fill_masks(&mut self) {
        let mut masks = Vec::new();
        for (token, &row) in self.frequent.iter().enumerate() {
            if row != NOT_FREQUENT {
                let start = masks.len();
                masks.resize(start + self.words, 0u64);
                for &at in self.places(token as u32) {
                    masks[start + at as usize / 64] |= 1 << (at % 64);
                }
            }
        }
        self.masks = masks;
    }

    /// `cost` is [`Self::cost`].
    pub(crate) fn mark(
        mut self,
        a: &[u32],
        cost: usize,
        max_edits: usize,
        changed_a: &mut [bool],
        changed_b: &mut [bool],
    ) {
        self.fill_masks();
        debug_assert!(max_edits >= a.len().abs_diff(changed_b.len()));

        // The script is read from the last row to the first. They don't all fit in memory, so one is kept for each
        // part of `a`, and those of a part are made again when it is reached.
        let max_log = cost.saturating_mul(self.words).isqrt().max(MIN_LOG);
        let mut parts: Vec<Range<usize>> = Vec::new();
        let (mut start, mut logged) = (0, 0);
        for (x, &token) in a.iter().enumerate() {
            logged += self.row_cost(token);
            if logged >= max_log || x + 1 == a.len() {
                parts.push(start..x + 1);
                (start, logged) = (x + 1, 0);
            }
        }

        let mut row = Row::empty(self.words);
        let mut first_rows = vec![Vec::new()];
        // At row `x` and bit `y` a shortest script has deleted `x` and inserted `y` tokens, less the 1s before `y`.
        // Matches where that is too many are ignored, which changes no value along such a script and raises none.
        // If the shortest has more than `max_edits`, any script can be marked.
        let guess = (parts.len() > 2).then(|| self.guess(a, cost));
        let max_edits = max_edits.min(guess.unwrap_or(a.len() + changed_b.len()));
        let max_deleted = (max_edits + a.len() - changed_b.len()) / 2;
        let max_inserted = max_edits - max_deleted;
        let (mut ones, mut ones_before) = (0, 0);
        for part in parts.iter().take(parts.len().saturating_sub(1)) {
            for (x, tokens) in part.clone().step_by(64).zip(a[part.clone()].chunks(64)) {
                // Every script has more than `max_edits`.
                if ones + max_deleted < x {
                    changed_a.fill(true);
                    changed_b.fill(true);
                    return;
                }
                while let Some(word) = row.bits.get(row.from)
                    && ones_before + word.count_ones() as usize + max_deleted < x
                {
                    ones_before += word.count_ones() as usize;
                    row.from += 1;
                }
                let words = (ones + tokens.len() + max_inserted).div_ceil(64);
                ones += self.advance_within(&mut row, words, tokens);
            }
            first_rows.push(row.bits.clone());
        }

        let mut y = changed_b.len();
        let (mut log, mut log_starts) = (Vec::new(), Vec::new());
        for (part, mut bits) in parts.into_iter().zip(first_rows).rev() {
            // No bit depends on a later one, and those that were not reached are 0.
            bits.resize(y.div_ceil(64), 0);
            // A script has at most one match for each token of the part, so a shortest one enters the part at most that
            // many 1s before `y`. Ignoring earlier matches changes no value along the script and raises none.
            let (mut from, mut ones) = (y / 64, 0);
            while from > 0 && ones <= part.len() {
                from -= 1;
                ones += bits[from].count_ones() as usize;
            }
            let mut row = Row::new(bits, from);
            log_starts.clear();
            for &token in &a[part.clone()] {
                log_starts.push(log.len());
                self.advance::<true>(&mut row, token, &mut log);
            }
            for (x, &log_start) in part.zip(&log_starts).rev() {
                while y > 0 && !row.goes_up(y - 1) {
                    y -= 1;
                    changed_b[y] = true;
                }
                if y == 0 {
                    changed_a[..=x].fill(true);
                    return;
                }
                self.go_back(&mut row, a[x], &log[log_start..]);
                log.truncate(log_start);
                if row.goes_up(y - 1) {
                    changed_a[x] = true;
                } else {
                    y -= 1;
                }
            }
        }
        changed_b[..y].fill(true);
    }
}

#[cfg(test)]
mod tests {
    use super::Matches;

    #[test]
    fn guess_is_an_upper_bound_that_leaves_much_out() {
        let mut state = 1u32;
        let mut next = || {
            state = state.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            (state >> 16) % 4
        };
        let a: Vec<u32> = (0..6400).map(|_| next()).collect();
        let b: Vec<u32> = (a.chunks(16).flat_map(|part| &part[1..]).copied()).collect();
        let mut matches = Matches::new(&a, 4);
        matches.fill_masks();
        let guess = matches.guess(&b, matches.cost(&b));
        assert!((400..800).contains(&guess), "{guess}");
    }

    #[test]
    fn least_edits_counts_the_surplus_on_both_sides() {
        let (a, b) = ([0, 0, 0, 1, 2], [2, 1, 1, 3, 3, 3, 0]);
        assert_eq!(Matches::new(&b, 4).least_edits(&a), 2 + 1 + 3);
        assert_eq!(Matches::new(&a, 4).least_edits(&b), 2 + 1 + 3);
        assert_eq!(Matches::new(&[1, 0], 2).least_edits(&[0, 1]), 0);
    }
}
