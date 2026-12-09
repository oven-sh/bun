//! The histogram classes of `node:perf_hooks`, which `createHistogram()` and `monitorEventLoopDelay()` return.

use bun_sort::SharedSort;
use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicUsize, Ordering};
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::Arc;

use bun_core::fmt::{NodeNumber, OutOfRangeOptions, double, out_of_range};
use bun_core::{Timespec, TimespecMockMode};
use bun_histogram::{Buckets, Dequantization, DiffError, Qrde};
use bun_jsc::bindgen::{
    self, BufferSource, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, to_js,
};
use bun_jsc::{
    ErrorCode, JSBigInt, JSGlobalObject, JSMap, JSValue, JsResult, MAX_SAFE_INTEGER, StringJsc as _,
};
use bun_threading::Guarded;

use crate::generated_bindgen::histogram::{
    ConfidenceInterval, ConfidenceOptions, HistogramJSON, MannWhitneyTest, MeanInterval,
    PercentileInterval, QrdeOptions, WelchTest, js_ELDHistogram, js_RecordableHistogram,
};
use crate::jsc_hooks::timer_all;
use crate::node::util::validators;

/// The GC is told what JavaScriptCore tells it of a `SharedArrayBuffer`, which also grows and which a structured clone
/// also shares with other threads. Every object, a clone too, counts the whole size (`JSArrayBuffer::finishCreation`):
/// bindgen does that, from `estimated_size`. Growth counts in the thread that grew it (`ArrayBuffer::grow`).
pub(crate) struct Histogram {
    counts: RefCell<Counts>,
    size: Arc<Size>,
    /// Of an `ELDHistogram`, with whether it is enabled.
    interval: Option<(Rc<Interval>, Cell<bool>)>,
}

/// The bytes of the counts. An atomic because a marking thread reads it. It is only a hint to the GC, and nothing is
/// read in the light of it, so every access is relaxed.
struct Size(AtomicUsize);

#[expect(
    clippy::large_enum_variant,
    reason = "`record()` follows no pointer to `Own`"
)]
enum Counts {
    /// Only this object has them, so `record()` takes no lock.
    Own(State),
    /// A structured clone, which can be on another thread, or a timer has them too.
    Shared(Arc<Guarded<State>>),
}

struct State {
    histogram: bun_histogram::Histogram,
    /// When `record_delta` last ran, or 0. `recordDelta()` and `Interval::sample` read different
    /// clocks, and no histogram has both.
    previous_ns: u64,
    /// What `qrde({ cache: true })` last read, with the `count` and the `reset_count` it is good for.
    buckets: Option<(Arc<Buckets>, u64)>,
}

/// An `ELDHistogram`, as the timer that samples the event loop sees it.
pub(crate) struct Interval {
    state: Arc<Guarded<State>>,
    size: Arc<Size>,
    /// Never 0.
    pub(crate) resolution_ms: u32,
    /// Instead of every `resolution_ms`.
    pub(crate) sample_per_iteration: bool,
}

impl State {
    /// Records the time since the last call, if there was one.
    fn record_delta(&mut self, now_ns: u64) {
        if self.previous_ns > 0 {
            self.histogram
                .record(now_ns.saturating_sub(self.previous_ns));
        }
        self.previous_ns = now_ns;
    }

    fn add(&mut self, other: &State) {
        self.histogram.add(&other.histogram);
        self.previous_ns = self.previous_ns.max(other.previous_ns);
    }

    /// Between two resets values are only added, so the counts are the same if their sum is.
    fn buckets(&mut self, cache: bool) -> Arc<Buckets> {
        let reset_count = self.histogram.reset_count();
        if let Some((buckets, at)) = &self.buckets {
            if *at != reset_count || buckets.count() != self.histogram.count() {
                self.buckets = None;
            } else if cache {
                return Arc::clone(buckets);
            }
        }
        let buckets = Arc::new(self.histogram.buckets());
        if cache {
            self.buckets = Some((Arc::clone(&buckets), reset_count));
        }
        buckets
    }

    fn add_to_itself(&mut self) {
        let copy = self.histogram.clone();
        self.histogram.add(&copy);
    }
}

impl Interval {
    /// Returns the time of the sample, and the bytes that the counts have grown by.
    pub(crate) fn sample(&self) -> (Timespec, usize) {
        let now = Timespec::now(TimespecMockMode::ForceRealTime);
        let mut state = self.state.lock();
        state.record_delta(now.ns());
        (now, self.size.update(&state))
    }

    /// Returns the bytes that the counts have grown by.
    pub(crate) fn record(&self, delay_ns: u64) -> usize {
        let mut state = self.state.lock();
        state.histogram.record(delay_ns);
        self.size.update(&state)
    }
}

impl Size {
    /// Returns the bytes that `state`, which the caller has exclusive access to, has grown by.
    fn update(&self, state: &State) -> usize {
        let cached = (state.buckets.as_ref()).map_or(0, |(buckets, _)| buckets.memory_size());
        let size = state.histogram.memory_size() + cached;
        let before = self.0.load(Ordering::Relaxed);
        if size != before {
            self.0.store(size, Ordering::Relaxed);
        }
        size.saturating_sub(before)
    }
}

