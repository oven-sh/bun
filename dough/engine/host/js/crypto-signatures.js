"use strict";
// Signatures, and encryption with RSA.
const errors = require("internal/errors");
const { elements, inside } = require("internal/certificates");
const { fail, reported, limited, bytesOf, dataOf, strictlyEncoded: encoded, after, later, digestNamed, expectDigest, isShake, isForHashingOnly, SIZES } = require("internal/crypto-basics");
const { asymmetric, publicHalf, fromDer, derOf, bitsIn, pem, unsupported } = require("internal/crypto-keys");
const { maker, ERR_INVALID_ARG_TYPE, ERR_INVALID_ARG_VALUE } = errors;

const PKCS1 = 1, NONE = 3, OAEP = 4, PSS = 6;
const NOTHING = { __proto__: null };

function wholeNumber(options, name) {
  const v = options?.[name];
  if (v !== undefined && (typeof v !== "number" || v !== (v | 0))) throw ERR_INVALID_ARG_VALUE("options." + name, v);
  return v;
}

function settings(options) {
  const encoding = typeof options === "object" ? options.dsaEncoding : undefined;
  const all = { __proto__: null, padding: wholeNumber(options, "padding") ?? PKCS1, salt: wholeNumber(options, "saltLength") ?? -2, isPair: encoding === "ieee-p1363" };
  if (encoding !== undefined && encoding !== "der" && !all.isPair) throw ERR_INVALID_ARG_VALUE("options.dsaEncoding", encoding);
  return all;
}

/** Null unless it is PSS */
function saltFor(key, how, { padding, salt }) {
  if (key.kind !== "rsa" && key.kind !== "ec" && key.kind !== "ed25519") throw key.native ? reported(6, 125, "OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE") : unsupported();
  if (key.kind === "ec" && (how < 4 || how > 8)) throw reported(6, 111, "INVALID_DIGEST_TYPE");
  if (key.kind !== "rsa") return null;
  if (padding !== PKCS1 && padding !== PSS) throw reported(6, 109, "ILLEGAL_OR_UNSUPPORTED_PADDING_MODE");
  if (padding === PKCS1 && (how === 0 || how > 14)) throw reported(4, 142, "UNKNOWN_ALGORITHM_TYPE");
  if (padding === PSS && salt < -2) throw reported(6, 118, "INVALID_PSS_SALTLEN");
  return padding === PKCS1 ? null : salt === -1 ? SIZES[how] : salt;
}

const isOnLattice = key => key.kind.startsWith("ml-dsa");
const takesItAll = key => key.kind === "ed25519" || isOnLattice(key);

const digested = (how, data, mayWait) => (mayWait && data.length > 32768 && !isShake(how) ? binding.digestLater(how, data) : binding.digest(how, data, -1));

function signed(key, how, data, all, mayWait) {
  if (isOnLattice(key)) return binding.signOnLattice(key.native, data, all.context ?? Buffer.alloc(0));
  const salt = saltFor(key, how, all);
  const length = salt === -2 ? Math.max(((bitsIn(key.point) + 6) >> 3) - SIZES[how] - 2, -1) : salt && Math.min(salt, 65535);
  return after(binding.sign(key.native, how, length, data, mayWait), signature => {
    if (!signature) throw salt === null ? reported(4, 118, "DIGEST_TOO_BIG_FOR_RSA_KEY") : reported(4, 114, "DATA_TOO_LARGE_FOR_KEY_SIZE");
    return all.isPair && key.kind === "ec" ? binding.pairFrom(signature, (key.curve + 7) >> 3) : signature;
  });
}

function holds(key, how, data, signature, all, mayWait) {
  if (isOnLattice(key)) return binding.verifyOnLattice(key.native, data, all.context ?? Buffer.alloc(0), signature);
  const isPair = all.isPair && key.kind === "ec";
  if (isPair && signature.length !== 2 * ((key.curve + 7) >> 3)) return false;
  const salt = saltFor(key, how, all);
  return salt <= 65535 && binding.verify(key.native, how, salt, data, isPair ? binding.pairTo(signature) : signature, mayWait);
}

