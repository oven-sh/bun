// From Bun's src/js/node/perf_hooks by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_ARG_VALUE_RangeError, $ERR_OUT_OF_RANGE, $natives } = require("internal/node-natives");
var {
  kNodeEntryTypes,
  NodeEntryObserver,
  enqueueNodeEntry,
  hasObserver,
  PerformanceNodeEntry,
  kEmptyObject
} = require("internal/bun/shared"), { validateFunction, validateInteger, validateObject } = require("internal/bun/validators"), createRecordable = $natives.createRecordable, createInterval = $natives.createInterval, isHistogram = $natives.isHistogram, NumberMAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER, kInt64Max = 2n ** 63n - 1n;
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
  NODE_PERFORMANCE_GC_WEAKCB: 16,
  NODE_PERFORMANCE_MILESTONE_BOOTSTRAP_COMPLETE: 7,
  NODE_PERFORMANCE_MILESTONE_ENVIRONMENT: 2,
  NODE_PERFORMANCE_MILESTONE_LOOP_EXIT: 6,
  NODE_PERFORMANCE_MILESTONE_LOOP_START: 5,
  NODE_PERFORMANCE_MILESTONE_NODE_START: 3,
  NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN_TIMESTAMP: 0,
  NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN: 1,
  NODE_PERFORMANCE_MILESTONE_V8_START: 4
};

class PerformanceNodeTiming {
  bootstrapComplete = 0;
  environment = 0;
  idleTime = 0;
  loopExit = 0;
  loopStart = 0;
  nodeStart = 0;
  v8Start = 0;
  get name() {
    return "node";
  }
  get entryType() {
    return "node";
  }
  get startTime() {
    return this.nodeStart;
  }
  get duration() {
    return performance.now();
  }
  toJSON() {
    return {
      name: this.name,
      entryType: this.entryType,
      startTime: this.startTime,
      duration: this.duration,
      bootstrapComplete: this.bootstrapComplete,
      environment: this.environment,
      idleTime: this.idleTime,
      loopExit: this.loopExit,
      loopStart: this.loopStart,
      nodeStart: this.nodeStart,
      v8Start: this.v8Start
    };
  }
}
Object.setPrototypeOf(PerformanceNodeTiming.prototype, PerformanceEntry.prototype);
Object.setPrototypeOf(PerformanceNodeTiming, PerformanceEntry);
function createPerformanceNodeTiming() {
  let object = Object.create(PerformanceNodeTiming.prototype);
  return object.bootstrapComplete = object.environment = object.nodeStart = object.v8Start = performance.timeOrigin, object.loopStart = object.idleTime = 1, object.loopExit = -1, object;
}
function eventLoopUtilization(_utilization1, _utilization2) {
  return {
    idle: 0,
    active: 0,
    utilization: 0
  };
}
var kNodeObserver = Symbol("kNodeObserver"), kObserverCallback = Symbol("kObserverCallback");

