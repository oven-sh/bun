import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::node::histogram" });

/** What the members of a class that Node.js writes in JavaScript are. */
const nodeClass = {
  construct: "illegal",
  configurable: true,
  enumerable: false,
  nodeInvalidThis: true,
} as const;
const bigInt = { getter: b.u64.asBigInt } as const;
const percentile = {
  args: { percentile: b.f64 },
  expected: { percentile: ["number"] },
  capability: "heap",
  throws: true,
} as const;
/** It can make the counts grow, which it tells the GC of the object. */
const grows = { passThis: true, capability: "heap" } as const;

export const HistogramJSON = b.dictionary({
  count: b.u64,
  min: b.u64,
  max: b.u64,
  mean: b.f64,
  exceeds: b.u64,
  stddev: b.f64,
  skewness: b.f64,
  kurtosis: b.f64,
  ewmaMean: b.f64,
  ewmaStddev: b.f64,
  ewmaErrorRate: b.f64,
  percentiles: b.any,
});

const result = { nullPrototype: true } as const;
export const MannWhitneyTest = b.dictionary({ uStatistic: b.f64, zScore: b.f64, pValue: b.f64 }, result);
export const MeanInterval = b.dictionary({ mean: b.f64, lower: b.f64, upper: b.f64 }, result);
export const PercentileInterval = b.dictionary({ value: b.u64, lower: b.u64, upper: b.u64 }, result);
export const ConfidenceInterval = b.dictionary({ lower: b.f64, upper: b.f64 }, result);
export const WelchTest = b.dictionary(
  { tStatistic: b.f64, degreesOfFreedom: b.f64, pValue: b.f64, confidenceInterval: ConfidenceInterval },
  result,
);

/** The body refuses an array, in the words of Node.js. */
const optionsDictionary = { reportedAs: "options", allowArray: true } as const;
export const ConfidenceOptions = b.dictionary(
  { confidence: { type: b.f64.default(0.95), expected: ["number"] } },
  optionsDictionary,
);
export const QrdeOptions = b.dictionary(
  {
    bins: b.u32.validateInteger(1, 1000).nullable,
    probabilities: b.any,
    dequantize: b.any,
    cache: { type: b.bool.default(false), expected: ["boolean"] },
  },
  optionsDictionary,
);

const takesValue = { args: { value: b.f64 }, expected: { value: ["number"] } } as const;
const takesHistogram = { args: { other: b.self }, expected: { other: ["Histogram"] } } as const;
const readsOptions = { capability: "js", throws: true } as const;
const numberMap = b.any.returning(table.instance("Map").holding({ key: table.f64, value: table.f64 }).fresh.spec);

