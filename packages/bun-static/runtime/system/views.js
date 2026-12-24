// BigInt64Array and BigUint64Array. The heap has no array of BigInts, so a view is a proxy in front of pairs of words.
// static_tier/proxies.h reads and writes its elements. What is not here goes to the engine's view of the same bytes.
// Spelled: Big(I|Ui)nt64Array
const { isSharedArrayBuffer } = require("node:util/types");
const { create, getOwnPropertyDescriptor, hasOwn } = Object;
const { entries, join, keys, values } = Array.prototype;

const [MAX_COUNT, MAX_JOINED] = [2 ** 26, 2 ** 20];
const isPosition = x => x === undefined || typeof x === "number";
/** Converts a relative position. */
const twice = x => (x === undefined ? x : 2 * Math.trunc(x));
function indexIn(key) {
  // No number starts with a small letter.
  if (typeof key === "string" && key < "a" && (`${+key}` === key || key === "-0")) return +key;
}
const bare = d => d && { __proto__: null, ...d };
const plainElement = value => ({ __proto__: null, value, writable: true, enumerable: true, configurable: true });
/** An element is read and written in one piece, since a thread of the engine may come to share it. */
const PAIR = new Int32Array(2);

class Handler {
  /** It has its first prototype and only elements. */
  isUsual;
  constructor(C, name, words) {
    this.C = C;
    this.name = name;
    this.words = words;
    // The engine has all the methods of that one.
    this.isUsual = name !== "Float16Array";
    /** If another thread could see half of an element. */
    this.shared =
      $hasThreads && $prelude.placeOfShared($prelude.knownBufferOf(words)) && $optional("./threads").sharedBuffers();
  }
  includes(at) {
    return at >>> 0 === at && 1 / at > 0 && 2 * at < this.words.length;
  }
  load(at) {
    const { words } = this;
    if (this.shared) return this.shared.atomically("load", this.over(words), at);
    $prelude.copyPair(PAIR, 0, words, at);
    return (BigInt(this.name === "BigInt64Array" ? PAIR[1] : PAIR[1] >>> 0) << 32n) + BigInt(PAIR[0] >>> 0);
  }
  store(at, given) {
    const [{ words }, value] = [this, this.name === "Float16Array" ? +given : BigInt.asIntN(64, given)];
    if (!this.includes(at)) return true;
    if (this.shared) return (this.shared.atomically("store", this.over(words), at, value), true);
    ((PAIR[0] = Number(value & 0xffffffffn)), (PAIR[1] = Number(value >> 32n)));
    return ($prelude.copyPair(words, at, PAIR, 0), true);
  }
  over(words) {
    return viewOf(this.C, this.name, words);
  }
  get isItsOwnSpecies() {
    const { C } = this;
    return getOwnPropertyDescriptor(C.prototype, "constructor")?.value === C && C[Symbol.species] === C;
  }
  /** The prelude's members of typed arrays come here. */
  callMember(f, name, view, args) {
    const result = callMember(this, name, view, args);
    return result === args ? $prelude.engine("call", f, view, ...args) : result;
  }

  get(target, key, receiver) {
    const at = indexIn(key);
    return at === undefined ? Reflect.get(target, key, receiver) : this.includes(at) ? this.load(at) : undefined;
  }
  set(target, key, value, receiver) {
    const at = indexIn(key);
    if (at === undefined) return Reflect.set(target, key, value, receiver);
    if ($prelude.wordsOf(receiver) === this.words) return this.store(at, value);
    return !this.includes(at) || Reflect.set(create(null), key, value, receiver);
  }
  has(target, key) {
    this.updateTarget(target);
    const at = indexIn(key);
    return at === undefined ? key in target : this.includes(at);
  }
  ownKeys(target) {
    this.updateTarget(target);
    const others = Reflect.ownKeys(target).filter(key => indexIn(key) === undefined);
    return [...Array.from({ length: this.words.length / 2 }, (_, n) => `${n}`), ...others];
  }
  getOwnPropertyDescriptor(target, key) {
    this.updateTarget(target);
    const at = indexIn(key);
    if (at === undefined) return bare(getOwnPropertyDescriptor(target, key));
    if (this.includes(at)) return plainElement(this.load(at));
  }
  defineProperty(target, key, d) {
    const at = indexIn(key);
    if (at === undefined)
      return ((this.isUsual = false), this.changeBoth(Reflect.defineProperty, target, key, bare(d)));
    if (!this.includes(at) || Object.hasOwn(d, "get") || Object.hasOwn(d, "set")) return false;
    if (d.writable === false || d.enumerable === false || d.configurable === false) return false;
    return !Object.hasOwn(d, "value") || this.store(at, d.value);
  }
  deleteProperty(target, key) {
    this.updateTarget(target);
    const at = indexIn(key);
    return at === undefined ? this.changeBoth(Reflect.deleteProperty, target, key) : !this.includes(at);
  }
  setPrototypeOf(target, prototype) {
    // By this, proxies.h knows that "length" may be something else.
    ((this.isUsual = false), $prelude.addHiddenSlot(target));
    return this.changeBoth(Reflect.setPrototypeOf, target, prototype);
  }
  /** From then on, a proxy can only have the keys of its target. */
  preventExtensions(target) {
    for (let at = 0; this.includes(at); at++) Reflect.defineProperty(target, at, plainElement());
    return Reflect.preventExtensions(target);
  }
  /** Those go when it is detached. */
  updateTarget(target) {
    if (!this.words.length) for (let at = 0; hasOwn(target, at); at++) delete target[at];
  }
  changeBoth(change, target, ...args) {
    return change(target, ...args) && (!this.twin || change(this.twin, ...args));
  }
}
// Or a member of that could pass for a trap.
Object.setPrototypeOf(Handler.prototype, null);

