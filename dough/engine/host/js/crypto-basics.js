"use strict";
// What Bun's node:crypto finds in native code: digests, ciphers, chance.
const errors = require("internal/errors");
const { isAnyArrayBuffer, isStringObject } = require("internal/types");
const textIn = Function.prototype.call.bind(String.prototype.valueOf);
const lowered = Function.prototype.call.bind(String.prototype.toLowerCase);
const { maker, expectFunction, expectInteger, expectNumber, expectObject, expectString } = errors;

const fail = {
  digest: maker("ERR_CRYPTO_INVALID_DIGEST", TypeError, (name, what = "Invalid digest: ") => what + name),
  state: maker("ERR_CRYPTO_INVALID_STATE", Error, what => `Invalid state for operation ${what}`),
  finalized: maker("ERR_CRYPTO_HASH_FINALIZED", Error, "Digest already called"),
  operation: maker("ERR_CRYPTO_OPERATION_FAILED", Error, text => text),
  range: maker("ERR_OUT_OF_RANGE", RangeError, text => text),
  self: errors.ERR_INVALID_THIS,
};
const LIBRARIES = { __proto__: null, 3: ["BN_", "bignum"], 4: ["RSA_", "RSA"], 5: ["DH_", "Diffie-Hellman"], 6: ["EVP_", "public key"], 9: ["PEM_", "PEM"], 12: ["ASN1_", "ASN.1 encoding"], 11: ["X509_", "X.509 certificate"], 15: ["EC_", "elliptic curve"], 19: ["", "PKCS8"] };

/** As BoringSSL would report it */
function reported(library, number, reason) {
  const [prefix, name] = LIBRARIES[library] ?? [""];
  const from = name ? name + " routines" : "Cipher functions";
  const message = `error:${((library << 24) | number).toString(16).padStart(8, "0")}:${from}:OPENSSL_internal:${reason}`;
  return Object.assign(new Error(message), { library: from, function: "OPENSSL_internal", reason, code: `ERR_OSSL_${prefix}${reason.toUpperCase().replaceAll(" ", "_")}` });
}

/** With what has been reported after it. The last comes first. */
function stacked(e, ...later) {
  const made = new Error(e.message);
  made.opensslErrorStack = [...later, e].map(one => one.message);
  made.library = e.library;
  made.function = e.function;
  made.reason = e.reason;
  made.code = e.code;
  return made;
}

function fromText(text, encoding) {
  if (typeof encoding !== "string" || encoding === "" || encoding === "buffer") return Buffer.from(text);
  if (!Buffer.isEncoding(encoding)) throw errors.ERR_UNKNOWN_ENCODING(encoding);
  return Buffer.from(text, encoding);
}

const { isView } = ArrayBuffer;
const isBytes = v => isView(v) || isAnyArrayBuffer(v);
const viewOf = v => (Buffer.isBuffer(v) && v.length > 0 ? v : v.byteLength === 0 ? Buffer.alloc(0) : isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : Buffer.from(v));

function bytesOf(v, name, encoding) {
  if (typeof v === "string") return fromText(v, encoding);
  if (isBytes(v)) return viewOf(v);
  throw errors.ERR_INVALID_ARG_TYPE(name, "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView", v);
}

let keys;
const sizeOf = data => (typeof data === "string" ? data.length : data.byteLength);
const secretOf = (given, encoding, name) => (keys ??= require("internal/crypto-keys")).secretOf(given, encoding, name);

/** What has been made of a text for one use is wiped after it. */
function used(given, bytes, result) {
  if (typeof given === "string" || isStringObject(given)) bytes.fill(0);
  return result;
}

function limited(bytes, name) {
  if (bytes.byteLength > 2147483647) throw fail.range(name + " is too big");
  return bytes;
}

