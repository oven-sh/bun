//! The script of [`tokens`](crate::tokens) for texts with few changed tokens, without a number for each token.
//!
//! The rounds of `tokens::search` run on the texts themselves: a run of equal tokens is compared as one piece, and the
//! tokens in it are only counted.

use core::ops::Range;

use bun_core::slice_as_bytes;
use bun_core::strings::{CodeUnits, index_of};

use crate::Hunk;
use crate::tokens::{
    LONG_LINE, Split, Unit, as_slice, as_slices, common_prefix, edits_within, for_each_line_end,
    is_same,
};

// Measured, in steps of the search. Times change little with them.
const ROUND_COST: usize = 20;
const COMPARE_COST: usize = 4;
const RUN_COST: usize = 16;
const LINE_ID_COST: usize = 8;
/// Of a word or a code point.
const SHORT_ID_COST: usize = 2;
const TABLE_COST: usize = 64;
const UNITS_PER_STEP: usize = 64;

const MIN_TOKENS: usize = 256;
const MIN_TOKENS_PER_SURPLUS: usize = 4;

/// One of the two texts of [`follow`]. Its tokens count from the end of the common head.
pub(crate) trait Text {
    /// Each diagonal reads another place of the texts, so with every so many more of them a step costs one more.
    const CACHED_DIAGONALS: usize = 512;

    /// Not if the texts have few tokens, or one has far more: numbering them is faster.
    fn is_worth_following(n: usize, m: usize) -> bool {
        n.min(m) >= (MIN_TOKENS_PER_SURPLUS * n.abs_diff(m)).max(MIN_TOKENS)
    }
    /// The tokens before the common tail.
    fn count(&self) -> usize;
    /// What it takes to number them instead.
    fn cost_of_ids(&self) -> usize;
    /// `None` if [`least_rounds`] is not to be asked.
    fn sampled(&self) -> Option<Sampled<'_>> {
        None
    }
    /// Finds the starts of all of them.
    fn find_all(&mut self) {}
    /// How many tokens are equal from `x` and from `y` of `other` on.
    fn equal(&mut self, other: &mut Self, x: usize, y: usize, work: &mut usize) -> usize;
    /// [`Side::advance`] along `self`.
    fn advance(&mut self, across: &mut Self, side: Side<'_>, work: &mut usize) -> usize;
    /// After [`Followed::Found`]: where the tokens at the ends of each hunk start. `None` if each token is one unit.
    fn starts(self) -> Option<Vec<u32>>;
    /// After [`Followed::GaveUp`]: the same for each token up to the first of the common tail.
    fn all_starts(self) -> Option<Vec<u32>>;
}

/// The diagonals on one side of the goal, from the outside in. A point is a token of one text, and adding `shift` to
/// the first gives the token of the other.
pub(crate) struct Side<'a> {
    before: &'a [u32],
    now: &'a mut [u32],
    shift: isize,
}

impl<'a> Side<'a> {
    fn new(before: &'a [u32], now: &'a mut [u32], shift: usize) -> Self {
        let shift = shift as isize;
        Self { before, now, shift }
    }

    /// One round. Returns how far one more edit gets on the goal, or 0 if this side has no diagonal yet.
    #[inline(always)]
    fn advance(self, mut equal: impl FnMut(usize, usize) -> usize) -> usize {
        let (mut towards, mut shift) = (0, self.shift);
        for (&away, point) in self.before.iter().zip(self.now) {
            let mut at = towards.max(away);
            at += equal(at as usize, (at as isize + shift) as usize) as u32;
            *point = at;
            towards = at + 1;
            shift -= 1;
        }
        towards as usize
    }
}

/// A text in which each unit is a token.
pub(crate) struct Units<'a> {
    /// From the end of the common head.
    text: CodeUnits<'a>,
    count: usize,
}

impl<'a> Units<'a> {
    pub(crate) fn new<T: Unit>(text: &'a [T], changed: Range<usize>) -> Self {
        Self {
            text: T::units(&text[changed.start..]),
            count: changed.len(),
        }
    }
}