impl Histogram {
    pub(crate) fn estimated_size(&self) -> usize {
        self.size.0.load(Ordering::Relaxed)
    }

    /// Returns what `f` does, and the bytes that the counts have grown by. `f` does not reach another histogram.
    fn with<T>(&self, f: impl FnOnce(&mut State) -> T) -> (T, usize) {
        let with = |state: &mut State| (f(state), self.size.update(state));
        match &mut *self.counts.borrow_mut() {
            Counts::Own(state) => with(state),
            Counts::Shared(state) => with(&mut state.lock()),
        }
    }

    /// This can collect, so the caller has not borrowed the counts.
    fn report_growth<'a>(heap: &JsHeap<'a>, this_value: JsWrapper<'a, Self>, grown: usize) {
        if grown > 0 {
            heap.report_extra_memory(this_value.as_value(), grown);
        }
    }

    fn read<T>(&self, read: impl FnOnce(&bun_histogram::Histogram) -> T) -> T {
        match &*self.counts.borrow() {
            Counts::Own(state) => read(&state.histogram),
            Counts::Shared(state) => read(&state.lock().histogram),
        }
    }

    fn share(&self) -> Arc<Guarded<State>> {
        let mut counts = self.counts.borrow_mut();
        let shared = match &mut *counts {
            Counts::Own(state) => Arc::new(Guarded::new(State {
                histogram: state.histogram.take(),
                previous_ns: state.previous_ns,
                buckets: state.buckets.take(),
            })),
            Counts::Shared(state) => return Arc::clone(state),
        };
        *counts = Counts::Shared(Arc::clone(&shared));
        shared
    }

    fn new(histogram: bun_histogram::Histogram) -> Self {
        let (state, size) = new_state(histogram);
        Histogram {
            counts: RefCell::new(Counts::Own(state)),
            size,
            interval: None,
        }
    }

    /// `None` if the two have the same counts, as an object and its structured clone do.
    fn read_with<T>(
        &self,
        other: &Histogram,
        read: impl FnOnce(&bun_histogram::Histogram, &bun_histogram::Histogram) -> T,
    ) -> Option<T> {
        if Arc::ptr_eq(&self.size, &other.size) {
            return None;
        }
        Some(match &*other.counts.borrow() {
            Counts::Own(other) => self.read(|this| read(this, &other.histogram)),
            // A copy, so that no two locks are held.
            Counts::Shared(other) => {
                let other = other.lock().histogram.clone();
                self.read(|this| read(this, &other))
            }
        })
    }
}

fn new_state(histogram: bun_histogram::Histogram) -> (State, Arc<Size>) {
    let size = Arc::new(Size(AtomicUsize::new(histogram.memory_size())));
    let state = State {
        histogram,
        previous_ns: 0,
        buckets: None,
    };
    (state, size)
}

pub(crate) fn create_recordable<'a>(
    heap: &JsHeap<'a>,
    lowest: u64,
    highest: u64,
    figures: u32,
    half_life: f64,
    threshold: f64,
) -> Option<JsWrapper<'a, Histogram>> {
    let histogram = bun_histogram::Histogram::new(lowest, highest, figures)?
        .with_ewma(half_life, (threshold as u64).min(i64::MAX as u64));
    Some(js_RecordableHistogram::create(
        heap,
        Histogram::new(histogram),
    ))
}

pub(crate) fn import_recordable<'a>(
    heap: &JsHeap<'a>,
    data: &[u8],
) -> Option<JsWrapper<'a, Histogram>> {
    let histogram = Histogram::new(bun_histogram::Histogram::import(data)?);
    Some(js_RecordableHistogram::create(heap, histogram))
}

pub(crate) fn create_interval<'a>(
    heap: &JsHeap<'a>,
    lowest: u64,
    highest: u64,
    figures: u32,
    resolution: f64,
    sample_per_iteration: bool,
) -> Option<JsWrapper<'a, Histogram>> {
    let (state, size) = new_state(bun_histogram::Histogram::new(lowest, highest, figures)?);
    let state = Arc::new(Guarded::new(state));
    let interval = Rc::new(Interval {
        state: Arc::clone(&state),
        size: Arc::clone(&size),
        // `as` saturates.
        resolution_ms: (resolution as u32).max(1),
        sample_per_iteration,
    });
    let histogram = Histogram {
        counts: RefCell::new(Counts::Shared(state)),
        size,
        interval: Some((interval, Cell::new(false))),
    };
    Some(js_ELDHistogram::create(heap, histogram))
}

fn validate_range<'a>(
    heap: &JsHeap<'a>,
    is_inside: bool,
    value: f64,
    name: &[u8],
    range: &[u8],
) -> bindgen::Result<'a, ()> {
    if is_inside {
        return Ok(());
    }
    let options = OutOfRangeOptions {
        field_name: name,
        msg: range,
        ..Default::default()
    };
    Err(heap.error_with_code(
        ErrorCode::OUT_OF_RANGE,
        format_args!("{}", out_of_range(NodeNumber(value), options)),
    ))
}