/** What `feed` takes */
function dataOf(v, encoding) {
  if (isView(v)) return v;
  if (typeof v !== "string") throw errors.ERR_INVALID_ARG_TYPE("data", "of type string or an instance of Buffer, TypedArray, or DataView", v);
  if (encoding === undefined || encoding === "utf8" || !Buffer.isEncoding(encoding)) return v;
  if (`${encoding}`.toLowerCase() === "hex" && v.length % 2 !== 0) throw errors.ERR_INVALID_ARG_VALUE("encoding", encoding, `is invalid for data of length ${v.length}`);
  return Buffer.from(v, encoding);
}

const encoded = (bytes, encoding) => (encoding && encoding !== "buffer" && Buffer.isEncoding(`${encoding}`) ? bytes.toString(`${encoding}`) : bytes);

const asAsked = (result, encoding) => (typeof result === "string" ? result : encoded(result, encoding));

function strictlyEncoded(bytes, encoding) {
  if (encoding && encoding !== "buffer" && !Buffer.isEncoding(encoding)) throw errors.ERR_UNKNOWN_ENCODING(encoding);
  return encoded(bytes, encoding);
}

/** What is slow may give a promise, if it is told so. */
const after = (v, use) => (v instanceof Promise ? binding.promiseThen.call(v, use) : use(v));

function orElse(work, recover) {
  try {
    const v = work();
    return v instanceof Promise ? binding.promiseThen.call(v, undefined, recover) : v;
  } catch (e) {
    return recover(e);
  }
}

/** The callback gets what `work` comes to or throws. */
function later(done, work, noError) {
  if (arguments.length < 3) noError = null;
  orElse(() => after(work(true), v => binding.deliver(done, noError, v)), e => binding.deliver(done, e));
}

// -- digests --

/** As `Digest` in bun/crypto/hash.ts numbers them */
const DIGESTS = "md4 md5 ripemd160 md5sha1 sha1 sha224 sha256 sha384 sha512 sha512224 sha512256 sha3224 sha3256 sha3384 sha3512 shake128 shake256 blake2s256 blake2b256 blake2b512".split(" ");
const SIZES = [16, 16, 20, 36, 20, 28, 32, 48, 64, 28, 32, 28, 32, 48, 64, 16, 32, 32, 32, 64];
const isShake = how => how === 15 || how === 16;
/** There is no HMAC and no signature with it. */
const isForHashingOnly = how => isShake(how) || how === 17;
/** The names in runtime/crypto/EVP.rs */
const HASHER_NAME =
  /^(md[45]|sha-?(1|224|256|384|512)|sha128|r(md|ipemd)160|sha3-(224|256|384|512)|shake-?(128|256)|blake2(b256|b-?512|s-?256)|sha(-512[/_]?|512-)(224|256))$/i;
const known = new Map();

function isDigestName(name) {
  if (HASHER_NAME.test(name) || /^(dss1|DSS1|DSA-SHA1?|dsaWithSHA1?|ecdsa-with-SHA1)$/.test(name)) return true;
  return getHashes().some(it => it.length === name.length && lowered(it) === lowered(name));
}

/** Its number, or undefined */
function digestNamed(name) {
  let how = known.get(name);
  if (how !== undefined || !isDigestName(name)) return how;
  const plain = lowered(name).replace(/^(rsa-|ssl3-|id-rsassa-pkcs1-v1_5-with-)|withrsaencryption$|(?<=160)withrsa$|(?<=sha1)-2$/g, "").replace(/^sha2-/, "sha").replace(/[-/_]/g, "");
  how = DIGESTS.indexOf({ __proto__: null, ripemd: "ripemd160", rmd160: "ripemd160", dss1: "sha1", sha128: "sha1" }[plain] ?? plain.replace(/^(ec)?dsa(with)?sha1?$/, "sha1"));
  if (how < 0) return undefined;
  known.set(name, how);
  return how;
}

function expectDigest(name, what = "digest") {
  expectString(name, what);
  const how = digestNamed(name);
  if (how === undefined || isForHashingOnly(how)) throw fail.digest(name);
  return how;
}

function lengthFor(how, length) {
  if (length === undefined) return -1;
  if (!isShake(how) && length !== SIZES[how]) throw reported(6, 135, "NOT_XOF_OR_INVALID_LENGTH");
  return length;
}