#[inline(always)]
fn equal_units<A: Unit, B: Unit>(a: &[A], b: &[B], x: usize, y: usize, work: &mut usize) -> usize {
    #[cold]
    #[inline(never)]
    fn run<A: Unit, B: Unit>(a: &[A], b: &[B], work: &mut usize) -> usize {
        let same = common_prefix(a, b);
        *work += COMPARE_COST + same / UNITS_PER_STEP;
        same
    }
    let is_equal = |x: usize, y: usize| match (a.get(x), b.get(y)) {
        (Some(&one), Some(&other)) => one.into() == other.into(),
        _ => false,
    };
    if !is_equal(x, y) {
        return 0;
    }
    // Most matches are by chance.
    if !is_equal(x + 1, y + 1) {
        return 1;
    }
    run(&a[x..], &b[y..], work)
}

impl Text for Units<'_> {
    fn count(&self) -> usize {
        self.count
    }

    fn cost_of_ids(&self) -> usize {
        SHORT_ID_COST * self.count
    }

    fn sampled(&self) -> Option<Sampled<'_>> {
        Some(Sampled {
            text: self.text,
            count: self.count,
            offsets: None,
        })
    }

    fn equal(&mut self, other: &mut Self, x: usize, y: usize, work: &mut usize) -> usize {
        let (a, b) = (self.text, other.text);
        as_slices!(a, b => equal_units(a, b, x, y, work))
    }

    #[inline(never)]
    fn advance(&mut self, across: &mut Self, side: Side<'_>, work: &mut usize) -> usize {
        let (a, b) = (self.text, across.text);
        as_slices!(a, b => side.advance(|x, y| equal_units(a, b, x, y, work)))
    }

    fn starts(self) -> Option<Vec<u32>> {
        None
    }

    fn all_starts(self) -> Option<Vec<u32>> {
        None
    }
}

/// A text with the places of its words or code points.
pub(crate) struct Tokens<'a> {
    split: Split,
    text: CodeUnits<'a>,
    count: usize,
    /// The start of the first token and the end of each. Those of the common tail are added as the search gets there.
    offsets: Vec<u32>,
}

impl<'a> Tokens<'a> {
    pub(crate) fn new(split: Split, text: CodeUnits<'a>, changed: Range<usize>) -> Self {
        let offsets = split.offsets(text, changed.start, changed.end);
        Self {
            split,
            text,
            count: offsets.len() - 1,
            offsets,
        }
    }

    /// Adds the tokens up to the one that the unit `at` is in.
    fn read_past(&mut self, at: usize) {
        let (text, mut end) = (self.text, self.offsets[self.offsets.len() - 1] as usize);
        as_slice!(text => while end <= at && end < text.len() {
            end = self.split.end(text, end);
            self.offsets.push(end as u32);
        });
    }
}

/// `partition_point`, in a time that depends on the result and not on the length.
fn count_below(sorted: &[u32], limit: usize) -> usize {
    let is_below = |&it: &u32| (it as usize) < limit;
    let mut end = 1;
    while sorted.get(end).is_some_and(is_below) {
        end *= 2;
    }
    sorted[..end.min(sorted.len())].partition_point(is_below)
}

