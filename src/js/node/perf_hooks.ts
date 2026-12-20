// Hardcoded module "node:perf_hooks"
const {
  kNodeEntryTypes,
  NodeEntryObserver,
  enqueueNodeEntry,
  hasObserver,
  PerformanceNodeEntry,
  kEmptyObject,
} = require("internal/shared");
const {
  validateBoolean,
  validateFunction,
  validateInteger,
  validateNumber,
  validateObject,
} = require("internal/validators");
const { isUint8Array } = require("node:util/types");

const createRecordable = $bindgen("histogram.bind.ts", "createRecordable");
const createInterval = $bindgen("histogram.bind.ts", "createInterval");
const createSlidingWindow = $bindgen("histogram.bind.ts", "createSlidingWindow");
const importRecordable = $bindgen("histogram.bind.ts", "importRecordable");
const isHistogram = $bindgen("histogram.bind.ts", "isHistogram");

const NumberMAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const kInt64Max = 2n ** 63n - 1n;

// `extends PerformanceEntry` can't work (WebCore ctor throws); link here.
// Construction is gated by hasObserver() so this module has loaded first.
Object.setPrototypeOf(PerformanceNodeEntry.prototype, PerformanceEntry.prototype);
Object.setPrototypeOf(PerformanceNodeEntry, PerformanceEntry);

var constants = {
  NODE_PERFORMANCE_ENTRY_TYPE_DNS: 4,
  NODE_PERFORMANCE_ENTRY_TYPE_GC: 0,
  NODE_PERFORMANCE_ENTRY_TYPE_HTTP: 1,
  NODE_PERFORMANCE_ENTRY_TYPE_HTTP2: 2,
  NODE_PERFORMANCE_ENTRY_TYPE_NET: 3,
  NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16,
  NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32,
  NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2,
  NODE_PERFORMANCE_GC_FLAGS_FORCED: 4,
  NODE_PERFORMANCE_GC_FLAGS_NO: 0,
  NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64,
  NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8,
  NODE_PERFORMANCE_GC_INCREMENTAL: 8,
  NODE_PERFORMANCE_GC_MAJOR: 4,
  NODE_PERFORMANCE_GC_MINOR: 1,
  NODE_PERFORMANCE_GC_MINOR_MARK_SWEEP: 2,
  NODE_PERFORMANCE_GC_WEAKCB: 16,
  NODE_PERFORMANCE_MILESTONE_BOOTSTRAP_COMPLETE: 7,
  NODE_PERFORMANCE_MILESTONE_ENVIRONMENT: 2,
  NODE_PERFORMANCE_MILESTONE_LOOP_EXIT: 6,
  NODE_PERFORMANCE_MILESTONE_LOOP_START: 5,
  NODE_PERFORMANCE_MILESTONE_NODE_START: 3,
  NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN_TIMESTAMP: 0,
  NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN: 1,
  NODE_PERFORMANCE_MILESTONE_V8_START: 4,
};

const milestone = $bindgen("node_timing.bind.ts", "milestone");
const loopCounter = $bindgen("node_timing.bind.ts", "loopCounter");
const loopCounterBigInt = $bindgen("node_timing.bind.ts", "loopCounterBigInt");
const loopTimes = $bindgen("node_timing.bind.ts", "loopTimes");
$bindgen("node_timing.bind.ts", "didLoadPerfHooks")();

const getterDescriptor = (get: () => unknown, enumerable = true) => ({
  __proto__: null,
  enumerable,
  configurable: true,
  get,
});
const valueDescriptor = (value: unknown) => ({ __proto__: null, enumerable: true, configurable: true, value });

function uvMetricsInfo() {
  return { loopCount: loopCounter(0), events: loopCounter(1), eventsWaiting: loopCounter(2) };
}

