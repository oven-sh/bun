// For node:assert, much of which starts the engine. This accepts the plain successes, and leaves every other verdict to that.

const { isObject, keysOf } = require("./values.cjs");
const real = () => require("node:assert");

function isPlainlyEqual(a, b, depth = 0) {
  if (Object.is(a, b)) return true;
  if (!isObject(a) || !isObject(b) || depth > 8) return false;
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== Object.getPrototypeOf(b)) return false;
  if (a instanceof ArrayBuffer) return !Buffer.compare(new Uint8Array(a), new Uint8Array(b));
  if (a instanceof Uint8Array) return !Buffer.compare(a, b);
  const isList = prototype === Array.prototype || (ArrayBuffer.isView(a) && !(a instanceof DataView));
  if (isList ? a.length !== b.length : prototype && prototype !== Object.prototype) return false;
  const [keys, others] = [keysOf(a), new Set(keysOf(b))];
  return keys.length === others.size && keys.every(key => others.has(key) && isPlainlyEqual(a[key], b[key], depth + 1));
}
function isPlainlyLike(error, wanted) {
  if (wanted === undefined || typeof wanted === "string") return true;
  if (wanted instanceof RegExp) return wanted.test(String(error));
  if (typeof wanted === "function") return wanted.prototype !== undefined && error instanceof wanted;
  const fits = key =>
    wanted[key] instanceof RegExp && typeof error[key] === "string"
      ? wanted[key].test(error[key])
      : key in error && isPlainlyEqual(error[key], wanted[key]);
  return (
    isObject(error) &&
    Object.keys(wanted)
      .concat(wanted instanceof Error ? ["name", "message"] : [])
      .every(fits)
  );
}
function checkError(error, wanted) {
  if (isPlainlyLike(error, wanted)) return;
  if (typeof wanted === "function" && wanted !== Error && !Error.isPrototypeOf(wanted))
    return assert.strictEqual(wanted.call({}, error), true);
  real().throws(() => {
    throw error;
  }, wanted);
}

function assert(...args) {
  if (!args[0]) real().ok(...args);
}
for (const [name, holds] of Object.entries({
  deepEqual: (a, b) => isPlainlyEqual(a, b),
  deepStrictEqual: (a, b) => isPlainlyEqual(a, b),
  doesNotMatch: (text, pattern) => typeof text === "string" && !pattern.test(text),
  equal: (a, b) => a == b,
  fail: () => false,
  ifError: error => error == null,
  match: (text, pattern) => typeof text === "string" && pattern.test(text),
  notDeepEqual: () => false,
  notDeepStrictEqual: () => false,
  notEqual: (a, b) => a != b && !Object.is(a, b),
  notStrictEqual: (a, b) => !Object.is(a, b),
  partialDeepStrictEqual: () => false,
  strictEqual: Object.is,
}))
  assert[name] = (...args) => void (holds(...args) || real()[name](...args));

Object.defineProperty(assert, "AssertionError", { get: () => real().AssertionError });
module.exports = Object.assign(assert, {
  ok: assert,
  throws(f, wanted) {
    try {
      f();
    } catch (error) {
      return checkError(error, wanted);
    }
    assert.fail("Missing expected exception");
  },
  async rejects(f, wanted) {
    const promise = typeof f === "function" ? f() : f;
    try {
      await promise;
    } catch (error) {
      return checkError(error, wanted);
    }
    assert.fail("Missing expected rejection");
  },
  doesNotThrow: f => void f(),
  doesNotReject: async f => void (await (typeof f === "function" ? f() : f)),
});
assert.strict = Object.assign((...args) => assert(...args), assert, {
  deepEqual: assert.deepStrictEqual,
  equal: assert.strictEqual,
  notDeepEqual: assert.notDeepStrictEqual,
  notEqual: assert.notStrictEqual,
});
