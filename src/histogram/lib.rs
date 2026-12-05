//! A histogram of integers that keeps a fixed number of significant decimal digits over its whole range. It backs
//! `createHistogram()` and `monitorEventLoopDelay()` of `node:perf_hooks`.
//!
//! The layout and the results are those of HdrHistogram, which Node.js uses:
//! - https://github.com/HdrHistogram/HdrHistogram_c (Michael Barker, CC0 1.0 or BSD 2-Clause)
//!
//! They differ on purpose where the library or Node.js overflows or contradicts itself. Each such place says
//! "Node.js:", and `test/js/bun/perf_hooks/histogram.test.ts` marks its test `notInNode`.
//!
//! Values are counted in buckets. Bucket 0 has `sub_bucket_count` slots, each `1 << unit_magnitude` wide. Every later
//! bucket covers twice the range of the one before it with slots twice as wide, and only its upper half is stored:
//! the lower half is what the earlier buckets cover. So a value is known to within one slot, and every result
//! is an edge or the middle of a slot.
//!
//! The counts and the percentiles do not depend on the platform's `libm`: their only float operations are the
//! IEEE-exact ones.

#![feature(float_erf, float_gamma)]
#![forbid(unsafe_code)]
#![deny(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable
)]

mod analysis;
mod export;

pub use analysis::{Buckets, Dequantization, Interval, MannWhitneyTest, Qrde, WelchTest};

/// What an empty histogram reports as its minimum.
const EMPTY_MIN: u64 = i64::MAX as u64;

/// The counts of 512 slots in a row: 4 KiB.
type Chunk = [u64; CHUNK_LEN];
const CHUNK_LEN: usize = 512;

#[derive(Clone)]
pub struct Histogram {
    lowest_discernible_value: u64,
    highest_trackable_value: u64,
    figures: u32,
    unit_magnitude: u32,
    sub_bucket_half_count_magnitude: u32,
    /// One for every `CHUNK_LEN` slots that a value can reach, or none at all while the histogram is empty. A chunk
    /// exists once one of its slots is used, so the memory depends on how many different values were recorded and
    /// not on how large they are: all the slots would take 360 KB with 3 figures, and 38 MB with 5.
    chunks: Vec<Option<Box<Chunk>>>,
    /// How many of `chunks` exist.
    chunk_count: usize,
    /// The sum of the counts, so no slot and no partial sum overflows.
    count: u64,
    exceeds: u64,
    /// The first and the last slot that is not zero. `first > last` while the histogram is empty.
    first: usize,
    last: usize,
    /// How many times values were removed.
    reset_count: u64,
    /// By how many slots the counts are rotated in the exported form.
    exported_index_offset: usize,
    ewma: Ewma,
}

/// The exponentially weighted moving averages of the recorded values. They are kept if `alpha` is above 0.
#[derive(Clone, Copy, Default)]
struct Ewma {
    alpha: f64,
    /// `error_rate` is that of the values above it, unless it is 0.
    threshold: u64,
    has_samples: bool,
    mean: f64,
    variance: f64,
    error_rate: f64,
}

impl Ewma {
    #[cold]
    fn update(&mut self, value: u64) {
        let exceeded = f64::from(self.threshold > 0 && value > self.threshold);
        let value = value as f64;
        if !self.has_samples {
            self.has_samples = true;
            self.mean = value;
            self.error_rate = exceeded;
            return;
        }
        let difference = value - self.mean;
        self.mean += self.alpha * difference;
        self.variance = (1.0 - self.alpha) * (self.variance + self.alpha * difference * difference);
        if self.threshold > 0 {
            self.error_rate += self.alpha * (exceeded - self.error_rate);
        }
    }
}

pub enum DiffError {
    /// The two differ in their range or precision.
    Incompatible,
    /// Values were removed after the earlier one was taken.
    Reset,
    /// The earlier one has values that the later one does not have.
    NotEarlier,
}

/// The values that one slot stands for.
#[derive(Clone, Copy)]
struct Slot {
    lowest: u64,
    /// A power of two. `lowest + width` is at most `1 << 63`.
    width: u64,
}

