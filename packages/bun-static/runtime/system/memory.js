// Atomics while there is one thread. Undefined leaves a call to the engine.

const { isSharedArrayBuffer, isTypedArray } = require("node:util/types");

// prettier-ignore
const CHANGES = {
  load: old => old, store: (_, x) => x, exchange: (_, x) => x, compareExchange: (old, x, y) => (old === (x | 0) ? y : old),
  add: (old, x) => old + (x | 0), sub: (old, x) => old - (x | 0), and: (old, x) => old & x, or: (old, x) => old | x, xor: (old, x) => old ^ x,
};
// prettier-ignore
const CHANGES_OF_BIGINTS = {
  ...CHANGES, compareExchange: (old, x, y) => (BigInt.asIntN(64, old - x) ? old : y), add: (old, x) => old + x, sub: (old, x) => old - x,
};
function onBigInts(name, list, at, x, y) {
  if (!Number.isInteger(at) || !Object.hasOwn(CHANGES, name)) return;
  const old = list[at];
  if (old === undefined || name === "load") return old;
  if (typeof x !== "bigint" || (name === "compareExchange" && typeof y !== "bigint")) return;
  list[at] = CHANGES_OF_BIGINTS[name](old, x, y);
  return name === "store" ? x : old;
}
function atomically(name, list, at, x = 0, y) {
  if ($prelude.wordsOf(list)) return onBigInts(name, list, at, x, y);
  if (!isTypedArray(list) || !(list instanceof Int32Array) || !Number.isInteger(at) || !Number.isInteger(x)) return;
  const old = list[at];
  if (old === undefined) return;
  if (name === "notify") return 0;
  if (name === "wait" && Number.isFinite(y) && isSharedArrayBuffer(list.buffer)) {
    if (old !== (x | 0)) return "not-equal";
    for (let end = $prelude.clock(1) + y, left = y; left > 0; left = end - $prelude.clock(1))
      $prelude.sleep($prelude.hooks.requests?.sendDuring(left) ?? left);
    return "timed-out";
  }
  if (!Object.hasOwn(CHANGES, name)) return;
  list[at] = CHANGES[name](old, x, y);
  return name === "store" ? x + 0 : old;
}

module.exports = { atomically };
