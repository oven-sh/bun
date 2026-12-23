//! The statistics of https://github.com/nodejs/node/blob/v26.12.1/src/histogram.cc. These do use `libm`.

use core::f64::consts::{PI, SQRT_2};

use crate::Histogram;

pub struct Interval<T> {
    pub value: T,
    pub lower: T,
    pub upper: T,
}

pub struct WelchTest {
    pub t_statistic: f64,
    pub degrees_of_freedom: f64,
    pub p_value: f64,
    pub lower: f64,
    pub upper: f64,
}

impl WelchTest {
    pub const NO_DIFFERENCE: Self = Self {
        t_statistic: 0.0,
        degrees_of_freedom: 0.0,
        p_value: 1.0,
        lower: 0.0,
        upper: 0.0,
    };
}

pub struct MannWhitneyTest {
    pub u_statistic: f64,
    pub z_score: f64,
    pub p_value: f64,
}

impl MannWhitneyTest {
    pub const NO_DIFFERENCE: Self = Self {
        u_statistic: 0.0,
        z_score: 0.0,
        p_value: 1.0,
    };
}

/// How many pairs have the greater value in the first histogram, and how many have equal values.
struct Pairs {
    concordant: f64,
    tied: f64,
}

impl Histogram {
    /// The share of the values in the slot of `value` and below.
    pub fn cdf(&self, value: i64) -> f64 {
        if self.count == 0 {
            return 0.0;
        }
        let value = value.max(0) as u64;
        let seen: u64 = self
            .slots()
            .take_while(|(slot, _)| slot.lowest <= value)
            .map(|(_, n)| n)
            .sum();
        seen as f64 / self.count as f64
    }

    /// The second central moment, and that of `power`.
    fn moments(&self, power: impl Fn(f64) -> f64) -> (f64, f64) {
        let mean = self.mean();
        let (m2, m) = self.slots().fold((0.0, 0.0), |(m2, m), (slot, n)| {
            let deviation = slot.median() as f64 - mean;
            (
                m2 + n as f64 * (deviation * deviation),
                m + n as f64 * (deviation * deviation) * power(deviation),
            )
        });
        (m2 / self.count as f64, m / self.count as f64)
    }

    pub fn skewness(&self) -> f64 {
        if self.count < 3 {
            return 0.0;
        }
        let (variance, m3) = self.moments(|deviation| deviation);
        if variance == 0.0 {
            return 0.0;
        }
        m3 / (variance * variance.sqrt())
    }

    /// The excess kurtosis.
    pub fn kurtosis(&self) -> f64 {
        if self.count < 4 {
            return 0.0;
        }
        let (variance, m4) = self.moments(|deviation| deviation * deviation);
        if variance == 0.0 {
            return 0.0;
        }
        m4 / (variance * variance) - 3.0
    }

    /// The counts of both for every index that either of them uses, from the lowest.
    fn zip_counts<'a>(&'a self, other: &'a Self) -> impl Iterator<Item = (u64, u64)> + 'a {
        let mut these = self.counts().peekable();
        let mut others = other.counts().peekable();
        core::iter::from_fn(move || {
            let index = match (these.peek(), others.peek()) {
                (Some(&(a, _)), Some(&(b, _))) => a.min(b),
                (Some(&(index, _)), None) | (None, Some(&(index, _))) => index,
                (None, None) => return None,
            };
            let this = these.next_if(|&(at, _)| at == index);
            let other = others.next_if(|&(at, _)| at == index);
            Some((this.map_or(0, |(_, n)| n), other.map_or(0, |(_, n)| n)))
        })
    }

    /// The Kolmogorov-Smirnov statistic.
    pub fn ks_test(&self, other: &Self) -> f64 {
        if self.count == 0 || other.count == 0 {
            return 0.0;
        }
        let (mut seen, mut other_seen, mut max) = (0, 0, 0.0_f64);
        for (n, other_n) in self.zip_counts(other) {
            seen += n;
            other_seen += other_n;
            let distance = seen as f64 / self.count as f64 - other_seen as f64 / other.count as f64;
            max = max.max(distance.abs());
        }
        max
    }

