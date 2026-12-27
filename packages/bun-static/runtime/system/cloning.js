// structuredClone, as src/jsc/webcore/structured_clone. It gives up at what only the engine knows, unless it has run code of the program.

const types = require("node:util/types");

const UNKNOWN = Symbol();
const MAX_DEPTH = 40000;
const ERRORS = [Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError];
// prettier-ignore
const VIEWS = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array };
const refusal = (message = "The object can not be cloned.") =>
  require("./signals").thrownException(message, "DataCloneError");
const define = (o, key, value, enumerable) =>
  Object.defineProperty(o, key, { __proto__: null, value, writable: true, enumerable, configurable: true });
const read = (C, key, o) => Reflect.get(C.prototype, key, o);

/** What node:worker_threads has marked. */
let uncloneable;
function markAsUncloneable(x) {
  if ($isObject(x) && !types.isAnyArrayBuffer(x) && !ArrayBuffer.isView(x)) (uncloneable ??= new WeakSet()).add(x);
  // The engine only knows the function of a module that it has been asked for.
  if ($hasThreads) $prelude.engine("module", "node:worker_threads");
  $inEngine("node:worker_threads.markAsUncloneable")(x);
}

$provide("node:worker_threads.markAsUncloneable", markAsUncloneable);

const hasMarks = () => !!uncloneable;

function copyOfError(error) {
  const name = `${error.name}`;
  const C = ERRORS.find(C => C.name.length === name.length && C.name.toLowerCase() === name.toLowerCase()) ?? Error;
  const message = Object.getOwnPropertyDescriptor(error, "message");
  const copy = new C(message && Object.hasOwn(message, "value") ? `${message.value}` : undefined);
  // They are only its own properties in a program that spells one.
  const place = $prelude.placeOf(error);
  const [line, column, file] = ["line", "column", "sourceURL"].map(key =>
    Object.hasOwn(error, key) ? Object.getOwnPropertyDescriptor(error, key).value : place[key],
  );
  for (const [key, n] of [
    ["line", line],
    ["column", column],
  ])
    define(copy, key, typeof n === "number" ? Math.min(Math.max(n, 0), 2 ** 32 - 1) >>> 0 : 0, false);
  if (typeof file === "string") define(copy, "sourceURL", file, false);
  const { stack } = error;
  return define(copy, "stack", typeof stack === "string" ? stack : undefined, false);
}
function primitiveIn(x) {
  if (types.isSymbolObject(x)) throw refusal();
  const C = types.isNumberObject(x)
    ? Number
    : types.isStringObject(x)
      ? String
      : types.isBooleanObject(x)
        ? Boolean
        : types.isBigIntObject(x) && BigInt;
  // The result of JSON.rawJSON also has a slot for a primitive.
  if (!C) throw refusal();
  return C.prototype.valueOf.call(x);
}
const isOpaque = x =>
  types.isPromise(x) ||
  types.isWeakMap(x) ||
  types.isWeakSet(x) ||
  types.isGeneratorObject(x) ||
  types.isMapIterator(x) ||
  types.isSetIterator(x) ||
  $prelude.kindToPrint(x) === "Timer" ||
  $prelude.areSegmentsOrSteps(x) ||
  $prelude.isWasmInstance(x);
// prettier-ignore
const REFUSED = ["URL", "URLSearchParams", "Headers", "Request", "Response", "FormData", "AbortController", "AbortSignal", "EventTarget", "Event",
  "CustomEvent", "MessageEvent", "CloseEvent", "ErrorEvent", "TextEncoder", "TextDecoder", "ReadableStream", "WritableStream"];
/** Of a native object that has been given another prototype. The engine may take it for an ordinary one. */
function wasOfRefusedClass(x) {
  let o = $prelude.firstPrototype(x);
  for (; o && !$prelude.isHost(o) && !$prelude.partsOfProxy(o); o = $prelude.prototypeOf(o)) {
    const path = $prelude.pathOf(o);
    if (path?.startsWith('["Intl"') || $printedAsJSON?.has(o)) return true;
    if (path || $interfaces?.has(o)) return includes.call(REFUSED, $prelude.ownValue(o, Symbol.toStringTag));
  }
  return false;
}
/** Of an object that looks ordinary. */
const hasLostPrototype = x =>
  isOpaque(x) || !["Object", "Proxy"].includes($prelude.kindToPrint(x)) || require("./interfaces").isOfInterface(x);
