// What the parts of node:crypto, crypto.subtle and Bun's hashers have in common.
// The bytes and the state of a CryptoKey, and the state of a digest, must not get to a built-in that the program may have replaced.
// The iterator of arrays is one, so they are in no array that is spread or taken apart. See test/crypto/watched.js.

/** Work on more bytes than this is worth a thread. */
const LARGE = 80 << 10;
/** A static Buffer has room for this many bytes with a tag or padding. */
const MAX_INPUT = 2 ** 29 - 64;
const isHugeText = (x, encoding) =>
  typeof x === "string" && 3 * x.length > MAX_INPUT && Buffer.byteLength(x, encoding) > MAX_INPUT;

// These two ignore what an object or its class says of itself.
/** Takes "detached" or "resizable". A static buffer that has bytes is neither. */
const bufferIs = (buffer, key) => !$prelude.sizeOfBuffer(buffer) && Reflect.get(ArrayBuffer.prototype, key, buffer);
const ofView = (view, key) =>
  Reflect.get(
    (require("node:util/types").isDataView(view) ? DataView : Uint8Array).prototype,
    key,
    $prelude.wordsOf(view) ?? view,
  );

function isDetached(x) {
  const { isArrayBuffer, isDataView, isTypedArray } = require("node:util/types");
  const buffer = isTypedArray(x) || isDataView(x) ? ofView(x, "buffer") : x;
  return isArrayBuffer(buffer) && bufferIs(buffer, "detached");
}

/** The very bytes of a view or a buffer, even if they are the engine's. */
function writableBytesOf(x) {
  const { isAnyArrayBuffer, isArrayBuffer } = require("node:util/types");
  if (isAnyArrayBuffer(x)) return new Uint8Array(isArrayBuffer(x) && bufferIs(x, "detached") ? 0 : x);
  return new Uint8Array(ofView(x, "buffer"), ofView(x, "byteOffset"), ofView(x, "byteLength"));
}
/** A typed array that "$sys" can read, for a view or a buffer. Only the engine knows which functions take a detached one. */
function bytesOf(x) {
  const own = $prelude.ownBytesOf(x);
  if (own) return own;
  if ($prelude.isTypedArray(x)) return $prelude.sizeOfView(x) || !isDetached(x) ? x : undefined;
  if (!$isObject(x) || (!$prelude.isHostViewAbove(x, 0) && isDetached(x))) return;
  const { isAnyArrayBuffer, isDataView } = require("node:util/types");
  const bytes = $typedArrayOf(isAnyArrayBuffer(x) || (!$prelude.isHost(x) && isDataView(x)) ? writableBytesOf(x) : x);
  if ($prelude.isTypedArray(bytes)) return bytes;
}
const isEncoding = x => typeof x === "string" && Buffer.isEncoding(x);
/** The same, or for a string in an encoding that is known or left out. */
function inputOf(x, encoding) {
  if (typeof x !== "string") return bytesOf(x);
  if ((encoding === undefined || isEncoding(encoding)) && !isHugeText(x, encoding)) return Buffer.from(x, encoding);
}
/** The same without buffers. */
const viewOrText = (x, encoding) => (typeof x === "string" || ArrayBuffer.isView(x) ? inputOf(x, encoding) : undefined);
/** As "inputOf", for a key. */
const keyInputOf = (x, encoding) =>
  typeof x === "string" && isEncoding(encoding) && !isHugeText(x, encoding)
    ? $prelude.decodeKey(x, encoding)
    : inputOf(x, encoding);
/** For the bytes of a key once they have been used. Those that the program has passed stay as they are. */
function wipeIfDecoded(bytes, given) {
  if (typeof given === "string") $sys.secretWipe(bytes);
}
/** What "update" takes. It ignores an unknown encoding. */
function chunkOf(x, encoding) {
  if (typeof x !== "string") return ArrayBuffer.isView(x) ? bytesOf(x) : undefined;
  if (!isEncoding(encoding)) return Buffer.from(x);
  if (x.length % 2 === 0 || encoding.toLowerCase() !== "hex") return Buffer.from(x, encoding);
}
/** Bun knows one name of an encoding more than Buffer. */
const usualName = name => (name?.length === 8 && name.toLowerCase?.() === "utf16-le" ? "utf16le" : name);
const isOutputEncoding = x => !x || x === "buffer" || isEncoding(x);
const encoded = (bytes, encoding) => $prelude.inEncoding(bytes, encoding);
const isBetween = (x, least, most) => Number.isInteger(x) && x >= least && x <= most;
/** It has no getters of its own, which would notice that the engine reads it again. */
function isRecord(x) {
  if ($prelude.hasOnlyData(x)) return true;
  if (typeof x !== "object" || x === null || Array.isArray(x) || require("node:util/types").isProxy(x)) return false;
  return Object.getOwnPropertyNames(x).every(key => !Object.getOwnPropertyDescriptor(x, key).get);
}
const MAX_INT32 = 2 ** 31 - 1;

