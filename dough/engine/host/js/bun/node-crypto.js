// From Bun's src/js/node/crypto by tools/port-node.ts
"use strict";
const { $ERR_INTERNAL_ASSERTION, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_UNKNOWN_ENCODING, $isObject, $natives, $processBindingConstants, $toClass } = require("internal/node-natives");
var StringDecoder = require("string_decoder").StringDecoder, LazyTransform = require("internal/bun/streams/lazy_transform"), { defineCustomPromisifyArgs } = require("internal/bun/promisify"), Writable = require("internal/bun/streams/writable"), { CryptoHasher } = Bun, {
  getCurves,
  getHashes,
  oneShotDigest,
  certVerifySpkac,
  certExportPublicKey,
  certExportChallenge,
  getCiphers,
  getCipherInfo,
  Sign: _Sign,
  sign,
  Verify: _Verify,
  verify,
  Hmac: _Hmac,
  Hash: _Hash,
  ECDH,
  DiffieHellman,
  DiffieHellmanGroup,
  diffieHellman,
  checkPrime,
  checkPrimeSync,
  generatePrime,
  generatePrimeSync,
  Cipher,
  hkdf,
  hkdfSync,
  publicEncrypt,
  publicDecrypt,
  privateEncrypt,
  privateDecrypt,
  KeyObject,
  createSecretKey,
  createPublicKey,
  createPrivateKey,
  generateKey,
  generateKeySync,
  generateKeyPair,
  generateKeyPairSync,
  X509Certificate
} = $natives.createNodeCryptoBinding, {
  pbkdf2,
  pbkdf2Sync,
  randomInt,
  randomUUID,
  randomUUIDv7,
  randomBytes,
  randomFillSync,
  randomFill,
  secureHeapUsed,
  getFips,
  setFips,
  setEngine,
  scrypt,
  scryptSync,
  argon2: _argon2,
  argon2Sync: _argon2Sync
} = $natives.crypto, normalizeEncoding = $natives.normalizeEncoding, timingSafeEqual = $natives.timingSafeEqual, {
  validateFunction,
  validateInteger,
  validateObject,
  validateOneOf,
  validateString,
  validateUint32
} = require("internal/bun/validators"), { deprecate, getDeprecationWarningEmitter } = require("internal/bun/util/deprecate"), StringPrototypeToLowerCase = String.prototype.toLowerCase, kHandle = Symbol("kHandle");
function verifySpkac(spkac, encoding) {
  return certVerifySpkac(getArrayBufferOrView(spkac, "spkac", encoding));
}
function exportPublicKey(spkac, encoding) {
  return certExportPublicKey(getArrayBufferOrView(spkac, "spkac", encoding));
}
function exportChallenge(spkac, encoding) {
  return certExportChallenge(getArrayBufferOrView(spkac, "spkac", encoding));
}
function Certificate() {
  if (!(this instanceof Certificate))
    return new Certificate;
  this.verifySpkac = verifySpkac, this.exportPublicKey = exportPublicKey, this.exportChallenge = exportChallenge;
}
Certificate.prototype = {};
Certificate.verifySpkac = verifySpkac;
Certificate.exportPublicKey = exportPublicKey;
Certificate.exportChallenge = exportChallenge;
var { isAnyArrayBuffer, isArrayBufferView } = require("util/types");
function getArrayBufferOrView(buffer, name, encoding) {
  if (isAnyArrayBuffer(buffer))
    return buffer;
  if (typeof buffer === "string") {
    if (encoding === "buffer")
      encoding = "utf8";
    return Buffer.from(buffer, encoding);
  }
  if (!isArrayBufferView(buffer))
    throw $ERR_INVALID_ARG_TYPE(name, ["string", "ArrayBuffer", "Buffer", "TypedArray", "DataView"], buffer);
  return buffer;
}
var crypto = globalThis.crypto, crypto_exports = {};
crypto_exports.getRandomValues = function getRandomValues(value) {
  return crypto.getRandomValues(value);
};
crypto_exports.constants = $processBindingConstants.crypto;
crypto_exports.KeyObject = KeyObject;
crypto_exports.generateKey = generateKey;
crypto_exports.generateKeySync = generateKeySync;
defineCustomPromisifyArgs(generateKeyPair, ["publicKey", "privateKey"]);
crypto_exports.generateKeyPair = generateKeyPair;
crypto_exports.generateKeyPairSync = generateKeyPairSync;
crypto_exports.createSecretKey = createSecretKey;
crypto_exports.createPublicKey = createPublicKey;
crypto_exports.createPrivateKey = createPrivateKey;
var webcrypto = crypto, _subtle = webcrypto.subtle, maybeEmitDeprecationWarning = getDeprecationWarningEmitter("DEP0198", "Creating SHAKE128/256 digests without an explicit options.outputLength is deprecated.", void 0, (algorithm) => {
  if (algorithm.length !== 8 && algorithm.length !== 9)
    return !1;
  let name = StringPrototypeToLowerCase.call(algorithm);
  return name === "shake128" || name === "shake256" || name === "shake-128" || name === "shake-256";
});
crypto_exports.hash = function hash(algorithm, input, options) {
  if (validateString(algorithm, "algorithm"), typeof input !== "string" && !$isObject(input))
    throw $ERR_INVALID_ARG_TYPE("input", ["Buffer", "TypedArray", "DataView", "string"], input);
  if (options === void 0)
    return maybeEmitDeprecationWarning(algorithm), oneShotDigest(algorithm, input, "hex");
  let outputEncoding, outputLength, hasDigestOptions = !1;
  if (typeof options === "string")
    outputEncoding = options;
  else {
    if (isArrayBufferView(options))
      return CryptoHasher.hash(algorithm, input, options);
    validateObject(options, "options"), outputLength = options.outputLength, outputEncoding = options.outputEncoding, hasDigestOptions = options.functionName !== void 0 || options.customization !== void 0;
  }
  outputEncoding ??= "hex";
  let normalized = outputEncoding;
  if (normalized !== "hex") {
    if (validateString(outputEncoding, "outputEncoding"), normalized = normalizeEncoding(outputEncoding), normalized === void 0)
      if (StringPrototypeToLowerCase.call(outputEncoding) === "buffer")
        normalized = "buffer";
      else
        throw $ERR_INVALID_ARG_VALUE("outputEncoding", outputEncoding);
  }
  if (outputLength !== void 0)
    validateUint32(outputLength, "outputLength");
  else
    maybeEmitDeprecationWarning(algorithm);
  return oneShotDigest(algorithm, input, normalized, outputLength, hasDigestOptions);
};
crypto_exports.pbkdf2 = pbkdf2;
crypto_exports.pbkdf2Sync = pbkdf2Sync;
crypto_exports.hkdf = hkdf;
crypto_exports.hkdfSync = hkdfSync;
crypto_exports.getCurves = getCurves;
crypto_exports.getCipherInfo = getCipherInfo;
crypto_exports.timingSafeEqual = timingSafeEqual;
crypto_exports.webcrypto = webcrypto;
crypto_exports.subtle = _subtle;
crypto_exports.X509Certificate = X509Certificate;
crypto_exports.Certificate = Certificate;
function Sign(algorithm, options) {
  if (!(this instanceof Sign))
    return new Sign(algorithm, options);
  validateString(algorithm, "algorithm"), this[kHandle] = new _Sign, this[kHandle].init(algorithm), Writable.apply(this, [options]);
}
$toClass(Sign, "Sign", Writable);
Object.assign(Sign.prototype, {
  _write: function(chunk, encoding, callback) {
    this.update(chunk, encoding), callback();
  },
  update: function(data, encoding) {
    return this[kHandle].update(void 0, data, encoding), this;
  },
  sign: function(options, encoding) {
    return this[kHandle].sign(options, encoding);
  }
});
crypto_exports.Sign = Sign;
crypto_exports.sign = sign;
function createSign(algorithm, options) {
  return new Sign(algorithm, options);
}
crypto_exports.createSign = createSign;
function Verify(algorithm, options) {
  if (!(this instanceof Verify))
    return new Verify(algorithm, options);
  validateString(algorithm, "algorithm"), this[kHandle] = new _Verify, this[kHandle].init(algorithm), Writable.apply(this, [options]);
}
$toClass(Verify, "Verify", Writable);
Verify.prototype._write = Sign.prototype._write;
Verify.prototype.update = Sign.prototype.update;
Object.assign(Verify.prototype, {
  verify: function(options, signature, sigEncoding) {
    return this[kHandle].verify(options, signature, sigEncoding);
  }
});
crypto_exports.Verify = Verify;
crypto_exports.verify = verify;
function createVerify(algorithm, options) {
  return new Verify(algorithm, options);
}
crypto_exports.createVerify = createVerify;
function Hash(algorithm, options) {
  if (!new.target)
    return new Hash(algorithm, options);
  let handle = new _Hash(algorithm, options);
  if (this[kHandle] = handle, typeof algorithm === "string") {
    if (options != null && (options.functionName !== void 0 || options.customization !== void 0))
      throw Error("Digest method not supported");
    if (typeof options !== "object" || options === null || options.outputLength === void 0)
      maybeEmitDeprecationWarning(algorithm);
  }
  LazyTransform.apply(this, [options]);
}
$toClass(Hash, "Hash", LazyTransform);
Object.assign(Hash.prototype, {
  copy: function(options) {
    return new Hash(this[kHandle], options);
  },
  _transform: function(chunk, encoding, callback) {
    this[kHandle].update(void 0, chunk, encoding, !1), callback();
  },
  _flush: function(callback) {
    this.push(this[kHandle].digest(null, !1)), callback();
  },
  update: function(data, encoding) {
    return this[kHandle].update(void 0, data, encoding), this;
  },
  digest: function(outputEncoding) {
    return this[kHandle].digest(outputEncoding);
  }
});
crypto_exports.Hash = deprecate(Hash, "crypto.Hash constructor is deprecated.", "DEP0179");
crypto_exports.createHash = function createHash(algorithm, options) {
  return new Hash(algorithm, options);
};
function Hmac(hmac, key, options) {
  if (!(this instanceof Hmac))
    return new Hmac(hmac, key, options);
  let handle = new _Hmac(hmac, key, options);
  this[kHandle] = handle, LazyTransform.apply(this, [options]);
}
$toClass(Hmac, "Hmac", LazyTransform);
Object.assign(Hmac.prototype, {
  update: function(data, encoding) {
    return this[kHandle].update(void 0, data, encoding), this;
  },
  digest: function(outputEncoding) {
    return this[kHandle].digest(outputEncoding);
  },
  _transform: function(chunk, encoding, callback) {
    this[kHandle].update(void 0, chunk, encoding, !1), callback();
  },
  _flush: function(callback) {
    this.push(this[kHandle].digest()), callback();
  }
});
crypto_exports.Hmac = deprecate(Hmac, "crypto.Hmac constructor is deprecated.", "DEP0181");
crypto_exports.createHmac = function createHmac(hmac, key, options) {
  return new Hmac(hmac, key, options);
};
crypto_exports.getHashes = getHashes;
crypto_exports.randomInt = randomInt;
crypto_exports.randomFill = randomFill;
crypto_exports.randomFillSync = randomFillSync;
crypto_exports.randomBytes = randomBytes;
crypto_exports.randomUUID = randomUUID;
crypto_exports.randomUUIDv7 = randomUUIDv7;
var kArgon2Types = { __proto__: null, argon2d: 0, argon2i: 1, argon2id: 2 };
function getArgon2BufferSource(buffer, name) {
  if (isAnyArrayBuffer(buffer))
    return buffer;
  if (typeof buffer === "string")
    return Buffer.from(buffer, "utf8");
  if (!isArrayBufferView(buffer))
    throw $ERR_INVALID_ARG_TYPE(name, ["string", "ArrayBuffer", "Buffer", "TypedArray", "DataView"], buffer);
  return buffer;
}
function checkArgon2(algorithm, parameters) {
  validateString(algorithm, "algorithm"), validateOneOf(algorithm, "algorithm", ["argon2d", "argon2i", "argon2id"]);
  let type = kArgon2Types[algorithm];
  validateObject(parameters, "parameters");
  let { parallelism, tagLength, memory, passes } = parameters, MAX_POSITIVE_UINT_32 = 4294967295, message = getArgon2BufferSource(parameters.message, "parameters.message");
  validateInteger(message.byteLength, "parameters.message.byteLength", 0, MAX_POSITIVE_UINT_32);
  let nonce = getArgon2BufferSource(parameters.nonce, "parameters.nonce");
  validateInteger(nonce.byteLength, "parameters.nonce.byteLength", 8, MAX_POSITIVE_UINT_32), validateInteger(parallelism, "parameters.parallelism", 1, 16777215), validateInteger(tagLength, "parameters.tagLength", 4, MAX_POSITIVE_UINT_32), validateInteger(memory, "parameters.memory", 8 * parallelism, MAX_POSITIVE_UINT_32), validateUint32(passes, "parameters.passes", !0);
  let secret = parameters.secret;
  if (secret === void 0)
    secret = new Uint8Array(0);
  else
    secret = getArgon2BufferSource(secret, "parameters.secret"), validateInteger(secret.byteLength, "parameters.secret.byteLength", 0, MAX_POSITIVE_UINT_32);
  let associatedData = parameters.associatedData;
  if (associatedData === void 0)
    associatedData = new Uint8Array(0);
  else
    associatedData = getArgon2BufferSource(associatedData, "parameters.associatedData"), validateInteger(associatedData.byteLength, "parameters.associatedData.byteLength", 0, MAX_POSITIVE_UINT_32);
  return { message, nonce, secret, associatedData, tagLength, passes, parallelism, memory, type };
}
crypto_exports.argon2 = function argon2(algorithm, parameters, callback) {
  parameters = checkArgon2(algorithm, parameters), validateFunction(callback, "callback"), _argon2(parameters.message, parameters.nonce, parameters.parallelism, parameters.tagLength, parameters.memory, parameters.passes, parameters.secret, parameters.associatedData, parameters.type, (err, result) => {
    if (err !== void 0)
      return callback(err);
    callback(null, result);
  });
};
crypto_exports.argon2Sync = function argon2Sync(algorithm, parameters) {
  return parameters = checkArgon2(algorithm, parameters), _argon2Sync(parameters.message, parameters.nonce, parameters.parallelism, parameters.tagLength, parameters.memory, parameters.passes, parameters.secret, parameters.associatedData, parameters.type);
};
crypto_exports.checkPrime = checkPrime;
crypto_exports.checkPrimeSync = checkPrimeSync;
crypto_exports.generatePrime = generatePrime;
crypto_exports.generatePrimeSync = generatePrimeSync;
crypto_exports.secureHeapUsed = secureHeapUsed;
crypto_exports.setEngine = setEngine;
crypto_exports.getFips = getFips;
crypto_exports.setFips = setFips;
Object.defineProperty(crypto_exports, "fips", {
  __proto__: null,
  get: getFips,
  set: setFips
});
for (let rng of ["pseudoRandomBytes", "prng", "rng"])
  Object.defineProperty(crypto_exports, rng, {
    value: deprecate(randomBytes, `crypto.${rng} is deprecated.`, "DEP0115"),
    enumerable: !1,
    configurable: !0
  });