class PerformanceObserverForNodeTypes extends PerformanceObserver {
  constructor(callback) {
    super(callback);
    this[kObserverCallback] = callback;
  }
  static get supportedEntryTypes() {
    return [.../* @__PURE__ */ new Set([...PerformanceObserver.supportedEntryTypes ?? [], ...kNodeEntryTypes])].sort();
  }
  observe(options) {
    let requested, isTypeMode = !1;
    if (options != null && typeof options === "object") {
      let entryTypes = options.entryTypes, type;
      if (entryTypes !== void 0 && Array.isArray(entryTypes))
        requested = entryTypes;
      else if ((type = options.type) !== void 0)
        requested = [type], isTypeMode = !0;
    }
    if (requested) {
      let nodeTypes = requested.filter((type) => kNodeEntryTypes.has(type)), registration = this[kNodeObserver];
      if (nodeTypes.length > 0 && !registration)
        registration = this[kNodeObserver] = new NodeEntryObserver(this[kObserverCallback], this);
      if (registration)
        if (isTypeMode)
          registration.observe([...registration.types, ...nodeTypes]);
        else
          registration.observe(nodeTypes);
      if (nodeTypes.length > 0) {
        let webTypes = requested.filter((type) => !kNodeEntryTypes.has(type));
        if (webTypes.length === 0) {
          if (!isTypeMode)
            try {
              super.disconnect();
            } catch {}
          return;
        }
        return super.observe({ ...options, entryTypes: webTypes });
      }
    }
    return super.observe(options);
  }
  disconnect() {
    return this[kNodeObserver]?.disconnect(), this[kNodeObserver] = void 0, super.disconnect();
  }
}
Object.defineProperty(PerformanceObserverForNodeTypes, "name", {
  value: "PerformanceObserver",
  configurable: !0
});
function timerify(fn, options = kEmptyObject) {
  validateFunction(fn, "fn"), validateObject(options, "options");
  let { histogram } = options;
  if (histogram !== void 0 && (!isHistogram(histogram) || typeof histogram.record !== "function"))
    throw $ERR_INVALID_ARG_TYPE("options.histogram", ["RecordableHistogram"], histogram);
  function timerified(...args) {
    let isConstructorCall = new.target !== void 0, start = performance.now(), result = isConstructorCall ? Reflect.construct(fn, args, fn) : fn.apply(this, args);
    if (!isConstructorCall && typeof result?.finally === "function")
      return result.finally(() => {
        processTimerifyComplete(fn.name, start, args, histogram);
      });
    return processTimerifyComplete(fn.name, start, args, histogram), result;
  }
  return Object.defineProperties(timerified, {
    length: {
      __proto__: null,
      configurable: !1,
      enumerable: !0,
      value: fn.length
    },
    name: {
      __proto__: null,
      configurable: !1,
      enumerable: !0,
      value: `timerified ${fn.name}`
    }
  }), timerified;
}
function processTimerifyComplete(name, start, args, histogram) {
  let duration = performance.now() - start;
  if (histogram !== void 0)
    histogram.record(Math.ceil(duration * 1e6));
  if (hasObserver("function")) {
    let entry = new PerformanceNodeEntry(name, "function", start, duration, args);
    for (let n = 0;n < args.length; n++)
      entry[n] = args[n];
    enqueueNodeEntry(entry);
  }
}
binding.whenAskedFor(() => {
  let nodeTiming = createPerformanceNodeTiming();
  Object.defineProperties(Performance.prototype, {
    nodeTiming: {
      __proto__: null,
      configurable: !0,
      enumerable: !1,
      writable: !0,
      value: nodeTiming
    },
    timerify: {
      __proto__: null,
      configurable: !0,
      enumerable: !1,
      writable: !0,
      value: timerify
    },
    eventLoopUtilization: {
      __proto__: null,
      configurable: !0,
      enumerable: !1,
      writable: !0,
      value: eventLoopUtilization
    }
  });
});
var in_default = {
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
  monitorEventLoopDelay: function monitorEventLoopDelay(options = kEmptyObject) {
    validateObject(options, "options");
    let { resolution = 10 } = options;
    return validateInteger(resolution, "options.resolution", 1), createInterval(resolution);
  },
  createHistogram: function createHistogram(options = kEmptyObject) {
    validateObject(options, "options");
    let { lowest = 1, highest = NumberMAX_SAFE_INTEGER, figures = 3 } = options;
    if (typeof lowest !== "bigint")
      validateInteger(lowest, "options.lowest", 1, NumberMAX_SAFE_INTEGER);
    else if (lowest < 1n || lowest > kInt64Max)
      throw $ERR_OUT_OF_RANGE("options.lowest", `>= 1n && <= ${kInt64Max}n`, lowest);
    if (typeof highest !== "bigint")
      validateInteger(highest, "options.highest", 2 * Number(lowest), NumberMAX_SAFE_INTEGER);
    else if (highest < 2n * BigInt(lowest))
      throw $ERR_INVALID_ARG_VALUE_RangeError("options.highest", highest);
    else if (highest > kInt64Max)
      throw $ERR_OUT_OF_RANGE("options.highest", `<= ${kInt64Max}n`, highest);
    validateInteger(figures, "options.figures", 1, 5);
    let histogram = createRecordable(lowest, highest, figures);
    if (histogram === null)
      throw $ERR_INVALID_ARG_VALUE("options.lowest", lowest, `is too large for ${figures} significant figures`);
    return histogram;
  },
  PerformanceResourceTiming
};
module.exports = in_default;