/** https://github.com/nodejs/node/blob/v26.12.1/lib/internal/histogram.js */
export const Histogram = b.class({
  ...nodeClass,
  rustPath: "crate::node::histogram::Histogram",
  final: false,
  estimatedSize: true,
  proto: {
    count: { getter: b.u64 },
    countBigInt: { ...bigInt, rustName: "count" },
    ccdf: { ...takesValue, returns: b.f64 },
    cdf: { ...takesValue, returns: b.f64 },
    countAt: { ...takesValue, returns: b.u64 },
    min: { getter: b.u64 },
    minBigInt: { ...bigInt, rustName: "min" },
    max: { getter: b.u64 },
    maxBigInt: { ...bigInt, rustName: "max" },
    mean: { getter: b.f64 },
    meanCI: {
      ...readsOptions,
      args: { options: ConfidenceOptions.default({}).withValue },
      expected: { options: ["object"] },
      returns: MeanInterval,
    },
    exceeds: { getter: b.u64 },
    exceedsBigInt: { ...bigInt, rustName: "exceeds" },
    export: { returns: b.bufferSource, capability: "heap", throws: true },
    ewmaMean: { getter: b.f64 },
    ewmaStddev: { getter: b.f64 },
    ewmaErrorRate: { getter: b.f64 },
    burnRate: {
      args: { sloTarget: b.f64 },
      expected: { sloTarget: ["number"] },
      returns: b.f64,
      capability: "heap",
      throws: true,
    },
    ksTest: { ...takesHistogram, returns: b.f64 },
    welchTest: {
      ...readsOptions,
      args: { other: b.self, options: ConfidenceOptions.default({}).withValue },
      expected: { other: ["Histogram"], options: ["object"] },
      returns: WelchTest,
    },
    mannWhitneyTest: { ...takesHistogram, returns: MannWhitneyTest },
    cohensD: { ...takesHistogram, returns: b.f64 },
    cliffsD: { ...takesHistogram, returns: b.f64 },
    kurtosis: { getter: b.f64 },
    /** A `Map`. */
    linearBuckets: {
      args: { stepSize: b.u64.validateInteger(1, Number.MAX_SAFE_INTEGER) },
      returns: b.any,
      capability: "js",
      throws: true,
    },
    logBuckets: {
      args: { firstBucket: b.u64.validateInteger(1, Number.MAX_SAFE_INTEGER), base: b.f64 },
      expected: { base: ["number"] },
      returns: numberMap,
      capability: "js",
      throws: true,
    },
    skewness: { getter: b.f64 },
    stddev: { getter: b.f64 },
    percentile: { ...percentile, returns: b.u64 },
    percentileBigInt: { ...percentile, returns: b.u64.asBigInt, rustName: "percentile" },
    percentileCI: {
      ...readsOptions,
      args: { percentile: b.f64, options: ConfidenceOptions.default({}).withValue },
      expected: { percentile: ["number"], options: ["object"] },
      returns: PercentileInterval,
    },
    /** A `Map`. */
    percentiles: { getter: b.any, capability: "js", throws: true },
    percentilesBigInt: { getter: b.any, capability: "js", throws: true },
    percentilesAt: {
      args: { percentiles: b.any },
      length: 1,
      returns: numberMap,
      capability: "js",
      throws: true,
      uses: { percentiles: [table.everything] },
    },
    qrde: {
      ...readsOptions,
      args: { options: QrdeOptions.default({}).withValue },
      expected: { options: ["object"] },
      uses: { options: [table.everything] },
      returns: b.any.returning(
        table
          .instance("Promise")
          .holding({ value: table.ordinaryObjectOf("QuantileDensityEstimate"), reason: table.any }).spec,
      ),
    },
    reset: {},
    resetCount: { getter: b.u64 },
    snapshot: { returns: b.self, capability: "heap" },
    diff: { ...takesHistogram, returns: b.self, capability: "heap", throws: true },
    toJSON: { returns: HistogramJSON, capability: "heap", throws: true },
    "@@inspectCustom": { builtin: true, length: 2 },
  },
});

export const RecordableHistogram = b.class({
  ...nodeClass,
  extends: Histogram,
  proto: {
    record: { args: { val: b.any }, length: 1, passThis: true, capability: "js", throws: true },
    recordDelta: grows,
    recordCorrected: {
      args: { val: b.any, expectedInterval: b.any },
      length: 2,
      passThis: true,
      capability: "js",
      throws: true,
    },
    subtract: { ...grows, args: { other: b.self }, expected: { other: ["RecordableHistogram"] } },
    add: { ...grows, args: { other: b.self }, expected: { other: ["RecordableHistogram"] } },
  },
});

/** https://github.com/nodejs/node/blob/v26.3.0/lib/internal/perf/event_loop_delay.js */
export const ELDHistogram = b.class({
  ...nodeClass,
  extends: Histogram,
  proto: {
    /** Whether it was disabled. */
    enable: { returns: b.bool },
    /** Whether it was enabled. */
    disable: { returns: b.bool },
    "@@dispose": { builtin: true, length: 0 },
  },
});

export const SlidingWindowHistogram = b.class({
  ...nodeClass,
  rustPath: "crate::node::histogram::SlidingWindowHistogram",
  estimatedSize: true,
  proto: {
    record: { args: { val: b.any }, length: 1, passThis: true, capability: "js", throws: true },
    snapshot: { returns: Histogram, capability: "heap" },
    reset: {},
  },
});

const layout = { lowest: b.u64.allowBigInt, highest: b.u64.allowBigInt, figures: b.u32 } as const;

/** These are `null` if no histogram has this range and precision. */
export const createRecordable = b.fn({
  args: { ...layout, halfLife: b.f64, threshold: b.f64 },
  returns: RecordableHistogram.nullable,
  capability: "heap",
});
export const createInterval = b.fn({
  args: { ...layout, resolution: b.f64, samplePerIteration: b.bool },
  returns: ELDHistogram.nullable,
  capability: "heap",
});
export const createSlidingWindow = b.fn({
  args: { ...layout, chunks: b.u32, timeBased: b.bool, rotateAt: b.u64.allowBigInt },
  returns: SlidingWindowHistogram.nullable,
  capability: "heap",
});
/** `null` if `data` is not what `export()` returns. */
export const importRecordable = b.fn({
  args: { data: b.bytes({ from: ["buffer"], shared: "copied" }) },
  returns: RecordableHistogram.nullable,
  capability: "heap",
});

export const isHistogram = b.fn({ args: { value: b.any }, returns: b.bool });