fn validate_probability<'a>(heap: &JsHeap<'a>, value: f64, name: &[u8]) -> bindgen::Result<'a, ()> {
    validate_range(heap, value > 0.0 && value < 1.0, value, name, b"> 0 && < 1")
}

fn validate_percentile<'a>(heap: &JsHeap<'a>, value: f64, name: &[u8]) -> bindgen::Result<'a, ()> {
    let is_inside = value > 0.0 && value <= 100.0;
    validate_range(heap, is_inside, value, name, b"> 0 && <= 100")
}

fn validate_options(global: &JSGlobalObject, options: JSValue) -> JsResult<()> {
    if !options.is_array_or_proxy_of_one() && !options.is_callable() {
        return Ok(());
    }
    Err(global.throw_invalid_argument_type_value("options", "object", options))
}

fn confidence_of<'a>(
    cx: &mut JsScope<'a>,
    (options, value): (ConfidenceOptions, JsLocal<'a>),
) -> bindgen::Result<'a, f64> {
    validate_options(cx.global(), value.to_js())?;
    validate_probability(&cx.heap, options.confidence, b"options.confidence")?;
    Ok(options.confidence)
}

fn number_at(global: &JSGlobalObject, array: JSValue, name: &str, index: u32) -> JsResult<f64> {
    let value = array.get_index(global, index)?;
    if value.is_number() {
        return Ok(value.as_number());
    }
    let name = format!("{name}[{index}]");
    Err(validators::invalid_arg_type(
        global,
        &name,
        "of type number",
        value,
    ))
}

fn boundaries_of<'a>(cx: &mut JsScope<'a>, list: JSValue) -> bindgen::Result<'a, Vec<f64>> {
    const NAME: &str = "options.probabilities";
    let length = validators::length_of_array(cx.global(), list, NAME)?;
    let refuse = |cx: &mut JsScope<'a>, reason| {
        validators::invalid_arg_value(cx.global(), NAME, list, reason).into()
    };
    if length < 2 {
        return Err(refuse(cx, "must have a length of at least 2"));
    }
    let (name, range) = (b"options.probabilities.length", b">= 2 && <= 1001");
    validate_range(&cx.heap, length <= 1001, length.into(), name, range)?;

    let mut boundaries = Vec::with_capacity(length as usize);
    for index in 0..length {
        let probability = number_at(cx.global(), list, NAME, index)?;
        if !(0.0..=1.0).contains(&probability) {
            let name = format!("{NAME}[{index}]");
            let range = b">= 0 && <= 1";
            validate_range(&cx.heap, false, probability, name.as_bytes(), range)?;
        }
        if boundaries.last().is_some_and(|last| probability <= *last) {
            return Err(refuse(cx, "must be strictly increasing"));
        }
        boundaries.push(probability);
    }
    if boundaries.first() != Some(&0.0) || boundaries.last() != Some(&1.0) {
        return Err(refuse(cx, "must start with 0 and end with 1"));
    }
    Ok(boundaries)
}

fn dequantization_of(global: &JSGlobalObject, value: JSValue) -> JsResult<Dequantization> {
    if value.is_undefined() {
        return Ok(Dequantization::Hdr);
    }
    if value.is_string_literal() {
        match value.to_bun_string(global)?.to_utf8().slice() {
            b"none" => return Ok(Dequantization::None),
            b"hdr" => return Ok(Dequantization::Hdr),
            b"all" => return Ok(Dequantization::All),
            _ => {}
        }
    }
    let reason = "must be one of: 'none', 'hdr', 'all'";
    Err(validators::invalid_arg_value(
        global,
        "options.dequantize",
        value,
        reason,
    ))
}

/// The levels that are in one slot have one key, which keeps their count.
fn buckets_map<'a>(
    cx: &mut JsScope<'a>,
    buckets: impl Iterator<Item = (u64, u64)>,
) -> bindgen::Result<'a, JSValue> {
    let value = JSMap::create(cx.global());
    if let Some(map) = JSMap::from_js(&value) {
        let mut previous = None;
        for (level, n) in buckets {
            cx.heap.check_termination()?;
            if previous.replace(level) != Some(level) {
                map.set(
                    cx.global(),
                    JSValue::js_number_from_uint64(level),
                    JSValue::js_number_from_uint64(n),
                )?;
            }
        }
    }
    Ok(value)
}

struct QrdeJob {
    buckets: Arc<Buckets>,
    probabilities: Vec<f64>,
    dequantize: Dequantization,
    result: Qrde,
}

impl bun_jsc::JobContext for QrdeJob {
    type OffThread = Self;
    type Js = bun_jsc::JSPromiseStrong;

    fn run(this: &mut Self, done: bun_jsc::Completion<Self>) -> Option<bun_jsc::Completion<Self>> {
        this.result = this.buckets.qrde(&this.probabilities, this.dequantize);
        Some(done)
    }