const RECORDS = ["Dirent", "Stats", "BigIntStats", "StatFs", "BigIntStatFs"];
/** Whether a class of the library has made it, in place of one whose objects are more than their properties. */
function isOfNativeClass(x) {
  const C = $prelude.ownValue(x, "constructor");
  if (typeof C === "function" && $prelude.ownValue(C, "prototype") === x) return false;
  for (let o = x; (o = $prelude.prototypeOf(o)) && $prelude.kindToPrint(o) === "Object";) {
    // Any object can be given that prototype, and "isOfInterface" can tell.
    if (require("./interfaces").testedPrototypes.includes(o)) return false;
    const methods = $prelude
      .ownKeys(o)
      .map(key => $prelude.ownValue(o, key))
      .filter(value => typeof value === "function");
    if (methods.length && methods.every($isOfLibrary))
      return !RECORDS.includes($prelude.ownValue(o, Symbol.toStringTag));
  }
  return false;
}

/** A function that makes the same view of another buffer, and the present buffer. */
function partsOfView(x) {
  const C = types.isTypedArray(x)
    ? VIEWS[$prelude.wordsOf(x) ? x[Symbol.toStringTag] : read(Int8Array, Symbol.toStringTag, x)]
    : DataView;
  const get = key => ($prelude.wordsOf(x) ? x[key] : read(C, key, x));
  const buffer = get("buffer");
  if (types.isArrayBuffer(buffer) && read(ArrayBuffer, "detached", buffer)) throw refusal();
  const [offset, length] = [get("byteOffset"), get(C === DataView ? "byteLength" : "length")];
  return [other => new C(other, offset, length), buffer];
}
/** A smaller buffer of a transfer list is copied. */
const MIN_MOVED = 2 ** 16;
const { transfer: transferBuffer } = ArrayBuffer.prototype;
const { includes } = Array.prototype;

const isIndex = key => `${key >>> 0}` === key && key !== "4294967295";
/** They are all plain, and there is no hole. */
const hasOnlyElements = x =>
  $prelude.isRegular(x) && $prelude.addedKeys(x).every(key => key === "length") && !includes.call(x, undefined);
/** Its members may be elsewhere too, so the engine must not clone it by itself. */
const isContainerOfEngine = x =>
  $prelude.isHostRecord(x) ||
  ($prelude.isHost(x) && !types.isProxy(x) && (Array.isArray(x) || types.isMap(x) || types.isSet(x)));
/** Whether "copyOfError" runs no code of the program. */
const isInertError = error =>
  ["name", "message", "stack"].every(key => {
    let found;
    for (let o = error; o && !found; o = Object.getPrototypeOf(o))
      if (types.isProxy(o)) return false;
      else found = Object.getOwnPropertyDescriptor(o, key);
    return !found || (Object.hasOwn(found, "value") && !$isObject(found.value));
  });