impl Text for Tokens<'_> {
    fn count(&self) -> usize {
        self.count
    }

    fn cost_of_ids(&self) -> usize {
        let units = self.offsets[self.count] - self.offsets[0];
        SHORT_ID_COST * self.count + units as usize / UNITS_PER_STEP
    }

    fn sampled(&self) -> Option<Sampled<'_>> {
        Some(Sampled {
            text: self.text,
            count: self.count,
            offsets: Some(&self.offsets),
        })
    }

    #[inline(never)]
    fn equal(&mut self, other: &mut Self, x: usize, y: usize, work: &mut usize) -> usize {
        let (a, b) = (self.text, other.text);
        let (from_a, from_b) = (self.offsets[x] as usize, other.offsets[y] as usize);
        let same = as_slices!(a, b => common_prefix(&a[from_a..], &b[from_b..]));
        let (to_a, to_b) = (from_a + same, from_b + same);
        *work += RUN_COST + same / UNITS_PER_STEP;
        self.read_past(to_a);
        other.read_past(to_b);
        // Two neighboring units decide whether a token ends between them, so before `to_a` both texts have the same ends.
        let run = count_below(&self.offsets[x + 1..], to_a);
        let ends_at =
            |text: &Self, token: usize, at| text.offsets.get(token + 1) == Some(&(at as u32));
        run + usize::from(ends_at(self, x + run, to_a) && ends_at(other, y + run, to_b))
    }

    #[inline(never)]
    fn advance(&mut self, across: &mut Self, side: Side<'_>, work: &mut usize) -> usize {
        let (a, b) = (self.text, across.text);
        as_slices!(a, b => side.advance(|x, y| {
            if let ([start_a, end_a, more_a @ ..], [start_b, end_b, more_b @ ..]) =
                (&self.offsets[x..], &across.offsets[y..])
            {
                let differ = |&in_a: &u32, &in_b: &u32| {
                    u32::from(a[in_a as usize]) != u32::from(b[in_b as usize])
                };
                if differ(start_a, start_b) || end_a - start_a != end_b - start_b {
                    return 0;
                }
                // Most matches are by chance, as of two spaces.
                let is_next_known = !more_a.is_empty() && !more_b.is_empty();
                if end_a - start_a == 1 && is_next_known && differ(end_a, end_b) {
                    *work += COMPARE_COST;
                    return 1;
                }
            }
            self.equal(across, x, y, work)
        }))
    }

    fn starts(self) -> Option<Vec<u32>> {
        Some(self.offsets)
    }

    fn all_starts(mut self) -> Option<Vec<u32>> {
        self.offsets.truncate(self.count + 1);
        Some(self.offsets)
    }
}

const UNKNOWN: u32 = u32::MAX;

/// A text whose lines are found only where the search looks.
pub(crate) struct Lines<'a> {
    text: CodeUnits<'a>,
    /// The units and the lines between the common head and the common tail.
    units: usize,
    count: usize,
    /// By line after the common head. The last is `UNKNOWN`. Lines past the end of the text are empty.
    starts: Vec<u32>,
}

impl<'a> Lines<'a> {
    pub(crate) fn new<T: Unit>(text: &'a [T], changed: Range<usize>) -> Self {
        // Finding long lines is as fast as counting them.
        let (mut starts, mut at) = (Vec::with_capacity(16), changed.start);
        starts.push(at as u32);
        while at < changed.end && at - changed.start >= LONG_LINE * (starts.len() - 1) {
            at = Split::Lines.end(text, at);
            starts.push(at as u32);
        }
        let count = starts.len() - 1 + Split::Lines.count(&text[at..changed.end]);
        // With room for the first lines of the tail.
        starts.resize(count + 4, UNKNOWN);
        Self {
            text: T::units(text),
            units: changed.len(),
            count,
            starts,
        }
    }

    fn set_start(&mut self, line: usize, start: usize) {
        if self.starts.len() < line + 2 {
            self.starts.resize(2 * line + 2, UNKNOWN);
        }
        self.starts[line] = start as u32;
    }

    /// The start of `line` is known. After this, so is its end.
    #[inline]
    fn get(&mut self, line: usize) -> Range<usize> {
        let (text, start) = (self.text, self.starts[line] as usize);
        if self.starts[line + 1] == UNKNOWN {
            self.set_start(line + 1, as_slice!(text => Split::Lines.end(text, start)));
        }
        start..self.starts[line + 1] as usize
    }

    /// The start of the first line, and the end of each line before the common tail.
    pub(crate) fn offsets(mut self) -> Vec<u32> {
        self.find_all();
        self.starts.truncate(self.count + 1);
        self.starts
    }
}

/// How many lines are equal from `x` and `y` on. After this, the ends of the first lines that differ are known.
#[inline(never)]
fn equal_lines(
    a: &mut Lines<'_>,
    b: &mut Lines<'_>,
    x: usize,
    y: usize,
    work: &mut usize,
) -> usize {
    let (in_a, in_b) = (a.get(x), b.get(y));
    if in_a.len() != in_b.len() {
        return 0;
    }
    *work += COMPARE_COST + in_a.len() / UNITS_PER_STEP;
    let (text_a, text_b, from_a, from_b) = (a.text, b.text, in_a.end, in_b.end);
    let (same, run) = as_slices!(text_a, text_b => {
        if !is_same(&text_a[in_a], &text_b[in_b]) {
            return 0;
        }
        let same = Split::Lines.common_head(&text_a[from_a..], &text_b[from_b..]);
        (same, 1 + Split::Lines.count(&text_a[from_a..from_a + same]))
    });
    a.set_start(x + run, from_a + same);
    b.set_start(y + run, from_b + same);
    let compared = same + a.get(x + run).len().min(b.get(y + run).len());
    *work += RUN_COST + compared / UNITS_PER_STEP;
    run
}

