// What Node.js adds to Performance.prototype. NodePerformance.cpp loads this at the first read of one of them.
const { enqueueNodeEntry, hasObserver, PerformanceNodeEntry, kEmptyObject } = require("internal/shared");
const { validateFunction, validateObject } = require("internal/validators");

const isHistogram = $bindgen("histogram.bind.ts", "isHistogram");
const milestone = $bindgen("node_timing.bind.ts", "milestone");
const loopCounter = $bindgen("node_timing.bind.ts", "loopCounter");
const loopCounterBigInt = $bindgen("node_timing.bind.ts", "loopCounterBigInt");
const loopTimes = $bindgen("node_timing.bind.ts", "loopTimes");
$bindgen("node_timing.bind.ts", "enableLoopMetrics")();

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

const nodeTiming = new PerformanceNodeTiming();

export default { PerformanceNodeTiming, nodeTiming, timerify, eventLoopUtilization };
