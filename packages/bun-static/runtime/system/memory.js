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
    for (let end = $prelude.clock(1) + y, left = y; left > 0; left = end - $prelude.clock(1))
      $prelude.sleep($prelude.hooks.requests?.sendDuring(left) ?? left);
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
const TYPED = Object.getPrototypeOf(Int8Array.prototype);
const METHODS = {
  __proto__: null,
  fill(given, from, to) {
    const words = $prelude.wordsOf(this);
    if (!words) return TYPED.fill.call(this, given, from, to);
    if (given === 0n) return (words.fill(0, twice(from), twice(to)), this);
    const [value, part] = [toBigInt(given), words.subarray(twice(from), twice(to))];
    store(part, 0, value);
    for (let done = 2; done < part.length; done *= 2) part.copyWithin(done, 0, done);
    return this;
  },
  copyWithin(at, from, to) {
    const words = $prelude.wordsOf(this);
    if (!words) return TYPED.copyWithin.call(this, at, from, to);
    return (words.copyWithin(twice(at), twice(from), twice(to)), this);
  },
  subarray(from, to) {
    const words = $prelude.wordsOf(this);
    if (!words) return TYPED.subarray.call(this, from, to);
    const [C, part] = [this.constructor, words.subarray(twice(from), twice(to))];
    if (C === BigInt64Array || C === BigUint64Array) return viewOf(C, part);
    return new (C?.[Symbol.species] ?? classOf(this))(part.buffer, part.byteOffset, part.length / 2);
  },
  set(source, at) {
    const [own, words] = [$prelude.wordsOf(this), $prelude.wordsOf(source)];
    own && words ? own.set(words, twice(at)) : TYPED.set.call(this, source, at);
  },
};
/** An element is read and written in one piece, since another thread may share it. */
const PAIR = new Int32Array(2);
function load(words, at, isSigned) {
  $prelude.copyPair(PAIR, 0, words, at);
  return (BigInt(isSigned ? PAIR[1] : PAIR[1] >>> 0) << 32n) + BigInt(PAIR[0] >>> 0);
}
function store(words, at, value) {
  [PAIR[0], PAIR[1]] = [Number(value & 0xffffffffn), Number(value >> 32n)];
  if (at === (at | 0)) $prelude.copyPair(words, at, PAIR, 0);
}
const classOf = view => (view[Symbol.toStringTag] === "BigInt64Array" ? BigInt64Array : BigUint64Array);
const indexIn = key =>
  typeof key !== "string" ? undefined : `${+key}` === key ? +key : key === "-0" ? NaN : undefined;
class Handler {
  constructor(C, words) {
    this.C = C;
    this.words = words;
    /** Whether it has got a property or another prototype. */
    this.isChanged = false;
  }
  isOverridden(target, key) {
    if (key === Symbol.toStringTag || indexIn(key) !== undefined) return false;
    for (let o = target; o !== this.C.prototype; o = Object.getPrototypeOf(o))
      if (!o || Object.hasOwn(o, key)) return true;
    return false;
  }
  get(target, key, view) {
    if (this.isChanged && this.isOverridden(target, key)) return Reflect.get(target, key, view);
    const method = METHODS[key];
    if (method) return method;
    const { words, C } = this;
    if (key === "constructor") return C;
    if (key === "length") return words.length / 2;
    if (key === "buffer" || key === "byteLength" || key === "byteOffset") return words[key];
    if (key === Symbol.toStringTag) return C.name;
    const at = indexIn(key);
    if (at === undefined) return Reflect.get(target, key, view);
    if (this.hasElement(at)) return load(words, at, C === BigInt64Array);
  }
  set(target, key, value, view) {
    const at = indexIn(key);
    if (at === undefined) return Reflect.set(target, key, value, view);
    if ($prelude.wordsOf(view) !== this.words) return !this.hasElement(at) || Reflect.set({}, key, value, view);
    return (store(this.words, at, toBigInt(value)), true);
  }
  hasElement(at) {
    return Number.isInteger(at) && at >= 0 && 2 * at < this.words.length;
  }
  has(target, key) {
    const at = indexIn(key);
    return at === undefined ? key in target : this.hasElement(at);
  }
  defineProperty(target, key, d) {
    const at = indexIn(key);
    if (at === undefined) return ((this.isChanged = true), Reflect.defineProperty(target, key, d));
    if (!this.hasElement(at) || "get" in d || "set" in d || [d.configurable, d.enumerable, d.writable].includes(false))
      return false;
    return ("value" in d && store(this.words, at, toBigInt(d.value)), true);
  }
  deleteProperty(target, key) {
    return !this.hasElement(indexIn(key)) && Reflect.deleteProperty(target, key);
  }
  setPrototypeOf(target, prototype) {
    return ((this.isChanged = true), Reflect.setPrototypeOf(target, prototype));
  }
  /** See "mayHaveMore" of open/proxies.js. */
  preventExtensions(target) {
    return ($prelude.setWords(target, this.words), Reflect.preventExtensions(target));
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
  const words = $prelude.wordsOf(this);
  return $prelude.engine("new", classOf(this), words.buffer, words.byteOffset, words.length / 2);
}
function viewOf(C, words) {
  const view = new Proxy(Object.create(C.prototype), new Handler(C, words));
  return ($prelude.setWords(view, words), $prelude.crossesAs(view, crossing));
}
function newBigView(C, buffer, from = 0, count) {
  const size = $prelude.sizeOfBuffer(buffer);
  if (size === undefined || typeof from !== "number" || from < 0 || from % 8 !== 0) return;
  // Atomics on BigInts are the engine's.
  if ($prelude.engineLeads() && isSharedArrayBuffer(buffer)) return;
  if (count === undefined) count = (size - from) / 8;
  if (Number.isInteger(count) && count >= 0 && from + 8 * count <= size)
    return viewOf(C, new Int32Array(buffer, from, 2 * count));
}

module.exports = { atomically, newBigView };