impl Text for Lines<'_> {
    /// Most steps compare only lengths, and numbering many lines misses the cache too.
    const CACHED_DIAGONALS: usize = usize::MAX;

    fn is_worth_following(n: usize, m: usize) -> bool {
        // If most of these differ, finding that out takes longer than numbering them.
        !(9..=32).contains(&(n + m))
    }

    fn count(&self) -> usize {
        self.count
    }

    fn cost_of_ids(&self) -> usize {
        LINE_ID_COST * self.count + self.units / UNITS_PER_STEP
    }

    fn find_all(&mut self) {
        let starts = self.starts[..=self.count].iter();
        let known = starts.take_while(|&&start| start != UNKNOWN).count();
        let from = self.starts[known - 1] as usize;
        let to = self.starts[0] as usize + self.units;
        let (text, mut rest) = (self.text, self.starts[known..].iter_mut());
        let found = |end| {
            if let Some(start) = rest.next() {
                *start = (from + end) as u32;
            }
        };
        as_slice!(text => for_each_line_end(&text[from..to], found));
        self.starts[self.count] = to as u32;
    }

    fn equal(&mut self, other: &mut Self, x: usize, y: usize, work: &mut usize) -> usize {
        equal_lines(self, other, x, y, work)
    }

    #[inline(always)]
    fn advance(&mut self, across: &mut Self, side: Side<'_>, work: &mut usize) -> usize {
        side.advance(|x, y| {
            let (a, b) = (&self.starts[x..x + 2], &across.starts[y..y + 2]);
            // Lines of different lengths differ.
            if a[1].wrapping_sub(a[0]) == b[1].wrapping_sub(b[0]) || a[1].max(b[1]) == UNKNOWN {
                return equal_lines(self, across, x, y, work);
            }
            0
        })
    }

    /// Those that were not needed are `UNKNOWN`.
    fn starts(self) -> Option<Vec<u32>> {
        Some(self.starts)
    }

    fn all_starts(self) -> Option<Vec<u32>> {
        Some(self.offsets())
    }
}

pub(crate) struct Sampled<'a> {
    text: CodeUnits<'a>,
    count: usize,
    /// `None` if each token is one unit.
    offsets: Option<&'a [u32]>,
}

impl Sampled<'_> {
    #[inline]
    fn start(&self, token: usize) -> usize {
        self.offsets.map_or(token, |it| it[token] as usize)
    }

    /// Equal tokens have the same key.
    #[inline]
    fn for_each_key(&self, tokens: Range<usize>, mut found: impl FnMut(usize)) {
        let text = self.text;
        as_slice!(text => match self.offsets {
            None => text[tokens].iter().for_each(|&unit| found(usize::from(unit) % KEYS)),
            Some(offsets) => for &[from, to] in offsets[tokens.start..=tokens.end].array_windows() {
                let (first, last) = (text[from as usize], text[to as usize - 1]);
                let ends = usize::from(first) * 32 + usize::from(last);
                found((ends * 9 + (to - from) as usize) % KEYS);
            },
        });
    }
}

/// With less spent, sampling costs about as much as it can save.
const SAMPLE_FROM: usize = 1024;
const KEYS: usize = 1 << 13;
/// In units.
const SAMPLE: usize = 8;
/// How many samples are taken of as many tokens as the search has rounds for.
const SAMPLES: usize = 2;
/// Most edits move the next sample by fewer tokens.
const NEAR: usize = 16;