class Hash {
  #how;
  #state;
  #length;
  #result;
  #isFinal = false;

  constructor(from, options) {
    if (from instanceof Hash) {
      if (from.#isFinal || from.#result) throw fail.finalized();
      [this.#how, this.#state] = [from.#how, binding.copy(from.#state)];
    } else {
      expectString(from, "algorithm");
      this.#how = digestNamed(from);
      if (this.#how === undefined) throw new Error("Digest method not supported");
      this.#state = binding.newHash(this.#how);
    }
    const length = typeof options === "object" ? options?.outputLength : undefined;
    if (length !== undefined) expectInteger(length, "options.outputLength", 0, 4294967295);
    this.#length = lengthFor(this.#how, length);
    if (length !== undefined) binding.expectDigest(this.#state, length);
  }

  update(self, data, encoding, checks = true) {
    if (Object(this) !== this || !(#how in this)) throw errors.ERR_INVALID_THIS("Hash");
    if (this.#isFinal && !checks) return;
    if (this.#isFinal) throw fail.finalized();
    data = dataOf(data, encoding);
    if (!this.#result) binding.feed(this.#state, data);
    else if (sizeOf(data) > 0 && this.#length !== 0) throw maker("ERR_CRYPTO_HASH_UPDATE_FAILED", Error, "Hash update failed")();
  }

  digest(encoding, isFinal = true) {
    if (Object(this) !== this || !(#how in this)) throw errors.ERR_INVALID_THIS("Hash");
    if (isFinal && this.#isFinal) throw fail.finalized();
    this.#isFinal ||= isFinal;
    const result = this.#result ?? binding.finish(this.#state, this.#length, isFinal ? encoding : undefined);
    return typeof result === "string" ? result : encoded((this.#result = result), encoding);
  }
}

class Hmac {
  #state;

  constructor(name, key, options) {
    expectString(name, "hmac");
    const encoding = typeof options === "object" ? options?.encoding : undefined;
    if (encoding != null) expectString(encoding, "options.encoding");
    const secret = secretOf(key, encoding);
    const how = digestNamed(name);
    if (how === undefined || isForHashingOnly(how)) throw fail.digest(name);
    this.#state = used(key, secret, binding.newMac(how, secret));
  }

  update(self, data, encoding, checks = true) {
    if (!(#state in Object(this))) throw fail.self("Hmac");
    if (this.#state) binding.feed(this.#state, dataOf(data, encoding));
    else if (checks) throw fail.finalized();
  }

  digest(encoding) {
    if (!(#state in Object(this))) throw fail.self("Hmac");
    const result = this.#state ? binding.finish(this.#state, -1, encoding) : Buffer.alloc(0);
    this.#state = null;
    return asAsked(result, encoding);
  }
}

function contentsOf(blob) {
  if (binding.net().isElsewhere(blob)) throw maker("ERR_INVALID_ARG_TYPE", TypeError, "File blob cannot be used here")();
  return binding.net().contents(blob);
}

function oneShotDigest(name, input, encoding, length, hasOptions) {
  if (typeof input !== "string" && !isBytes(input)) input = isStringObject(input) ? textIn(input) : binding.net().isBlob(input) ? contentsOf(input) : input;
  if (typeof input !== "string" && !isBytes(input)) throw errors.ERR_INVALID_ARG_TYPE("input", "of type string or an instance of Buffer, TypedArray, or DataView", input);
  const how = digestNamed(name);
  if (how === undefined) throw new Error(`Digest method ${name} is not supported`);
  if (length !== undefined && !isShake(how) && length !== SIZES[how]) throw new Error(`Output length ${length} is invalid for ${name}, which does not support XOF`);
  if (hasOptions) throw new Error("Digest options are not supported");
  const result = binding.digest(how, input, length ?? -1, encoding);
  return typeof result === "string" || encoding === "buffer" ? result : result.toString(encoding);
}

const spellings = ([a, b]) => `RSA-SHA${a}|sha-${a}|sha2-${a}|sha${b}|sha${b}WithRSAEncryption`;
const HASHES = [
  "RSA-MD5|RSA-RIPEMD160|RSA-SHA1|RSA-SHA1-2|blake2b-512|blake2b512|md4|md5|md5-sha1|md5WithRSAEncryption|ripemd|ripemd-160|ripemd160|ripemd160WithRSA|rmd160",
  "sha-1|sha1|sha1WithRSAEncryption|ssl3-md5|ssl3-sha1",
  ...[224, 256, 384, 512].flatMap(n => [spellings([n, n]), `RSA-SHA3-${n}|id-rsassa-pkcs1-v1_5-with-sha3-${n}|sha3-${n}`]),
  ...[224, 256].map(n => spellings([`512/${n}`, `512-${n}`])),
];

let hashes;
const getHashes = () => (hashes ??= HASHES.join("|").split("|").sort());

// -- from passwords and keys --

function failed(what) {
  throw new Error(what + " derivation failed");
}

/** The bytes of a buffer are looked at when nothing can run that would change them. */
function textOrBytes(v, name) {
  if (isStringObject(v)) v = `${v}`;
  return typeof v === "string" || !isBytes(v) ? bytesOf(v, name) : v;
}

function pbkdf2With(given, salt, iterations, length, digest, done, isAsync) {
  const password = textOrBytes(given, "password");
  salt = textOrBytes(salt, "salt");
  expectInteger(iterations, "iterations", 1, 2147483647);
  expectInteger(length, "keylen", 0, 2147483647);
  expectString(typeof digest === "function" && isAsync ? undefined : digest, "digest");
  if (isAsync) expectFunction(done, "callback");
  const how = expectDigest(digest);
  for (const [v, name] of [[salt, "salt"], [password, "password"]]) if (v.byteLength > 2147483647) throw maker("ERR_INVALID_ARG_TYPE", TypeError, name + " is too long")();
  return () => (length === 0 ? failed("PBKDF2") : used(given, password, binding.pbkdf2(how, password, salt, iterations, length, isAsync)));
}

function hkdfWith(digest, given, salt, info, length) {
  expectString(digest, "digest");
  const key = secretOf(given, undefined, "ikm");
  for (const [v, name] of [[salt, "salt"], [info, "info"]]) if (typeof v !== "string" && !isBytes(v)) throw errors.ERR_INVALID_ARG_TYPE(name, "of type string, ArrayBuffer, TypedArray, Buffer", v);
  [salt, info] = [limited(bytesOf(errors.fitting(salt), "salt"), "salt"), limited(bytesOf(errors.fitting(info), "info"), "info")];
  expectInteger(length, "length", 0, require("buffer").kMaxLength);
  if (info.length > 1024) throw errors.ERR_OUT_OF_RANGE("info", "must not contain more than 1024 bytes", info.length);
  const how = expectDigest(digest);
  if (length > 255 * SIZES[how]) throw maker("ERR_CRYPTO_INVALID_KEYLEN", RangeError, "Invalid key length")();
  return () => (length === 0 ? failed("HKDF") : used(given, key, binding.hkdf(how, key, salt, info, length)).buffer);
}

function scryptWith(given, salt, length, options = { __proto__: null }) {
  const password = textOrBytes(given, "password");
  salt = textOrBytes(salt, "salt");
  expectInteger(length, "keylen", 0, 2147483647);
  options = binding.unpolluted(options);
  const option = (short, long, usual) => {
    const [a, b] = [options?.[short], options?.[long]];
    if (a !== undefined) expectInteger(a, short, 0, 4294967295);
    if (b !== undefined) expectInteger(b, long, 0, 4294967295);
    if (a !== undefined && b !== undefined) throw maker("ERR_INCOMPATIBLE_OPTION_PAIR", TypeError, `Option "${short}" cannot be used in combination with option "${long}"`)();
    return (a ?? b) || usual;
  };
  const [N, r, p] = [option("N", "cost", 16384), option("r", "blockSize", 8), option("p", "parallelization", 1)];
  if (options?.maxmem !== undefined) expectInteger(options.maxmem, "maxmem", 0);
  const refused = why => maker("ERR_CRYPTO_INVALID_SCRYPT_PARAMS", RangeError, `Invalid scrypt params: ${reported(6, ...why).message}`)();
  if (N < 2 || (N & (N - 1)) !== 0 || p > (2 ** 30 - 1) / r || (r < 4 && N >= 2 ** (16 * r))) throw refused([133, "INVALID_PARAMETERS"]);
  if (128 * r * (N + p + 1) > (options?.maxmem || 32 << 20)) throw refused([132, "MEMORY_LIMIT_EXCEEDED"]);
  if (length > binding.mostAllocated()) throw new RangeError("Out of memory");
  return mayWait => used(given, password, binding.scrypt(password, salt, Math.log2(N), r, p, length, mayWait));
}

function argon2With(args, mayWait) {
  if (args[4] * 1024 > binding.mostAllocated() || args[3] > binding.mostAllocated()) failed("Argon2");
  return orElse(() => binding.argon2(...args, mayWait), () => failed("Argon2"));
}

const withLength = (f, value) => Object.defineProperty(f, "length", { __proto__: null, value });

/** `name`, which takes a callback after `count` arguments or one less, and `nameSync` */
function both(name, prepare, count, ...noError) {
  const made = {
    [name](...args) {
      const done = args.length > count || typeof args[count - 1] !== "function" ? args[count] : args.splice(count - 1)[0];
      const work = prepare(...args.slice(0, count));
      expectFunction(done, "callback");
      later(done, work, ...noError);
    },
    [name + "Sync"]: (...args) => prepare(...args)(),
  };
  withLength(made[name], count + 1);
  withLength(made[name + "Sync"], count);
  return made;
}

// -- chance --

function randomFillWith(buffer, offset = 0, size = undefined) {
  if (!isBytes(buffer)) throw errors.ERR_INVALID_ARG_TYPE("buf", "an instance of ArrayBuffer or ArrayBufferView", buffer);
  const unit = buffer instanceof Uint8Array ? 1 : (binding.option(buffer, "BYTES_PER_ELEMENT") ?? 1);
  expectNumber(offset, "offset");
  const from = offset * unit, most = Math.min(buffer.byteLength, 2147483647);
  if (!(from >= 0 && from <= most)) throw errors.ERR_OUT_OF_RANGE("offset", `>= 0 && <= ${most}`, from);
  if (size !== undefined) expectNumber(size, "size");
  const count = size === undefined ? buffer.byteLength - from : size * unit;
  if (!(count >= 0 && count <= 2147483647)) throw errors.ERR_OUT_OF_RANGE("size", ">= 0 && <= 2147483647", count);
  if (from + count > buffer.byteLength) throw errors.ERR_OUT_OF_RANGE("size + offset", `<= ${buffer.byteLength}`, from + count);
  return [Math.trunc(from), Math.trunc(count)];
}

function randomFillSync(buffer, offset, size) {
  const [from, count] = randomFillWith(buffer, offset, size);
  binding.fillRandomly(viewOf(buffer).subarray(from, from + count));
  return buffer;
}

function randomFill(buffer, offset, size, done) {
  if (arguments.length < 3 || typeof offset === "function") [offset, size, done] = [0, undefined, offset];
  else if (arguments.length < 4 && typeof size === "function") [size, done] = [undefined, size];
  const [from, count] = randomFillWith(buffer, offset, size);
  expectFunction(done, "callback");
  if (count === 0) return void done(null, buffer);
  later((failure, bytes) => {
    if (bytes && binding.writeToLive(buffer, from, bytes)) done(null, buffer);
    else done(failure ?? fail.operation("The buffer was detached or resized before it was filled"), undefined);
  }, () => binding.randomLater(count));
}

function randomInt(min, max) {
  let done = arguments[2];
  const isAlone = max === undefined || typeof max === "function";
  if (isAlone) [min, max, done] = [0, min, max];
  if (typeof min === "number" && typeof max !== "number") throw errors.ERR_INVALID_ARG_TYPE("max", "a safe integer", max);
  if (typeof min === "number" && done !== undefined) expectFunction(done, "callback");
  if (!Number.isSafeInteger(min)) throw errors.ERR_INVALID_ARG_TYPE("min", "a safe integer", min);
  if (!Number.isSafeInteger(max)) throw errors.ERR_INVALID_ARG_TYPE("max", "a safe integer", max);
  if (max <= min) throw errors.ERR_OUT_OF_RANGE("max", `greater than the value of "min" (${min})`, max);
  const range = max - min;
  if (range > 2 ** 48 - 1) throw errors.ERR_OUT_OF_RANGE(isAlone ? "max" : "max - min", `<= ${2 ** 48 - 1}`, range);
  let n;
  do n = binding.randomNumber();
  while (n >= 2 ** 48 - (2 ** 48 % range));
  if (done === undefined) return min + (n % range);
  binding.nextTick(done, undefined, min + (n % range));
}

function uuid(version, options) {
  if (options !== undefined) expectObject(options, "options");
  const isFresh = options === undefined ? undefined : binding.option(options, "disableEntropyCache");
  if (isFresh !== undefined) errors.expectBoolean(isFresh, "options.disableEntropyCache");
  return binding.uuid(version, isFresh);
}

// -- ciphers --

/** As `Mode` in bun/crypto/cipher.ts numbers them */
const MODES = ["ecb", "cbc", "ctr", "ofb", "cfb", "gcm"];
const CIPHERS = { __proto__: null };
const add = (name, mode, nid, keyLength, blockSize, ivLength, shown = name) => (CIPHERS[name] = { mode, name: shown, nid, keyLength, blockSize, ivLength: ivLength || undefined });
for (const [i, bits] of [128, 192, 256].entries()) {
  for (const [mode, nid] of [["cbc", 419 + 4 * i], ["cfb", 421 + 4 * i], ["ctr", 904 + i], ["ecb", 418 + 4 * i], ["gcm", 895 + 3 * i], ["ofb", 420 + 4 * i]]) {
    if (bits === 192 && mode === "cfb") continue;
    add(`aes-${bits}-${mode}`, mode, nid, bits / 8, /cbc|ecb/.test(mode) ? 16 : 1, { __proto__: null, ecb: 0, gcm: 12 }[mode] ?? 16, mode === "gcm" ? `id-aes${bits}-gcm` : undefined);
  }
}
for (const [mode, nid] of [["cbc", 91], ["cfb", 93], ["ecb", 92]]) add("bf-" + mode, mode, nid, 16, mode === "cfb" ? 1 : 8, 8);
for (const [name, nid, size] of [["des-cbc", 31, 8], ["des-ecb", 29, 8], ["des-ede", 32, 16], ["des-ede-cbc", 43, 16], ["des-ede3", 33, 24], ["des-ede3-cbc", 44, 24]]) {
  add(name, name.endsWith("cbc") ? "cbc" : "ecb", nid, size, 8, name.endsWith("cbc") ? 8 : 0);
}
add("rc2-40-cbc", "cbc", 98, 5, 8, 8);
add("rc2-cbc", "cbc", 37, 16, 8, 8);
add("rc4", "stream", 5, 16);
const takesAnyKey = info => /^(bf|rc)/.test(info.name);
const fits = (info, length) => length === info.keyLength || (length > 0 && takesAnyKey(info));
const ALIASES = { __proto__: null, aes128: "aes-128-cbc", aes192: "aes-192-cbc", aes256: "aes-256-cbc", "3des": "des-ede3-cbc", des3: "des-ede3-cbc", "des-ede3-ecb": "des-ede3" };
const cipherNamed = name => (name.length > 64 ? undefined : (CIPHERS[name] ?? CIPHERS[ALIASES[name.toLowerCase()] ?? name.toLowerCase()]));

function getCipherInfo(which) {
  const options = arguments[1];
  if (options !== undefined) expectObject(options, "options");
  for (const name of ["keyLength", "ivLength"]) if (options?.[name] !== undefined) expectInteger(options[name], "options." + name, 0, 4294967295);
  if (typeof which !== "string" && typeof which !== "number") throw errors.ERR_INVALID_ARG_TYPE("nameOrNid", "of type string or number", which);
  const info = typeof which === "string" ? cipherNamed(which) : Object.values(CIPHERS).find(c => c.nid === which);
  if (!info) return undefined;
  const { keyLength = info.keyLength, ivLength = info.ivLength ?? 0 } = options ?? { __proto__: null };
  if (!fits(info, keyLength) || (info.mode !== "gcm" && ivLength !== (info.ivLength ?? 0))) return undefined;
  return { __proto__: null, ...info, keyLength, ivLength: ivLength || undefined };
}

const badTag = length => maker("ERR_CRYPTO_INVALID_AUTH_TAG", TypeError, `Invalid authentication tag length: ${length}`)();
const isTagLength = n => n === 4 || n === 8 || (n >= 12 && n <= 16);
const unauthentic = () => new Error("Unsupported state or unable to authenticate data");

function encodingIn(options) {
  const encoding = options?.encoding;
  if (encoding != null) expectString(encoding, "options.encoding");
  return encoding;
}

function lengthIn(options, name) {
  const length = options?.[name];
  if (length != null && (typeof length !== "number" || length >>> 0 !== length)) throw errors.ERR_INVALID_ARG_VALUE("options." + name, length);
  return length;
}

const MOST = 2147483647;
const tooBig = (name, length) => fail.range(`The value of "${name} is too big" is out of range. It must be >= 0 and <= ${MOST}. Received ${length}`);

class Cipher {
  #state;
  #block;
  #decrypts;
  #isGcm;
  #tagLength;
  #tag;
  #extra = [];

  constructor(decrypts, name, given, iv, options) {
    expectString(name, "cipher");
    const key = secretOf(given, encodingIn(options));
    iv = iv === null ? Buffer.alloc(0) : bytesOf(iv, "iv");
    const tagLength = lengthIn(options, "authTagLength");
    const info = cipherNamed(name);
    if (!info) throw maker("ERR_CRYPTO_UNKNOWN_CIPHER", Error, "Unknown cipher")();
    this.#isGcm = info.mode === "gcm";
    if (this.#isGcm ? iv.length === 0 || iv.length > 128 : iv.length !== (info.ivLength ?? 0)) throw maker("ERR_CRYPTO_INVALID_IV", TypeError, "Invalid initialization vector")();
    if (this.#isGcm && tagLength != null && !isTagLength(tagLength)) throw badTag(tagLength);
    if (!fits(info, key.length)) throw maker("ERR_CRYPTO_INVALID_KEYLEN", RangeError, "Invalid key length")();
    [this.#decrypts, this.#tagLength, this.#block] = [decrypts, tagLength ?? 16, info.blockSize ?? 1];
    this.#state = takesAnyKey(info) ? binding.newOldCipher(info.name, decrypts, key, iv) : binding.newCipher(MODES.indexOf(info.mode), info.name.includes("aes"), decrypts, key, iv);
    used(given, key);
  }

  #begin() {
    if (this.#extra?.length) binding.authenticate(this.#state, Buffer.concat(this.#extra));
    this.#extra = null;
  }

  update(data, encoding) {
    data = dataOf(data, encoding);
    if (sizeOf(data) > MOST) throw tooBig("data", sizeOf(data));
    if (!this.#state || sizeOf(data) + this.#block > MOST) throw new Error("Trying to add data in unsupported state");
    if (this.#isGcm && sizeOf(data) === 0) return Buffer.alloc(0);
    this.#begin();
    return binding.cipher(this.#state, typeof data === "string" ? Buffer.from(data) : data);
  }

  final() {
    const state = this.#state;
    if (!state) throw maker("ERR_CRYPTO_INVALID_STATE", Error, "Invalid state")();
    this.#begin();
    this.#state = null;
    if (this.#isGcm && this.#decrypts && !(this.#tag && binding.hasTag(state, this.#tag))) throw unauthentic();
    if (this.#isGcm && !this.#decrypts) this.#tag = binding.tag(state).subarray(0, this.#tagLength);
    const last = binding.lastBlock(state);
    if (typeof last === "string") throw stacked(reported(30, { __proto__: null, BAD_DECRYPT: 101, WRONG_FINAL_BLOCK_LENGTH: 123 }[last] ?? 106, last));
    return last;
  }

  setAutoPadding(pads) {
    if (!this.#state) throw fail.state("setAutoPadding");
    binding.setPadding(this.#state, !!pads);
  }

  getAuthTag() {
    if (this.#decrypts || !this.#tag) throw fail.state("getAuthTag");
    return Buffer.from(this.#tag);
  }

  setAuthTag(tag, encoding) {
    tag = bytesOf(tag, "buffer", encoding);
    if (!this.#state || !this.#isGcm || !this.#decrypts || this.#tag) throw fail.state("setAuthTag");
    if (tag.length !== this.#tagLength) throw badTag(tag.length);
    this.#tag = Buffer.from(tag);
  }

  setAAD(extra, options) {
    const encoding = encodingIn(options);
    lengthIn(options, "plaintextLength");
    extra = bytesOf(extra, "aadbuf", encoding);
    if (extra.byteLength > MOST) throw tooBig("buffer", extra.byteLength);
    if (!this.#state || !this.#isGcm || !this.#extra) throw fail.state("setAAD");
    this.#extra.push(Buffer.from(extra));
  }
}

Object.assign(exports, { fail, reported, stacked, limited, withLength, bytesOf, viewOf, isBytes, dataOf, strictlyEncoded, after, orElse, later, both, digestNamed, isForHashingOnly, HASHER_NAME, expectDigest, cipherNamed, SIZES, isShake });
exports.natives = {
  Hash,
  Hmac,
  Cipher,
  oneShotDigest,
  getCipherInfo,
  getHashes: () => getHashes().slice(),
  getCiphers: () => Object.keys(CIPHERS).filter(name => name !== "rc2-40-cbc"),
  ...both("hkdf", hkdfWith, 5),
  pbkdf2(password, salt, iterations, length, digest, done) {
    later(done, pbkdf2With(password, salt, iterations, length, digest, done, true));
  },
  pbkdf2Sync: (password, salt, iterations, length, digest) => pbkdf2With(password, salt, iterations, length, digest)(),
  ...both("scrypt", scryptWith, 4),
  argon2: (...args) => later(args.pop(), () => argon2With(args, true), undefined),
  argon2Sync: (...args) => argon2With(args),
  randomInt,
  randomFillSync,
  randomFill,
  randomBytes(size, done) {
    expectNumber(size, "size", 0, 2147483647);
    if (done !== undefined) expectFunction(done, "callback");
    return done === undefined ? binding.fillRandomly(Buffer.allocUnsafeSlow(size)) : later(done, () => binding.randomLater(size | 0));
  },
  randomUUID: options => uuid(4, options),
  randomUUIDv7: options => uuid(7, options),
  timingSafeEqual(a, b) {
    for (const [v, name] of [[a, "buf1"], [b, "buf2"]]) if (!isBytes(v)) throw errors.withCode("ERR_INVALID_ARG_TYPE", `The "${name}" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.`);
    if (a.byteLength !== b.byteLength) throw errors.ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH();
    return binding.isSame(a, b);
  },
  secureHeapUsed() {},
  getFips: () => 0,
  setFips(value) {},
  setEngine(id, flags) {
    throw maker("ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED", Error, "Custom engines not supported by BoringSSL")();
  },
};
binding.hastenCrypto(exports.natives);