    fn then(
        this: Self,
        mut promise: bun_jsc::JSPromiseStrong,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JsResult<()> {
        let global = cx.global();
        promise.swap().settle(global, this.to_js(global))
    }
}

impl QrdeJob {
    fn to_js(&self, global: &JSGlobalObject) -> JsResult<JSValue> {
        let float64_array = |values: &[f64]| {
            let bytes: Vec<u8> = values
                .iter()
                .flat_map(|value| value.to_ne_bytes())
                .collect();
            bun_jsc::array_buffer::BinaryType::Float64Array.to_js(&bytes, global)
        };
        let dequantize = match self.dequantize {
            Dequantization::None => global.common_strings().none(),
            Dequantization::Hdr => bun_core::String::static_("hdr").into_js(global)?,
            Dequantization::All => bun_core::String::static_("all").into_js(global)?,
        };
        let result = JSValue::create_empty_object_with_null_prototype(global);
        result.put(
            global,
            b"probabilities",
            float64_array(&self.probabilities)?,
        );
        result.put(global, b"quantiles", float64_array(&self.result.quantiles)?);
        result.put(global, b"densities", float64_array(&self.result.densities)?);
        result.put(
            global,
            b"count",
            JSValue::from_uint64_no_truncate(global, self.buckets.count())?,
        );
        result.put(
            global,
            b"bucketCount",
            JSValue::js_number(self.buckets.bucket_count() as f64),
        );
        result.put(
            global,
            b"corrections",
            JSValue::js_number(self.result.corrections as f64),
        );
        result.put(global, b"dequantize", dequantize);
        Ok(result)
    }
}

pub(crate) fn is_histogram(value: JsLocal<'_>) -> bool {
    value.to_js().is::<Histogram>()
}

/// `Histogram`
impl Histogram {
    pub(crate) fn get_count(&self) -> u64 {
        self.read(|histogram| histogram.count())
    }

    pub(crate) fn get_min(&self) -> u64 {
        self.read(|histogram| histogram.min())
    }

    pub(crate) fn get_max(&self) -> u64 {
        self.read(|histogram| histogram.max())
    }

    pub(crate) fn get_mean(&self) -> f64 {
        self.read(|histogram| histogram.mean())
    }

    pub(crate) fn get_exceeds(&self) -> u64 {
        self.read(|histogram| histogram.exceeds())
    }

    pub(crate) fn get_stddev(&self) -> f64 {
        self.read(|histogram| histogram.stddev())
    }

    pub(crate) fn get_skewness(&self) -> f64 {
        self.read(|histogram| histogram.skewness())
    }

    pub(crate) fn get_kurtosis(&self) -> f64 {
        self.read(|histogram| histogram.kurtosis())
    }

    pub(crate) fn get_ewma_mean(&self) -> f64 {
        self.read(|histogram| histogram.ewma_mean())
    }

    pub(crate) fn get_ewma_stddev(&self) -> f64 {
        self.read(|histogram| histogram.ewma_stddev())
    }

    pub(crate) fn get_ewma_error_rate(&self) -> f64 {
        self.read(|histogram| histogram.ewma_error_rate())
    }

    pub(crate) fn get_reset_count(&self) -> u64 {
        self.read(|histogram| histogram.reset_count())
    }

    pub(crate) fn cdf(&self, value: f64) -> f64 {
        self.read(|histogram| histogram.cdf(value as i64))
    }

    pub(crate) fn ccdf(&self, value: f64) -> f64 {
        1.0 - self.cdf(value)
    }

    pub(crate) fn count_at(&self, value: f64) -> u64 {
        if value <= -1.0 {
            return 0;
        }
        self.read(|histogram| histogram.count_at(value as u64))
    }

    pub(crate) fn export<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> bindgen::Result<'a, JsLocal<'a, BufferSource>> {
        heap.create_uint8_array(&self.read(|histogram| histogram.export()))
    }

    pub(crate) fn ks_test(&self, other: &Histogram) -> f64 {
        (self.read_with(other, bun_histogram::Histogram::ks_test)).unwrap_or(0.0)
    }

    pub(crate) fn cohens_d(&self, other: &Histogram) -> f64 {
        (self.read_with(other, bun_histogram::Histogram::cohens_d)).unwrap_or(0.0)
    }

    pub(crate) fn cliffs_d(&self, other: &Histogram) -> f64 {
        (self.read_with(other, bun_histogram::Histogram::cliffs_d)).unwrap_or(0.0)
    }

    pub(crate) fn mann_whitney_test(&self, other: &Histogram) -> MannWhitneyTest {
        let test = self
            .read_with(other, bun_histogram::Histogram::mann_whitney_test)
            .unwrap_or(bun_histogram::MannWhitneyTest::NO_DIFFERENCE);
        MannWhitneyTest {
            u_statistic: test.u_statistic,
            z_score: test.z_score,
            p_value: test.p_value,
        }
    }