/// A token in `window` of `long`, if possible close to `near`, from which `SAMPLE` units are as from `token` of `short`.
fn find_sample(
    short: &Sampled<'_>,
    token: usize,
    long: &Sampled<'_>,
    window: &Range<usize>,
    near: usize,
    compared: &mut usize,
) -> Option<usize> {
    let a = short.text;
    let wide = as_slice!(a => a[short.start(token)..].first_chunk::<SAMPLE>()?.map(u16::from));
    let narrow = wide.map(|unit| unit as u8);
    // As bytes in the width of `long`.
    let (sample, bytes) = match long.text {
        CodeUnits::U16(text) => (slice_as_bytes(&wide), slice_as_bytes(text)),
        CodeUnits::U8(text) if narrow.map(u16::from) == wide => (&narrow[..], text),
        CodeUnits::U8(_) => return None,
    };
    let (width, first) = (sample.len() / SAMPLE, sample.first_chunk::<SAMPLE>());
    let is_at = |&at: &usize| {
        let rest = &bytes[long.start(at) * width..];
        rest.first_chunk() == first && rest.starts_with(sample)
    };
    let mut close = (0..NEAR).flat_map(|by| [near + by, near.wrapping_sub(by)]);
    if let Some(at) = close.find(|at| window.contains(at) && is_at(at)) {
        return Some(at);
    }
    let found = match (long.offsets, long.text) {
        (None, CodeUnits::U8(text)) => {
            let text = &text[window.start..text.len().min(window.end + SAMPLE - 1)];
            index_of(text, sample).map(|at| window.start + at)
        }
        (None, CodeUnits::U16(text)) => {
            let places = text[window.start..].array_windows().take(window.len());
            window
                .clone()
                .zip(places)
                .find_map(|(at, place)| (*place == wide).then_some(at))
        }
        (Some(_), _) => window.clone().find(is_at),
    };
    *compared += found.unwrap_or(window.end) - window.start;
    found
}

/// A search that ends within `rounds` takes at least this many: one for each token of `short` with no match in reach.
fn least_rounds(short: &Sampled<'_>, long: &Sampled<'_>, rounds: usize) -> usize {
    let (surplus, stride) = (long.count - short.count, (rounds / SAMPLES).max(SAMPLE));
    let (mut shift, mut least, mut compared) = (0, 0, 0);
    for from in (0..short.count).step_by(stride) {
        if compared >= rounds * rounds {
            break;
        }
        let to = short.count.min(from + stride);
        // No script of so many rounds moves these tokens out of this.
        let window = from.saturating_sub(rounds)..long.count.min(to + surplus + rounds);
        let middle = from.midpoint(to);
        let near = middle.saturating_add_signed(shift);
        // Where a sample is found, too few tokens lack a match to be worth counting.
        if let Some(at) = find_sample(short, middle, long, &window, near, &mut compared) {
            shift = at as isize - middle as isize;
            continue;
        }
        compared += window.len();
        let mut is_in_window = [false; KEYS];
        long.for_each_key(window, |key| is_in_window[key] = true);
        short.for_each_key(from..to, |key| least += usize::from(!is_in_window[key]));
    }
    least
}

/// Whether a search that is expected to take `rounds` has too many tokens ahead without a match to end in `max_steps`.
#[inline(never)]
fn will_run_out(
    a: &Sampled<'_>,
    b: &Sampled<'_>,
    rounds: usize,
    max_steps: usize,
    max_edits: usize,
) -> bool {
    let (short, long) = if a.count <= b.count { (a, b) } else { (b, a) };
    let surplus = long.count - short.count;
    let max_rounds = (edits_within(surplus, max_steps) - surplus) / 2;
    // If `max_edits` ends the search within the budget, nothing is lost.
    (max_edits - surplus) / 2 > max_rounds
        && least_rounds(short, long, max_steps.isqrt()) > max_rounds.saturating_sub(rounds)
}

pub(crate) enum Followed {
    Found(Vec<Hunk>),
    TooFar,
    /// Numbering the tokens looks faster.
    GaveUp,
}