class Streaming {
  how;
  state;

  init(name) {
    this.how = digestNamed(name);
    if (this.how === undefined || isForHashingOnly(this.how)) throw fail.digest(name);
    this.state = binding.newHash(this.how);
  }

  update(self, data, encoding) {
    data = dataOf(data, encoding);
    if (!this.state) throw maker("ERR_CRYPTO_INVALID_STATE", Error, "Not initialised")();
    binding.feed(this.state, data);
  }

  finish(key) {
    if (takesItAll(key)) throw maker("ERR_CRYPTO_UNSUPPORTED_OPERATION", Error, "Unsupported crypto operation")();
    if (!this.state) throw maker("ERR_CRYPTO_INVALID_STATE", Error, "Not initialised")();
    const digest = binding.finish(this.state, -1);
    this.state = null;
    return digest;
  }
}

class Sign extends Streaming {
  sign(options, encoding) {
    if (!options) throw maker("ERR_CRYPTO_SIGN_KEY_REQUIRED", Error, "No key provided to sign")();
    const all = settings(options), key = asymmetric(options, true);
    return encoded(signed(key, this.how, this.finish(key), all), encoding);
  }
}

class Verify extends Streaming {
  verify(options, signature, encoding) {
    signature = bytesOf(signature, "signature", encoding);
    const key = asymmetric(options, false), all = settings(options);
    if (all.isPair && key.kind === "ec" && signature.length !== 2 * ((key.curve + 7) >> 3)) throw fail.operation("Malformed signature");
    const digest = this.finish(key);
    return (key.kind !== "rsa" || all.padding === PKCS1 || (all.padding === PSS && all.salt >= -2)) && holds(key, this.how, digest, signature, all);
  }
}

function atOnce(name, data, options, done, isPrivate, signature) {
  if (name != null) errors.expectString(name, "algorithm");
  if (done !== undefined) errors.expectFunction(done, "callback");
  data = Buffer.from(limited(bytesOf(data, "data"), "data"));
  if (isPrivate && !options) throw maker("ERR_CRYPTO_SIGN_KEY_REQUIRED", Error, "No key provided to sign")();
  const all = settings(options ?? NOTHING), context = Object(options) === options ? options.context : undefined;
  if (context !== undefined) bytesOf(context, "context");
  if (!isPrivate) signature = Buffer.from(limited(bytesOf(signature, "signature"), "signature"));
  const key = asymmetric(options, isPrivate);
  const how = name == null ? digestNamed("sha256") : expectDigest(name, "algorithm");
  const work = mayWait => {
    if (context !== undefined) throw fail.operation("Context parameter is unsupported");
    if (takesItAll(key) && name != null) throw reported(6, 101, "COMMAND_NOT_SUPPORTED");
    const message = takesItAll(key) ? data : digested(how, data, mayWait);
    return after(message, it => (isPrivate ? signed(key, how, it, all, mayWait) : holds(key, how, it, signature, all, mayWait)));
  };
  return done === undefined ? work() : later(done, work);
}

function digestIn(name, place) {
  if (name === undefined) return undefined;
  errors.expectString(name, place);
  const how = digestNamed(name);
  if (how === undefined) throw maker("ERR_OSSL_EVP_INVALID_DIGEST", Error, "Invalid digest used")();
  return how;
}

