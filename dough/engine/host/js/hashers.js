"use strict";
// From runtime/crypto/CryptoHasher.rs
const { dataOf, digestNamed, isShake, isForHashingOnly, HASHER_NAME, SIZES } = require("internal/crypto-basics");
const { bytes, declaredClass, invalid, isBuffer, isText, text, withLengths, wrongHolder, wrongThis } = require("internal/declared");
const net = binding.net();

const ALGORITHMS = (
  "blake2b256 blake2b512 blake2s256 md4 md5 ripemd160 sha1 sha224 sha256 sha384 sha512 sha512-224 sha512-256 " +
  "sha3-224 sha3-256 sha3-384 sha3-512 shake128 shake256"
).split(" ");

const known = new Map();

function hasherNamed(name) {
  let how = known.get(name);
  if (how === undefined && HASHER_NAME.test(name)) known.set(name, (how = digestNamed(name)));
  return how;
}

/** A buffer is read later. */
function inputOf(v) {
  if (typeof v === "string" || isBuffer(v)) return v;
  if (isText(v)) return `${v}`;
  if (!net.isBlob(v)) throw invalid("input must be a string, ArrayBuffer, ArrayBufferView or Blob");
  if (net.isElsewhere(v)) throw invalid("File blob cannot be used here");
  return net.contents(v);
}

const read = v => (typeof v === "string" || (ArrayBuffer.isView(v) && v.byteLength > 0) ? v : bytes(v));

function outputOf(v) {
  if (v === undefined || typeof v === "string" || isBuffer(v)) return v;
  if (isText(v)) return `${v}`;
  throw invalid("output must be of type string or ArrayBuffer or ArrayBufferView");
}

function expectRoom(to, size) {
  if (typeof to !== "string") {
    if (to?.byteLength < size) throw invalid(`TypedArray must be at least ${size} bytes`);
  } else if (to !== "hex" && !Buffer.isEncoding(to) && to.toLowerCase() !== "buffer") {
    throw binding.coded(new TypeError("Unknown encoding: " + to), "ERR_INVALID_ARG_VALUE");
  }
}

function output(digest, to, isPlain) {
  if (typeof digest === "string") return digest;
  if (typeof to === "string") return to.length === 6 && to.toLowerCase() === "buffer" ? digest : digest.toString(to);
  if (to === undefined) return isPlain ? new Uint8Array(digest.buffer, digest.byteOffset, digest.length) : digest;
  bytes(to).set(digest);
  return to;
}

function hashed(how, input, to, isPlain) {
  if (to === undefined) return binding.digest(how, read(input), -1, to, isPlain);
  expectRoom(to, SIZES[how]);
  return output(binding.digest(how, read(input), -1, to), to, isPlain);
}

class CryptoHasher {
  #how;
  #isKeyed;
  #hash;
  #algorithm;