function uvMetricsInfoBigInt() {
  return { loopCount: loopCounterBigInt(0), events: loopCounterBigInt(1), eventsWaiting: loopCounterBigInt(2) };
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/perf/nodetiming.js
class PerformanceNodeTiming {
  declare startTime: number;
  declare duration: number;
  declare nodeStart: number;
  declare v8Start: number;
  declare environment: number;
  declare bootstrapComplete: number;
  declare loopStart: number;
  declare loopExit: number;
  declare idleTime: number;

  constructor() {
    Object.defineProperties(this, {
      name: valueDescriptor("node"),
      entryType: valueDescriptor("node"),
      startTime: valueDescriptor(0),
      duration: getterDescriptor(() => performance.now()),
      // The indices are those of `Milestone` in src/jsc/node_timing.rs.
      nodeStart: getterDescriptor(() => milestone(0)),
      v8Start: getterDescriptor(() => milestone(1)),
      environment: getterDescriptor(() => milestone(2)),
      loopStart: getterDescriptor(() => milestone(4)),
      loopExit: getterDescriptor(() => milestone(5)),
      bootstrapComplete: getterDescriptor(() => milestone(3)),
      idleTime: getterDescriptor(() => loopTimes()?.idle ?? 0),
      uvMetricsInfo: getterDescriptor(uvMetricsInfo),
      uvMetricsInfoBigInt: getterDescriptor(uvMetricsInfoBigInt, false),
    });
  }

  [Symbol.for("nodejs.util.inspect.custom")](depth: number, options: import("node:util").InspectOptions) {
    if (depth < 0) return this;
    const opts = { ...options, depth: options.depth == null ? null : options.depth - 1 };
    const { inspect } = require("node:util");
    return `PerformanceNodeTiming ${inspect(this.toJSON(), opts)}`;
  }

  toJSON() {
    return {
      name: "node",
      entryType: "node",
      startTime: this.startTime,
      duration: this.duration,
      nodeStart: this.nodeStart,
      v8Start: this.v8Start,
      bootstrapComplete: this.bootstrapComplete,
      environment: this.environment,
      loopStart: this.loopStart,
      loopExit: this.loopExit,
      idleTime: this.idleTime,
    };
  }
}
Object.setPrototypeOf(PerformanceNodeTiming.prototype, PerformanceEntry.prototype);
Object.setPrototypeOf(PerformanceNodeTiming, PerformanceEntry);

function eventLoopUtilization(utilization1?, utilization2?) {
  const { internalEventLoopUtilization } = require("internal/perf/event_loop_utilization");
  return internalEventLoopUtilization(loopTimes(), utilization1, utilization2);
}

const kNodeObserver = Symbol("kNodeObserver");
const kObserverCallback = Symbol("kObserverCallback");

/**
 * The native (WebCore) observer only understands mark/measure/resource.
 * Node-only entry types ('net', 'dns', ...) are routed to the JS-side
 * registry in internal/shared; everything else is delegated to the native
 * observer unchanged.
 */
type NodeEntryObserver = InstanceType<typeof NodeEntryObserver>;
type ObserverCallback = (
  list: PerformanceObserverEntryList | Parameters<NodeEntryObserver["callback"]>[0],
  observer: unknown,
) => void;

let supportedEntryTypes: readonly string[] | undefined;

class PerformanceObserverForNodeTypes extends PerformanceObserver {
  declare [kNodeObserver]: NodeEntryObserver | undefined;
  declare [kObserverCallback]: ObserverCallback;

  constructor(callback: ObserverCallback) {
    validateFunction(callback, "callback");
    super(callback);
    this[kObserverCallback] = callback;
  }

  /** The native list plus the Node-only types routed through the JS registry. */
  static get supportedEntryTypes() {
    return (supportedEntryTypes ??= Object.freeze(
      [...new Set([...(PerformanceObserver.supportedEntryTypes ?? []), ...kNodeEntryTypes])].sort(),
    ));
  }

  observe(options: PerformanceObserverInit = kEmptyObject) {
    validateObject(options, "options");
    const { entryTypes } = options;
    if (entryTypes !== undefined && options.type == null && !$isArray(entryTypes)) {
      throw $ERR_INVALID_ARG_TYPE("options.entryTypes", "string[]", entryTypes);
    }
    let requested: string[] | undefined;
    let isTypeMode = false;
    if (options != null && typeof options === "object") {
      let type: string | undefined;
      if (entryTypes !== undefined && Array.isArray(entryTypes)) {
        requested = entryTypes;
      } else if ((type = options.type) !== undefined) {
        requested = [type];
        isTypeMode = true;
      }
    }
    if (requested) {
      const nodeTypes = requested.filter(type => kNodeEntryTypes.has(type));
      let registration = this[kNodeObserver];
      let webTypes: string[] | undefined;
      let includesGC = false;
      if (nodeTypes.length > 0) {
        webTypes = requested.filter(type => !kNodeEntryTypes.has(type));
        includesGC = nodeTypes.includes("gc");
        // The native class has no 'gc' type. Let it validate the request before any state changes: pass only the web types, or the request unchanged if it has none.
        if (includesGC) super.observe(webTypes.length > 0 ? { ...options, entryTypes: webTypes } : options);
        registration ??= this[kNodeObserver] = new NodeEntryObserver(this[kObserverCallback], this);
        if (includesGC) require("internal/perf_hooks/gc").observeGC(registration);
      }
      if (registration) {
        if (isTypeMode) {
          // observe({type}) appends to the observed set per the spec.
          registration.observe([...registration.types, ...nodeTypes]);
        } else {
          // observe({entryTypes}) replaces the observed set, including
          // dropping a previously-observed node type when the new set has
          // none.
          registration.observe(nodeTypes);
        }
      }
      if (nodeTypes.length > 0) {
        if (webTypes!.length === 0) {
          // observe({entryTypes}) replaces the whole observed set: a
          // previously-subscribed web type must stop firing when the new set
          // is node-only. The native impl rejects an empty entryTypes array,
          // so drop the subscription instead of re-observing with [].
          if (!isTypeMode) {
            try {
              super.disconnect();
            } catch {}
          }
          return;
        }
        // A non-empty webTypes set alongside a node type is only possible in
        // entryTypes mode (observe({type}) requests exactly one type), so the
        // forwarded subscription is always an entryTypes one.
        return includesGC ? undefined : super.observe({ ...options, entryTypes: webTypes });
      }
    }
    return super.observe(options);
  }

  disconnect() {
    this[kNodeObserver]?.disconnect();
    this[kNodeObserver] = undefined;
    return super.disconnect();
  }
}
Object.defineProperty(PerformanceObserverForNodeTypes, "name", {
  __proto__: null,
  value: "PerformanceObserver",
  configurable: true,
});

// kEmptyObject (frozen, null-prototype) so the histogram read below cannot
// pick up a polluted Object.prototype, matching node's default.
interface Histogram {
  record(value: number | bigint): void;
}

function timerify(
  fn: (this: unknown, ...args: unknown[]) => unknown,
  options: { histogram?: Histogram } = kEmptyObject,
) {
  validateFunction(fn, "fn");
  validateObject(options, "options");
  const { histogram } = options;
  if (histogram !== undefined && (!isHistogram(histogram) || typeof histogram.record !== "function")) {
    throw $ERR_INVALID_ARG_TYPE("options.histogram", ["RecordableHistogram"], histogram);
  }

  function timerified(this: unknown, ...args: unknown[]) {
    const isConstructorCall = new.target !== undefined;
    const start = performance.now();
    const result = isConstructorCall ? Reflect.construct(fn, args, fn) : fn.$apply(this, args);
    if (!isConstructorCall && typeof (result as Promise<unknown> | undefined)?.finally === "function") {
      return (result as Promise<unknown>).finally(() => {
        processTimerifyComplete(fn.name, start, args, histogram);
      });
    }
    processTimerifyComplete(fn.name, start, args, histogram);
    return result;
  }

  Object.defineProperties(timerified, {
    length: {
      __proto__: null,
      configurable: false,
      enumerable: true,
      value: fn.length,
    },
    name: {
      __proto__: null,
      configurable: false,
      enumerable: true,
      value: `timerified ${fn.name}`,
    },
  });

  return timerified;
}

function processTimerifyComplete(name: string, start: number, args: unknown[], histogram: Histogram | undefined) {
  const duration = performance.now() - start;
  if (histogram !== undefined) {
    histogram.record(Math.ceil(duration * 1e6));
  }
  if (hasObserver("function")) {
    const entry = new PerformanceNodeEntry(name, "function", start, duration, args);
    for (let n = 0; n < args.length; n++) entry[n] = args[n];
    enqueueNodeEntry(entry);
  }
}

interface HistogramLayout {
  lowest?: number | bigint;
  highest?: number | bigint;
  figures?: number;
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/histogram.js
function validateHistogramOptions(lowest: number | bigint, highest: number | bigint, figures: number) {
  if (typeof lowest !== "bigint") {
    validateInteger(lowest, "options.lowest", 1, NumberMAX_SAFE_INTEGER);
  } else if (lowest < 1n || lowest > kInt64Max) {
    throw $ERR_OUT_OF_RANGE("options.lowest", `>= 1n && <= ${kInt64Max}n`, lowest);
  }
  if (typeof highest !== "bigint") {
    validateInteger(highest, "options.highest", 1, NumberMAX_SAFE_INTEGER);
  } else if (highest < 1n || highest > kInt64Max) {
    throw $ERR_OUT_OF_RANGE("options.highest", `>= 1n && <= ${kInt64Max}n`, highest);
  }
  const minimumHighest = 2n * BigInt(lowest);
  if (BigInt(highest) < minimumHighest) {
    throw $ERR_OUT_OF_RANGE("options.highest", `>= 2 * options.lowest (${minimumHighest}n)`, highest);
  }
  validateInteger(figures, "options.figures", 1, 5);
}

function checkHistogramCreated<T>(histogram: T | null, lowest: number | bigint, figures: number): T {
  if (histogram === null) {
    throw $ERR_INVALID_ARG_VALUE("options.lowest", lowest, `is too large for ${figures} significant figures`);
  }
  return histogram;
}

function createHistogram(options: HistogramLayout & { halfLife?: number; threshold?: number } = kEmptyObject) {
  validateObject(options, "options");
  const { lowest = 1, highest = NumberMAX_SAFE_INTEGER, figures = 3, halfLife = 0, threshold = 0 } = options;
  validateHistogramOptions(lowest, highest, figures);
  validateNumber(halfLife, "options.halfLife");
  if (halfLife < 0) throw $ERR_OUT_OF_RANGE("options.halfLife", ">= 0", halfLife);
  validateNumber(threshold, "options.threshold");
  if (threshold < 0) throw $ERR_OUT_OF_RANGE("options.threshold", ">= 0", threshold);
  return checkHistogramCreated(createRecordable(lowest, highest, figures, halfLife, threshold), lowest, figures);
}

function createSlidingWindowHistogram(
  options: HistogramLayout & { chunks: number; chunkDuration?: number; recordsPerChunk?: number },
) {
  validateObject(options, "options");
  const { chunks, chunkDuration, recordsPerChunk, lowest = 1, highest = NumberMAX_SAFE_INTEGER, figures = 3 } = options;
  validateInteger(chunks, "options.chunks", 1, 1024);
  validateHistogramOptions(lowest, highest, figures);

  const timeBased = chunkDuration !== undefined;
  if (timeBased === (recordsPerChunk !== undefined)) {
    throw $ERR_INVALID_ARG_VALUE(
      "options",
      options,
      'must specify exactly one of "chunkDuration" or "recordsPerChunk"',
    );
  }

  let rotateAt: bigint;
  if (timeBased) {
    // The duration in nanoseconds fits 64 bits.
    validateInteger(chunkDuration, "options.chunkDuration", 1, 18_446_744_073_709);
    rotateAt = BigInt(chunkDuration) * 1_000_000n;
  } else {
    validateInteger(recordsPerChunk, "options.recordsPerChunk", 1, NumberMAX_SAFE_INTEGER);
    rotateAt = BigInt(recordsPerChunk!);
  }
  return checkHistogramCreated(
    createSlidingWindow(lowest, highest, figures, chunks, timeBased, rotateAt),
    lowest,
    figures,
  );
}

function importHistogram(data: Uint8Array) {
  if (!isUint8Array(data)) throw $ERR_INVALID_ARG_TYPE("data", "Uint8Array", data);
  const histogram = importRecordable(data);
  if (histogram === null) throw $ERR_INVALID_ARG_VALUE("data", data, "is not a valid histogram export");
  return histogram;
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/perf/event_loop_delay.js
function monitorEventLoopDelay(
  options: HistogramLayout & { samplePerIteration?: boolean; resolution?: number } = kEmptyObject,
) {
  validateObject(options, "options");

  const { samplePerIteration = false, resolution = 10 } = options;
  validateBoolean(samplePerIteration, "options.samplePerIteration");
  validateInteger(resolution, "options.resolution", 1);

  const { lowest = samplePerIteration ? 1 : 1000, highest = kInt64Max, figures = 3 } = options;
  validateHistogramOptions(lowest, highest, figures);

  return checkHistogramCreated(
    createInterval(lowest, highest, figures, resolution, samplePerIteration),
    lowest,
    figures,
  );
}

const nodeTiming = new PerformanceNodeTiming();
const PerformancePrototype = Performance.prototype;
const PerformancePrototypeToJSON = PerformancePrototype.toJSON;

// Node augments the real `performance` object (not a forwarding shim), so
// timerify/eventLoopUtilization/nodeTiming go on Performance.prototype,
// non-enumerable, per lib/internal/perf/performance.js.
const members = {
  nodeTiming: {
    __proto__: null,
    configurable: true,
    enumerable: false,
    writable: true,
    value: nodeTiming,
  },
  timerify: {
    __proto__: null,
    configurable: true,
    enumerable: false,
    writable: true,
    value: timerify,
  },
  eventLoopUtilization: {
    __proto__: null,
    configurable: true,
    enumerable: false,
    writable: true,
    value: eventLoopUtilization,
  },
  toJSON: {
    __proto__: null,
    configurable: true,
    enumerable: true,
    writable: true,
    value: function toJSON(this: Performance) {
      return { nodeTiming, ...PerformancePrototypeToJSON.$call(this), eventLoopUtilization: eventLoopUtilization() };
    },
  },
};
if (Object.isExtensible(PerformancePrototype)) {
  Object.defineProperties(PerformancePrototype, members);
} else {
  // Node has them from the start, so a program may freeze the prototype before it loads this module.
  // No loop: a computed key here slows performance.now() in a program compiled ahead of time.
  if (!Object.hasOwn(performance, "nodeTiming")) Object.defineProperty(performance, "nodeTiming", members.nodeTiming);
  if (!Object.hasOwn(performance, "timerify")) Object.defineProperty(performance, "timerify", members.timerify);
  if (!Object.hasOwn(performance, "eventLoopUtilization")) {
    Object.defineProperty(performance, "eventLoopUtilization", members.eventLoopUtilization);
  }
  members.toJSON.enumerable = false;
  if (!Object.hasOwn(performance, "toJSON")) Object.defineProperty(performance, "toJSON", members.toJSON);
}

export default {
  timerify,
  performance,
  constants,
  Performance,
  PerformanceEntry,
  PerformanceMark,
  PerformanceMeasure,
  PerformanceObserver: PerformanceObserverForNodeTypes,
  PerformanceObserverEntryList,
  PerformanceNodeTiming,
  eventLoopUtilization,
  monitorEventLoopDelay,
  createHistogram,
  createSlidingWindowHistogram,
  importHistogram,
  PerformanceResourceTiming,
};
