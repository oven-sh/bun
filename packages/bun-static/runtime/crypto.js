// Hashes and random numbers.

// prettier-ignore
const sizeOfDigest = name => name === "md5" ? 16 : name === "sha1" ? 20 : name === "sha224" ? 28 : name === "sha256" ? 32 : name === "sha384" ? 48 : name === "sha512" ? 64 : undefined;
function sizeOfAnyDigest(given) {
  const name = textOnly(given).toLowerCase();
  return sizeOfDigest(name.startsWith("sha-") ? `sha${name.slice(4)}` : name);
}
const digestSize = name => sizeOfDigest(name) ?? $fold(sizeOfAnyDigest, name) ?? sizeOfAnyDigest(name);
const hashPrototype = name => __module("node:crypto")[name].prototype;
function newContext(size, key, mask) {
  const context = new Uint8Array(size > 32 ? 256 : 128);
  $c_bytes_hash(context, size, 0, context);
  if (!key) return context;
  const bytes = key.length > (size > 32 ? 128 : 64) ? digestOf(newContext(size), size, key) : key;
  return ($c_bytes_hash_key(context, size, bytes, mask | 0), context);
}
function digestOf(context, size, bytes) {
  const out = $typed("Buffer", size & 127);
  if (bytes) $c_bytes_hash(context, out.length, 1, bytes);
  return ($c_bytes_hash(context, out.length, 2, out), out);
}
/** A static hash is no stream. These let an open program turn one into the engine's, and the second says whether it has. */
const prepareForEngine = hash => hash;
const hasMovedToEngine = () => false;
const keepsInputOfHashes = () => false;
function newHash(hash, size, key) {
  hash.$$algorithm = size;
  hash.$$context = newContext(size, key, 0x36);
  hash.$$outer = key && newContext(size, key, 0x5c);
  hash.$$finished = false;
  return hash;
}
/** In a closed program, a hash that may be the engine's would expose every other hash that gets to the same call. */
function inFront(hash, real) {
  if (__open || __sharesHashes) return hostOnly(real);
  return ((hash.$$algorithm = 0), (hash.$$realHash = hostOnly(real)), hash);
}
const digestAlreadyCalled = () => withCode(new Error("Digest already called"), "ERR_CRYPTO_HASH_FINALIZED");
const errorOfFinished = hash => digestAlreadyCalled();
const digestOfFinished = hash => {
  throw digestAlreadyCalled();
};
function contextOf(hash) {
  if (hash.$$finished) throw errorOfFinished(hash);
  return hash.$$context ?? badReceiver();
}
const inEncoding = (bytes, encoding) =>
  typeof encoding === "string" && encodingOf(encoding) >= 0 ? textOfBytes(bytes, 0, bytes.length, encoding) : bytes;
for (const name of ["Hash", "Hmac"])
  HOST[`node:crypto.${name}.prototype`] = {
    update: function update(data, encoding) {
      if ($is(this, "host")) return hostOnly(forward(update, this, data, encoding));
      if (!__open && this.$$realHash) return (showTo(update, this.$$realHash, data, encoding), this);
      const context = contextOf(this);
      if (typeof data === "string" && (encoding === undefined || isUTF8(encoding)) && !keepsInputOfHashes())
        return ($c_bytes_hash_text(context, this.$$algorithm | 0, data), this);
      if (
        typeof data === "string"
          ? data.length & 1 && textOnly(encoding).toLowerCase() === "hex"
          : !ArrayBuffer.isView(data) && !($is(data, "host") && $c_host_view_size(idOf(data) | 0, 2) >= 0)
      )
        refuse("hash", "update", data, encoding);
      // A view may have more bytes than a Buffer can.
      const size =
        $is(data, "host") && $c_host_view_size(idOf(data) | 0, 0) >>> 0 > 2 ** 29
          ? numberOnly(data.byteLength)
          : __inParts && $is(data, "typed") && data.length * data.$$size > MAX_BYTES
            ? data.length * data.$$size
            : 0;
      let at = 0;
      do {
        const part =
          size > PIECE && $is(data, "host")
            ? pieceOf(data, at, Math.min(PIECE, size - at))
            : __inParts && size && $is(data, "typed")
              ? attach(
                  $typed("Buffer", 0),
                  bufferOf(data),
                  $c_bytes_offset(data, bufferOf(data).$$bytes) + (at >>> 0),
                  $min(PIECE, size - at) | 0,
                )
              : data;
        const bytes = bytesOf(part, typeof encoding === "string" && Buffer.isEncoding(encoding) ? encoding : "utf8");
        hasMovedToEngine(this, bytes)
          ? forward(update, this, bytes)
          : $c_bytes_hash(context, this.$$algorithm | 0, 1, bytes);
      } while ((at += PIECE) < size);
      return this;
    },
    digest: function digest(given) {
      const encoding = $is(given, "object") ? `${given}` : given;
      if ($is(this, "host") || hasMovedToEngine(this)) return forward(digest, this, encoding);
      if (!__open && this.$$realHash) return inEncoding(bytesOf(hostOnly(showTo(digest, this.$$realHash))), encoding);
      const [size, outer] = [this.$$algorithm | 0, this.$$outer];
      if (this.$$finished) return inEncoding(outer ? $typed("Buffer", 0) : digestOfFinished(this), encoding);
      const inner = digestOf(this.$$context ?? badReceiver(), size);
      this.$$finished = true;
      return inEncoding(outer ? digestOf(outer, size, inner) : inner, encoding);
    },
  };