function crossing() {
  const [target, handler] = $prelude.slotsOfView(this);
  const [[buffer, byteOffset], { length }] = [$prelude.placeOfView(handler.words), handler.words];
  const isDetached = $prelude.isDetached(buffer);
  const twin = $prelude.engine("new", handler.C, ...(isDetached ? [] : [buffer, byteOffset, length / 2]));
  if (isDetached) twin.buffer.transfer();
  // Its members and its prototype may lead back to it.
  $prelude.linkView(this, (handler.twin = twin));
  if (!handler.isUsual) {
    for (const key of Reflect.ownKeys(target))
      if (indexIn(key) === undefined) Reflect.defineProperty(twin, key, bare(getOwnPropertyDescriptor(target, key)));
    Reflect.setPrototypeOf(twin, Reflect.getPrototypeOf(target));
  }
  return twin;
}
function viewOf(C, name, words) {
  const handler = new Handler(C, name, words);
  const isSigned = handler.shared ? undefined : name === "BigInt64Array";
  return $prelude.newView(create(C.prototype), handler, words, isSigned, crossing);
}
function wordsOfBigInts(x) {
  const words = $prelude.wordsOf(x);
  if (words && !$prelude.isDetached(words) && $prelude.slotsOfView(x)[1].name !== "Float16Array") return words;
}
function viewOfList(C, name, list) {
  const view = viewOf(C, name, new Int32Array(2 * list.length));
  for (let n = 0; n < list.length; n++) view[n] = list[n];
  return view;
}

function search({ words, name }, value, from, step) {
  if (typeof value !== "bigint") return -1;
  if (value !== (name === "BigInt64Array" ? BigInt.asIntN(64, value) : BigInt.asUintN(64, value))) return -1;
  if (from < 0 || from >= words.length / 2) return -1;
  return $prelude.findWords(words, Number(value & 0xffffffffn), Number(value >> 32n), from, step);
}
const joinedBy = (separator, text) => (separator === "," ? text : text.split(",").join(separator));
function sort({ words, name }, view, compare) {
  if (!compare) return $prelude.sortWords(words, name === "BigInt64Array");
  const list = Array.from({ length: view.length }, (_, n) => view[n]).sort(compare);
  for (let n = 0; n < list.length; n++) view[n] = list[n];
}

