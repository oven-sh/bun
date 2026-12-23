// Atomics while there is one thread, and views of BigInts. Undefined leaves a call to the engine.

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

// The heap has no array of BigInts, so a view is a proxy in front of pairs of words. What is not here goes to the engine's view of the same bytes.

/** Converts a relative position. */
const twice = x => (x === undefined ? x : 2 * Math.trunc(x));
const toBigInt = x => BigInt.asIntN(64, x);
const METHODS = {
  __proto__: null,
  fill(given, from, to) {
    const words = $prelude.wordsOf(this);
    if (given === 0n) return (words.fill(0, twice(from), twice(to)), this);
    const [value, part] = [toBigInt(given), words.subarray(twice(from), twice(to))];
    store(part, 0, value);
    for (let done = 2; done < part.length; done *= 2) part.copyWithin(done, 0, done);
    return this;
  },
  copyWithin(at, from, to) {
    return ($prelude.wordsOf(this).copyWithin(twice(at), twice(from), twice(to)), this);
  },
  subarray(from, to) {
    return viewOf(this.constructor, $prelude.wordsOf(this).subarray(twice(from), twice(to)));
  },
  set(source, at) {
    const words = $prelude.wordsOf(source);
    words ? $prelude.wordsOf(this).set(words, twice(at)) : twinOf(this).set(source, at);
  },
};
function store(words, at, value) {
  [words[2 * at], words[2 * at + 1]] = [Number(value & 0xffffffffn), Number(value >> 32n)];
}
const twinOf = view => $prelude.engine("new", view.constructor, view.buffer, view.byteOffset, view.length);
const indexIn = key => (typeof key === "string" && `${+key}` === key ? +key : undefined);
class Handler {
  constructor(C, words) {
    this.C = C;
    this.words = words;
    /** If another thread could see half of an element. */
    this.shared = $hasThreads && $prelude.placeOfShared(words.buffer) && $optional("./threads").sharedBuffers();
  }
  get(target, key, view) {
    if (key in METHODS) return METHODS[key];
    const { words, C } = this;
    if (key === "constructor") return C;
    if (key === "length") return words.length / 2;
    if (key === "buffer" || key === "byteLength" || key === "byteOffset") return words[key];
    if (key === Symbol.toStringTag) return C.name;
    const at = indexIn(key);
    if (at !== undefined && !this.has(target, key)) return;
    if (at !== undefined && this.shared) return this.shared.atomically("load", view, at);
    if (at !== undefined)
      return (
        (BigInt(C === BigInt64Array ? words[2 * at + 1] : words[2 * at + 1] >>> 0) << 32n) + BigInt(words[2 * at] >>> 0)
      );
    if (!Object.hasOwn(Object.getPrototypeOf(C.prototype), key)) return target[key];
    return (...args) => $prelude.engine("call", target[key], view, ...args);
  }
  set(target, key, value, view) {
    const at = indexIn(key);
    if (at === undefined) return Reflect.set(target, key, value);
    if (this.shared && this.has(target, key)) return (this.shared.atomically("store", view, at, value), true);
    return (store(this.words, Number.isInteger(at) ? at : -1, toBigInt(value)), true);
  }
  has(target, key) {
    const at = indexIn(key);
    return at === undefined ? key in target : Number.isInteger(at) && at >= 0 && 2 * at < this.words.length;
  }
  ownKeys(target) {
    return [...Array.from({ length: this.words.length / 2 }, (_, n) => `${n}`), ...Reflect.ownKeys(target)];
  }
  getOwnPropertyDescriptor(target, key) {
    if (indexIn(key) === undefined) return Reflect.getOwnPropertyDescriptor(target, key);
    if (this.has(target, key))
      return { value: this.get(target, key), writable: true, enumerable: true, configurable: true };
  }
}
function crossing() {
  return twinOf(this);
}
function viewOf(C, words) {
  const view = new Proxy(Object.create(C.prototype), new Handler(C, words));
  return ($prelude.setWords(view, words), $prelude.crossesAs(view, crossing));
}
function newBigView(C, buffer, from = 0, count) {
  const size = $prelude.sizeOfBuffer(buffer);
  if (size === undefined || typeof from !== "number" || from < 0 || from % 8 !== 0) return;
  // A thread of the engine could see half of an element.
  if ($prelude.engineLeads() && isSharedArrayBuffer(buffer)) return;
  if (count === undefined) count = (size - from) / 8;
  if (Number.isInteger(count) && count >= 0 && from + 8 * count <= size)
    return viewOf(C, new Int32Array(buffer, from, 2 * count));
}

module.exports = { atomically, newBigView };
