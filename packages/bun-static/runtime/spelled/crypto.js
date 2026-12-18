// More of node:crypto.
// Spelled: "(node:)?crypto"

const isInput = x => typeof x === "string" || $is(x, "typed");
const textOrBytes = x => (typeof x === "string" ? x : bytesOf(hostOnly(x)));
const pool = new Uint8Array(6);
provide("node:crypto", {
  hash: function hash(name, data, encoding = "hex") {
    const size = ($runtimeOnly(), digestSize(name));
    return size && isInput(data) && (encoding === "buffer" || codeOfEncoding(encoding) > 4)
      ? inEncoding(digestOf(newContext(size), size, bytesOf(data)), encoding)
      : textOrBytes(onBytes(hash, undefined, name, data, encoding));
  },
  randomInt: function randomInt(...args) {
    const [least, end] = args.length === 1 ? [0, numberOnly(args[0])] : [numberOnly(args[0]), numberOnly(args[1])];
    const range = end - least;
    if (
      args.length > 2 ||
      !Number.isSafeInteger(least) ||
      !Number.isSafeInteger(end) ||
      range < 1 ||
      range >= 2 ** 48
    ) {
      const result = fallBack(randomInt, undefined, ...args);
      return typeof result === "number" ? result : undefined;
    }
    for (;;) {
      const x = $c_bytes_get(randomized(pool), 0, 4, 0) * 65536 + $c_bytes_get(pool, 4, 2, 0);
      const start = Math.floor(x / range) * range;
      if (start + range <= 2 ** 48) return least + (x - start);
    }
  },
  pbkdf2Sync: function pbkdf2Sync(password, salt, rounds, size, name) {
    const isOurs =
      isInput(password) &&
      isInput(salt) &&
      isUpTo(rounds, 2 ** 31) &&
      rounds &&
      isUpTo(size, 65535) &&
      size &&
      sizeOfDigest(name);
    return (
      (isOurs && nativeBytes(Native.stretchKey, name, bytesOf(password), bytesOf(salt), rounds, size)) ||
      bytesOf(hostOnly(onBytes(pbkdf2Sync, undefined, password, salt, rounds, size, name)))
    );
  },
  pseudoRandomBytes: (size, callback) => randomBytes(size, callback),
});
const randomBytes = HOST["node:crypto.randomBytes"];
if (!__open)
  HOST["node:crypto.Hash.prototype"].copy = function copy(options) {
    if ($is(this, "host") || options !== undefined) return hostOnly(forward(copy, this, options));
    const hash = $create($fold(hashPrototype, "Hash"));
    if (this.$$realHash) return inFront(hash, forward(copy, this.$$realHash));
    return (newHash(hash, this.$$algorithm | 0).$$context.set(contextOf(this)), hash);
  };