  constructor(algorithm, key) {
    algorithm = text(algorithm, "algorithm");
    this.#isKeyed = key != null;
    if (isText(key)) key = Buffer.from(`${key}`);
    else if (this.#isKeyed && !isBuffer(key)) throw invalid("hmacKey must be a string, ArrayBuffer or ArrayBufferView");
    if (algorithm === "") throw invalid("Invalid algorithm name");
    const how = (this.#how = hasherNamed(algorithm));
    if (how === undefined && !this.#isKeyed) throw invalid(`Unsupported algorithm ${algorithm}`);
    if (how === undefined) throw invalid(`algorithm must be one of '${ALGORITHMS.slice(0, -1).join("', '")}' or '${ALGORITHMS.at(-1)}'`);
    if (this.#isKeyed && isForHashingOnly(how)) {
      throw Object.assign(new Error("HMAC is not supported for this algorithm yet"), { name: "TODOError" });
    }
    this.#hash = this.#isKeyed ? binding.newMac(how, read(key)) : binding.newHash(how);
  }

  static get algorithms() {
    return [...ALGORITHMS];
  }

  static hash(algorithm, input, to) {
    if (typeof algorithm !== "string") throw invalid("algorithm must be a string");
    input = inputOf(input);
    to = outputOf(to);
    const how = hasherNamed(algorithm);
    if (how === undefined) throw invalid(`Unsupported algorithm "${algorithm}"`);
    return hashed(how, input, to, false);
  }

  static #is(v) {
    return Object(v) === v && #hash in v;
  }

  get #live() {
    if (this.#hash === null) throw new Error("HMAC has been consumed and is no longer usable");
    return (this.#hash ??= binding.newHash(this.#how));
  }

  get algorithm() {
    if (!CryptoHasher.#is(this)) throw wrongHolder("CryptoHasher", "algorithm");
    return (this.#algorithm ??= this.#live && ALGORITHMS.find(name => digestNamed(name) === this.#how));
  }

  get byteLength() {
    if (!CryptoHasher.#is(this)) throw wrongHolder("CryptoHasher", "byteLength");
    return this.#live && SIZES[this.#how];
  }

  copy() {
    if (!CryptoHasher.#is(this)) throw wrongThis("CryptoHasher", this);
    const copy = new CryptoHasher("md5");
    copy.#how = this.#how;
    copy.#isKeyed = this.#isKeyed;
    copy.#hash = binding.copy(this.#live);
    return copy;
  }

  digest(to) {
    if (!CryptoHasher.#is(this)) throw wrongThis("CryptoHasher", this);
    to = outputOf(to ?? undefined);
    const hash = this.#live;
    expectRoom(to, SIZES[this.#how]);
    const digest = binding.finish(hash, isShake(this.#how) && typeof to === "object" ? to.byteLength : -1, to);
    this.#hash = this.#isKeyed ? null : undefined;
    return output(digest, to, false);
  }

  update(input, encoding) {
    if (!CryptoHasher.#is(this)) throw wrongThis("CryptoHasher", this);
    input = isText(input) ? dataOf(`${input}`, encoding === undefined ? encoding : `${encoding}`) : read(inputOf(input));
    binding.feed(this.#live, input);
    return this;
  }
}
withLengths(CryptoHasher, { hash: 2 });
withLengths(CryptoHasher.prototype, { digest: 0 });
exports.CryptoHasher = declaredClass(CryptoHasher);

for (const name of ["MD4", "MD5", "SHA1", "SHA224", "SHA256", "SHA384", "SHA512", "SHA512_256"]) {
  const how = digestNamed(name.replace("_", "-"));
  const size = SIZES[how];
  class Hasher {
    #hash = binding.newHash(how);

    static get byteLength() {
      return size;
    }

    static hash(input, to) {
      return hashed(how, inputOf(input), outputOf(to), true);
    }

    static #is(v) {
      return Object(v) === v && #hash in v;
    }

    #take(what) {
      if (this.#hash) return this.#hash;
      throw binding.coded(new Error(`${name} hasher already digested, create a new instance to ${what}`), "ERR_INVALID_STATE");
    }

    get byteLength() {
      if (!Hasher.#is(this)) throw wrongHolder(name, "byteLength");
      return size;
    }

    digest(to) {
      if (!Hasher.#is(this)) throw wrongThis(name, this);
      to = outputOf(to ?? undefined);
      const hash = this.#take("digest again");
      expectRoom(to, size);
      this.#hash = null;
      return output(binding.finish(hash, -1, to), to, true);
    }

    update(input) {
      if (!Hasher.#is(this)) throw wrongThis(name, this);
      input = inputOf(input);
      binding.feed(this.#take("update"), read(input));
      return this;
    }
  }
  Object.defineProperty(Hasher, "name", { __proto__: null, value: name });
  withLengths(Hasher.prototype, { digest: 0 });
  exports[name] = declaredClass(Hasher);
}

const SHA = digestNamed("sha512-256");

exports.sha = function sha(input) {
  return hashed(SHA, inputOf(input), outputOf(arguments[1]), true);
};