    pub(crate) fn welch_test<'a>(
        &self,
        cx: &mut JsScope<'a>,
        other: &Histogram,
        options: (ConfidenceOptions, JsLocal<'a>),
    ) -> bindgen::Result<'a, WelchTest> {
        let confidence = confidence_of(cx, options)?;
        let test = self
            .read_with(other, |this, other| this.welch_test(other, confidence))
            .unwrap_or(bun_histogram::WelchTest::NO_DIFFERENCE);
        Ok(WelchTest {
            t_statistic: test.t_statistic,
            degrees_of_freedom: test.degrees_of_freedom,
            p_value: test.p_value,
            confidence_interval: ConfidenceInterval {
                lower: test.lower,
                upper: test.upper,
            },
        })
    }

    pub(crate) fn mean_ci<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: (ConfidenceOptions, JsLocal<'a>),
    ) -> bindgen::Result<'a, MeanInterval> {
        let confidence = confidence_of(cx, options)?;
        let interval = self.read(|histogram| histogram.mean_interval(confidence));
        Ok(MeanInterval {
            mean: interval.value,
            lower: interval.lower,
            upper: interval.upper,
        })
    }

    pub(crate) fn percentile_ci<'a>(
        &self,
        cx: &mut JsScope<'a>,
        percentile: f64,
        options: (ConfidenceOptions, JsLocal<'a>),
    ) -> bindgen::Result<'a, PercentileInterval> {
        validate_percentile(&cx.heap, percentile, b"percentile")?;
        let confidence = confidence_of(cx, options)?;
        let interval = self.read(|histogram| histogram.percentile_interval(percentile, confidence));
        Ok(PercentileInterval {
            value: interval.value,
            lower: interval.lower,
            upper: interval.upper,
        })
    }

    pub(crate) fn burn_rate<'a>(
        &self,
        heap: &JsHeap<'a>,
        slo_target: f64,
    ) -> bindgen::Result<'a, f64> {
        validate_probability(heap, slo_target, b"sloTarget")?;
        Ok(self.get_ewma_error_rate() / (1.0 - slo_target))
    }

    pub(crate) fn percentiles_at<'a>(
        &self,
        cx: &mut JsScope<'a>,
        percentiles: JsLocal<'a>,
    ) -> bindgen::Result<'a, JSValue> {
        let list = percentiles.to_js();
        let mut sorted = Vec::new();
        for index in 0..validators::length_of_array(cx.global(), list, "percentiles")? {
            let percentile = number_at(cx.global(), list, "percentiles", index)?;
            if !(percentile > 0.0 && percentile <= 100.0) {
                let name = format!("percentiles[{index}]");
                validate_percentile(&cx.heap, percentile, name.as_bytes())?;
            }
            sorted.push(percentile);
        }
        sorted.shared_sort_unstable_by(f64::total_cmp);
        let values: Vec<u64> = self.read(|histogram| {
            (sorted.iter())
                .map(|percentile| histogram.value_at_percentile(*percentile))
                .collect()
        });
        let global = cx.global();
        let value = JSMap::create(global);
        if let Some(map) = JSMap::from_js(&value) {
            for (percentile, at) in sorted.into_iter().zip(values) {
                let at = JSValue::js_number_from_uint64(at);
                map.set(global, JSValue::js_number(percentile), at)?;
            }
        }
        Ok(value)
    }

    pub(crate) fn qrde<'a>(
        &self,
        cx: &mut JsScope<'a>,
        (options, value): (QrdeOptions<'a>, JsLocal<'a>),
    ) -> bindgen::Result<'a, JSValue> {
        validate_options(cx.global(), value.to_js())?;
        let list = options.probabilities.to_js();
        let probabilities = if list.is_undefined() {
            let bins = options.bins.unwrap_or(100);
            (0..=bins).map(|i| f64::from(i) / f64::from(bins)).collect()
        } else if options.bins.is_none() {
            boundaries_of(cx, list)?
        } else {
            let reason = "\"bins\" and \"probabilities\" are mutually exclusive";
            let (global, value) = (cx.global(), value.to_js());
            return Err(validators::invalid_arg_value(global, "options", value, reason).into());
        };
        let dequantize = dequantization_of(cx.global(), options.dequantize.to_js())?;
        let cache = options.cache;
        let (buckets, _) = self.with(|state| state.buckets(cache));
        let promise = bun_jsc::JSPromiseStrong::init(cx.global());
        let value = promise.value();
        let job = QrdeJob {
            buckets,
            probabilities,
            dequantize,
            result: Qrde::default(),
        };
        bun_jsc::Job::<QrdeJob>::schedule(&cx.js_thread(), job, promise);
        Ok(value)
    }

    pub(crate) fn log_buckets<'a>(
        &self,
        cx: &mut JsScope<'a>,
        first_bucket: u64,
        base: f64,
    ) -> bindgen::Result<'a, JSValue> {
        validate_range(&cx.heap, base > 1.0 || base.is_nan(), base, b"base", b"> 1")?;
        let histogram = self.read(Clone::clone);
        buckets_map(cx, histogram.log_buckets(first_bucket, base))
    }

    pub(crate) fn linear_buckets<'a>(
        &self,
        cx: &mut JsScope<'a>,
        step_size: u64,
    ) -> bindgen::Result<'a, JSValue> {
        let histogram = self.read(Clone::clone);
        buckets_map(cx, histogram.linear_buckets(step_size))
    }

    pub(crate) fn snapshot<'a>(&self, heap: &JsHeap<'a>) -> JsWrapper<'a, Self> {
        Histogram::new(self.read(Clone::clone)).into_js(heap)
    }

    pub(crate) fn diff<'a>(
        &self,
        heap: &JsHeap<'a>,
        other: &Histogram,
    ) -> bindgen::Result<'a, JsWrapper<'a, Self>> {
        let diff = self
            .read_with(other, bun_histogram::Histogram::diff)
            .unwrap_or_else(|| self.read(|histogram| histogram.diff(histogram)));
        let (code, message) = match diff {
            Ok(diff) => return Ok(Histogram::new(diff).into_js(heap)),
            Err(DiffError::Incompatible) => (
                ErrorCode::INVALID_ARG_VALUE,
                "other must have the same configuration as the histogram",
            ),
            Err(DiffError::Reset) => (
                ErrorCode::INVALID_STATE,
                "Values were removed from the histogram after other was taken",
            ),
            Err(DiffError::NotEarlier) => (
                ErrorCode::INVALID_ARG_VALUE,
                "other contains values that are not in the histogram",
            ),
        };
        Err(heap.error_with_code(code, format_args!("{message}")))
    }

    fn percentiles_map<'a>(
        &self,
        cx: &mut JsScope<'a>,
        value_to_js: impl Fn(&JSGlobalObject, u64) -> JsResult<JSValue>,
    ) -> bindgen::Result<'a, JSValue> {
        let percentiles = self.read(|histogram| histogram.percentiles());
        let global = cx.global();
        let value = JSMap::create(global);
        if let Some(map) = JSMap::from_js(&value) {
            for (percentile, at) in percentiles {
                map.set(
                    global,
                    JSValue::js_number(percentile),
                    value_to_js(global, at)?,
                )?;
            }
        }
        Ok(value)
    }

    pub(crate) fn get_percentiles<'a>(&self, cx: &mut JsScope<'a>) -> bindgen::Result<'a, JSValue> {
        self.percentiles_map(cx, |_, value| Ok(JSValue::js_number_from_uint64(value)))
    }

    pub(crate) fn get_percentiles_big_int<'a>(
        &self,
        cx: &mut JsScope<'a>,
    ) -> bindgen::Result<'a, JSValue> {
        self.percentiles_map(cx, JSValue::from_uint64_no_truncate)
    }

    pub(crate) fn percentile<'a>(
        &self,
        heap: &JsHeap<'a>,
        percentile: f64,
    ) -> bindgen::Result<'a, u64> {
        validate_percentile(heap, percentile, b"percentile")?;
        Ok(self.read(|histogram| histogram.value_at_percentile(percentile)))
    }

    pub(crate) fn reset(&self) {
        self.with(|state| {
            state.histogram.reset();
            state.previous_ns = 0;
            state.buckets = None;
        });
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> bindgen::Result<'a, HistogramJSON<'a>> {
        let (json, percentiles) = self.read(|histogram| {
            let json = HistogramJSON {
                count: histogram.count(),
                min: histogram.min(),
                max: histogram.max(),
                mean: histogram.mean(),
                exceeds: histogram.exceeds(),
                stddev: histogram.stddev(),
                skewness: histogram.skewness(),
                kurtosis: histogram.kurtosis(),
                ewma_mean: histogram.ewma_mean(),
                ewma_stddev: histogram.ewma_stddev(),
                ewma_error_rate: histogram.ewma_error_rate(),
                percentiles: JsLocal::NULL,
            };
            (json, histogram.percentiles())
        });
        let percentiles = percentiles
            .into_iter()
            .map(|(percentile, at)| (double(percentile).to_string(), at));
        Ok(HistogramJSON {
            percentiles: to_js::record(heap, percentiles, to_js::u64)?,
            ..json
        })
    }
}

