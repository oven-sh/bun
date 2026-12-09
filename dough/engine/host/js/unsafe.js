"use strict";
// `Bun.unsafe`, from runtime/api/UnsafeObject.rs
const { bytes, invalid, isBuffer, withLengths } = require("internal/declared");
const { isDataView, isInt16Array, isUint16Array } = require("internal/types");

let aggression = { __proto__: null, 1: 1, 2: 2 }[binding.variableAtFirst("BUN_GARBAGE_COLLECTOR_LEVEL")] ?? 0;

module.exports = {
  gcAggressionLevel(level) {
    const previous = aggression;
    const wanted = level == null ? -1 : Math.trunc(+level) || 0;
    if (wanted >= 0 && wanted <= 2) aggression = wanted;
    return previous;
  },
  arrayBufferToString(buffer) {
    if (!isBuffer(buffer) || isDataView(buffer)) throw invalid("Expected an ArrayBuffer");
    return isUint16Array(buffer) || isInt16Array(buffer) ? bytes(buffer).ucs2Slice() : bytes(buffer).latin1Slice();
  },
  mimallocDump() {
    require("fs").writeSync(2, `heap stats:\n  blocks: ${binding.heapLeft()} bytes\n`);
  },
  memoryFootprint() {
    try {
      return /\nPss:\s+(\d+)/.exec(binding.fs().readFileSync("/proc/self/smaps_rollup", "latin1"))[1] * 1024 || undefined;
    } catch {}
  },
  setJITPolicy(scale) {
    if (typeof scale !== "number") throw invalid("scale must be a number");
    if (scale >= 1 && scale < Infinity) return;
    const message = `The value of "scale" is out of range. It must be a finite number >= 1. Received ${scale}`;
    throw binding.coded(new RangeError(message), "ERR_OUT_OF_RANGE");
  },
};
withLengths(module.exports, { gcAggressionLevel: 0 });