const isFailure = result => Array.isArray(result) && typeof result[0] === "string";
/** Takes what "cryptoFailure" returns in C++. */
function errorOf([message, opensslErrorStack, library, name, reason, code]) {
  const error = new Error(message);
  for (const [key, value] of Object.entries({ opensslErrorStack, library, function: name, reason, code }))
    if (value.length) error[key] = value;
  return error;
}
function checked(result) {
  if (isFailure(result)) throw errorOf(result);
  return result;
}
function fail(C, code, message) {
  throw require("./errors").codedError(C, code, message);
}

/** As "inThread", but the program may change its bytes meanwhile, and it needs no free descriptor. */
function inBackground(callback, native, ...args) {
  startJob(callback, native, withCopies(args));
}
function withCopies(args) {
  for (let n = 0; n < args.length; n++) if ($isObject(args[n])) args[n] = $sys.bytesCopy(args[n]);
  return args;
}
function startJob(callback, native, args) {
  const finish = result =>
    callback(typeof result === "number" ? $sys.callNumbered(native, ...$prelude.elementsOf(args)) : result);
  require("./loop").inThread($unlessDisposed(finish), native, ...$prelude.elementsOf(args));
}

/** As "inputOf", for a native that takes a Password. That encodes a string itself, but cannot throw if a long copy has no room. */
function passwordOf(x) {
  if (typeof x !== "string") return bytesOf(x);
  return x.length <= 2 ** 18 || (x.length <= MAX_INPUT && Buffer.byteLength(x) === x.length) ? x : inputOf(x);
}
/** As "inBackground", and wipes the copies, which the list gets. Without a result, "retry" is called instead, while they last. */
function startWithPasswords(callback, native, args, retry) {
  for (let n = 0; n < args.length; n++) {
    const size = typeof args[n] === "string" ? args[n].length : $prelude.sizeOfView(args[n]);
    // Jobs may pile up, and a cell of less than 1 MB does not ask for room.
    if (size >= 2 ** 17) $prelude.needRoom(2 ** 21);
    // A getter among the options may have detached it.
    if ($isObject(args[n])) args[n] = size ? $prelude.copyOfKey(args[n]) : "";
  }
  function finish(result) {
    try {
      if (!result && retry) return retry();
    } finally {
      for (let n = 0; n < args.length; n++) if ($isObject(args[n])) $sys.secretWipe(args[n]);
    }
    callback(result);
  }
  startJob(finish, native, args);
}

let binding;
/** The native classes behind the engine's node:crypto. */
const engineBinding = () => (binding ??= $engineNative("node_crypto_binding.cpp:createNodeCryptoBinding"));

const DONE = Symbol();
/** A function of a module or an object. The engine gets the call if "run" returns undefined, so DONE stands for that result. */
function nativeFunction(holder, run, length = run.length) {
  const { name } = run;
  const { [name]: f } = {
    [name](...args) {
      const result = run(...args);
      if (result === undefined) return $leaveToEngine(`${holder}.${name}`, ...args);
      if (result !== DONE) return result;
    },
  };
  return Object.defineProperty(f, "length", { value: length });
}
const cryptoFunction = (run, length) => nativeFunction("node:crypto", run, length);

/**
 * The like for the members of a class, which only run on what passes the test.
 * "holder" returns an object of the engine that has or inherits the real ones.
 */
function nativeClass(C, isOurs, holder, areMethodsEnumerable) {
  const { prototype } = C;
  const readInEngine = (key, o) => $prelude.engine("reflect", "get", holder(), key, o);
  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key === "constructor") continue;
    const { value, get } = { __proto__: null, ...Object.getOwnPropertyDescriptor(prototype, key) };
    const { [key]: member } = {
      [key](...args) {
        const result = isOurs(this) ? (get ?? value).apply(this, args) : undefined;
        if (result !== undefined) return result === DONE ? undefined : result;
        return get ? readInEngine(key, this) : $prelude.engine("call", readInEngine(key, this), this, ...args);
      },
    };
    if (value?.length) Object.defineProperty(member, "length", { value: value.length });
    const changes = get ? { get: member, enumerable: true } : { value: member, enumerable: areMethodsEnumerable };
    Object.defineProperty(prototype, key, changes);
  }
  return C;
}

// prettier-ignore
module.exports = { DONE, LARGE, MAX_INPUT, MAX_INT32, bufferIs, bytesOf, checked, chunkOf, cryptoFunction, encoded, engineBinding, errorOf, fail, inBackground, inputOf, isBetween, isDetached, isEncoding, isFailure, isHugeText, isOutputEncoding, isRecord, keyInputOf, nativeClass, nativeFunction, ofView, passwordOf, startJob, startWithPasswords, usualName, viewOrText, wipeIfDecoded, withCopies, writableBytesOf };