unsafe extern "C" {
    /// `Timespec::now` has whole microseconds on macOS.
    safe fn uv_hrtime() -> u64;
}

fn value_to_record<'a>(cx: &mut JsScope<'a>, val: JSValue) -> bindgen::Result<'a, u64> {
    let big_int = if val.is_number() {
        None
    } else {
        JSBigInt::from_js(&val)
    };
    let Some(big_int) = big_int else {
        let value =
            validators::validate_integer(cx.global(), val, "val", Some(0), Some(MAX_SAFE_INTEGER))?;
        return Ok(value as u64);
    };
    if !val.is_big_int_in_int64_range(0, i64::MAX) {
        return Err(cx.heap.error_with_code(
            ErrorCode::OUT_OF_RANGE,
            format_args!("value is out of range"),
        ));
    }
    Ok(big_int.to_int64() as u64)
}

/// The values of the last `chunks.len()` periods of time, or groups of records.
pub(crate) struct SlidingWindowHistogram {
    window: RefCell<Window>,
    size: Size,
}

struct Window {
    empty: bun_histogram::Histogram,
    /// Each with its generation, at the index that is the remainder of that.
    chunks: Vec<Option<(u64, bun_histogram::Histogram)>>,
    time_based: bool,
    /// The nanoseconds or the records of a generation. Never 0.
    rotate_at: u64,
    origin_ns: u64,
    records: u64,
}

