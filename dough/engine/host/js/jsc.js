"use strict";
// `bun:jsc`
const addressOf = v => require("internal/snapshots").addressOf(v);
let seed;

function describeText(text) {
  const isRope = binding.isRope(text);
  const facts = `8Bit:(${+binding.hasOneByteUnits(text)}),length:(${text.length})`;
  return isRope ? `String (rope) (unresolved),${facts}: (null StringImpl*)` : `String${binding.isAtom(text) ? " (atomic)" : ""},${facts}: ${text}`;
}

function indexingOf(o) {
  if (!Array.isArray(o)) return "NonArray";
  if (!Object.isExtensible(o)) return "ArrayWithArrayStorage";
  const all = Object.values(o.slice());
  if (all.length === 0) return "ArrayWithUndecided";
  if (all.every(v => Object.is(v, typeof v === "number" ? v | 0 : 0))) return "ArrayWithInt32";
  return all.every(v => typeof v === "number" && v === v) ? "ArrayWithDouble" : "ArrayWithContiguous";
}

function describeObject(o) {
  const [name, prototype, keys, shape] = binding.layoutOf(o);
  const layout = `(${keys.length}/${keys.length}, 0/0){${keys.map((key, i) => `${key}:${i}`).join(", ")}}`;
  const above = prototype === null ? "" : `, Proto:${addressOf(prototype)}`;
  return `Object: ${addressOf(o)} (Structure [${name}, ${layout}, ${indexingOf(o)}${above}]), StructureID: ${shape}`;
}

function jscDescribe(v) {
  if (arguments.length === 0) return;
  if (typeof v === "string") return describeText(v);
  if (typeof v === "symbol") return `Symbol: ${addressOf(v)}`;
  if (typeof v === "bigint") return `BigInt[heap-allocated]: addr=${addressOf(v)}, sign=${v < 0n}`;
  if (Object(v) === v) return describeObject(v);
  if (typeof v !== "number") return `${v}`[0].toUpperCase() + `${v}`.slice(1);
  if (Object.is(v, v | 0)) return `Int32: ${v}`;
  return `Double: ${new BigInt64Array(Float64Array.of(v).buffer)[0]}, ${Object.is(v, -0) ? "-" : ""}${v.toFixed(6)}`;
}

function jscDescribeArray(v) {
  if (arguments.length === 0) return null;
  if (Object(v) !== v) return "<not object>";
  const length = Array.isArray(v) ? v.length : 0;
  return `<Butterfly: ${addressOf(v)}; public length: ${length}; vector length: ${length}>`;
}

function setRandomSeed(to) {
  binding.seedRandomNumbers((seed = +to >>> 0));
}

function setTimeZone(zone) {
  if (typeof zone !== "string") throw new TypeError("setTimeZone requires a timezone string");
  const canonical = zone && binding.canonicalZone(zone);
  if (canonical === null) throw new TypeError(`Invalid timezone: "${zone}"`);
  binding.setLocalZone(zone);
  return canonical;
}

module.exports = {
  bytecodeOrderStats: () => null,
  callerSourceOrigin: () => require("internal/whatwg-url").pathToFileURL(binding.testing().pathOfCaller()).href,
  jscDescribe,
  jscDescribeArray,
  drainMicrotasks: binding.drainJobsAndTicks,
  edenGC: binding.edenGC,
  fullGC: binding.fullGC,
  gcAndSweep: binding.gcAndSweep,
  getRandomSeed: () => seed ?? (setRandomSeed(Math.random() * 2 ** 32), seed),
  heapSize: binding.heapInUse,
  heapStats(options) {
    const all = binding.heapStatistics(() => {});
    Object.assign(all.objectTypeCounts, binding.sqliteCounts());
    const dump = Object(options) === options && options.dump;
    if (dump) all.mimallocDump = binding.heapDump(require("worker_threads").threadId, dump === "blocks");
    return all;
  },
  startSamplingProfiler: (...args) => require("internal/profiles").startSamplingProfiler(...args),
  samplingProfilerStackTraces: (...args) => require("internal/profiles").samplingProfilerStackTraces(...args),
  noInline() {},
  isRope: binding.isRope,
  memoryUsage() {
    const peak = require("internal/process-system").resourceUsage().maxRSS * 1024;
    const current = binding.exists("/proc/self/statm") ? require("internal/process-system").memoryUsage.rss() : peak;
    return { current, peak, currentCommit: current, peakCommit: peak, pageFaults: 0 };
  },
  noFTL() {},
  noOSRExitFuzzing() {},
  numberOfDFGCompiles: binding.timesWoven,
  optimizeNextInvocation() {},
  releaseWeakRefs: binding.releaseWeakRefs,
  reoptimizationRetryCount: () => 0,
  setRandomSeed,
  startRemoteDebugger,
  totalCompileTime: () => 0,
  getProtectedObjects: binding.protectedObjects,
  generateHeapSnapshotForDebugging: () => require("internal/snapshots").generateHeapSnapshotForDebugging(),
  profile: (...args) => require("internal/profiles").profile(...args),
  codeCoverageForFile,
  setTimeZone,
  serialize(value, options) {
    const as = Object(options) === options ? options.binaryType : undefined;
    if (as !== undefined && typeof as !== "string") throw new TypeError("binaryType must be a string");
    const shared = require("internal/messages").serialize(value, true, false, true);
    return as === "nodebuffer" ? Buffer.from(shared) : shared;
  },
  deserialize(data) {
    if (ArrayBuffer.isView(data)) data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    else if (require("internal/types").isAnyArrayBuffer(data)) data = new Uint8Array(data);
    else throw new TypeError("First argument must be an ArrayBuffer");
    return require("internal/messages").deserialize(data);
  },
  estimateShallowMemoryUsageOf: binding.sizeInHeap,
  percentAvailableMemoryInUse: () => null,
  describe: (...args) => jscDescribe(...args),
  describeArray: (...args) => jscDescribeArray(...args) ?? undefined,
  setTimezone: zone => setTimeZone(zone),
};
binding.dress(module.exports, Object.keys(module.exports).join("/1 ") + "/1");

function codeCoverageForFile(file, ignoresSourceMap) {
  const row = binding.mocking().executedLines(`${file}`, !!ignoresSourceMap);
  if (row === null) throw new Error("No source for file");
  return row ?? [];
}

function startRemoteDebugger(host, port) {
  binding.expectLenience();
  if (host !== undefined && typeof host !== "string") throw new TypeError("host must be a string");
  if (typeof port === "number" && !(port >>> 0 > 0 && port >>> 0 < 65536)) throw new RangeError("port must be between 0 and 65535");
  if (typeof port !== "number" && port !== undefined) throw new TypeError("port must be a number between 0 and 65535");
  throw new TypeError("Remote inspector is not enabled in this build of Bun");
}
