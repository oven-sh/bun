// For a program whose hashes keep no input. The engine cannot take one over then, so Bun's methods get a handle of ours.

const isStaticHash = x => $is(x, "object") && !$is(x, "host") && $hasOwn(x, "$$algorithm");
/** Behind the end of its stream, a hash gives its digest once more. */
const owesDigest = hash => $c_dyn_own(objectOnly(hash), "$$owesDigest") === true;
const setOwesDigest = (hash, owes) => $c_dyn_put(objectOnly(hash), "$$owesDigest", owes, 0);
/** BoringSSL leaves the words of the digest at the start of a finished context. Only MD5 gives them out in the machine's order. */
function keptDigest(hash) {
  const bytes = $typed("Buffer", hash.$$algorithm & 127);
  const swap = bytes.length === 16 ? 0 : bytes.length > 32 ? 7 : 3;
  for (let i = 0; i < bytes.length; i++)
    $c_bytes_move(bytes, i, hash.$$context ?? badReceiver(), i ^ swap, (i ^ swap) + 1);
  return bytes;
}
function digestOfFinished(hash) {
  "use shared";
  "use rare";
  if (!owesDigest(hash)) throw digestAlreadyCalled();
  return (setOwesDigest(hash, false), keptDigest(hash));
}
function errorOfFinished(hash) {
  "use shared";
  "use rare";
  return owesDigest(hash)
    ? withCode(new Error("Hash update failed"), "ERR_CRYPTO_HASH_UPDATE_FAILED")
    : digestAlreadyCalled();
}
function copyOfHash(hash) {
  if (hash.$$finished) throw digestAlreadyCalled();
  const copy = newHash($create($fold(hashPrototype, "Hash")), hash.$$algorithm | 0);
  return ($c_bytes_move(copy.$$context, 0, contextOf(hash), 0, copy.$$context.length), copy);
}
/** Calls through "$any" leave the types of the program's own calls alone. */
const HASH_METHODS = { ...HOST["node:crypto.Hash.prototype"] };
HOST["node:crypto.Hash.prototype"].copy = function copy(options) {
  const isOurs = isStaticHash(this) && !this.$$outer && options === undefined;
  return isOurs ? copyOfHash(this) : forward(copy, this, options);
};
function memberForEngine(hash, key) {
  if (typeof key !== "symbol" || !isStaticHash(hash) || key.description !== "kHandle") return;
  return {
    update(_, data, encoding, isStrict) {
      if (isStrict !== false || !hash.$$finished) $call($any(HASH_METHODS.update), hash, data, encoding);
    },
    digest(encoding, finishes) {
      if (finishes !== false || hash.$$outer) return $call($any(HASH_METHODS.digest), hash, encoding);
      if (hash.$$finished) return keptDigest(hash);
      const bytes = $call($any(HASH_METHODS.digest), hash);
      return (setOwesDigest(hash, true), bytes);
    },
  };
}