impl Window {
    /// Returns the bytes of the chunk before and after.
    fn record(&mut self, value: u64) -> (usize, usize) {
        let generation = if self.time_based {
            (uv_hrtime() - self.origin_ns) / self.rotate_at
        } else {
            self.records / self.rotate_at
        };
        self.records += 1;
        let index = (generation % self.chunks.len() as u64) as usize;
        let chunk = &mut self.chunks[index];
        let before = (chunk.as_ref()).map_or(0, |(_, histogram)| histogram.memory_size());
        chunk.take_if(|(of, _)| *of != generation);
        let (_, histogram) = chunk.get_or_insert_with(|| (generation, self.empty.clone()));
        histogram.record(value);
        (before, histogram.memory_size())
    }

    fn snapshot(&self) -> bun_histogram::Histogram {
        let current = if self.time_based {
            (uv_hrtime() - self.origin_ns) / self.rotate_at
        } else {
            self.records.saturating_sub(1) / self.rotate_at
        };
        let mut snapshot = self.empty.clone();
        for (generation, histogram) in self.chunks.iter().flatten() {
            if current - generation < self.chunks.len() as u64 {
                snapshot.add(histogram);
            }
        }
        snapshot
    }
}

pub(crate) fn create_sliding_window<'a>(
    heap: &JsHeap<'a>,
    lowest: u64,
    highest: u64,
    figures: u32,
    chunks: u32,
    time_based: bool,
    rotate_at: u64,
) -> Option<JsWrapper<'a, SlidingWindowHistogram>> {
    let window = Window {
        empty: bun_histogram::Histogram::new(lowest, highest, figures)?,
        chunks: vec![None; chunks.max(1) as usize],
        time_based,
        rotate_at: rotate_at.max(1),
        origin_ns: uv_hrtime(),
        records: 0,
    };
    let histogram = SlidingWindowHistogram {
        size: Size(AtomicUsize::new(size_of_val(&*window.chunks))),
        window: RefCell::new(window),
    };
    Some(histogram.into_js(heap))
}

impl SlidingWindowHistogram {
    pub(crate) fn estimated_size(&self) -> usize {
        self.size.0.load(Ordering::Relaxed)
    }

    pub(crate) fn record<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        val: JsLocal<'a>,
    ) -> bindgen::Result<'a, ()> {
        let value = value_to_record(cx, val.to_js())?;
        let (before, after) = self.window.borrow_mut().record(value);
        if before != after {
            let size = self.estimated_size() - before + after;
            self.size.0.store(size, Ordering::Relaxed);
        }
        if after > before {
            (cx.heap).report_extra_memory(this_value.as_value(), after - before);
        }
        Ok(())
    }

    pub(crate) fn snapshot<'a>(&self, heap: &JsHeap<'a>) -> JsWrapper<'a, Histogram> {
        let snapshot = self.window.borrow().snapshot();
        Histogram::new(snapshot).into_js(heap)
    }

    pub(crate) fn reset(&self) {
        let mut window = self.window.borrow_mut();
        window.chunks.fill(None);
        window.origin_ns = uv_hrtime();
        window.records = 0;
        (self.size.0).store(size_of_val(&*window.chunks), Ordering::Relaxed);
    }
}