const PIECE = 2 ** 24;
const pieceOf = (view, at, size) =>
  hostOnly(engine("new", Uint8Array, hostOnly(view.buffer), numberOnly(view.byteOffset) + at, size));
const randomized = bytes => ($c_bytes_random(bytes), bytes);
const newUUID = () => $c_sys_uuid();
const DRAWN = new Uint8Array(8);
function randomBelow(end) {
  for (;;) {
    const x = $c_bytes_get(randomized(DRAWN), 0, 4, 0) * 65536 + $c_bytes_get(DRAWN, 4, 2, 0);
    const start = Math.floor(x / end) * end;
    // The incomplete round at the top would favor the low results.
    if (start + end <= 2 ** 48) return x - start;
  }
}
function getRandomValues(view) {
  if (isBytes(view) && view.length <= 65536) randomized(view);
  else if (
    $is(view, "typed") &&
    !(view instanceof Float32Array || view instanceof Float64Array) &&
    view.byteLength <= 65536
  )
    randomized(bytesOf(view));
  else if (__open && hasBigInts(view) && viewOnly(view.$$words).byteLength <= 65536)
    randomized(bytesOf(viewOnly(view.$$words)));
  else fallBack(crypto.getRandomValues, crypto, view);
  return view;
}
function checkOptionsOfUUID(options) {
  "use shared";
  "use rare";
  const flag = typeof options === "object" && options && !Array.isArray(options) ? options.disableEntropyCache : null;
  if (flag !== undefined && typeof flag !== "boolean") fallBack(ownRandomUUID, undefined, options);
}
function checkCallOfCrypto(method, self, count, view) {
  "use rare";
  count ? fallBack(method, self, view) : fallBack(method, self);
}
addMembers("Crypto.prototype", {
  getRandomValues: function method(view) {
    if (__inParts && (this !== crypto || !arguments.length)) checkCallOfCrypto(method, this, arguments.length, view);
    return getRandomValues(view);
  },
  randomUUID: function method() {
    if (__inParts && this !== crypto) checkCallOfCrypto(method, this, 0);
    return newUUID();
  },
});
/** spelled/keys.js sets it. */
let secretOfKey = key => key;
const HASH_NAMES = __data.hashes;
provide("node:crypto", {
  timingSafeEqual: function timingSafeEqual(a, b) {
    if (($runtimeOnly(), !isBytes(a) || !isBytes(b) || a.length !== b.length))
      return !!onBytes(timingSafeEqual, undefined, a, b);
    let difference = 0;
    for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
    return !difference;
  },
  createHash: function createHash(name, options) {
    const size = digestSize(name);
    if (size === undefined || options !== undefined || (__sharesHashes && !__open))
      return __mixed
        ? inFront($create($fold(hashPrototype, "Hash")), forward(createHash, undefined, name, options))
        : $unsupported("this hash");
    return prepareForEngine(newHash($create($fold(hashPrototype, "Hash")), size), createHash, name);
  },
  createHmac: function createHmac(name, given, options) {
    const [size, key] = [digestSize(name), secretOfKey(given)];
    if (
      size === undefined ||
      options !== undefined ||
      (__sharesHashes && !__open) ||
      !(typeof key === "string" || $is(key, "typed"))
    )
      return inFront($create($fold(hashPrototype, "Hmac")), fallBack(createHmac, undefined, name, key, options));
    return prepareForEngine(
      newHash($create($fold(hashPrototype, "Hmac")), size, bytesOf(key)),
      createHmac,
      name,
      bytesOf(key),
    );
  },
  getHashes: () => HASH_NAMES.split(","),
  getRandomValues: view => getRandomValues(view),
  randomUUID: function randomUUID(options) {
    if (options !== undefined) checkOptionsOfUUID(options);
    return newUUID();
  },
  randomBytes: takesCallback(function randomBytes(size, callback) {
    if (typeof callback === "function" && isUpTo(size, 2 ** 20) && !engineLeads)
      return soon(() => void callback(null, randomized($typed("Buffer", size >>> 0))));
    if (callback !== undefined) return fallBack(randomBytes, undefined, size, callback);
    if (typeof size === "number" && size > HUGE && size < 2 ** 31)
      size > MAX_BYTES ? refuseLength(0, "") : needRoomForBytes(size);
    return randomized(
      $typed(
        "Buffer",
        typeof size === "number" && size >= 0 && size < 2 ** 31
          ? size >>> 0
          : refuse("node:crypto", "randomBytes", size),
      ),
    );
  }),
  randomFillSync: function randomFillSync(view, ...range) {
    const [from = 0, count] = range;
    if ($is(view, "typed") && !range.length) randomized(bytesOf(view));
    else if (
      $is(view, "typed") &&
      isBytes(view) &&
      isOffset(from, view.length) &&
      isUpTo(count === undefined ? 0 : count, view.length - from)
    )
      $c_bytes_move(
        view,
        from >>> 0,
        randomized($typed("Buffer", (count ?? view.length - from) >>> 0)),
        0,
        view.length,
      );
    else fallBack(randomFillSync, undefined, view, ...range);
    return view;
  },
});
const ownRandomUUID = HOST["node:crypto.randomUUID"];
HOST["node:crypto"] = {
  get webcrypto() {
    return crypto;
  },
};
