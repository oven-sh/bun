// The native half of Cipheriv and Decipheriv, as in JSCipher.cpp. An unusual call moves its state to the engine for good.

// prettier-ignore
const { MAX_INPUT, checked, chunkOf, engineBinding, fail, isBetween, isHugeText, viewOrText } = require("./cryptocommon");
const { secretOf } = require("./digests");
const { tag } = require("./interfaces");

/** What comes out of a cipher. A stream is as long as what goes in. */
const [BLOCKS, STREAM_AND_TAG] = [0, 2];

const NO_OPTIONS = { __proto__: null };
const releaser = id => () => $sys.cipherRelease(id);

/** All that have ended refuse the same. */
function endedInEngine() {
  const real = new (engineBinding().Cipher)(false, "aes-128-ecb", Buffer.alloc(16), null);
  real.final();
  return real;
}

function start(isDecipher, name, key, iv, options) {
  if (typeof name !== "string" || (options != null && !$isObject(options))) return;
  const secret = secretOf(key, options);
  const vector = iv === null ? Buffer.alloc(0) : viewOrText(iv);
  const tagLength = options?.authTagLength ?? 16;
  if (!secret || !vector || !isBetween(tagLength, 0, 16)) return;
  const result = $sys.cipherStart(isDecipher, name, secret, vector, tagLength);
  if (result === "iv") fail(TypeError, "ERR_CRYPTO_INVALID_IV", "Invalid initialization vector");
  if (result === "key") fail(RangeError, "ERR_CRYPTO_INVALID_KEYLEN", "Invalid key length");
  return result;
}

class Cipher {
  /** It is 0 after the end or the move. */
  #id;
  #output;
  #token;
  #authTag;
  #real;
  constructor(isDecipher, name, key, iv, options) {
    const id = start(isDecipher, name, key, iv, options);
    if (!id) return new (engineBinding().Cipher)(isDecipher, name, key, iv, options);
    this.#id = id;
    this.#output = $sys.cipherOutput(id);
    this.#token = $prelude.whenUnused(releaser(id), true);
  }
  #takeID() {
    const id = this.#id;
    this.#id = 0;
    this.#token.release = undefined;
    return id;
  }
  #inEngine() {
    if (this.#id) this.#real = $prelude.engine("offered", $sys.cipherOffer(this.#takeID()));
    return this.#real ?? endedInEngine();
  }
  update(data, encoding) {
    const bytes = this.#id && !isHugeText(data, encoding) && chunkOf(data, encoding);
    return (bytes && this.#id && this.#add(bytes)) || this.#inEngine().update(data, encoding);
  }
  #add(bytes) {
    const size = $prelude.sizeOfView(bytes);
    if (this.#output === BLOCKS || !size || size > MAX_INPUT) return $sys.cipherAdd(this.#id, bytes);
    const out = $prelude.newBuffer(size);
    return $sys.cipherAddInto(this.#id, bytes, out) && out;
  }
  final() {
    if (!this.#id) return this.#inEngine().final();
    const last = checked($sys.cipherEnd(this.#takeID()));
    if (this.#output !== STREAM_AND_TAG) return last;
    this.#authTag = last;
    return $prelude.newBuffer(0);
  }
  setAutoPadding(pads) {
    if (!$sys.cipherSetPadding(this.#id, !!pads)) this.#inEngine().setAutoPadding(pads);
  }
  getAuthTag() {
    return this.#authTag ? $sys.bytesCopy(this.#authTag) : this.#inEngine().getAuthTag();
  }
  setAuthTag(given, encoding) {
    const bytes = viewOrText(given, encoding);
    const fits = bytes && $sys.cipherSetTag(this.#id, bytes);
    if (fits === undefined) this.#inEngine().setAuthTag(given, encoding);
    else if (!fits)
      fail(TypeError, "ERR_CRYPTO_INVALID_AUTH_TAG", `Invalid authentication tag length: ${bytes.byteLength}`);
  }
  setAAD(data, options) {
    const { encoding, plaintextLength = 0 } = options ?? NO_OPTIONS;
    const isPlain = (encoding === undefined || typeof encoding === "string") && isBetween(plaintextLength, 0, 2 ** 30);
    const bytes = isPlain && viewOrText(data, encoding);
    if (!bytes || !$sys.cipherAddAssociated(this.#id, bytes)) this.#inEngine().setAAD(data, options);
  }
}
tag(Cipher.prototype, "Cipher");

module.exports = { Cipher };
