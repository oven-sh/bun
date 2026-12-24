// Atomics while there is one thread. Undefined leaves a call to the engine.

const { isSharedArrayBuffer, isTypedArray } = require("node:util/types");

// prettier-ignore
const CHANGES = {
  load: old => old, store: (_, x) => x, exchange: (_, x) => x, compareExchange: (old, x, y) => (old === (x | 0) ? y : old),
  add: (old, x) => old + (x | 0), sub: (old, x) => old - (x | 0), and: (old, x) => old & x, or: (old, x) => old | x, xor: (old, x) => old ^ x,
};
function atomically(name, list, at, x = 0, y) {
  if (!isTypedArray(list) || !(list instanceof Int32Array) || !Number.isInteger(at) || !Number.isInteger(x)) return;
  const old = list[at];
  if (old === undefined) return;
  if (name === "notify") return 0;
  if (name === "wait" && Number.isFinite(y) && isSharedArrayBuffer(list.buffer)) {
    if (old !== (x | 0)) return "not-equal";
    for (let end = performance.now() + y, left = y; left > 0; left = end - performance.now()) $prelude.sleep(left);
    return "timed-out";
  }
  if (!Object.hasOwn(CHANGES, name)) return;
  list[at] = CHANGES[name](old, x, y);
  return name === "store" ? x + 0 : old;
}

module.exports = { atomically };