function withRsa(isPrivate, encrypts, mayWait) {
  return (options, buffer) => {
    const { padding: asked, oaepHash, mgf1Hash, encoding, oaepLabel } = Object(options) === options ? options : NOTHING;
    const padding = asked ? +asked | 0 : isPrivate === encrypts ? PKCS1 : OAEP;
    const how = digestIn(oaepHash, "key.oaepHash") ?? digestNamed("sha1"), mask = digestIn(mgf1Hash, "key.mgf1Hash") ?? how;
    const label = oaepLabel === undefined ? Buffer.alloc(0) : limited(bytesOf(oaepLabel, "key.oaepLabel", encoding), "oaepLabel");
    const key = asymmetric(options, isPrivate), data = bytesOf(buffer, "buffer", encoding);
    if (!key.native) throw unsupported();
    if (key.kind === "ed25519" && isPrivate && encrypts) throw reported(6, 101, "COMMAND_NOT_SUPPORTED");
    if (key.kind !== "rsa") throw reported(6, 125, "OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE");
    if (isPrivate && !encrypts && padding === PKCS1) throw maker("ERR_INVALID_ARG_VALUE", TypeError, "RSA_PKCS1_PADDING is no longer supported for private decryption")();
    if (isPrivate === encrypts && (oaepHash ?? mgf1Hash) !== undefined) throw reported(6, 115, "INVALID_PADDING_MODE");
    if (isPrivate === encrypts && label.length > 0) throw reported(6, 114, "INVALID_OPERATION");
    if (padding !== PKCS1 && padding !== NONE && (padding !== OAEP || isPrivate === encrypts)) throw reported(6, 109, "ILLEGAL_OR_UNSUPPORTED_PADDING_MODE");
    const made = isPrivate ? binding.withPrivateRsa(key.native, padding, how, mask, label, data, mayWait) : binding.withPublicRsa(key.native, padding, how, mask, label, data, encrypts);
    return after(made, result => {
      if (result) return result;
      if (!encrypts && data.length !== key.point.length) throw reported(4, 112, "DATA_LEN_NOT_EQUAL_TO_MOD_LEN");
      if (encrypts && (padding !== NONE || data.length > key.point.length)) throw isPrivate ? reported(4, 118, "DIGEST_TOO_BIG_FOR_RSA_KEY") : reported(4, 114, "DATA_TOO_LARGE_FOR_KEY_SIZE");
      if (data.length < key.point.length) throw reported(4, 116, "DATA_TOO_SMALL");
      if (data.compare(key.point) >= 0) throw reported(4, 115, "DATA_TOO_LARGE_FOR_MODULUS");
      throw isPrivate ? reported(4, 133, "OAEP_DECODING_ERROR") : reported(4, 107, "BLOCK_TYPE_IS_NOT_01");
    });
  };
}

/** Signed public key and challenge */
function withSpkac(otherwise, use) {
  return spkac => {
    if (spkac.byteLength === 0) return "";
    if (spkac.byteLength > 2147483647) throw fail.range("spkac is too large");
    try {
      const [signedPart, algorithm, signature] = inside(elements(Buffer.from(bytesOf(spkac).latin1Slice(), "base64"))[0]);
      const [info, challenge] = inside(signedPart);
      return use(fromDer("PUBLIC KEY", info.whole), challenge.body, signedPart.whole, inside(algorithm)[0].body.at(-1), signature.body.subarray(1));
    } catch {
      return otherwise;
    }
  };
}

Object.assign(exports, { digested, signed, holds, decryptLater: withRsa(true, false, true) });
exports.natives = {
  Sign,
  Verify,
  sign: (name, data, key, done) => atOnce(name, data, key, done, true),
  verify(name, data, key, signature) {
    return atOnce(name, data, key, arguments[4], false, signature);
  },
  publicEncrypt: withRsa(false, true),
  publicDecrypt: withRsa(false, false),
  privateEncrypt: withRsa(true, true),
  privateDecrypt: withRsa(true, false),
  certExportChallenge: withSpkac("", (key, challenge) => Buffer.from(challenge)),
  certExportPublicKey: withSpkac("", key => Buffer.from(pem("PUBLIC KEY", derOf(publicHalf(key))))),
  certVerifySpkac: withSpkac(false, (key, challenge, signedPart, last, signature) => {
    const how = digestNamed(key.kind === "rsa" ? { __proto__: null, 5: "sha1", 11: "sha256", 12: "sha384", 13: "sha512" }[last] : { __proto__: null, 1: "sha1", 2: "sha256", 3: "sha384", 4: "sha512" }[last]);
    return holds(key, how, binding.digest(how, signedPart, -1), signature, { __proto__: null, padding: PKCS1 });
  }),
};
for (const name of ["publicEncrypt", "publicDecrypt", "privateEncrypt", "privateDecrypt"]) Object.defineProperty(exports.natives[name], "name", { __proto__: null, value: name });
