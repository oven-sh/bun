// The native halves of Hash and Hmac, as in JSHash.cpp and JSHmac.cpp. The state of a digest is a Buffer.

const {
  bytesOf,
  chunkOf,
  encoded,
  engineBinding,
  fail,
  inputOf,
  isDetached,
  writableBytesOf,
} = require("./cryptocommon");

const PIECE = 2 ** 24;
/** The prelude has the first kinds of StaticCrypto.cpp too. */
const SIZES = [16, 20, 28, 32, 48, 64];
const KINDS = { __proto__: null, md5: 0, sha1: 1, sha224: 2, sha256: 3, sha384: 4, sha512: 5 };

let lastName, lastKind;
function kindOf(name) {
  if (typeof name !== "string") return;
  if (name !== lastName) [lastName, lastKind] = [name, KINDS[name] ?? $sys.digestNamed(name)];
  return lastKind;
}
const sizeOf = kind => (kind < SIZES.length ? SIZES[kind] : $sys.digestSize(kind));
const newState = kind => (kind < SIZES.length ? $prelude.startDigest(SIZES[kind]) : $sys.digestStart(kind));
/** This is not for an HMAC. */
const finish = (state, kind) =>
  kind < SIZES.length ? $prelude.endDigest(state, SIZES[kind]) : $sys.digestEnd(kind, state);

/** Returns whether it has taken the data. */
function addTo(state, kind, data, encoding) {
  const isAsGiven = typeof data !== "string" || encoding === undefined || encoding === "utf8" || encoding === "utf-8";
  if (isAsGiven && kind < SIZES.length && $prelude.addToDigest(state, SIZES[kind], data)) return true;
  // The bytes of the engine are copied.
  if ($prelude.isHostViewAbove(data, PIECE)) {
    const bytes = writableBytesOf(data);
    for (let at = 0; at < bytes.length; at += PIECE) addAccepted(state, kind, bytes.subarray(at, at + PIECE));
    return true;
  }
  const chunk = isAsGiven && typeof data === "string" ? data : chunkOf(data, encoding);
  if (chunk !== undefined) $sys.digestAdd(kind, state, chunk);
  return chunk !== undefined;
}

/** For data that Bun takes. It must never be left out. */
function addAccepted(state, kind, data, encoding) {
  if (!addTo(state, kind, data, encoding) && !isDetached(data))
    throw new TypeError("The data of a digest cannot be read");
}
function addOrRefuse(state, kind, data, encoding) {
  if (addTo(state, kind, data, encoding) || (ArrayBuffer.isView(data) && isDetached(data))) return;
  if (typeof data !== "string" && !$isObject(data))
    throw $ERR_INVALID_ARG_TYPE("data", ["string", "Buffer", "TypedArray", "DataView"], data);
  new (engineBinding().Hash)("md5").update(undefined, data, encoding);
  // It is a view after all, though in disguise.
  addAccepted(state, kind, $prelude.engine("bytesInMemory", data));
}
const refuseFinished = () => fail(Error, "ERR_CRYPTO_HASH_FINALIZED", "Digest already called");

/** It is as after the end of its stream. */
function endedInEngine() {
  const real = new (engineBinding().Hash)("md5");
  real.digest(null, false);
  return real;
}

/** The first argument of a constructor that "resume" calls. */
const RESUMED = Symbol();