/// The hunks count tokens from the end of the common head.
pub(crate) fn follow<T: Text>(a: &mut T, b: &mut T, max_edits: usize) -> Followed {
    let (n, m) = (a.count(), b.count());
    if !T::is_worth_following(n, m) {
        return Followed::GaveUp;
    }
    // How many more tokens `a` has, and `b`.
    let (up, down) = (n.saturating_sub(m), m.saturating_sub(n));
    let surplus = up + down;
    let by_ids = a.cost_of_ids() + b.cost_of_ids() + TABLE_COST;
    let trial = by_ids / 32;
    // A point is kept for each step, so this also bounds the memory.
    let budget = by_ids.min(2 * (n + m) + (1 << 21));
    // The first round reads `surplus` tokens. If that is many, one pass finds them faster.
    if surplus > trial && surplus <= max_edits {
        a.find_all();
        b.find_all();
    }
    let steps = |rounds: usize| rounds.saturating_mul(rounds + surplus + ROUND_COST);
    let step_cost = |rounds: usize| 1 + (surplus + 2 * rounds) / T::CACHED_DIAGONALS;
    // `surplus` zeros, then two lists for each round: x on one side of the goal, y on the other. Both end with the
    // goal. All are kept, so that `backtrack` compares nothing.
    let mut points = Vec::with_capacity(surplus * 2 + 64);
    let (mut round, mut work, mut has_sampled) = (0, 0, false);
    loop {
        let width = surplus + 2 * round;
        if width > max_edits {
            return Followed::TooFar;
        }
        let start = points.len().max(surplus);
        points.resize(start + width + 2, 0);
        let (before, now) = points[start - width..].split_at_mut(width);
        let (left, right) = before.split_at(up + round);
        let (below, above) = now.split_at_mut(up + round + 1);
        let deleted = a.advance(b, Side::new(left, below, round + down), &mut work);
        let inserted = b.advance(a, Side::new(right, above, round + up), &mut work);
        let mut x = deleted.max((inserted + up).saturating_sub(down));
        if x < n {
            x += a.equal(b, x, x + down - up, &mut work);
        }
        if x >= n {
            return Followed::Found(backtrack(
                &points,
                up as isize,
                down as isize,
                round as isize,
            ));
        }
        (below[up + round], above[down + round]) = (x as u32, (x + down - up) as u32);
        round += 1;
        work += width + ROUND_COST;
        let spent = work.saturating_mul(step_cost(round));
        // After `trial` steps, the progress tells how many rounds to expect.
        if spent > trial {
            // Later only the last half of the rounds counts: a long run at the start says little about the rest.
            let (since, from) = match round / 2 {
                half if half > 0 && spent > budget / 8 => {
                    let goal = (half + 1) * (surplus + half) + up + half;
                    (half, points[goal] as usize)
                }
                _ => (0, up),
            };
            let rounds = since + (round - since) * (n - from) / (x - from + 1);
            let rounds = rounds.min((max_edits - surplus) / 2);
            let expected = steps(rounds).saturating_mul(work) / steps(round);
            if expected.saturating_mul(step_cost(rounds)).max(spent) > budget {
                return Followed::GaveUp;
            }
            // The progress does not show a rewritten part until the search gets there.
            if spent > (budget / 16).max(SAMPLE_FROM)
                && !core::mem::replace(&mut has_sampled, true)
                && let Some((a, b)) = a.sampled().zip(b.sampled())
                && will_run_out(&a, &b, rounds, budget / step_cost(rounds), max_edits)
            {
                return Followed::GaveUp;
            }
        }
    }
}

/// The hunks of the path that ends on the goal in `round`.
fn backtrack(points: &[u32], up: isize, down: isize, mut round: isize) -> Vec<Hunk> {
    let delta = up - down;
    // The x of the point on the diagonal that is `off` from the goal, or -1.
    let furthest = |round: isize, off: isize| {
        let (first, width, shift) = if off <= 0 {
            (0, up + round, 0)
        } else {
            (up + round + 1, down + round, delta + off)
        };
        if round < 0 || off.abs() > width {
            return -1;
        }
        let start = (round + 1) * (up + down + round);
        points[(start + first + width - off.abs()) as usize] as isize + shift
    };
    let mut hunks = Vec::<Hunk>::with_capacity(round as usize + 1);
    let mut off = 0;
    while round > 0 || off != -delta {
        let left = (round - isize::from(off > 0), off - 1);
        let right = (round - isize::from(off < 0), off + 1);
        let (from_left, from_right) = (furthest(left.0, left.1), furthest(right.0, right.1));
        let x = from_right.max(from_left + 1);
        let (x, y) = (x as usize, (x - delta - off) as usize);
        let hunk = match hunks.last_mut() {
            Some(hunk) if hunk.a_lo == x => hunk,
            _ => hunks.push_mut(Hunk {
                a_lo: x,
                a_hi: x,
                b_lo: y,
                b_hi: y,
            }),
        };
        if from_left < from_right {
            hunk.b_lo -= 1;
            (round, off) = right;
        } else {
            hunk.a_lo -= 1;
            (round, off) = left;
        }
    }
    hunks.reverse();
    hunks
}

