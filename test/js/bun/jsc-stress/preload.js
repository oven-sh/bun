// JSC test harness polyfills for Bun
// These globals are used by JSC stress tests but are not available in Bun.

// noInline: hints JSC to not inline the function. No-op in Bun.
globalThis.noInline = require("bun:jsc").noInline;

// Debug builds (incl. `bun bd`) run JIT code far slower; reduce loop counts
// there so fixtures that iterate to trigger tier-up don't time out. Release
// (and release-ASAN) keep the full count to exercise OSR / tier-up paths.
let loopScale = Bun.version.includes("debug") ? 10 : 1;

// testLoopCount: iteration count to trigger JIT tier-up (Baseline -> DFG -> FTL).
globalThis.testLoopCount = 10000 / loopScale;

// wasmTestLoopCount: iteration count to trigger Wasm tier-up (IPInt -> BBQ -> OMG).
globalThis.wasmTestLoopCount = 10000 / loopScale;

// print: JSC's output function, mapped to console.log.
globalThis.print = console.log;

// Wasm test polyfills
globalThis.callerIsBBQOrOMGCompiled = function () {
  return 1;
};
if (!globalThis.$) globalThis.$ = {};
if (!$.agent) $.agent = { report: function () {} };

// GC + tier-control helpers used by the ffi stress fixtures.
const jsc = require("bun:jsc");
globalThis.gc = () => Bun.gc(true);
globalThis.fullGC = jsc.fullGC;
globalThis.edenGC = jsc.edenGC;
globalThis.numberOfDFGCompiles = jsc.numberOfDFGCompiles;
globalThis.noDFG = jsc.noFTL;

// drainMicrotasks: runs the jobs of settled promises before it returns.
globalThis.drainMicrotasks = jsc.drainMicrotasks;

// isRope: whether a string is still a rope, a concatenation or a substring that the engine has not flattened.
globalThis.isRope = jsc.isRope;

// reoptimizationRetryCount: how many times the engine threw the optimized code of a function away and compiled it again.
globalThis.reoptimizationRetryCount = jsc.reoptimizationRetryCount;

// createGlobalObject: the global object of a new realm, which has its own Array, Function and eval.
globalThis.createGlobalObject = () => require("node:vm").runInNewContext("globalThis");