class Hash {
  #kind;
  #state;
  /** The end of a stream sets this, but "digest" may still be called once. */
  #digest;
  #isFinished = false;
  constructor(algorithm, options) {
    if (algorithm === RESUMED) {
      [this.#kind, this.#state, this.#digest] = options;
      this.#isFinished = !!this.#digest;
      return;
    }
    const given = $prelude.movedHandle(algorithm);
    const original = $isObject(given) && #kind in given ? given : undefined;
    if (original?.#digest) refuseFinished();
    const kind = original ? original.#kind : kindOf(algorithm);
    if (kind === undefined) return new (engineBinding().Hash)(algorithm, options);
    const outputLength = $isObject(options) ? options.outputLength : undefined;
    // Each of these has only one length, so that throws.
    if (outputLength !== undefined && outputLength !== $sys.digestSize(kind))
      return new (engineBinding().Hash)(outputLength === 16 ? "sha1" : "md5", { outputLength });
    this.#kind = kind;
    this.#state = original ? $sys.bytesCopy(original.#state) : newState(kind);
  }
  update(wrapper, data, encoding, isStrict) {
    if (this.#isFinished) return isStrict === false ? undefined : refuseFinished();
    if (this.#digest) return endedInEngine().update(wrapper, data, encoding);
    addOrRefuse(this.#state, this.#kind, data, encoding);
    return wrapper;
  }
  digest(given, finishes = true) {
    if (finishes && this.#isFinished) refuseFinished();
    const encoding = given && `${given}`;
    this.#digest ??= finish(this.#state, this.#kind);
    this.#isFinished ||= finishes;
    const result = encoded(this.#digest, encoding);
    return typeof result === "string" ? result : Buffer.from(result);
  }
}

/** The bytes of a secret key in any of its forms, or undefined. */
function secretOf(key, options) {
  const encoding = $isObject(options) ? (options.encoding ?? undefined) : undefined;
  if (encoding !== undefined && typeof encoding !== "string") return;
  return inputOf(key, encoding) ?? $optional("./keys")?.secretIn(key);
}

const anyRealHmac = () => new (engineBinding().Hmac)("md5", "");

class Hmac {
  #kind;
  #state;
  constructor(algorithm, key, options) {
    if (algorithm === RESUMED) return void ([this.#kind, this.#state] = key);
    const kind = kindOf(algorithm);
    const secret = kind !== undefined && secretOf(key, options);
    if (!secret) return new (engineBinding().Hmac)(algorithm, key, options);
    this.#kind = kind;
    this.#state = $sys.digestStartWithKey(kind, secret);
  }
  update(wrapper, data, encoding, isStrict) {
    if (!$isObject(this) || !(#kind in this)) return anyRealHmac().update.call(this, wrapper, data, encoding);
    if (!this.#state) return isStrict === false ? undefined : refuseFinished();
    addOrRefuse(this.#state, this.#kind, data, encoding);
    return wrapper;
  }
  digest(given) {
    if (!$isObject(this) || !(#kind in this)) return anyRealHmac().digest.call(this, given);
    const encoding = given && this.#state ? `${given}` : given;
    if (!this.#state) return encoded(Buffer.alloc(0), encoding);
    const bytes = $sys.digestEnd(this.#kind, this.#state);
    this.#state = undefined;
    return encoded(bytes, encoding);
  }
}

for (const { name, prototype } of [Hash, Hmac]) {
  delete prototype.constructor;
  Object.defineProperty(prototype, Symbol.toStringTag, { value: name, configurable: true });
}

/** A handle for the state of one from open/hashes.js. An HMAC has an outer state. That of a finished hash starts with its digest. */
function resume(size, state, outer, isFinished) {
  const kind = SIZES.indexOf(size);
  const { length } = $sys.digestStart(kind);
  const full = Buffer.alloc(outer ? 2 * length : length);
  full.set(state.subarray(0, length));
  if (!outer) return new Hash(RESUMED, [kind, full, isFinished ? full.subarray(0, size) : undefined]);
  full.set(outer.subarray(0, length), length);
  return new Hmac(RESUMED, [kind, isFinished ? undefined : full]);
}

function oneShotDigest(algorithm, input, encoding, outputLength, hasOptions) {
  const kind = outputLength === undefined && !hasOptions ? kindOf(algorithm) : undefined;
  const data = typeof input === "string" ? input : bytesOf(input);
  if (kind === undefined || data === undefined)
    return engineBinding().oneShotDigest(algorithm, input, encoding, outputLength, hasOptions);
  const state = newState(kind);
  addTo(state, kind, data);
  return encoded(finish(state, kind), encoding);
}

module.exports = { Hash, Hmac, addAccepted, addTo, finish, kindOf, newState, oneShotDigest, resume, secretOf, sizeOf };