/** Returns the arguments to leave the call to the engine, before it has run any of the program's code. */
function callMember(handler, name, view, args) {
  const { words } = handler;
  const length = words.length / 2;
  const { 0: a, 1: b, 2: c } = args;
  switch (name) {
    case "get length":
      return length;
    case "get buffer":
      return words.buffer;
    case "get byteLength":
      return words.byteLength;
    case "get byteOffset":
      return words.byteOffset;
  }
  if (!handler.isUsual || $prelude.isDetached(words)) return args;
  switch (name) {
    case "subarray":
    case "slice":
      if (!isPosition(a) || !isPosition(b) || !handler.isItsOwnSpecies) return args;
      return handler.over(name === "slice" ? words.slice(twice(a), twice(b)) : words.subarray(twice(a), twice(b)));
    case "set": {
      const [source, at] = [wordsOfBigInts(a), b ?? 0];
      const isList = !source && !$prelude.partsOfProxy(a) && Array.isArray(a);
      const count = source ? source.length / 2 : isList ? a.length : Infinity;
      if (typeof at !== "number" || at >>> 0 !== at || at + count > length) return args;
      if (source) words.set(source, 2 * at);
      else for (let n = 0; n < count; n++) view[at + n] = a[n];
      return;
    }
    case "fill": {
      if (typeof a !== "bigint" || !isPosition(b) || !isPosition(c)) return args;
      if (a === 0n) return (words.fill(0, twice(b), twice(c)), view);
      const part = words.subarray(twice(b), twice(c));
      handler.over(part)[0] = a;
      for (let done = 2; done < part.length; done *= 2) part.copyWithin(done, 0, done);
      return view;
    }
    case "copyWithin":
      if (!isPosition(a) || !isPosition(b) || !isPosition(c)) return args;
      return (words.copyWithin(twice(a), twice(b), twice(c)), view);
    case "at":
      return Number.isInteger(a) ? view[a < 0 ? a + length : a] : args;
    case "with": {
      if (!Number.isInteger(a) || a < -length || a >= length || typeof b !== "bigint") return args;
      const copy = handler.over(new Int32Array(words));
      return ((copy[a < 0 ? a + length : a] = b), copy);
    }
    case "values":
      return values.call(view);
    case "keys":
      return keys.call(view);
    case "entries":
      return entries.call(view);
    case "join":
      if ((a !== undefined && typeof a !== "string") || length > MAX_JOINED) return join.call(view, a);
      return joinedBy(a ?? ",", $prelude.joinWords(words, handler.name === "BigInt64Array"));
    case "includes":
    case "indexOf": {
      if (b !== undefined && !Number.isInteger(b)) return args;
      const at = search(handler, a, b < 0 ? Math.max(b + length, 0) : b || 0, 1);
      return name === "includes" ? at >= 0 : at;
    }
    case "lastIndexOf":
      if (args.length > 1 && !Number.isInteger(b)) return args;
      return search(handler, a, b < 0 ? b + length : b < length ? b : length - 1, -1);
    case "reverse":
      return handler.shared ? args : ($prelude.reverseWords(words), view);
    case "toReversed": {
      const copy = new Int32Array(words);
      return ($prelude.reverseWords(copy), handler.over(copy));
    }
    case "sort":
    case "toSorted": {
      if (handler.shared || (a !== undefined && typeof a !== "function")) return args;
      const sorted = name === "sort" ? view : handler.over(new Int32Array(words));
      return (sort($prelude.slotsOfView(sorted)[1], sorted, a), sorted);
    }
  }
  if (typeof a !== "function") return args;
  const visit = (x, n) => (b === undefined ? a(x, n, view) : Reflect.apply(a, b, [x, n, view]));
  switch (name) {
    case "forEach":
      for (let n = 0; n < length; n++) visit(view[n], n);
      return;
    case "some":
    case "every":
      for (let n = 0; n < length; n++) if (!visit(view[n], n) === (name === "every")) return name === "some";
      return name === "every";
    case "find":
    case "findIndex":
      for (let n = 0, x; n < length; n++) if (visit((x = view[n]), n)) return name === "find" ? x : n;
      return name === "find" ? undefined : -1;
    case "findLast":
    case "findLastIndex":
      for (let n = length, x; n--;) if (visit((x = view[n]), n)) return name === "findLast" ? x : n;
      return name === "findLast" ? undefined : -1;
    case "map": {
      if (!handler.isItsOwnSpecies) break;
      const mapped = handler.over(new Int32Array(words.length));
      for (let n = 0; n < length; n++) mapped[n] = visit(view[n], n);
      return mapped;
    }
    case "filter": {
      if (!handler.isItsOwnSpecies) break;
      const kept = [];
      for (let n = 0, x; n < length; n++) if (visit((x = view[n]), n)) $arrayPush(kept, x ?? 0n);
      return viewOfList(handler.C, handler.name, kept);
    }
    case "reduce":
    case "reduceRight": {
      if (!length && args.length < 2) break;
      const step = name === "reduce" ? 1 : -1;
      let [n, sum] = [step > 0 ? 0 : length - 1, b];
      if (args.length < 2) ((sum = view[n]), (n += step));
      for (; n >= 0 && n < length; n += step) sum = a(sum, view[n], n, view);
      return sum;
    }
  }
  return args;
}

/** Undefined leaves it to the engine. */
function newBigView(C, source = 0, from = 0, count) {
  const name = C === BigInt64Array ? "BigInt64Array" : "BigUint64Array";
  if (typeof source === "number")
    return source >>> 0 === source && source <= MAX_COUNT ? viewOf(C, name, new Int32Array(2 * source)) : undefined;
  const words = wordsOfBigInts(source);
  if (words) return viewOf(C, name, new Int32Array(words));
  if (Array.isArray(source) && source[Symbol.iterator] === values) return viewOfList(C, name, [...source]);
  const size = $prelude.sizeOfBuffer(source);
  if (size === undefined || $prelude.isDetached(source) || typeof from !== "number" || from < 0 || from % 8 !== 0)
    return;
  // Atomics on those are the engine's.
  if ($prelude.engineLeads() && isSharedArrayBuffer(source)) return;
  if (count === undefined) count = (size - from) / 8;
  if (Number.isInteger(count) && count >= 0 && from + 8 * count <= size)
    return viewOf(C, name, new Int32Array(source, from, 2 * count));
}
/** Libraries make an empty array of each kind, only to find its prototype. */
const emptyFloat16Array = () => viewOf(Float16Array, "Float16Array", new Int32Array(0));

module.exports = { emptyFloat16Array, newBigView };