/// `RecordableHistogram`
impl Histogram {
    pub(crate) fn record<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        val: JsLocal<'a>,
    ) -> bindgen::Result<'a, ()> {
        let value = value_to_record(cx, val.to_js())?;
        let (_, grown) = self.with(|state| state.histogram.record(value));
        Self::report_growth(&cx.heap, this_value, grown);
        Ok(())
    }

    pub(crate) fn record_corrected<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        val: JsLocal<'a>,
        expected_interval: JsLocal<'a>,
    ) -> bindgen::Result<'a, ()> {
        let (val, interval) = (val.to_js(), expected_interval.to_js());
        if val.is_big_int() && !interval.is_big_int() {
            return Err(cx
                .global()
                .throw_invalid_argument_type_value("expectedInterval", "bigint", interval)
                .into());
        }
        let value = value_to_record(cx, val)?;
        let interval = match JSBigInt::from_js(&interval).filter(|_| val.is_big_int()) {
            Some(big_int) if interval.is_big_int_in_int64_range(1, i64::MAX) => big_int.to_int64(),
            Some(_) => {
                return Err(cx.heap.error_with_code(
                    ErrorCode::OUT_OF_RANGE,
                    format_args!("expected_interval is out of range"),
                ));
            }
            None => validators::validate_integer(
                cx.global(),
                interval,
                "expectedInterval",
                Some(1),
                Some(MAX_SAFE_INTEGER),
            )?,
        };
        let ((), grown) =
            self.with(|state| state.histogram.record_corrected(value, interval as u64));
        Self::report_growth(&cx.heap, this_value, grown);
        Ok(())
    }

    pub(crate) fn subtract<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        other: &Histogram,
    ) {
        let other = other.read(Clone::clone);
        let ((), grown) = self.with(|state| state.histogram.subtract(&other));
        Self::report_growth(heap, this_value, grown);
    }

    pub(crate) fn record_delta<'a>(&self, this_value: JsWrapper<'a, Self>, heap: &JsHeap<'a>) {
        let ((), grown) = self.with(|state| state.record_delta(uv_hrtime()));
        Self::report_growth(heap, this_value, grown);
    }

    pub(crate) fn add<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        other: &Histogram,
    ) {
        let add = |into: &mut State, other: &State| {
            into.add(other);
            self.size.update(into)
        };
        let grown = if core::ptr::eq(self, other) {
            self.with(State::add_to_itself).1
        } else {
            match (&mut *self.counts.borrow_mut(), &*other.counts.borrow()) {
                (Counts::Own(this), Counts::Own(other)) => add(this, other),
                (Counts::Own(this), Counts::Shared(other)) => add(this, &other.lock()),
                (Counts::Shared(this), Counts::Own(other)) => add(&mut this.lock(), other),
                (Counts::Shared(state), Counts::Shared(other)) if Arc::ptr_eq(state, other) => {
                    let mut state = state.lock();
                    state.add_to_itself();
                    self.size.update(&state)
                }
                // In the order of their addresses: another thread may be adding the two the other way around.
                (Counts::Shared(this), Counts::Shared(other))
                    if Arc::as_ptr(this) < Arc::as_ptr(other) =>
                {
                    let mut this = this.lock();
                    add(&mut this, &other.lock())
                }
                (Counts::Shared(this), Counts::Shared(other)) => {
                    let other = other.lock();
                    add(&mut this.lock(), &other)
                }
            }
        };
        Self::report_growth(heap, this_value, grown);
    }
}

/// `ELDHistogram`
impl Histogram {
    /// Returns whether that changes it.
    fn set_enabled(&self, enable: bool) -> bool {
        let Some((interval, enabled)) = &self.interval else {
            return false;
        };
        if enabled.replace(enable) == enable {
            return false;
        }
        if enable {
            // The time it was disabled for is not a delay of the event loop.
            self.with(|state| state.previous_ns = 0);
            timer_all().event_loop_delay.enable(interval);
        } else {
            timer_all().event_loop_delay.disable(interval);
        }
        true
    }

    pub(crate) fn enable(&self) -> bool {
        self.set_enabled(true)
    }

    pub(crate) fn disable(&self) -> bool {
        self.set_enabled(false)
    }
}

/// The histograms in the structured clone messages that exist, on any thread, by what the message has in their place.
static IN_FLIGHT: Guarded<BTreeMap<u64, InFlight>> = Guarded::new(BTreeMap::new());

struct InFlight {
    state: Arc<Guarded<State>>,
    size: Arc<Size>,
    recordable: bool,
}

/// `histogram` is a `Histogram`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Histogram__retainForStructuredClone(histogram: JSValue) -> u64 {
    let recordable = js_RecordableHistogram::from_js(&histogram).is_some();
    let Some(histogram) = histogram.as_class_ref::<Histogram>() else {
        return 0;
    };
    let in_flight = InFlight {
        state: histogram.share(),
        size: Arc::clone(&histogram.size),
        recordable,
    };
    // Not one that bytes from elsewhere (IPC, `v8.deserialize()`) can guess.
    let mut id = [0; 8];
    bun_boringssl_sys::rand_bytes(&mut id);
    let id = u64::from_ne_bytes(id);
    IN_FLIGHT.lock().insert(id, in_flight);
    id
}

/// `JSValue::ZERO` if no message has this id. A message can be read many times (`BroadcastChannel`).
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Histogram__fromStructuredClone(
    global: &JSGlobalObject,
    id: u64,
) -> JSValue {
    let (histogram, recordable) = {
        let in_flight = IN_FLIGHT.lock();
        let Some(found) = in_flight.get(&id) else {
            return JSValue::ZERO;
        };
        let histogram = Histogram {
            counts: RefCell::new(Counts::Shared(Arc::clone(&found.state))),
            size: Arc::clone(&found.size),
            interval: None,
        };
        (histogram, found.recordable)
    };
    if recordable {
        js_RecordableHistogram::create_wrapper(global, histogram).to_js()
    } else {
        // The clone of an `ELDHistogram` is of neither subclass.
        histogram.into_js_wrapper(global).to_js()
    }
}

/// The message with this id is gone.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Histogram__releaseStructuredClone(id: u64) {
    IN_FLIGHT.lock().remove(&id);
}