    /// `count` is at least 2.
    fn sample_variance(&self) -> f64 {
        let stddev = self.stddev();
        stddev * stddev * self.count as f64 / (self.count - 1) as f64
    }

    pub fn mean_interval(&self, confidence: f64) -> Interval<f64> {
        let value = self.mean();
        let margin = if self.count < 2 {
            f64::NAN
        } else if self.stddev() == 0.0 {
            0.0
        } else {
            let standard_error = (self.sample_variance() / self.count as f64).sqrt();
            student_t_upper_quantile((1.0 - confidence) / 2.0, (self.count - 1) as f64)
                * standard_error
        };
        Interval {
            value,
            lower: value - margin,
            upper: value + margin,
        }
    }

    pub fn welch_test(&self, other: &Self, confidence: f64) -> WelchTest {
        if self.count < 2 || other.count < 2 {
            return WelchTest::NO_DIFFERENCE;
        }
        let se1 = self.sample_variance() / self.count as f64;
        let se2 = other.sample_variance() / other.count as f64;
        let sum = se1 + se2;
        if sum == 0.0 {
            return WelchTest::NO_DIFFERENCE;
        }
        let difference = self.mean() - other.mean();
        let t_statistic = difference / sum.sqrt();
        let degrees_of_freedom = (sum * sum)
            / (se1 * se1 / (self.count - 1) as f64 + se2 * se2 / (other.count - 1) as f64);
        let margin =
            student_t_upper_quantile((1.0 - confidence) / 2.0, degrees_of_freedom) * sum.sqrt();
        WelchTest {
            t_statistic,
            degrees_of_freedom,
            p_value: 2.0 * student_t_cdf(-t_statistic.abs(), degrees_of_freedom),
            lower: difference - margin,
            upper: difference + margin,
        }
    }

    fn compare_pairs(&self, other: &Self) -> Pairs {
        let (mut other_seen, mut concordant, mut tied) = (0, 0.0, 0.0);
        for (n, other_n) in self.zip_counts(other) {
            concordant += n as f64 * other_seen as f64;
            tied += n as f64 * other_n as f64;
            other_seen += other_n;
        }
        Pairs { concordant, tied }
    }

    pub fn mann_whitney_test(&self, other: &Self) -> MannWhitneyTest {
        if self.count == 0 || other.count == 0 {
            return MannWhitneyTest::NO_DIFFERENCE;
        }
        let Pairs { concordant, tied } = self.compare_pairs(other);
        let u_statistic = concordant + 0.5 * tied;
        let (n1, n2) = (self.count as f64, other.count as f64);
        let total = n1 + n2;
        let tie_correction = self.zip_counts(other).fold(0.0, |sum, (n, other_n)| {
            let tied = n as f64 + other_n as f64;
            sum + (tied * tied * tied - tied)
        });
        let variance = (n1 * n2 / 12.0) * (total + 1.0 - tie_correction / (total * (total - 1.0)));
        if variance <= 0.0 {
            return MannWhitneyTest {
                u_statistic,
                ..MannWhitneyTest::NO_DIFFERENCE
            };
        }
        let z_score = (u_statistic - n1 * n2 / 2.0) / variance.sqrt();
        MannWhitneyTest {
            u_statistic,
            z_score,
            p_value: 2.0 * normal_cdf(-z_score.abs()),
        }
    }

    pub fn cohens_d(&self, other: &Self) -> f64 {
        if self.count < 2 || other.count < 2 {
            return 0.0;
        }
        let (df1, df2) = ((self.count - 1) as f64, (other.count - 1) as f64);
        let pooled =
            ((df1 * self.sample_variance() + df2 * other.sample_variance()) / (df1 + df2)).sqrt();
        if pooled == 0.0 {
            return 0.0;
        }
        (self.mean() - other.mean()) / pooled
    }

    pub fn cliffs_d(&self, other: &Self) -> f64 {
        if self.count == 0 || other.count == 0 {
            return 0.0;
        }
        let Pairs { concordant, tied } = self.compare_pairs(other);
        let pairs = self.count as f64 * other.count as f64;
        let discordant = pairs - concordant - tied;
        (concordant - discordant) / pairs
    }