impl Slot {
    fn highest(self) -> u64 {
        self.lowest + (self.width - 1)
    }

    fn median(self) -> u64 {
        self.lowest + (self.width >> 1)
    }
}

impl Histogram {
    /// Counts the values up to `highest`, telling apart any two that differ by `lowest` or more and in their first
    /// `figures` decimal digits. `None` unless `1 <= lowest`, `2 * lowest <= highest <= i64::MAX`, `1 <= figures <= 5`
    /// and a bucket of slots as wide as `lowest` fits in 62 bits.
    pub fn new(lowest: u64, highest: u64, figures: u32) -> Option<Self> {
        if lowest < 1 || highest > EMPTY_MIN || lowest > highest / 2 || !(1..=5).contains(&figures)
        {
            return None;
        }
        let sub_bucket_count = (2 * 10u64.pow(figures)).next_power_of_two();
        let sub_bucket_half_count_magnitude = sub_bucket_count.ilog2() - 1;
        let unit_magnitude = lowest.ilog2();
        if unit_magnitude + sub_bucket_half_count_magnitude > 61 {
            return None;
        }
        Some(Self {
            lowest_discernible_value: lowest,
            highest_trackable_value: highest,
            figures,
            unit_magnitude,
            sub_bucket_half_count_magnitude,
            chunks: Vec::new(),
            chunk_count: 0,
            count: 0,
            exceeds: 0,
            first: usize::MAX,
            last: 0,
            reset_count: 0,
            exported_index_offset: 0,
            ewma: Ewma::default(),
        })
    }

    /// Keeps moving averages in which a value has half of its weight after `half_life` more.
    pub fn with_ewma(mut self, half_life: f64, threshold: u64) -> Self {
        if half_life > 0.0 {
            self.ewma.alpha = 1.0 - (-core::f64::consts::LN_2 / half_life).exp();
        }
        self.ewma.threshold = threshold;
        self
    }

    fn empty_with_same_layout(&self) -> Self {
        Self {
            chunks: Vec::new(),
            chunk_count: 0,
            count: 0,
            exceeds: 0,
            first: usize::MAX,
            last: 0,
            reset_count: 0,
            ewma: Ewma::default(),
            ..*self
        }
    }

    /// Whether `value` was counted. One above the highest trackable value adds to [`Self::exceeds`] instead.
    pub fn record(&mut self, value: u64) -> bool {
        let recorded = self.record_n(value, 1);
        if recorded && self.ewma.alpha > 0.0 {
            self.ewma.update(value);
        }
        recorded
    }

    /// Also counts the values that samples every `expected_interval` would have seen while `value` passed.
    pub fn record_corrected(&mut self, value: u64, expected_interval: u64) {
        if !self.record(value) || expected_interval == 0 {
            return;
        }
        let mut missing = value.saturating_sub(expected_interval);
        while missing >= expected_interval {
            let slot = self.slot(self.index_of(missing));
            let n = (missing - slot.lowest.max(expected_interval)) / expected_interval + 1;
            self.record_n(missing, n);
            missing = missing.saturating_sub(n * expected_interval);
        }
    }

    fn record_n(&mut self, value: u64, n: u64) -> bool {
        if value <= self.highest_trackable_value {
            return self.add_to_slot(self.index_of(value), n);
        }
        self.exceeds = self.exceeds.saturating_add(n);
        false
    }

    /// `index` is below `counts_len`, and `n` is not 0.
    fn add_to_slot(&mut self, index: usize, n: u64) -> bool {
        if let Some(count) = self.count.checked_add(n) {
            if !matches!(self.chunks.get(index / CHUNK_LEN), Some(Some(_))) {
                self.add_chunk(index / CHUNK_LEN);
            }
            if let Some(Some(chunk)) = self.chunks.get_mut(index / CHUNK_LEN)
                && let Some(slot) = chunk.get_mut(index % CHUNK_LEN)
            {
                *slot += n;
                self.count = count;
                self.first = self.first.min(index);
                self.last = self.last.max(index);
                return true;
            }
        }
        self.exceeds = self.exceeds.saturating_add(n);
        false
    }

