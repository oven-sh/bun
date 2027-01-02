// More of node:crypto.
// Spelled: "(node:)?crypto"

const isInput = x => typeof x === "string" || ($is(x, "typed") && x.length * x.$$size <= MAX_BYTES);
const textOrBytes = x => (typeof x === "string" ? x : bytesOf(hostOnly(x)));
/** The native reads the password where that is. */
function stretchedKey(name, password, salt, rounds, size) {
  const isText = typeof password === "string" && password.length <= HUGE;
  const bytes = isText ? salt : bytesOf(password);
  if (isTooLongForNatives(bytes) || isTooLongForNatives(salt)) throwTooLong();
  ($c_native_text(0, textOnly(name)), $c_native_number(3, numberOnly(rounds)), $c_native_number(4, numberOnly(size)));
  const count = isText
    ? ($c_native_bytes(2, salt), $c_native_call_on_text(Native.stretchKey | 0, 5, 1, textOnly(password)))
    : $c_native_call_on(Native.stretchKey | 0, 5, 1, bytes, 2, salt);
  return count ? takeOutput(count) : undefined;
}
provide("node:crypto", {
  hash: function hash(name, data, encoding = "hex") {
    const size = ($runtimeOnly(), digestSize(name));
    if ($is(encoding, "typed")) return (onBytes(hash, undefined, name, data, encoding), encoding);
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
    return least + randomBelow(range);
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
      (isOurs && stretchedKey(name, password, bytesOf(salt), rounds, size)) ||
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