    pub fn percentile_interval(&self, percentile: f64, confidence: f64) -> Interval<u64> {
        let value = self.value_at_percentile(percentile);
        let n = self.count;
        if n < 2 {
            return Interval {
                value,
                lower: value,
                upper: value,
            };
        }
        let p = percentile / 100.0;
        let alpha = 1.0 - confidence;
        let at_rank = |rank: u64| {
            if rank == 0 {
                self.min()
            } else {
                self.value_at_percentile(rank as f64 / n as f64 * 100.0)
            }
        };

        let (mut low, mut high) = (0, n);
        while low < high {
            let middle = low + (high - low).div_ceil(2);
            if binomial_cdf_below(middle, n, p) <= alpha / 2.0 {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        let lower = at_rank(low);

        let (mut low, mut high) = (0, n);
        while low < high {
            let middle = low + (high - low) / 2;
            if binomial_cdf_below(middle, n, p) >= 1.0 - alpha / 2.0 {
                high = middle;
            } else {
                low = middle + 1;
            }
        }
        Interval {
            value,
            lower,
            upper: at_rank(low),
        }
    }

    pub fn buckets(&self) -> Buckets {
        let mut cumulative_count = 0;
        let buckets = self.slots().map(|(slot, count)| {
            cumulative_count += count;
            Bucket {
                value: slot.median() as f64,
                resolution: slot.width as f64,
                count,
                cumulative_count,
            }
        });
        Buckets {
            buckets: buckets.collect(),
            count: self.count,
        }
    }
}

/// Lentz's method, from Numerical Recipes in C, 2nd edition, section 6.4.
fn beta_continued_fraction(a: f64, b: f64, x: f64) -> f64 {
    const TINY: f64 = 1e-30;
    let avoid_zero = |value: f64| if value.abs() < TINY { TINY } else { value };
    let (qab, qap, qam) = (a + b, a + 1.0, a - 1.0);
    let mut c = 1.0;
    let mut d = 1.0 / avoid_zero(1.0 - qab * x / qap);
    let mut h = d;
    for m in 1..=200 {
        let m = f64::from(m);
        let m2 = 2.0 * m;
        let even = m * (b - m) * x / ((qam + m2) * (a + m2));
        d = 1.0 / avoid_zero(1.0 + even * d);
        c = avoid_zero(1.0 + even / c);
        h *= d * c;
        let odd = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
        d = 1.0 / avoid_zero(1.0 + odd * d);
        c = avoid_zero(1.0 + odd / c);
        let delta = d * c;
        h *= delta;
        if (delta - 1.0).abs() <= 3e-12 {
            break;
        }
    }
    h
}

#[derive(Clone, Copy)]
enum Front {
    Asymptotic { log_scale: f64 },
    Exact { log_normalization: f64 },
}

#[derive(Clone, Copy)]
struct Beta {
    a: f64,
    b: f64,
    front: Front,
    mean: f64,
    standard_deviation: f64,
    skewness: f64,
    excess_kurtosis: f64,
    symmetry_point: f64,
    asymptotic_cdf: bool,
}

fn stirling_correction(x: f64) -> f64 {
    let inverse = 1.0 / x;
    let squared = inverse * inverse;
    inverse
        * (1.0 / 12.0
            + squared
                * (-1.0 / 360.0
                    + squared * (1.0 / 1260.0 + squared * (-1.0 / 1680.0 + squared / 1188.0))))
}

impl Beta {
    fn new(a: f64, b: f64, approximate_large_shapes: bool) -> Self {
        let sum = a + b;
        let mean = a / sum;
        let front = if approximate_large_shapes && a >= 8.0 && b >= 8.0 {
            let log_scale = 0.5 * (sum * mean * (1.0 - mean) / (2.0 * PI)).ln()
                + stirling_correction(sum)
                - stirling_correction(a)
                - stirling_correction(b);
            Front::Asymptotic { log_scale }
        } else {
            Front::Exact {
                log_normalization: sum.ln_gamma().0 - a.ln_gamma().0 - b.ln_gamma().0,
            }
        };
        Self {
            a,
            b,
            front,
            mean,
            standard_deviation: (mean * (1.0 - mean) / (sum + 1.0)).sqrt(),
            skewness: 2.0 * (b - a) * (sum + 1.0).sqrt() / ((sum + 2.0) * (a * b).sqrt()),
            excess_kurtosis: 6.0 * ((a - b) * (a - b) * (sum + 1.0) - a * b * (sum + 2.0))
                / (a * b * (sum + 2.0) * (sum + 3.0)),
            symmetry_point: (a + 1.0) / (sum + 2.0),
            asymptotic_cdf: approximate_large_shapes && a * b / sum >= 25_000.0,
        }
    }

    fn reflected(self) -> Self {
        Self {
            a: self.b,
            b: self.a,
            mean: 1.0 - self.mean,
            skewness: -self.skewness,
            symmetry_point: 1.0 - self.symmetry_point,
            ..self
        }
    }

    fn front(&self, x: f64) -> f64 {
        let log_front = match self.front {
            Front::Asymptotic { log_scale } => {
                self.a * ((x - self.mean) / self.mean).ln_1p()
                    + self.b * ((self.mean - x) / (1.0 - self.mean)).ln_1p()
                    + log_scale
            }
            Front::Exact { log_normalization } => {
                log_normalization + self.a * x.ln() + self.b * (1.0 - x).ln()
            }
        };
        log_front.exp()
    }

    fn edgeworth_cdf_and_front(&self, x: f64) -> (f64, f64) {
        let z = (x - self.mean) / self.standard_deviation;
        let normal_cdf = 0.5 * (-z / SQRT_2).erfc();
        if z.abs() >= 8.0 {
            return (normal_cdf, 0.0);
        }
        let z2 = z * z;
        let z3 = z2 * z;
        let z4 = z2 * z2;
        let z6 = z3 * z3;
        let normal_pdf = (-0.5 * z2).exp() / (2.0 * PI).sqrt();
        let density_correction = 1.0
            + self.skewness / 6.0 * (z3 - 3.0 * z)
            + self.excess_kurtosis / 24.0 * (z4 - 6.0 * z2 + 3.0)
            + self.skewness * self.skewness / 72.0 * (z6 - 15.0 * z4 + 45.0 * z2 - 15.0);
        let front =
            x * (1.0 - x) * normal_pdf / self.standard_deviation * density_correction.max(0.0);
        let correction = self.skewness / 6.0 * (1.0 - z2)
            - self.excess_kurtosis / 24.0 * (z3 - 3.0 * z)
            - self.skewness * self.skewness / 72.0 * (z3 * z2 - 10.0 * z3 + 15.0 * z);
        (clamp(normal_cdf + normal_pdf * correction, 0.0, 1.0), front)
    }

    /// The regularized incomplete beta function, and the factor in front of its continued fraction.
    fn cdf_and_front(&self, x: f64) -> (f64, f64) {
        if x <= 0.0 {
            return (0.0, 0.0);
        }
        if x >= 1.0 {
            return (1.0, 0.0);
        }
        if self.asymptotic_cdf {
            return self.edgeworth_cdf_and_front(x);
        }
        let front = self.front(x);
        let cdf = if x < self.symmetry_point {
            front * beta_continued_fraction(self.a, self.b, x) / self.a
        } else {
            1.0 - front * beta_continued_fraction(self.b, self.a, 1.0 - x) / self.b
        };
        (cdf, front)
    }

    fn cdf(&self, x: f64) -> f64 {
        self.cdf_and_front(x).0
    }
}

/// `f64::clamp` panics if a bound is NaN, or if rounding has crossed them.
fn clamp(value: f64, low: f64, high: f64) -> f64 {
    if value < low {
        low
    } else if high < value {
        high
    } else {
        value
    }
}

fn normal_cdf(x: f64) -> f64 {
    0.5 * (-x * SQRT_2 / 2.0).erfc()
}

fn student_t_cdf(t: f64, df: f64) -> f64 {
    let squared = t * t;
    let denominator = df + squared;
    if squared < df {
        let beta = Beta::new(0.5, df / 2.0, false).cdf(squared / denominator);
        return if t >= 0.0 {
            0.5 + 0.5 * beta
        } else {
            0.5 - 0.5 * beta
        };
    }
    let beta = Beta::new(df / 2.0, 0.5, false).cdf(df / denominator);
    if t >= 0.0 {
        1.0 - 0.5 * beta
    } else {
        0.5 * beta
    }
}

fn student_t_upper_quantile(p: f64, df: f64) -> f64 {
    let (mut low, mut high) = (0.0, 1.0_f64);
    while high.is_finite() && student_t_cdf(-high, df) > p {
        high *= 2.0;
    }
    for _ in 0..100 {
        let middle = (low + high) / 2.0;
        if student_t_cdf(-middle, df) > p {
            low = middle;
        } else {
            high = middle;
        }
    }
    (low + high) / 2.0
}

/// P(X < k) for X ~ Binomial(n, p). `k` is at most `n`.
fn binomial_cdf_below(k: u64, n: u64, p: f64) -> f64 {
    if k == 0 {
        return 0.0;
    }
    Beta::new((n - (k - 1)) as f64, k as f64, false).cdf(1.0 - p)
}

struct Bucket {
    value: f64,
    resolution: f64,
    count: u64,
    cumulative_count: u64,
}

/// The slots in use, as [`Buckets::qrde`] reads them.
pub struct Buckets {
    buckets: Vec<Bucket>,
    count: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Dequantization {
    None,
    Hdr,
    All,
}

#[derive(Default)]
pub struct Qrde {
    pub quantiles: Vec<f64>,
    pub densities: Vec<f64>,
    pub corrections: usize,
}

impl Bucket {
    fn is_dequantized(&self, mode: Dequantization) -> bool {
        self.count > 1
            && (mode == Dequantization::All
                || (mode == Dequantization::Hdr && self.resolution > 1.0))
    }
}

impl Buckets {
    pub fn count(&self) -> u64 {
        self.count
    }

    pub fn bucket_count(&self) -> usize {
        self.buckets.len()
    }

    pub fn memory_size(&self) -> usize {
        self.buckets.capacity() * size_of::<Bucket>()
    }

    fn range(&self, bucket: &Bucket, mode: Dequantization) -> (f64, f64) {
        if !bucket.is_dequantized(mode) {
            return (bucket.value, bucket.value);
        }
        let half = bucket.resolution / 2.0;
        let is_first = bucket.cumulative_count == bucket.count;
        let is_last = bucket.cumulative_count == self.count;
        match (is_first, is_last) {
            (true, false) => (bucket.value, bucket.value + half),
            (false, true) => (bucket.value - half, bucket.value),
            _ => (bucket.value - half, bucket.value + half),
        }
    }

    /// The buckets outside of which the weight is negligible.
    fn exact_support(&self, beta: &Beta, reflected: &Beta) -> Option<(usize, usize)> {
        const TAIL_MASS: f64 = 1.0 / (1u128 << 80) as f64;
        let count = self.count as f64;
        let mut is_finite = true;
        let first = self.buckets.partition_point(|bucket| {
            let cdf = beta.cdf(bucket.cumulative_count as f64 / count);
            is_finite &= cdf.is_finite();
            cdf < TAIL_MASS
        });
        let last = first
            + self.buckets.get(first..)?.partition_point(|bucket| {
                let survival = reflected.cdf((self.count - bucket.cumulative_count) as f64 / count);
                is_finite &= survival.is_finite();
                survival > TAIL_MASS
            });
        (is_finite && last < self.buckets.len()).then_some((first, last + 1))
    }

    /// The Harrell-Davis estimate.
    fn quantile(&self, p: f64, mode: Dequantization, endpoints: (f64, f64)) -> f64 {
        let count = self.count as f64;
        let a = (count + 1.0) * p;
        let b = (count + 1.0) * (1.0 - p);
        let beta = Beta::new(a, b, true);
        let reflected = beta.reflected();

        let (mut begin, mut end) = (0, self.buckets.len());
        if beta.asymptotic_cdf {
            let lower = (beta.mean - 12.0 * beta.standard_deviation).max(0.0) * count;
            let upper = (beta.mean + 12.0 * beta.standard_deviation).min(1.0) * count;
            let first_at = |rank: f64| {
                (self.buckets).partition_point(|bucket| (bucket.cumulative_count as f64) < rank)
            };
            begin = first_at(lower);
            end = end.min(first_at(upper).max(begin) + 1);
        } else if self.buckets.len() >= 512
            && let Some(support) = self.exact_support(&beta, &reflected)
        {
            (begin, end) = support;
        }

        let (mut previous_cdf, mut previous_survival, mut previous_front) = (0.0, 0.0, 0.0);
        let before = begin.checked_sub(1).and_then(|at| self.buckets.get(at));
        let mut previous_count = before.map_or(0, |bucket| bucket.cumulative_count);
        if previous_count != 0 {
            let (cdf, front) = beta.cdf_and_front(previous_count as f64 / count);
            if cdf.is_finite() && (mode == Dequantization::None || front.is_finite()) {
                previous_cdf = clamp(cdf, 0.0, 1.0);
                previous_front = front;
            } else {
                (begin, end) = (0, self.buckets.len());
                previous_count = 0;
            }
        }

        let mut quantile = endpoints.0 * previous_cdf;
        let mut using_survival = false;
        for bucket in self.buckets.get(begin..end).unwrap_or_default() {
            let u0 = previous_count as f64 / count;
            let u1 = bucket.cumulative_count as f64 / count;
            let (mass, front);
            // Above the symmetry point, subtracting from one would lose the small weights of the upper tail.
            if u1 <= beta.symmetry_point {
                let cdf;
                (cdf, front) = beta.cdf_and_front(u1);
                let cdf = clamp(cdf, previous_cdf, 1.0);
                mass = cdf - previous_cdf;
                previous_cdf = cdf;
            } else {
                let remaining = (self.count - bucket.cumulative_count) as f64 / count;
                let survival;
                (survival, front) = reflected.cdf_and_front(remaining);
                let before = if using_survival {
                    previous_survival
                } else {
                    1.0 - previous_cdf
                };
                let survival = clamp(survival, 0.0, before);
                mass = before - survival;
                using_survival = true;
                previous_survival = survival;
            }

            if bucket.is_dequantized(mode) {
                // I_x(a + 1, b) = I_x(a, b) - front / a
                let sum = a + b;
                let rank_width = bucket.count as f64 / count;
                let local_moment = clamp(
                    (a / sum - u0) * mass - (front - previous_front) / sum,
                    0.0,
                    rank_width * mass,
                );
                let (lower, upper) = self.range(bucket, mode);
                quantile += lower * mass + (upper - lower) * local_moment / rank_width;
            } else {
                quantile += bucket.value * mass;
            }

            previous_front = front;
            previous_count = bucket.cumulative_count;
        }

        let remaining_mass = if using_survival {
            previous_survival
        } else {
            1.0 - previous_cdf
        };
        quantile + endpoints.1 * clamp(remaining_mass, 0.0, 1.0)
    }

    /// The quantile-respectful density estimate. `probabilities` increase from 0 to 1.
    pub fn qrde(&self, probabilities: &[f64], mode: Dequantization) -> Qrde {
        let (Some(first), Some(last), [_, inner @ .., _]) =
            (self.buckets.first(), self.buckets.last(), probabilities)
        else {
            return Qrde::default();
        };
        let endpoints = (self.range(first, mode).0, self.range(last, mode).1);

        let mut quantiles = Vec::with_capacity(probabilities.len());
        let mut corrections = 0;
        let mut previous = endpoints.0;
        quantiles.push(previous);
        for &p in inner {
            let value = clamp(self.quantile(p, mode, endpoints), endpoints.0, endpoints.1);
            if value < previous {
                corrections += 1;
            } else {
                previous = value;
            }
            quantiles.push(previous);
        }
        quantiles.push(endpoints.1);

        let densities = (quantiles.array_windows().zip(probabilities.array_windows()))
            .map(|([q0, q1], [p0, p1])| {
                let width = q1 - q0;
                if width == 0.0 {
                    f64::INFINITY
                } else {
                    (p1 - p0) / width
                }
            })
            .collect();
        Qrde {
            quantiles,
            densities,
            corrections,
        }
    }
}