    /// `index` is that of a chunk that does not exist.
    #[cold]
    fn add_chunk(&mut self, index: usize) {
        if self.chunks.is_empty() {
            self.chunks = vec![None; self.counts_len().div_ceil(CHUNK_LEN)];
        }
        if let Some(chunk) = self.chunks.get_mut(index) {
            *chunk = Some(Box::new([0; CHUNK_LEN]));
            self.chunk_count += 1;
        }
    }

    /// Counts everything `other` counted, each value as the lowest of its slot in `other`. All of it is refused if the
    /// count could overflow: adding a part would change the shape of the distribution.
    ///
    /// Node.js: a value that does not fit here still adds to `count`, and not to `exceeds`.
    pub fn add(&mut self, other: &Self) {
        self.exceeds = self.exceeds.saturating_add(other.exceeds);
        if self.count.checked_add(other.count).is_none() {
            self.exceeds = self.exceeds.saturating_add(other.count);
            return;
        }
        for (slot, n) in other.slots() {
            self.record_n(slot.lowest, n);
        }
    }

    /// Removes the counts of `other`, slot by slot.
    pub fn subtract(&mut self, other: &Self) {
        let mut rest = self.empty_with_same_layout();
        for (index, n) in self.counts() {
            let n = n.saturating_sub(other.count_at_index(index));
            if n != 0 {
                rest.add_to_slot(index, n);
            }
        }
        rest.exceeds = self.exceeds.saturating_sub(other.exceeds);
        rest.reset_count = self.reset_count + 1;
        rest.ewma = self.ewma;
        *self = rest;
    }

    /// What was recorded since `earlier`, a copy of `self`, was taken.
    pub fn diff(&self, earlier: &Self) -> Result<Self, DiffError> {
        if self.lowest_discernible_value != earlier.lowest_discernible_value
            || self.highest_trackable_value != earlier.highest_trackable_value
            || self.figures != earlier.figures
            || self.exported_index_offset != earlier.exported_index_offset
        {
            return Err(DiffError::Incompatible);
        }
        if self.reset_count != earlier.reset_count {
            return Err(DiffError::Reset);
        }
        if self.exceeds < earlier.exceeds
            || (earlier.counts()).any(|(index, n)| self.count_at_index(index) < n)
        {
            return Err(DiffError::NotEarlier);
        }
        let mut diff = self.empty_with_same_layout();
        for (index, n) in self.counts() {
            let n = n - earlier.count_at_index(index);
            if n != 0 {
                diff.add_to_slot(index, n);
            }
        }
        diff.exceeds = self.exceeds - earlier.exceeds;
        Ok(diff)
    }

    /// Moves the counts out, which leaves `self` empty.
    pub fn take(&mut self) -> Self {
        let taken = Self {
            chunks: core::mem::take(&mut self.chunks),
            ..*self
        };
        self.reset();
        taken
    }

    pub fn reset(&mut self) {
        *self = Self {
            reset_count: self.reset_count + 1,
            ewma: Ewma {
                alpha: self.ewma.alpha,
                threshold: self.ewma.threshold,
                ..Ewma::default()
            },
            ..self.empty_with_same_layout()
        };
    }

    pub fn reset_count(&self) -> u64 {
        self.reset_count
    }

    pub fn ewma_mean(&self) -> f64 {
        self.ewma.mean
    }

    pub fn ewma_stddev(&self) -> f64 {
        self.ewma.variance.sqrt()
    }

    pub fn ewma_error_rate(&self) -> f64 {
        self.ewma.error_rate
    }

    /// How many values are in the slot of `value`.
    pub fn count_at(&self, value: u64) -> u64 {
        self.count_at_index(self.index_of(value))
    }

    fn count_at_index(&self, index: usize) -> u64 {
        let chunk = self.chunks.get(index / CHUNK_LEN).and_then(Option::as_ref);
        let n = chunk.and_then(|chunk| chunk.get(index % CHUNK_LEN));
        n.copied().unwrap_or(0)
    }