class Copier {
  copies = new Map();
  /** Those whose buffer is its own copy. They are too, until nothing can fail and the buffer moves. */
  waitingViews = [];
  #depth = 0;
  /** Grows whenever code of the program may run, which must not run again. */
  calls = 0;
  copy(x) {
    if (typeof x !== "object" || x === null) {
      if (typeof x === "function" || typeof x === "symbol") throw refusal();
      // Every NaN arrives with the same bits.
      return x === x ? x : NaN;
    }
    const known = this.copies.get(x);
    if (known) return known;
    if (this.#depth++ > MAX_DEPTH) throw new RangeError("Maximum call stack size exceeded.");
    const copy = this.#object(x);
    return (this.#depth--, copy);
  }
  #keep(x, copy) {
    return (this.copies.set(x, copy), copy);
  }
  #object(x) {
    if (uncloneable?.has(x) || $isOfSQLite?.(x) || $prelude.partsOfProxy(x)) throw refusal();
    const special = this.special(x);
    if (special) return this.#keep(x, special);
    if ($prelude.isNative(x)) {
      if (!this.calls || !isContainerOfEngine(x)) return this.#keep(x, this.#native(x));
      if ($prelude.isHostRecord(x)) return this.#properties(x, this.#keep(x, {}));
    }
    if (Array.isArray(x)) return this.#array(x, this.#keep(x, Array(x.length)));
    const isBare = $prelude.isBare(x);
    if (!isBare && types.isMap(x)) {
      const copy = this.#keep(x, new Map());
      Map.prototype.forEach.call(x, (value, key) => copy.set(this.copy(key), this.copy(value)));
      return this.#properties(x, copy);
    }
    if (!isBare && types.isSet(x)) {
      const copy = this.#keep(x, new Set());
      Set.prototype.forEach.call(x, value => copy.add(this.copy(value)));
      return this.#properties(x, copy);
    }
    const leaf = !isBare && this.#leaf(x);
    if (leaf) return this.#keep(x, leaf);
    const looksOrdinary = !(Symbol.toStringTag in x) && Object.prototype.toString.call(x) === "[object Object]";
    if (looksOrdinary && !types.isProxy(x) && (isBare || !hasLostPrototype(x)))
      return this.#properties(x, this.#keep(x, {}));
    if (isOpaque(x) || isOfNativeClass(x) || require("./interfaces").isOfInterface(x)) throw refusal();
    return this.calls && isBare ? this.#properties(x, this.#keep(x, {})) : this.#keep(x, this.unknown(x));
  }
  /** parcels.js overrides these two. */
  special(x) {
    const place = $hasThreads && $prelude.placeOfShared(x);
    if (place)
      return $optional("./threads").sharedBuffers().bufferIn(place.window, place.offset, $prelude.sizeOfBuffer(x));
  }
  unknown(x) {
    if (!this.calls) throw UNKNOWN;
    return $prelude.engine("call", $prelude.engine("original", "structuredClone"), undefined, x);
  }
  copyProperties(x, copy) {
    return this.#properties(x, this.#keep(x, copy));
  }
  #member(x, key, copy) {
    let value = $prelude.dataValue(x, key);
    if (value === undefined) {
      const found = Object.getOwnPropertyDescriptor(x, key);
      if (!found) return;
      value = Object.hasOwn(found, "value") ? found.value : (this.calls++, x[key]);
    }
    if (key in copy) define(copy, key, this.copy(value), true);
    else copy[key] = this.copy(value);
  }
  #array(x, copy) {
    const { length } = copy;
    let [isPlain, seenIn, nextLook] = [false, this.calls, 0];
    let [indices, at, listedIn] = [[], 0];
    for (let n = 0, holes = 0; n < length; n++) {
      // To look again is in vain if more code runs soon.
      if (seenIn !== this.calls) [isPlain, seenIn, nextLook] = [false, this.calls, n + (length >>> 5)];
      if (n === nextLook) isPlain = hasOnlyElements(x);
      if (!Object.hasOwn(x, n)) {
        if (listedIn !== seenIn) {
          if (holes++ < 32 * indices.length) continue;
          [indices, at, holes, listedIn] = [Object.getOwnPropertyNames(x).filter(isIndex), 0, 0, seenIn];
        }
        while (at < indices.length && indices[at] < n) at++;
        n = (at < indices.length ? indices[at] : length) - 1;
      } else if (!isPlain) this.#member(x, `${n}`, copy);
      else if (n in copy) define(copy, n, this.copy(x[n]), true);
      else copy[n] = this.copy(x[n]);
    }
    if (isPlain && seenIn === this.calls) return copy;
    for (const key of Object.keys(x)) if (!isIndex(key)) this.#member(x, key, copy);
    return copy;
  }
  #properties(x, copy) {
    for (const key of Object.keys(x)) this.#member(x, key, copy);
    return copy;
  }
  #leaf(x) {
    if (types.isDate(x)) return new Date(Date.prototype.getTime.call(x));
    if (types.isRegExp(x)) return new RegExp(x);
    if (types.isNativeError(x)) return ((this.calls += +!isInertError(x)), copyOfError(x));
    if (types.isArrayBuffer(x)) {
      if (!(x instanceof ArrayBuffer)) return this.unknown(x);
      if (read(ArrayBuffer, "detached", x)) throw refusal();
      return new Uint8Array(new Uint8Array(x)).buffer;
    }
    if (ArrayBuffer.isView(x)) {
      if (!types.isTypedArray(x) && !(x instanceof DataView)) return this.unknown(x);
      const [viewOf, buffer] = partsOfView(x);
      const copy = this.copy(buffer);
      return copy === buffer ? (this.waitingViews.push([x, viewOf, buffer]), x) : viewOf(copy);
    }
    if (types.isBoxedPrimitive(x)) return Object(this.copy(primitiveIn(x)));
  }
  #native(x) {
    if ($prelude.isHost(x)) return this.unknown(x);
    if ($hasPortBrand?.(x))
      throw refusal("Object that needs transfer was found in message but not listed in transferList");
    const copy = $hasBlobBrand?.(x) ? require("./blobs").cloneOfBlob(x) : require("./signals").cloneOfException(x);
    if (copy) return copy;
    if (x instanceof URL || x instanceof URLSearchParams || $prelude.kindToPrint(x) === "Timer" || wasOfRefusedClass(x))
      throw refusal();
    return this.unknown(x);
  }
}