function createDiffieHellman(sizeOrKey, keyEncoding, generator, genEncoding) {
  return new DiffieHellman(sizeOrKey, keyEncoding, generator, genEncoding);
}
crypto_exports.DiffieHellmanGroup = DiffieHellmanGroup;
crypto_exports.getDiffieHellman = crypto_exports.createDiffieHellmanGroup = DiffieHellmanGroup;
crypto_exports.createDiffieHellman = createDiffieHellman;
crypto_exports.DiffieHellman = DiffieHellman;
crypto_exports.diffieHellman = diffieHellman;
ECDH.prototype.setPublicKey = deprecate(ECDH.prototype.setPublicKey, "ecdh.setPublicKey() is deprecated.", "DEP0031");
crypto_exports.ECDH = ECDH;
crypto_exports.createECDH = function createECDH(curve) {
  return new ECDH(curve);
};
{
  let getDecoder = function(decoder, encoding) {
    let normalizedEncoding = normalizeEncoding(encoding);
    if (decoder ||= new StringDecoder(encoding), decoder.encoding !== normalizedEncoding) {
      if (normalizedEncoding === void 0)
        throw $ERR_UNKNOWN_ENCODING(encoding);
      throw $ERR_INTERNAL_ASSERTION("Cannot change encoding");
    }
    return decoder;
  }, Cipheriv = function(cipher, key, iv, options) {
    if (!(this instanceof Cipheriv))
      return new Cipheriv(cipher, key, iv, options);
    this[kHandle] = new Cipher(!1, cipher, key, iv, options), LazyTransform.apply(this, [options]), this._decoder = null;
  }, Decipheriv = function(cipher, key, iv, options) {
    if (!(this instanceof Decipheriv))
      return new Decipheriv(cipher, key, iv, options);
    this[kHandle] = new Cipher(!0, cipher, key, iv, options), LazyTransform.apply(this, [options]), this._decoder = null;
  };
  $toClass(Cipheriv, "Cipheriv", LazyTransform), Object.assign(Cipheriv.prototype, {
    setAutoPadding: function(ap) {
      return this[kHandle].setAutoPadding(ap), this;
    },
    getAuthTag: function() {
      return this[kHandle].getAuthTag();
    },
    setAAD: function(aadbuf, options) {
      return this[kHandle].setAAD(aadbuf, options), this;
    },
    _transform: function(chunk, encoding, callback) {
      this.push(this[kHandle].update(chunk, encoding)), callback();
    },
    _flush: function(callback) {
      try {
        this.push(this[kHandle].final());
      } catch (e) {
        callback(e);
        return;
      }
      callback();
    },
    update: function(data, inputEncoding, outputEncoding) {
      let res = this[kHandle].update(data, inputEncoding);
      if (outputEncoding && outputEncoding !== "buffer")
        return this._decoder = getDecoder(this._decoder, outputEncoding), this._decoder.write(res);
      return res;
    },
    final: function(outputEncoding) {
      let res = this[kHandle].final();
      if (outputEncoding && outputEncoding !== "buffer")
        return this._decoder = getDecoder(this._decoder, outputEncoding), this._decoder.end(res);
      return res;
    }
  }), $toClass(Decipheriv, "Decipheriv", LazyTransform), Object.assign(Decipheriv.prototype, {
    setAutoPadding: Cipheriv.prototype.setAutoPadding,
    setAuthTag: function(tagbuf, encoding) {
      return this[kHandle].setAuthTag(tagbuf, encoding), this;
    },
    setAAD: Cipheriv.prototype.setAAD,
    _transform: Cipheriv.prototype._transform,
    _flush: Cipheriv.prototype._flush,
    update: Cipheriv.prototype.update,
    final: Cipheriv.prototype.final
  }), crypto_exports.Cipheriv = Cipheriv, crypto_exports.Decipheriv = Decipheriv, crypto_exports.createCipheriv = function createCipheriv(cipher, key, iv, options) {
    return new Cipheriv(cipher, key, iv, options);
  }, crypto_exports.createDecipheriv = function createDecipheriv(cipher, key, iv, options) {
    return new Decipheriv(cipher, key, iv, options);
  }, crypto_exports.getCiphers = getCiphers;
}
crypto_exports.scrypt = scrypt;
crypto_exports.scryptSync = scryptSync;
crypto_exports.publicEncrypt = publicEncrypt;
crypto_exports.publicDecrypt = publicDecrypt;
crypto_exports.privateEncrypt = privateEncrypt;
crypto_exports.privateDecrypt = privateDecrypt;
var in_default = crypto_exports;
module.exports = in_default;