    /// The counts up to `step`, `2 * step` and so on. See [`Self::buckets_up_to`].
    pub fn linear_buckets(&self, step: u64) -> impl Iterator<Item = (u64, u64)> {
        self.buckets_up_to(step, move |level| level.saturating_add(step))
    }

    /// The counts up to `first`, `first * base` and so on, with the integer part of `base`.
    pub fn log_buckets(&self, first: u64, base: f64) -> impl Iterator<Item = (u64, u64)> {
        let base = base as u64;
        self.buckets_up_to(first, move |level| {
            if base < 2 {
                u64::MAX
            } else {
                level.saturating_mul(base)
            }
        })
    }

    /// For every level until all values are counted: the lowest value of its slot, and how many values are in the
    /// slots from the previous level up to that one.
    fn buckets_up_to(
        &self,
        first: u64,
        next: impl Fn(u64) -> u64,
    ) -> impl Iterator<Item = (u64, u64)> {
        let last_index = self.counts_len() - 1;
        let mut counts = self.counts().peekable();
        let mut level = first;
        core::iter::from_fn(move || {
            counts.peek()?;
            let index = self.index_of(level).min(last_index);
            let mut added = 0;
            while let Some((_, n)) = counts.next_if(|&(at, _)| at <= index) {
                added += n;
            }
            level = next(level);
            Some((self.slot(index).lowest, added))
        })
    }

    /// How many values were counted.
    pub fn count(&self) -> u64 {
        self.count
    }

    /// How many values were not counted.
    pub fn exceeds(&self) -> u64 {
        self.exceeds
    }

    /// The lowest value of the first slot in use, or `i64::MAX` if there is none.
    pub fn min(&self) -> u64 {
        if self.count == 0 {
            return EMPTY_MIN;
        }
        self.slot(self.first).lowest
    }

    /// The highest value of the last slot in use, or 0 if there is none.
    pub fn max(&self) -> u64 {
        if self.count == 0 {
            return 0;
        }
        self.slot(self.last).highest()
    }

    /// NaN if the histogram is empty.
    ///
    /// Node.js: the sum is an `i64` and overflows, so the mean of large values can be negative.
    pub fn mean(&self) -> f64 {
        // At most `count * (1 << 63)`.
        let sum: u128 = self
            .slots()
            .map(|(slot, n)| u128::from(slot.median()) * u128::from(n))
            .sum();
        sum as f64 / self.count as f64
    }

    /// NaN if the histogram is empty.
    pub fn stddev(&self) -> f64 {
        let mean = self.mean();
        let sum = self.slots().fold(0.0, |sum, (slot, n)| {
            let deviation = slot.median() as f64 - mean;
            sum + deviation * deviation * n as f64
        });
        (sum / self.count as f64).sqrt()
    }

    /// The highest value of the slot at or below which `percentile` percent of the values are, or 0 if the histogram
    /// is empty. `percentile` is above 0 and at most 100.
    ///
    /// Node.js: the highest value of slot 0 if the histogram is empty, which is 511 with a `lowest` of 1000.
    pub fn value_at_percentile(&self, percentile: f64) -> u64 {
        if self.count == 0 {
            return 0;
        }
        let count = self.count as f64;
        let rank = (percentile / 100.0) * count + 0.5;
        // `count` may have been rounded down, and 100 percent is every value.
        let rank = if rank >= count {
            self.count
        } else {
            (rank as u64).max(1)
        };
        self.slot(self.index_of_rank(rank)).highest()
    }

    /// The slot of the `rank`th lowest value, counting from 1. `rank` is at most `count`.
    fn index_of_rank(&self, rank: u64) -> usize {
        const BLOCK: usize = 16;
        let mut seen = 0;
        for (mut index, chunk) in self.existing_chunks() {
            for block in chunk.chunks(BLOCK) {
                let in_block: u64 = block.iter().sum();
                if seen + in_block < rank {
                    seen += in_block;
                    index += block.len();
                    continue;
                }
                for &n in block {
                    seen += n;
                    if seen >= rank {
                        return index;
                    }
                    index += 1;
                }
            }
        }
        self.last
    }