/** Undefined if the engine has to read it, or to refuse it. It has buffers and static ports, each once. */
function transferList(given = []) {
  if (!Array.isArray(given) && !types.isSet(given)) return;
  // The engine may have marked a buffer, or be using it.
  const isOurs = x => !$prelude.engineLeads() && ($hasPortBrand?.(x) || (types.isArrayBuffer(x) && !x.detached));
  const list = [];
  for (const x of given)
    if (isOurs(x)) list.push(x);
    else return;
  if (list.length < 2 || new Set(list).size === list.length) return list;
}
/**
 * The copy is in an array. Each port of the list becomes the next of the successors, unless the check then throws.
 * If a getter has left the list to the engine, the copy has the listed objects themselves, and is followed by the list.
 */
function clone(x, list, successors, check) {
  const copier = new Copier();
  if (successors) list.filter($hasPortBrand).forEach((port, n) => copier.copies.set(port, successors[n]));
  const large = list?.filter(item => types.isArrayBuffer(item) && read(ArrayBuffer, "byteLength", item) >= MIN_MOVED);
  large?.forEach(buffer => copier.copies.set(buffer, buffer));
  try {
    const copy = copier.copy(x);
    if (!list?.length) return [copy];
    // A getter has started it, and may have marked what is listed.
    if ($prelude.engineLeads()) {
      const restorer = new Copier();
      restorer.calls = 1;
      for (const item of list) restorer.copies.set(copier.copies.get(item), item);
      return [restorer.copy(copy), list];
    }
    check?.();
    const buffers = list.filter(types.isArrayBuffer);
    if (buffers.some(buffer => buffer.detached))
      throw refusal("ArrayBuffer in transfer list was detached during serialization");
    const mover = new Copier();
    mover.calls = copier.calls;
    for (const buffer of buffers)
      if (copier.copies.get(buffer) === buffer) mover.copies.set(buffer, transferBuffer.call(buffer));
      else transferBuffer.call(buffer, 0);
    if (!large.length) return [copy];
    for (const [view, viewOf, buffer] of copier.waitingViews) mover.copies.set(view, viewOf(mover.copies.get(buffer)));
    successors?.forEach(port => mover.copies.set(port, port));
    return [mover.copy(copy)];
  } catch (error) {
    if (error !== UNKNOWN) throw error;
  }
}
/** The copy is in an array. Undefined if to make one might run code, or fail. */
const plainClone = x => (x == null ? [x] : uncloneable ? undefined : $prelude.plainClone(x));
function cloneWithOptions(x, options, hasOptions) {
  // A program that has to do without its static workers has the engine's markAsUncloneable, so only the engine knows the marks.
  if (!$hasThreads && $prelude.engineLeads() && $optional("./threads")) return;
  // Without options, the prelude has tried that.
  if (options == null) return (hasOptions && plainClone(x)) || clone(x);
  if (!$isObject(options)) return;
  const { transfer } = options;
  if ($isObject(transfer) && !Array.isArray(transfer) && typeof transfer[Symbol.iterator] === "function")
    return [structuredClone(x, { transfer: $itemsForCaller(transfer) })];
  if ($hasThreads && $hasPortBrand && Array.isArray(transfer) && transfer.some($hasPortBrand))
    return [
      $optional("./threads")
        .parcels()
        .cloneThroughPipe(x, [...transfer]),
    ];
  const list = transferList(transfer);
  if (!list?.every(types.isArrayBuffer)) return;
  const result = (!list.length && plainClone(x)) || clone(x, list);
  return result?.length > 1 ? [structuredClone(result[0], { transfer: list })] : result;
}

// prettier-ignore
module.exports = { clone, plainClone, cloneWithOptions, transferList, refusal, Copier, ERRORS, VIEWS, define, read, primitiveIn, markAsUncloneable, hasMarks };
