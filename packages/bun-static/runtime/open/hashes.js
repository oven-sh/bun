// Hashes for a program with system/crypto.js. The usual calls of "update" and "digest" do not load that file. Anything else does, and
// then the state of the hash moves to one of its handles.

const HASH_HANDLE = Symbol("kHandle");
function hashLibrary() {
  "use shared";
  "use rare";
  return SYSTEM_HOOKS.hashes ?? (SYSTEM_HOOKS.supply("node:crypto.hash"), SYSTEM_HOOKS.hashes);
}

/** Stands in a chain of prototypes for the one that the function loads. */
const latePrototype = load =>
  newProxy(
    {},
    {
      __proto__: null,
      get: (_, key, receiver) => Reflect.get(load(), key, receiver),
      set: (_, key, value, receiver) => Reflect.set(load(), key, value, receiver),
      has: (_, key) => key in load(),
      getPrototypeOf: load,
    },
  );

/** The library's handle for one of ours. Anything else stays. */
function movedHandle(handle) {
  "use shared";
  "use rare";
  if (!$is(handle, "object") || !$hasOwn(handle, "$$algorithm")) return handle;
  handle.$$moved ??= hashLibrary().resume(handle.$$algorithm, handle.$$context, handle.$$outer, handle.$$finished);
  handle.$$finished = true;
  return handle.$$moved;
}
function newHandlePrototype(name) {
  const call = (key, handle, args) => $call(hashLibrary().handles[name].prototype[key], movedHandle(handle), ...args);
  const members = {
    update(...args) {
      return call("update", this, args);
    },
    digest(...args) {
      return call("digest", this, args);
    },
  };
  return Object.defineProperty(members, Symbol.toStringTag, { value: name, configurable: true });
}
const [HASH_HANDLES, HMAC_HANDLES] = [newHandlePrototype("Hash"), newHandlePrototype("Hmac")];

/** Ours, as long as it takes more data. */
function runningHandle(hash) {
  const handle = $is(hash, "object") ? hash.$$handleOfHash : undefined;
  return handle?.$$finished === false ? handle : undefined;
}
/** Returns whether it has taken the data. */
function addToHash({ $$context: context, $$algorithm: size }, data, encoding) {
  if (typeof data !== "string") return addToDigest(context, size, data);
  if (encoding === undefined || isUTF8(encoding)) return ($c_bytes_hash_text(context, size | 0, data), true);
  const isUsual = codeOfEncoding(encoding) >= 0 && (encoding !== "hex" || !(data.length & 1));
  return isUsual && addToDigest(context, size, bytesOf(data, encoding));
}
function endHash(handle) {
  const context = handle.$$context;
  const size = handle.$$algorithm | 0;
  const inner = digestOf(context, size);
  handle.$$finished = true;
  if (handle.$$outer) return digestOf(handle.$$outer, size, inner);
  // The end of its stream would give the digest again.
  return ($c_bytes_move(context, 0, inner, 0, size), inner);
}

function newHashPrototype(name) {
  "use shared";
  const call = (key, hash, ...args) => $call(hashLibrary().methods[name][key], hash, ...args);
  const members = {
    copy(options) {
      return call("copy", this, options);
    },
    _transform(chunk, encoding, callback) {
      call("_transform", this, chunk, encoding, callback);
    },
    _flush(callback) {
      call("_flush", this, callback);
    },
    update(data, encoding) {
      const handle = runningHandle(this);
      return handle && addToHash(handle, data, encoding) ? this : call("update", this, data, encoding);
    },
    digest(encoding) {
      const handle = (encoding === undefined || typeof encoding === "string") && runningHandle(this);
      return handle ? inEncoding(endHash(handle), encoding) : call("digest", this, encoding);
    },
  };
  const prototype = $create(latePrototype(() => hashLibrary().streamPrototype()));
  // The library puts the class in its place.
  const getClass = () => hashLibrary().classes[name];
  function setClass(value) {
    (hashLibrary(), $c_dyn_flags(prototype, "constructor") < ACCESSOR && (this.constructor = value));
  }
  $c_dyn_put_accessor(prototype, "constructor", getClass, setClass, UNLISTED);
  const keys =
    name === "Hash"
      ? ["copy", "_transform", "_flush", "update", "digest"]
      : ["update", "digest", "_transform", "_flush"];
  for (let n = 0; n < keys.length; n++) {
    const method = objectOnly($c_dyn_own(members, keys[n]));
    $c_dyn_put(method, "name", keys[n], UNLISTED | READ_ONLY);
    $c_dyn_put(prototype, keys[n], method, 0);
  }
  return prototype;
}
const HASH_PROTOTYPES = { Hash: undefined, Hmac: undefined };

function hashWith(prototype, handle, size, key) {
  handle.$$algorithm = size;
  handle.$$context = newContext(size, key, 0x36);
  handle.$$finished = false;
  if (key) handle.$$outer = newContext(size, key, 0x5c);
  const hash = $create(prototype);
  hash.$$handleOfHash = handle;
  $c_dyn_put(hash, HASH_HANDLE, handle, 0);
  return ($c_dyn_put(hash, "_options", undefined, 0), hash);
}
provide("node:crypto", {
  createHash: function createHash(name, options) {
    const size = options === undefined && digestSize(name);
    if (!size) return hashLibrary().members.createHash(name, options);
    return hashWith((HASH_PROTOTYPES.Hash ??= newHashPrototype("Hash")), $create(HASH_HANDLES), size);
  },
  createHmac: function createHmac(name, given, options) {
    const key = typeof given === "string" || $is(given, "typed") ? given : SYSTEM_HOOKS.secretIn?.(given);
    const isUsualKey = (typeof key === "string" || $is(key, "typed")) && key.length > 0 && key.length < PIECE;
    const size = options === undefined && isUsualKey && digestSize(name);
    if (!size) return hashLibrary().members.createHmac(name, given, options);
    return hashWith((HASH_PROTOTYPES.Hmac ??= newHashPrototype("Hmac")), $create(HMAC_HANDLES), size, bytesOf(key));
  },
});

Object.assign(SYSTEM, {
  keyOfHandles: () => HASH_HANDLE,
  prototypeOfHashes: name => (HASH_PROTOTYPES[name] ??= newHashPrototype(name)),
  movedHandle: handle => movedHandle(handle),
  latePrototype: load => latePrototype(load),
  /** One or two arrays of bytes in a row, each cut or padded to the length. */
  inRow(given, first, second) {
    const length = numberOnly(given) & 255;
    const row = new Uint8Array(second ? 2 * length : length);
    if ($is(first, "typed")) $c_bytes_move(row, 0, first, 0, $min(first.length, length));
    if ($is(second, "typed")) $c_bytes_move(row, length, second, 0, $min(second.length, length));
    return row;
  },
});