    /// The values at 0, 50, 75, 87.5 percent and so on, halving the distance to 100 until the last slot in use is
    /// reached, and then the value at 100. The value at 0 is the minimum, and the others are as
    /// [`Self::value_at_percentile`] rounds them.
    ///
    /// Node.js: the lowest value of each slot, so its value at 100 can be below a recorded value and below `max`.
    pub fn percentiles(&self) -> Vec<(f64, u64)> {
        let mut percentiles = Vec::new();
        let mut target = 0.0;
        let mut step = 50.0;
        let mut seen = 0;
        for (slot, n) in self.slots() {
            seen += n;
            let reached = 100.0 * seen as f64 / self.count as f64;
            // `target` is rounded up to 100 after 53 steps.
            while target <= reached && target < 100.0 {
                let value = if target == 0.0 {
                    slot.lowest
                } else {
                    slot.highest()
                };
                percentiles.push((target, value));
                target += step;
                step /= 2.0;
                if seen == self.count {
                    break;
                }
            }
        }
        percentiles.push((100.0, self.max()));
        percentiles
    }

    /// The bytes this histogram occupies. Recording a value can raise it.
    pub fn memory_size(&self) -> usize {
        size_of::<Self>()
            + self.chunks.capacity() * size_of::<Option<Box<Chunk>>>()
            + self.chunk_count * size_of::<Chunk>()
    }

    /// How many slots there are: all those of the bucket that `highest_trackable_value` is in, and of those below it.
    fn counts_len(&self) -> usize {
        let half_count = 1 << self.sub_bucket_half_count_magnitude;
        ((self.index_of(self.highest_trackable_value) | (half_count - 1)) + 1).max(2 * half_count)
    }

    /// Below `counts_len` if `value` is at most `highest_trackable_value`.
    fn index_of(&self, value: u64) -> usize {
        let magnitude = self.sub_bucket_half_count_magnitude;
        // The bit that a value has to reach to be past bucket 0.
        let bucket_0_bits = self.unit_magnitude + magnitude + 1;
        let bucket = (u64::BITS - value.leading_zeros()).saturating_sub(bucket_0_bits);
        // In the upper half of the sub-buckets, unless this is bucket 0.
        let sub_bucket = value >> (bucket + self.unit_magnitude);
        ((bucket as usize) << magnitude) + sub_bucket as usize
    }

    /// `index` is that of a slot that a value can reach.
    fn slot(&self, index: usize) -> Slot {
        let magnitude = self.sub_bucket_half_count_magnitude;
        let half_count = 1 << magnitude;
        let (bucket, sub_bucket) = match index >> magnitude {
            0 => (0, index),
            n => (n - 1, (index & (half_count - 1)) + half_count),
        };
        let shift = bucket as u32 + self.unit_magnitude;
        Slot {
            lowest: (sub_bucket as u64) << shift,
            width: 1 << shift,
        }
    }

    /// The slots in use and their counts, from the lowest.
    fn slots(&self) -> impl Iterator<Item = (Slot, u64)> {
        self.counts().map(|(index, n)| (self.slot(index), n))
    }

    /// The indexes of the slots in use and their counts, from the lowest.
    fn counts(&self) -> impl Iterator<Item = (usize, u64)> {
        self.existing_chunks()
            .flat_map(|(index, chunk)| chunk.iter().zip(index..))
            .filter(|&(&n, _)| n != 0)
            .map(|(&n, index)| (index, n))
    }

    /// Each with the index of its first slot, from the lowest.
    fn existing_chunks(&self) -> impl Iterator<Item = (usize, &Chunk)> {
        let first = self.first / CHUNK_LEN;
        let occupied = self.chunks.get(first..=self.last / CHUNK_LEN);
        occupied
            .unwrap_or_default()
            .iter()
            .zip((first * CHUNK_LEN..).step_by(CHUNK_LEN))
            .filter_map(|(chunk, index)| Some((index, chunk.as_deref()?)))
    }
}
