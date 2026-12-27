// What the classes of the web have in common.

/** A member returns this to leave the call to the engine, which then gets the object. */
const IN_ENGINE = Symbol();
/** The first argument of a constructor that the library calls, with the state as the second. */
const OURS = Symbol();
const nothing = () => {};

const enginePrototype = name => $prelude.original(name).prototype;
const readInEngine = (name, key, o) => $prelude.engine("reflect", "get", enginePrototype(name), key, o);
const callInEngine = (name, key, o, args) => $prelude.engine("call", readInEngine(name, key, o), o, ...args);
/** "$inEngine" would give the library's class. */
const newInEngine = (name, ...args) =>
  $prelude.engine("construct", $prelude.original(name), $prelude.original(name), ...args);
/** See src/runtime/webcore/static_tier.rs. */
const amended = (real, ...values) => ($prelude.engine("amend", real, ...values), real);
/** For a constructor that does not take its arguments. */
function constructInEngine(C, target, args, name = C.name) {
  const real = $prelude.original(name);
  return $prelude.engine("construct", target === C ? real : target, real, ...args);
}

/** The constructor that the program sees. Unlike a class, it can leave the error for a call without "new" to the engine. */
function constructorFor(C) {
  function F() {
    if (!new.target) return $prelude.original(C.name)();
    return new.target === F ? new C() : Object.setPrototypeOf(new C(), Object.getPrototypeOf(this));
  }
  Object.defineProperties(F, { name: { value: C.name }, prototype: { value: C.prototype, writable: false } });
  return (C.prototype.constructor = Object.setPrototypeOf(F, Object.getPrototypeOf(C)));
}
const nameInEngine = C => (/^(ArrayBufferSink|FetchSession|Image|Terminal)$/.test(C.name) ? `Bun.${C.name}` : C.name);
const [interfaceTests, testedPrototypes] = [[], []];
const addInterfaceTest = isOurs => interfaceTests.push(isOurs);
const isOfInterface = x => interfaceTests.some(test => test(x));
/** Gives a class the looks of an interface. Its members only run on what passes the test, which also gets whether it is for a method. The engine has the listed methods. */
function asInterface(C, isOurs, ...others) {
  const { prototype } = C;
  const name = nameInEngine(C);
  (interfaceTests.push(isOurs), testedPrototypes.push(prototype));
  for (const key of others) prototype[key] = () => IN_ENGINE;
  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key === "constructor") continue;
    const d = { __proto__: null, ...Object.getOwnPropertyDescriptor(prototype, key) };
    const { value, get } = d;
    if (get)
      d.get = function () {
        const result = isOurs(this) ? get.call(this) : IN_ENGINE;
        return result === IN_ENGINE ? readInEngine(name, key, this) : result;
      };
    else {
      const { length } = value;
      d.value = {
        [key](...args) {
          const result = isOurs(this, true) && args.length >= length ? value.apply(this, args) : IN_ENGINE;
          return result === IN_ENGINE ? callInEngine(name, key, this, args) : result;
        },
      }[key];
      if (length) Object.defineProperty(d.value, "length", { value: length });
    }
    Object.defineProperty(prototype, key, d);
  }
  return asBareInterface(C);
}
/** The same for a class whose members test their receiver and call the engine themselves, which is faster. */
function asBareInterface(C) {
  const { prototype } = C;
  const name = nameInEngine(C);
  for (const key of Object.getOwnPropertyNames(prototype))
    if (key !== "constructor") Object.defineProperty(prototype, key, LISTED);
  tag(prototype, C.name);
  ($noteInterface(prototype), $prelude.mirrorInterface(prototype, name));
  if (name !== C.name) return $standsFor(C, name);
  ($prelude.arrivesAs($prelude.original(name), C), $prelude.arrivesAs(enginePrototype(name), prototype));
  return hide(C, Symbol.hasInstance, function (o) {
    return this === C && $prelude.isHost(o) && $isEngineInstance(o, name) ? true : hasInstance.call(this, o);
  });
}
const LISTED = { __proto__: null, enumerable: true };
const listStatics = (C, ...keys) => keys.forEach(key => Object.defineProperty(C, key, LISTED));
/** As WebStreamsInspectCustom.cpp. The function gives undefined for an object of another class. */
function inspectsAs(C, dataOf, whenTooDeep) {
  const [{ name }, key] = [C, Symbol.for("nodejs.util.inspect.custom")];
  const methods = {
    [key](depth, options) {
      const data = dataOf(this);
      if (!data)
        return $prelude.isHost(this) || ($isObject(this) && $prelude.crossed(this))
          ? callInEngine(name, key, this, [depth, options])
          : this;
      if (+depth < 0) return whenTooDeep ?? this;
      const inner = $isObject(options) && options.depth != null ? options.depth - 1 : null;
      return `${name} ${require("internal/util/inspect").inspect(data, { ...options, depth: inner })}`;
    },
  };
  hide(C.prototype, key, Object.defineProperty(methods[key], "name", { value: "anonymous" }));
}
const hasInstance = Function.prototype[Symbol.hasInstance];
const NO_KEYS = [];
/** What is added to an object, or to a subclass, stays there. The engine's object gets accessors, since a value may lead back to it. */
class OwnProperties {
  /** Those of the object when it last crossed, until both objects are watched. */
  #keys = NO_KEYS;
  constructor(real, o, prepare) {
    [this.real, this.o, this.prepare] = [real, o, prepare];
    for (const key of keysOfSubclasses(o)) if (key !== "constructor") this.#show(key, false);
  }
  #show(key, enumerable) {
    const { real, o } = this;
    // They must not lead a context of node:vm to the main realm.
    const get = Object.setPrototypeOf(() => o[key], null);
    const set = Object.setPrototypeOf(x => void Reflect.set(o, key, x), null);
    $prelude.engine("showProperty", real, key, get, set, enumerable);
  }
  #forget(key) {
    $prelude.engine("showProperty", this.real, key);
  }
  update() {
    if (!this.#keys) return;
    const { real, o } = this;
    const [before, keys] = [this.#keys, (this.#keys = Reflect.ownKeys(o))];
    for (let n = 0; n < before.length; n++) if (!Object.hasOwn(o, before[n])) this.#forget(before[n]);
    for (let n = 0; n < keys.length; n++)
      if (keys[n] !== before[n]) this.#show(keys[n], Object.getOwnPropertyDescriptor(o, keys[n]).enumerable);
    // Unlike native code, a script may keep the object and add to it.
    if (!$prelude.engineRunsScripts()) return;
    this.#keys = undefined;
    $prelude.watchProperties(o, real);
  }
  /** Before the object crosses again. */
  whenSent() {
    (this.update(), this.prepare?.());
  }
  /** Before static code changes a property. */
  follow(key, d) {
    if (!d) return this.#forget(key);
    const wasEnumerable = Object.getOwnPropertyDescriptor(this.o, key)?.enumerable;
    const enumerable = Object.hasOwn(d, "enumerable") ? d.enumerable : !!wasEnumerable;
    if (enumerable !== wasEnumerable) this.#show(key, enumerable);
  }
  /** After a script has. */
  adopt() {
    const { real, o } = this;
    const changes = $prelude.engine("changedProperties", real);
    for (let n = 0, { length } = changes; n < length; n += 2) {
      const key = changes[n];
      const found = Object.getOwnPropertyDescriptor(real, key);
      if (!found) {
        (Reflect.deleteProperty(o, key), this.#forget(key));
        continue;
      }
      const { enumerable } = found;
      const d = changes[n + 1] ? { __proto__: null, enumerable } : { __proto__: null, ...found };
      const isNew = !Object.hasOwn(o, key);
      if (Reflect.defineProperty(o, key, d) && !isNew) this.#show(key, enumerable);
    }
  }
}
/** The function runs before the object crosses again. */
function withOwnProperties(real, o, prepare) {
  const properties = new OwnProperties(real, o, prepare);
  return (properties.update(), $prelude.shareProperties(o, properties), real);
}
function keysOfSubclasses(o) {
  const keys = [];
  while ((o = Object.getPrototypeOf(o)))
    if ($interfaces?.has(o)) return keys;
    else if (o !== Object.prototype) keys.push(...Reflect.ownKeys(o));
  return [];
}
const tag = (o, value) => Object.defineProperty(o, Symbol.toStringTag, { value, configurable: true });
const hide = (o, key, value) =>
  Object.defineProperty(o, key, { __proto__: null, value, writable: true, configurable: true });

const prototypes = { __proto__: null };
function codedError(C, code, message) {
  const key = C.name + code;
  if (!prototypes[key])
    hide((prototypes[key] = { __proto__: C.prototype, name: C.name, code }), "toString", function toString() {
      return `${this.name} [${this.code}]: ${this.message}`;
    });
  return Object.setPrototypeOf(new C(message), prototypes[key]);
}
const codedTypeError = (code, message) => codedError(TypeError, code, message);
const invalidState = what => codedTypeError("ERR_INVALID_STATE", `Invalid state: ${what}`);
const isDictionary = x => x == null || $isObject(x);

/** Converts to "[EnforceRange] unsigned long long". */
function enforcedSize(x) {
  const n = Math.trunc(+x);
  if (n >= 0 && n <= Number.MAX_SAFE_INTEGER) return n;
  throw new TypeError(`Value ${n} is outside the range [0, ${Number.MAX_SAFE_INTEGER}]`);
}

/** The static bytes of a view or a buffer, only to be read, and none of a detached one. Otherwise undefined. */
function bytesIn(x) {
  if (typeof x !== "object" || x === null) return;
  if ($sys.areUsualBytes(x) && x.length) return x;
  if (!$prelude.isHost(x)) return $prelude.isSharedBuffer(x) ? copyOf(new Uint8Array(x)) : $steadyBytes(x);
  if (ArrayBuffer.isView(x)) return x.buffer.byteLength ? $steadyBytes(x) : new Uint8Array(0);
  return x instanceof ArrayBuffer && !x.byteLength ? new Uint8Array(0) : $readableBytes(x);
}
/** The same, or else the engine's own if only that has room for them. No native can read those. */
const anyBytesIn = x => bytesIn(x) ?? $hugeBytes(x);
const PIECE = 2 ** 24;
/** Static copies of one piece of such bytes after another, or the pieces of a text that has as many. */
function* piecesOf(data) {
  for (let at = 0, end; at < data.length; at = end) {
    // A sink would keep a small rest for later.
    end = data.length - at < 2 * PIECE ? data.length : at + PIECE;
    if (typeof data !== "string") yield copyOf(data.subarray(at, end));
    else yield data.slice(at, data.codePointAt(end - 1) > 0xffff ? ++end : end);
  }
}
const { utf8Slice, utf8Write } = Buffer.prototype;
const decodeText = (bytes, from = 0, to = bytes.length) => utf8Slice.call(bytes, from, to);
function encodeText(text) {
  const short = text.length < 256 && $sys.joinBytes([text]);
  if (short) return short;
  if ($isHugeText(text)) return joinAnything([...piecesOf(text)]);
  const bytes = roomFor(Buffer.byteLength(text));
  const count = utf8Write.call(bytes, text);
  return count < bytes.length ? bytes.fill(0, count) : bytes;
}
function copyOf(bytes) {
  const quick = $sys.copyOfBytes(bytes, 0, bytes.length);
  if (quick) return quick;
  const copy = new Uint8Array(bytes.length);
  return (bytes.length && copy.set(bytes), copy);
}
const [MAX_STATIC, STEP] = [2 ** 29, 2 ** 22];
function putRange(out, at, bytes, from, to) {
  if (!$sys.putRange(out, at, bytes, from, to)) out.set(bytes.subarray(from, to), at);
}
/** The bytes are lost. Returns where they end. */
function moveBytes(bytes, count, out, start) {
  if (count && !$sys.moveRange(out, start, bytes, count))
    // One of them is the engine's.
    for (let at = 0; at < count; at += STEP) {
      putRange(out, start + at, bytes, at, Math.min(at + STEP, count));
      $sys.discardBytes(bytes, at, at + STEP);
    }
  return ($sys.freeBytes(bytes), start + count);
}
const roomFor = count => $sys.roomFor(count) ?? new Uint8Array(count);
/** Gathers texts and bytes, which it copies at once. */
class ByteBuffer {
  /** It grows up to a step. After that, new ones follow it. */
  #room;
  #used = 0;
  /** The earlier rooms with their counts. */
  #earlier;
  size = 0;
  /** Returns the count of bytes. */
  add(chunk) {
    const count = (this.size < MAX_STATIC && $sys.putChunk(this.#room, this.#used, chunk)) || this.#put(chunk);
    return ((this.#used += count), (this.size += count), count);
  }
  addRange(bytes, from, to) {
    if (!(this.#room && this.#used + to - from <= this.#room.length)) this.#makeRoom(to - from);
    putRange(this.#room, this.#used, bytes, from, to);
    ((this.#used += to - from), (this.size += to - from));
  }
  #put(chunk) {
    const count = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
    if (!count) return 0;
    if (this.size + count > 2 ** 32) throw new RangeError("Out of memory");
    if (!(this.#used + count <= this.#room?.length)) this.#makeRoom(count);
    const [room, used] = [this.#room, this.#used];
    if (typeof chunk === "string") return utf8Write.call(room, chunk, used);
    // Its "length" may not be the true one.
    return $sys.putChunk(room, used, chunk) ?? (room.fill(0, used, used + count).set(chunk, used), count);
  }
  #makeRoom(count) {
    const [old, used] = [this.#room, this.#used];
    if (!used || (!this.#earlier && used + count <= STEP)) {
      const room = roomFor(Math.max(used + count, Math.min(4 * used, STEP), 256));
      return void (moveBytes(old, used, room, 0), (this.#room = room));
    }
    // A large chunk would leave much of a step unused.
    const least = count < STEP / 16 ? STEP : 0;
    const room = roomFor(Math.max(count, least));
    (this.#earlier ??= []).push([old, used]);
    [this.#room, this.#used] = [room, 0];
  }
  /** Nothing else has the result or its buffer. */
  take() {
    const [room, used, earlier, size] = [this.#room, this.#used, this.#earlier, this.size];
    [this.size, this.#used, this.#earlier] = [0, 0, undefined];
    if (earlier || size === room?.length || size > 65536) this.#room = undefined;
    if (!earlier && size === room?.length) return room;
    if (!size) return new Uint8Array(0);
    const copy = !earlier && $sys.copyOfBytes(room, 0, size);
    if (copy) return (this.#room || $sys.freeBytes(room), copy);
    const out = roomFor(size);
    moveBytes(room, used, out, earlier?.reduce((at, [bytes, count]) => moveBytes(bytes, count, out, at), 0) ?? 0);
    return out;
  }
}

/** A view of an ArrayBuffer or of another view. Otherwise undefined. */
function viewOf(x) {
  if (!$prelude.isHost(x)) return $readableBytes(x);
  if (x instanceof Uint8Array) return x;
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  if (x instanceof ArrayBuffer) return new Uint8Array(x.byteLength && x);
}
/** A new Uint8Array, which is static unless it is huge. */
const joinBytes = chunks => $sys.joinBytes(chunks) ?? joinAnything(chunks);
/** For bytes that nothing else has, which are used up. Their pages are given back on the way, so that a large body is not in memory twice. */
function joinOwned(chunks) {
  const quick = $sys.joinSpent(chunks);
  if (quick) return quick;
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(size);
  chunks.reduce((at, chunk) => moveBytes(chunk, chunk.length, out, at), 0);
  return out;
}
const textOfOwned = chunks =>
  $sys.joinAscii(chunks, true) ?? joinAnyText(chunks.length > 8 ? [joinOwned(chunks.splice(0))] : chunks);
const [GROUP, MIN_IN_GROUP] = [32, 8192];
/** After a chunk was added. Each takes far more room than a few bytes, so a group of them is joined until it has enough. */
function joinShort(chunks) {
  const { length } = chunks;
  if (!length || length % GROUP) return;
  let size = 0;
  for (let n = length - GROUP; n < length; n++) if ((size += chunks[n].length) >= MIN_IN_GROUP) return;
  chunks.push(joinBytes(chunks.splice(-GROUP)));
}
/** After a chunk was added. Only large ones have pages to give back. */
function compactOwned(chunks) {
  joinShort(chunks);
  if (chunks.length < 128) return;
  const sizes = chunks.slice(-32).map(chunk => chunk.length);
  const total = sizes.reduce((sum, size) => sum + size);
  // A heap that is not nearly full has room for no more than that.
  if (total >= 2 ** 20 && total <= 2 ** 21 && sizes.every(size => size < 2 ** 20))
    chunks.push(joinBytes(chunks.splice(-32)));
}
const LONG = 1024;
/** In a large heap, a look for room takes long. */
let callsToNextLook = 0;
function lacksRoom(bytes) {
  if (bytes > $prelude.mostListBytes() || (!callsToNextLook && !$prelude.canGrowTo(2 * bytes))) return true;
  return ((callsToNextLook = (callsToNextLook - 1) & 15), false);
}
/** For a list that grows for as long as the program or its input likes. "size" is that of an entry in Bun, which ours don't exceed. */
const isListFull = (count, size) => count >= LONG && lacksRoom((count + 1) * size);
function checkGrowth(count, size) {
  if (isListFull(count, size)) throw new RangeError("Out of memory");
}
function checkSum(chunks) {
  if (chunks.reduce((size, chunk) => size + (ArrayBuffer.isView(chunk) ? chunk.byteLength : 0), 0) >= 2 ** 31)
    throw new RangeError("Out of memory");
}
function joinAnything(chunks) {
  if (chunks.some(x => typeof x === "string")) checkSum(chunks);
  const views = chunks.map(x => (typeof x === "string" ? Buffer.from(x) : anyBytesIn(x)));
  if (views.includes(undefined)) throw new TypeError("Expected an ArrayBuffer, ArrayBufferView, or string chunk");
  const out = new Uint8Array(views.reduce((size, view) => size + view.length, 0));
  views.reduce((at, view) => (view.length && out.set(view, at), at + view.length), 0);
  return out;
}
/** It may empty the list. */
const joinText = chunks => $sys.joinAscii(chunks, false) ?? joinAnyText(chunks);
/** The engine counts the bytes of a string and of its header in 32 bits. */
const MAX_WIDE = 2 ** 31 - 13;
function joinAnyText(chunks) {
  checkSum(chunks);
  let length = 0;
  for (const chunk of chunks) if (typeof chunk === "string") length += chunk.length;
  if (length > MAX_WIDE && (length >= 2 ** 31 || chunks.some(x => typeof x === "string" && /[^\0-\xff]/.test(x))))
    throw new RangeError("Out of memory");
  // Texts in a row are joined first, since a pair of surrogates may be split between them.
  let [pieces, text] = [[], ""];
  for (const chunk of chunks) {
    if (typeof chunk === "string") {
      text += chunk;
      continue;
    }
    const bytes = anyBytesIn(chunk);
    if (!bytes) throw new TypeError("Expected text, ArrayBuffer or ArrayBufferView");
    if (!bytes.length) continue;
    if (text) (pieces.push(text), (text = ""));
    pieces.push(bytes);
  }
  if (pieces.length) {
    if (text) pieces.push(text);
    if (length > 2 ** 26 && pieces.reduce((size, piece) => size + Buffer.byteLength(piece), 0) >= 2 ** 31)
      throw new RangeError("Out of memory");
    const bytes = pieces.length > 1 ? joinBytes(pieces) : pieces[0];
    chunks.length = pieces.length = 0;
    text = decodeText(bytes);
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// prettier-ignore
module.exports = { IN_ENGINE, OURS, nothing, newInEngine, amended, constructInEngine, constructorFor, readInEngine, callInEngine, withOwnProperties, asInterface, asBareInterface, addInterfaceTest, isOfInterface, listStatics, inspectsAs, tag, hide,
  testedPrototypes, codedError, codedTypeError, invalidState, isDictionary, enforcedSize, viewOf, bytesIn, anyBytesIn, piecesOf, decodeText, encodeText, copyOf, ByteBuffer, joinBytes, joinOwned, textOfOwned, joinShort, compactOwned, joinText, isListFull, checkGrowth };