#[cfg(test)]
mod tests {
    use super::{
        CodeUnits, Followed, Sampled, Side, Text, Units, find_sample, follow, least_rounds,
    };

    /// With the rounds that were searched.
    struct Counted<'a>(Units<'a>, usize);

    impl Text for Counted<'_> {
        fn count(&self) -> usize {
            self.0.count()
        }
        fn cost_of_ids(&self) -> usize {
            self.0.cost_of_ids()
        }
        fn sampled(&self) -> Option<Sampled<'_>> {
            self.0.sampled()
        }
        fn equal(&mut self, other: &mut Self, x: usize, y: usize, work: &mut usize) -> usize {
            self.0.equal(&mut other.0, x, y, work)
        }
        fn advance(&mut self, across: &mut Self, side: Side<'_>, work: &mut usize) -> usize {
            self.1 += 1;
            self.0.advance(&mut across.0, side, work)
        }
        fn starts(self) -> Option<Vec<u32>> {
            None
        }
        fn all_starts(self) -> Option<Vec<u32>> {
            None
        }
    }

    #[test]
    fn follow_gives_up_long_before_it_gets_to_a_rewritten_end() {
        let text: Vec<u16> = (0..20_000).map(|at| 1 + at % 5000).collect();
        let mut edited = text.clone();
        edited.iter_mut().step_by(160).for_each(|it| *it = 0);
        edited[19_400..].fill(0);
        let [mut a, mut b] = [&text, &edited].map(|it| Counted(Units::new(it, 0..it.len()), 0));
        assert!(matches!(
            follow(&mut a, &mut b, usize::MAX),
            Followed::GaveUp
        ));
        // The edits before the end take 122.
        assert!(a.1 < 80, "{}", a.1);
    }

    #[test]
    fn find_sample_compares_units_of_either_width() {
        let narrow: Vec<u8> = (0..200).collect();
        let wide: Vec<u16> = (0..200).collect();
        let same_low_bytes: Vec<u16> = (0x100..0x100 + 200).collect();
        let offsets: Vec<u32> = (0..=200).collect();
        let texts = [CodeUnits::U8(&narrow), CodeUnits::U16(&wide)];
        for offsets in [None, Some(&offsets[..])] {
            let sampled = |text| Sampled {
                text,
                count: 200,
                offsets,
            };
            for (long, near) in texts.into_iter().flat_map(|it| [(it, 0), (it, 95)]) {
                let find = |short| {
                    find_sample(
                        &sampled(short),
                        100,
                        &sampled(long),
                        &(10..200),
                        near,
                        &mut 0,
                    )
                };
                assert_eq!(texts.map(find), [Some(100); 2]);
                assert_eq!(find(CodeUnits::U16(&same_low_bytes)), None);
            }
        }
    }

    #[test]
    fn least_rounds_counts_only_tokens_without_a_match() {
        let text: Vec<u16> = (100..4100).collect();
        let offsets: Vec<u32> = (0..=8000).collect();
        for offsets in [None, Some(&offsets[..])] {
            let least = |edit: fn(u16) -> Vec<u16>| {
                let edited: Vec<u16> = text.iter().copied().flat_map(edit).collect();
                let [short, long] = [&text, &edited].map(|it| Sampled {
                    text: CodeUnits::U16(it),
                    count: it.len(),
                    offsets,
                });
                least_rounds(&short, &long, 400)
            };
            assert_eq!(least(|it| vec![it]), 0);
            assert_eq!(least(|it| vec![if it < 3800 { it } else { 0 }]), 300);
            assert_eq!(least(|it| vec![if it % 100 == 0 { 0 } else { it }]), 40);
            assert_eq!(
                least(|it| if it % 5 == 0 { vec![it, 0] } else { vec![it] }),
                0
            );
        }
    }
}
