"use strict";
// The Web Cryptography API.
const errors = require("internal/errors");
const { viewOf, isBytes, after, orElse, digestNamed, reported, natives: basics } = require("internal/crypto-basics");
const K = require("internal/crypto-keys");
const { digested, signed, holds, decryptLater, natives: rsa } = require("internal/crypto-signatures");

const DEFAULTS = {
  __proto__: null,
  OperationError: "The operation failed for an operation-specific reason",
  NotSupportedError: "The algorithm is not supported",
  DataError: "Data provided to an operation does not meet requirements",
  InvalidAccessError: "The requested operation is not valid for the provided key",
  SyntaxError: "A required parameter was missing or out-of-range",
};
const failure = (name, message = DEFAULTS[name]) => new DOMException(message, name);
const failedLater = message => binding.withoutPlace(failure("OperationError", message));
const typeError = (message, code = "ERR_INVALID_ARG_TYPE") => binding.coded(new TypeError(message), code);
const unknown = () => failure("NotSupportedError", "Unrecognized algorithm name");
const ownBuffer = bytes => (bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : new Uint8Array(bytes).buffer);
const USAGES = ["encrypt", "decrypt", "sign", "verify", "deriveKey", "deriveBits", "wrapKey", "unwrapKey", "encapsulateKey", "encapsulateBits", "decapsulateKey", "decapsulateBits"];
const internal = Symbol();
const { isView } = ArrayBuffer;

function operation(work) {
  return orElse(work, cause => {
    throw cause instanceof DOMException ? cause : cause.code === "ERR_OUT_OF_RANGE" ? Object.assign(failure("OperationError"), { cause }) : failedLater();
  });
}

// -- what arguments are turned into --

const isSource = v => isBytes(v) && !require("internal/types").isSharedArrayBuffer(isView(v) ? v.buffer : v);

function expectRoom(v) {
  if (v.byteLength >= 2 ** 31) throw failure("OperationError", "Input data is too large");
}

function expectSource(v) {
  if (!isSource(v)) throw new TypeError("Type error");
  expectRoom(v);
}

function source(v) {
  expectSource(v);
  return Buffer.from(viewOf(v));
}

function ranged(most) {
  return v => {
    if (v > most && v === v >>> 0) throw new TypeError("Type error");
    const n = Math.trunc(+v);
    if (!(n >= 0 && n <= most)) throw new TypeError(`Value ${n} is outside the range [0, ${most}]`);
    return n + 0;
  };
}

function cryptoKey(v, name) {
  if (!K.ofCryptoKeys.has(v)) throw typeError(`${name} must be an instance of CryptoKey`);
  return v;
}

const keyFor = (method, at, name, v) => cryptoKey(v, `Argument ${at} ('${name}') to SubtleCrypto.${method}`);

function bigInteger(v) {
  if (!(v instanceof Uint8Array)) throw new TypeError("Type error");
  expectRoom(v);
  return new Uint8Array(v);
}

const [octet, short, long] = [255, 65535, 4294967295].map(ranged);
const hash = v => normalized(v, "digest");
const text = v => `${v}`;
const optional = convert => Object.assign((v, name) => convert(v, name), { isOptional: true });
const TYPES = new Map([
  [source, "(ArrayBufferView or ArrayBuffer)"], [octet, "octet"], [short, "unsigned short"], [long, "unsigned long"],
  [hash, "(object or DOMString)"], [text, "DOMString"], [bigInteger, "Uint8Array"], [cryptoKey, "CryptoKey"],
]);
const missing = (member, type) => typeError(`Member ${member} is required and must be an instance of ${type}`, "ERR_MISSING_OPTION");

function formatFor(method, v) {
  if (["raw", "raw-public", "raw-seed", "raw-secret", "pkcs8", "spki", "jwk"].includes((v = `${v}`))) return v;
  throw typeError(`Failed to execute '${method}' on 'SubtleCrypto': 1st argument '${v}' is not a valid enum value of type KeyFormat.`, "ERR_INVALID_ARG_VALUE");
}

function listOf(v, convert) {
  if (Object(v) !== v) throw typeError("Value is not a sequence");
  if (typeof v[Symbol.iterator] !== "function") throw new TypeError("Type error");
  const all = [];
  for (const one of v) all.push(convert(one));
  return all;
}

function usagesOf(v) {
  const all = listOf(v, usage => {
    if (typeof usage !== "string") throw new TypeError("value must be a string");
    if (!USAGES.includes(usage)) throw new TypeError("value must be enumeration (string)");
    return usage;
  });
  return USAGES.filter(u => all.includes(u));
}

const DICTIONARIES = {
  __proto__: null, "RSA-PSS": "RsaPssParams", ECDSA: "EcdsaParams", ECDH: "EcdhKeyDeriveParams", X25519: "X25519Params", HKDF: "HkdfParams",
  PBKDF2: "Pbkdf2Params", "AES-CBC": "AesCbcCfbParams", "AES-CFB-8": "AesCbcCfbParams", "AES-CTR": "AesCtrParams", "AES-GCM": "AesGcmParams",
  "ChaCha20-Poly1305": "AeadParams",
};

function dictionaryFor(name, what) {
  if (!/^(generateKey|importKey|length)$/.test(what)) return DICTIONARIES[name];
  if (name.startsWith("RS")) return what === "importKey" ? "RsaHashedImportParams" : "RsaHashedKeyGenParams";
  return name === "HMAC" ? "HmacKeyParams" : name.startsWith("EC") ? "EcKeyParams" : "AesKeyParams";
}

function normalized(given, what) {
  if (Object(given) !== given) given = { __proto__: null, name: `${given}` };
  if (given.name === undefined) throw missing("CryptoAlgorithmParameters.name", "DOMString");
  const name = NAMES.get(`${given.name}`.toLowerCase());
  const members = ALGORITHMS[name]?.takes[what];
  if (!members) throw /^rsaes-pkcs1-v1_5$/i.test(given.name) ? failure("NotSupportedError", "RSAES-PKCS1-v1_5 support is deprecated") : unknown();
  const result = { __proto__: null, name };
  for (const [member, convert] of Object.entries(members)) {
    const value = given[member];
    if (value !== undefined) result[member] = convert === hash ? value : convert(value, member === "public" && `Member ${DICTIONARIES[name]}.publicKey`);
    else if (!Object.hasOwn(convert, "isOptional")) throw missing(`${dictionaryFor(name, what)}.${member === "public" ? "publicKey" : member}`, TYPES.get(convert));
  }
  if (members.hash === hash) result.hash = hash(result.hash);
  return result;
}

// -- keys --

const states = errors.hiddenField();

class CryptoKey {
  constructor() {
    throw errors.ERR_ILLEGAL_CONSTRUCTOR();
  }
  get type() {
    return K.ofCryptoKeys.get(this).type;
  }
  get extractable() {
    return states.get(this).extractable;
  }
  get algorithm() {
    return (states.get(this).shown ??= structuredClone(states.get(this).algorithm));
  }
  [binding.comparesAs](other) {
    const [a, b] = [states.get(this), states.get(other)];
    if (!a || !b) return a === b;
    const about = s => JSON.stringify([s.extractable, [...s.usages].sort(), s.algorithm.name, s.algorithm.hash?.name]);
    const object = key => K.objectFor(K.ofCryptoKeys.get(key));
    return about(a) === about(b) && object(this)[binding.comparesAs](object(other));
  }
  [binding.cloneAs]() {
    if (!states.has(this)) return;
    const { algorithm, extractable, usages } = states.get(this);
    return made(K.ofCryptoKeys.get(this), algorithm, extractable, usages);
  }
  [binding.privateName("carryAs")](isKept) {
    const { algorithm, extractable, usages } = states.get(this) ?? { __proto__: null };
    return algorithm && (extractable || !isKept) ? ["webcrypto", K.carried(K.ofCryptoKeys.get(this)), algorithm, extractable, usages] : undefined;
  }
  [Symbol.for("nodejs.util.inspect.custom")](depth, options, inspect = require("internal/bun/util/inspect").inspect) {
    if (!states.has(this)) return this;
    const { algorithm, extractable, usages } = states.get(this);
    return depth < 0 ? this : "CryptoKey " + inspect({ type: K.ofCryptoKeys.get(this).type, extractable, algorithm: structuredClone(algorithm), usages }, { ...options, depth: options.depth == null ? null : options.depth - 1 });
  }
  get usages() {
    return (states.get(this).listed ??= [...states.get(this).usages]);
  }
}

Object.defineProperty(CryptoKey.prototype[Symbol.for("nodejs.util.inspect.custom")], "name", { __proto__: null, value: "anonymous" });

function made(key, algorithm, extractable, usages) {
  const result = Object.create(CryptoKey.prototype);
  K.ofCryptoKeys.set(result, key);
  states.set(result, { __proto__: null, algorithm: { __proto__: null, ...algorithm }, extractable, usages });
  return result;
}

exports.revive = (key, algorithm, extractable, usages) => made(K.arrived(...key), normalized(algorithm.name, ALGORITHMS[algorithm.name]?.takes.exportKey ? "exportKey" : "importKey") && algorithm, extractable, usagesOf(usages));

function allow(usages, allowed, name, article = /^(HKDF|PBKDF2|RSA$|Cha)/.test(name) ? "a " : "an ") {
  if (usages.some(u => !allowed.includes(u))) throw failure("SyntaxError", `Unsupported key usage for ${article}${name} key`);
}

const invalid = () => failure("DataError", "Invalid keyData");

function checkUse(jwk, use, usages) {
  if (usages.length > 0 && jwk.use !== undefined && jwk.use !== use) throw failure("DataError", 'Invalid JWK "use" Parameter');
}

function checkAlg(jwk, alg) {
  if (jwk.alg !== undefined && alg !== undefined && ![alg].flat().includes(jwk.alg)) throw failure("DataError", 'JWK "alg" does not match the requested algorithm');
}

function checkJwk(jwk, kty, use, extractable, usages) {
  if (jwk.kty !== kty) throw jwk.kty === undefined ? invalid() : failure("DataError", 'Invalid JWK "kty" Parameter');
  checkUse(jwk, use, usages);
  if (jwk.key_ops && new Set(jwk.key_ops).size < jwk.key_ops.length) throw failure("DataError", "Duplicate key operation");
  if (jwk.key_ops && usages.some(u => !jwk.key_ops.includes(u))) throw failure("DataError", "Key operations and usage mismatch");
  if (jwk.ext === false && extractable) throw failure("DataError", 'JWK "ext" Parameter and extractable mismatch');
}

const isBase64 = s => /^[\w-]*=*$/.test(s) && s.replace(/=+$/, "").length % 4 !== 1;

function cannotImport(name, format) {
  if (format === "pkcs8" || format === "spki" || format === "jwk") return failure("NotSupportedError");
  return failure("NotSupportedError", `Unable to import ${name} using ${name.startsWith("RSA") && format !== "raw-seed" ? "raw" : format} format`);
}

/** Null if it cannot be decoded. */
function secretIn(format, data, name, use, algFor, extractable, usages) {
  if (format === "raw" || format === "raw-secret") return data;
  if (format !== "jwk") throw cannotImport(name, format);
  checkJwk(data, "oct", use, extractable, usages);
  if (data.k === undefined) throw invalid();
  const bytes = isBase64(data.k) ? Buffer.from(data.k, "base64url") : null;
  checkAlg(data, algFor(bytes));
  return bytes;
}

function checkPairJwk(jwk, kty, use, alg, { name, namedCurve }, extractable, usages) {
  checkUse(jwk, use, usages);
  if (kty !== "EC") checkAlg(jwk, kty === "RSA" ? (alg ?? []) : alg);
  if (kty !== "RSA" && jwk.crv === undefined) throw invalid();
  if (kty === "EC" && jwk.crv !== namedCurve) throw failure("DataError", 'JWK "crv" does not match the requested algorithm');
  if (kty === "OKP" && jwk.crv !== name) throw failure("DataError", 'JWK "crv" Parameter and algorithm name mismatch');
  checkAlg(jwk, alg);
  orElse(() => checkJwk(jwk, kty, use, extractable, usages), () => {
    throw invalid();
  });
  const parts = kty === "RSA" ? ["n", "e", "d", "p", "q", "dp", "dq", "qi"] : ["x", "y", "d"];
  if (parts.some(part => jwk[part] === "" || (kty !== "OKP" && !isBase64(jwk[part] ?? "")))) throw invalid();
}

/** It may have the public key behind it. */
function seedIn({ d, x = "" }) {
  const all = Buffer.from(d, "base64url");
  return all.length === 64 && all.subarray(32).equals(Buffer.from(x, "base64url")) ? all.subarray(0, 32).toString("base64url") : d;
}

/** A family of algorithms with two keys. `describe` says what a key is, or throws if it is not what was asked for. */
function withPairs({ kind, kty, use, forPublic, forPrivate, takes, alg, generate, describe, ...operations }) {
  const allowed = type => (type === "public" ? forPublic : forPrivate);
  return {
    takes: { exportKey: {}, ...takes },
    forPublic,
    alg,
    ...operations,
    generateKey(algorithm, extractable, usages) {
      if ((kty === "EC" || kty === "OKP") && usages.some(u => !forPublic.includes(u) && !forPrivate.includes(u))) throw failure("SyntaxError");
      allow(usages, [...forPublic, ...forPrivate], kind === "rsa" ? "RSA" : algorithm.name);
      const check = generate(algorithm);
      if (!usages.some(u => forPrivate.includes(u))) throw failure("SyntaxError", "Usages cannot be empty when creating a key.");
      return after(operation(check), key => {
        const shown = describe(key, algorithm);
        return { privateKey: made(key, shown, extractable, usages.filter(u => forPrivate.includes(u))), publicKey: made(K.publicHalf(key), shown, true, usages.filter(u => forPublic.includes(u))) };
      });
    },
    importKey(format, data, algorithm, extractable, usages) {
      const isRaw = (format === "raw" || format === "raw-public" || format === "raw-secret") && kind !== "rsa";
      if (!isRaw && format !== "spki" && format !== "pkcs8" && format !== "jwk" && format !== "held") throw cannotImport(algorithm.name, format);
      const type = format === "held" ? data.type : format === "pkcs8" || (format === "jwk" && data.d !== undefined) ? "private" : "public";
      allow(usages, allowed(type), algorithm.name);
      if (format === "jwk") {
        const ofCurve = { __proto__: null, "P-256": "ES256", "P-384": "ES384", "P-521": "ES512" }[data.crv];
        checkPairJwk(data, kty, use, kind === "ed25519" ? ["Ed25519", "EdDSA"] : algorithm.name === "ECDSA" ? ofCurve : alg(algorithm), algorithm, extractable, usages);
      }
      if (kind === "ec" && !CURVES.includes(algorithm.namedCurve)) throw invalid();
      if (kind === "ed25519" && format === "jwk" && data.d !== undefined) data.d = seedIn(data);
      let key = format === "held" ? data : null;
      try {
        key ??= isRaw ? K.fromRaw(type, kind, K.curveNamed(algorithm.namedCurve), data) : format === "jwk" ? K.fromJwk(data, false) : K.fromWholeDer(type, data);
      } catch {}
      if (!key) throw invalid();
      if (key.kind !== kind) throw failure("DataError", "Invalid key type");
      return made(key, describe(key, algorithm), extractable, usages);
    },
  };
}

const digestFor = algorithm => digestNamed(algorithm.hash.name);
const shortHash = ({ hash }) => (hash.name.startsWith("SHA3") ? undefined : hash.name.slice(4));
const suffixed = (prefix, a) => shortHash(a) && prefix + shortHash(a);

function signatures(padding, options = () => ({})) {
  const prepared = (algorithm, key, data, use) => {
    const how = algorithm.name === "Ed25519" ? digestNamed("sha512") : digestFor(algorithm.hash ? algorithm : states.get(key).algorithm);
    const all = { __proto__: null, padding, isPair: true, ...options(algorithm) };
    return after(algorithm.name === "Ed25519" ? Buffer.from(data) : digested(how, data, true), message => use(K.ofCryptoKeys.get(key), how, message, all));
  };
  return {
    sign: (algorithm, key, data) => prepared(algorithm, key, data, (k, how, message, all) => signed(k, how, message, all, true)),
    verify(algorithm, key, signature, data) {
      const claimed = Buffer.from(signature);
      return prepared(algorithm, key, data, (k, how, message, all) => holds(k, how, message, claimed, all, true));
    },
  };
}

function rsaFamily(use, forPublic, forPrivate, alg, takes, operations) {
  return withPairs({
    kind: "rsa", kty: "RSA", use, forPublic, forPrivate, alg, ...operations,
    takes: { generateKey: { modulusLength: long, publicExponent: bigInteger, hash }, importKey: { hash }, ...takes },
    generate(a) {
      const e = K.toBig(a.publicExponent);
      if (e < 3n || e % 2n === 0n || a.modulusLength < 512 || a.modulusLength > 16384) throw failure("OperationError");
      return () => K.generated("rsa", a.modulusLength, e, true);
    },
    describe: (key, a) => ({ name: a.name, modulusLength: K.bitsIn(key.point), publicExponent: new Uint8Array(key.exponent), hash: a.hash }),
  });
}

const CURVES = ["P-256", "P-384", "P-521"];

function curveFor({ namedCurve }) {
  if (!CURVES.includes(namedCurve)) throw failure("NotSupportedError");
  return K.curveNamed(namedCurve);
}

function ecFamily(use, forPublic, forPrivate, takes, operations) {
  return withPairs({
    kind: "ec", kty: "EC", use, forPublic, forPrivate, alg() {}, ...operations,
    takes: { generateKey: { namedCurve: text }, importKey: { namedCurve: text }, ...takes },
    generate: a => (curve => () => K.generated("ec", curve))(curveFor(a)),
    describe(key, a) {
      if (key.curve !== K.curveNamed(a.namedCurve)) throw failure("DataError", "Named curve mismatch");
      return { name: a.name, namedCurve: a.namedCurve };
    },
  });
}

function okpFamily(label, use, forPublic, forPrivate, takes, operations) {
  const kind = label.toLowerCase();
  const alg = () => (kind === "ed25519" ? label : undefined);
  return withPairs({ kind, kty: "OKP", use, forPublic, forPrivate, alg, ...operations, takes: { generateKey: {}, importKey: {}, ...takes }, generate: () => () => K.generated(kind), describe: () => ({ name: label }) });
}

function latticeIn(format, data, name, use, extractable, usages) {
  if (format !== "jwk") return;
  checkJwk(data, "AKP", use, extractable, usages);
  if (data.alg === undefined || data.pub === undefined) throw invalid();
  if (data.alg !== name) throw failure("DataError", 'JWK "alg" Parameter and algorithm name mismatch');
}

function latticeFamily(name, use, forPublic, forPrivate, takes, operations) {
  const kind = name.toLowerCase();
  const read = (format, type, data) => {
    if (format === "spki" || format === "pkcs8") return K.fromWholeDer(type, data);
    return K.fromRaw(type, kind, undefined, format === "jwk" ? Buffer.from(data.priv ?? data.pub, "base64url") : data);
  };
  return {
    ...withPairs({ forPublic, forPrivate, alg() {}, takes: { generateKey: {}, importKey: {}, ...takes }, generate: () => () => K.generated(kind), describe: () => ({ name }) }),
    ...operations,
    importKey(format, data, algorithm, extractable, usages) {
      if (format === "raw" || format === "raw-secret") throw cannotImport(name, format);
      latticeIn(format, data, name, use, extractable, usages);
      const type = format === "held" ? data.type : format === "pkcs8" || format === "raw-seed" || (format === "jwk" && data.priv !== undefined) ? "private" : "public";
      allow(usages, type === "public" ? forPublic : forPrivate, name, "a ");
      let key = format === "held" ? data : null, cause;
      try {
        key ??= read(format, type, data);
      } catch (e) {
        if (e.code === "ERR_OSSL_EVP_PRIVATE_KEY_WAS_NOT_SEED" && K.hasOnlyExpandedKey(data)) throw failure("NotSupportedError", `Importing an ${name.slice(0, 6)} PKCS#8 key without a seed is not supported`);
        cause = e.code?.startsWith("ERR_OSSL_EVP_") ? e : undefined;
      }
      if (!key) throw new DOMException("Invalid keyData", { name: "DataError", cause: cause ?? reported(6, 102, "DECODE_ERROR") });
      if (key.kind !== kind) throw failure("DataError", "Invalid key type");
      if (format === "jwk" && !key.point.equals(Buffer.from(data.pub, "base64url"))) throw invalid();
      return made(key, { name }, extractable, usages);
    },
  };
}

function contextIn({ context = Buffer.alloc(0) }) {
  if (context.length > 255) throw binding.coded(new RangeError("context string must be at most 255 bytes"), "ERR_OUT_OF_RANGE");
  return context;
}

const nativeOf = key => K.ofCryptoKeys.get(key).native;
const mlDsa = name =>
  latticeFamily(name, "sig", ["verify"], ["sign"], { sign: { context: optional(source) }, verify: { context: optional(source) } }, {
    sign: (a, key, data) => binding.signOnLattice(nativeOf(key), data, contextIn(a)),
    verify: (a, key, signature, data) => binding.verifyOnLattice(nativeOf(key), data, contextIn(a), signature),
  });
const mlKem = name => latticeFamily(name, "enc", ["encapsulateKey", "encapsulateBits"], ["decapsulateKey", "decapsulateBits"], { encapsulate: {}, decapsulate: {} });

function agree(algorithm, key, length) {
  const [mine, theirs] = [states.get(key).algorithm, states.get(algorithm.public).algorithm];
  if (algorithm.public.type !== "public") throw failure("InvalidAccessError");
  if (theirs.name !== mine.name) throw failure("InvalidAccessError", "key algorithm mismatch");
  if (theirs.namedCurve !== mine.namedCurve) throw failure("InvalidAccessError", "Named curve mismatch");
  return after(require("internal/crypto-agreement").agreed(K.ofCryptoKeys.get(key), K.ofCryptoKeys.get(algorithm.public), true), all => {
    if (length === null) return all;
    if (length > all.length * 8) throw failedLater("derived bit length is too small");
    const part = all.subarray(0, (length + 7) >> 3);
    if (length % 8 !== 0) part[part.length - 1] &= 255 << (8 - (length % 8));
    return part;
  });
}

// -- with one key --

const secret = key => K.ofCryptoKeys.get(key).bytes;

const NO_LENGTH = "Cannot get key length from derivedKeyType";

function aesLength({ length }, complaint) {
  if (length !== 128 && length !== 192 && length !== 256) throw failure("OperationError", complaint);
  return length;
}

function aes(mode, allowed, takes, operations) {
  const alg = a => `A${a.length}${mode}`;
  return {
    takes: { generateKey: { length: short }, importKey: {}, exportKey: {}, length: { length: short }, ...takes },
    alg,
    ...operations,
    length: a => aesLength(a, NO_LENGTH),
    generateKey(algorithm, extractable, usages) {
      allow(usages, allowed, "AES");
      return made(K.secretKey(basics.randomBytes(aesLength(algorithm) >> 3)), algorithm, extractable, usages);
    },
    importKey(format, data, { name }, extractable, usages) {
      allow(usages, allowed, "AES");
      const bytes = orElse(() => secretIn(format, data, name, "enc", b => alg({ length: b?.length * 8 }), extractable, usages), e => {
        if (e.name !== "DataError") throw e;
      });
      if (![16, 24, 32].includes(bytes?.length)) throw failure("DataError");
      return made(K.secretKey(bytes), { name, length: bytes.length * 8 }, extractable, usages);
    },
  };
}

const cipherFor = (mode, decrypts, key, iv) => new basics.Cipher(decrypts, `aes-${secret(key).length * 8}-${mode}`, secret(key), iv);
const NOTHING = new Uint8Array(0);
const bothWays = run => ({ encrypt: (...args) => run(false, ...args), decrypt: (...args) => run(true, ...args) });

function sealed(how, decrypts, key, iv, additionalData, data, tagLength) {
  return after(binding.seal(how, decrypts, secret(key), iv, additionalData, data, tagLength >> 3), result => {
    if (result === null) throw failedLater();
    return result;
  });
}

function cbc(decrypts, { iv }, key, data) {
  if (iv.length !== 16) throw failure("OperationError", "algorithm.iv must contain exactly 16 bytes");
  return sealed(0, decrypts, key, iv, NOTHING, data, 0);
}

function cfb8(decrypts, { iv }, key, data) {
  if (iv.length !== 16) throw failure("OperationError", "algorithm.iv must contain exactly 16 bytes");
  return binding.cipher(binding.newCipher(6, true, decrypts, secret(key), iv), data);
}

function ctr(decrypts, { counter, length }, key, data) {
  if (counter.length !== 16 || length === 0 || length > 128) throw failure("OperationError");
  const low = BigInt.asUintN(length, K.toBig(counter)), room = 2n ** BigInt(length);
  if (BigInt((data.length + 15) >> 4) > room) throw failedLater();
  const first = (room - low) * 16n < data.length ? Number(room - low) * 16 : data.length;
  return Buffer.concat([cipherFor("ctr", decrypts, key, counter).update(data.subarray(0, first)), cipherFor("ctr", decrypts, key, K.fromBig(K.toBig(counter) - low, 16)).update(data.subarray(first))]);
}

function gcm(decrypts, { iv, additionalData = NOTHING, tagLength = 128 }, key, data) {
  if (![32, 64, 96, 104, 112, 120, 128].includes(tagLength)) throw failure("OperationError", `${tagLength} is not a valid AES-GCM tag length`);
  if (decrypts && data.length < tagLength >> 3) throw failure("OperationError");
  return sealed(1, decrypts, key, iv, additionalData, data, tagLength);
}

function chacha(decrypts, { iv, additionalData = NOTHING, tagLength = 128 }, key, data) {
  if (iv.length !== 12) throw failure("OperationError", "algorithm.iv must contain exactly 12 bytes");
  if (tagLength !== 128) throw failure("OperationError", `${tagLength} is not a valid ChaCha20-Poly1305 tag length`);
  return sealed(2, decrypts, key, iv, additionalData, data, tagLength);
}

function wrapped(wraps) {
  return (algorithm, key, data) => {
    const result = binding.wrap(secret(key), data, wraps);
    if (result == null) throw failure("OperationError");
    return result;
  };
}

function macLength(a) {
  if (a.length === 0) throw new TypeError(NO_LENGTH);
  return a.length ?? { __proto__: null, "SHA-384": 1024, "SHA-512": 1024, "SHA3-256": 1088, "SHA3-384": 832, "SHA3-512": 576 }[a.hash.name] ?? 512;
}

const mac = (key, data) => binding.mac(digestFor(states.get(key).algorithm), secret(key), data);

function stretching(takes, run) {
  return {
    takes: { importKey: {}, deriveBits: takes, length: {} },
    length: () => null,
    importKey(format, bytes, { name }, extractable, usages) {
      if (format !== "raw" && format !== "raw-secret" && format !== "raw-public") throw cannotImport(name, format);
      allow(usages, ["deriveKey", "deriveBits"], name);
      if (extractable) throw failure("SyntaxError", `${name} keys are not extractable`);
      return made(K.secretKey(bytes), { name }, false, usages);
    },
    deriveBits(algorithm, key, length) {
      if (length === null) throw failure("OperationError", "length cannot be null");
      if (length % 8 !== 0) throw failure("OperationError", "length must be a multiple of 8");
      return run(digestFor(algorithm), secret(key), algorithm, length / 8);
    },
  };
}

const oaep = run => (a, key, data) => run({ __proto__: null, key: K.objectFor(K.ofCryptoKeys.get(key)), oaepHash: states.get(key).algorithm.hash.name, oaepLabel: a.label }, Buffer.from(data));
const SIGNS = { sign: {}, verify: {} }, DERIVES = ["deriveKey", "deriveBits"], CIPHERS = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];
const twice = members => ({ encrypt: members, decrypt: members });
const ALGORITHMS = {
  __proto__: null,
  ...Object.fromEntries(["SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512", "SHA3-256", "SHA3-384", "SHA3-512"].map(name => [name, { takes: { digest: {} } }])),
  "RSASSA-PKCS1-v1_5": rsaFamily("sig", ["verify"], ["sign"], a => suffixed("RS", a), SIGNS, signatures(1)),
  "RSA-PSS": rsaFamily("sig", ["verify"], ["sign"], a => suffixed("PS", a), { sign: { saltLength: long }, verify: { saltLength: long } }, signatures(6, a => ({ salt: a.saltLength }))),
  "RSA-OAEP": rsaFamily("enc", ["encrypt", "wrapKey"], ["decrypt", "unwrapKey"], a => suffixed("RSA-OAEP-", a)?.replace(/-1$/, ""), twice({ label: optional(source) }), {
    encrypt: oaep(rsa.publicEncrypt),
    decrypt: oaep(decryptLater),
  }),
  ECDSA: ecFamily("sig", ["verify"], ["sign"], { sign: { hash }, verify: { hash } }, signatures()),
  ECDH: ecFamily("enc", [], DERIVES, { deriveBits: { public: cryptoKey } }, { deriveBits: agree }),
  Ed25519: okpFamily("Ed25519", "sig", ["verify"], ["sign"], SIGNS, signatures()),
  X25519: okpFamily("X25519", "enc", [], DERIVES, { deriveBits: { public: cryptoKey } }, { deriveBits: agree }),
  ...Object.fromEntries(["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"].map(name => [name, mlDsa(name)])),
  ...Object.fromEntries(["ML-KEM-768", "ML-KEM-1024"].map(name => [name, mlKem(name)])),
  "AES-CBC": aes("CBC", CIPHERS, twice({ iv: source }), bothWays(cbc)),
  "AES-CFB-8": aes("CFB8", CIPHERS, twice({ iv: source }), bothWays(cfb8)),
  "AES-CTR": aes("CTR", CIPHERS, twice({ counter: source, length: octet }), bothWays(ctr)),
  "AES-GCM": aes("GCM", CIPHERS, twice({ additionalData: optional(source), iv: source, tagLength: optional(octet) }), bothWays(gcm)),
  "AES-KW": aes("KW", ["wrapKey", "unwrapKey"], { wrapKey: {}, unwrapKey: {} }, { wrapKey: wrapped(true), unwrapKey: wrapped(false) }),
  "ChaCha20-Poly1305": {
    takes: { generateKey: {}, importKey: {}, exportKey: {}, length: {}, ...twice({ additionalData: optional(source), iv: source, tagLength: optional(octet) }) },
    alg: () => "C20P",
    length: () => 256,
    ...bothWays(chacha),
    generateKey: (a, extractable, usages) => (allow(usages, CIPHERS, a.name), made(K.secretKey(basics.randomBytes(32)), a, extractable, usages)),
    importKey(format, data, a, extractable, usages) {
      allow(usages, CIPHERS, a.name);
      if (format === "raw") throw failure("NotSupportedError");
      const bytes = secretIn(format, data, a.name, "enc", () => "C20P", extractable, usages);
      if (bytes === null) throw invalid();
      if (bytes.length !== 32) throw failure("DataError", "Invalid key length");
      return made(K.secretKey(bytes), a, extractable, usages);
    },
  },
  HMAC: {
    takes: { generateKey: { hash, length: optional(long) }, importKey: { hash, length: optional(long) }, length: { hash, length: optional(long) }, exportKey: {}, ...SIGNS },
    alg: a => suffixed("HS", a),
    length: macLength,
    generateKey(a, extractable, usages) {
      allow(usages, ["sign", "verify"], "HMAC");
      if (a.length === 0 || a.length % 8 > 0) throw failure("OperationError");
      return made(K.secretKey(basics.randomBytes(macLength(a) / 8)), { name: a.name, hash: a.hash, length: macLength(a) }, extractable, usages);
    },
    importKey(format, data, a, extractable, usages) {
      allow(usages, ["sign", "verify"], "HMAC", "");
      if (a.length === 0) throw failure("DataError", "HmacImportParams.length cannot be 0");
      if (a.length % 8 > 0) throw failure("NotSupportedError", "Unsupported HmacImportParams.length");
      const bytes = secretIn(format, data, a.name, "sig", () => suffixed("HS", a) ?? [], extractable, usages);
      if (!bytes?.length) throw failure("DataError", "Zero-length key is not supported");
      if (a.length !== undefined && a.length !== bytes.length * 8) throw failure("DataError", "Invalid key length");
      return made(K.secretKey(bytes), { name: a.name, hash: a.hash, length: bytes.length * 8 }, extractable, usages);
    },
    sign: (a, key, data) => mac(key, data),
    verify: (a, key, signature, data) => (claimed => after(mac(key, data), made => binding.isSame(made, claimed)))(Buffer.from(signature)),
  },
  HKDF: stretching({ hash, info: source, salt: source }, (how, key, a, length) => {
    if (a.info.length > 1024) throw failure("OperationError", "algorithm.info must be at most 1024 bytes");
    return binding.hkdf(how, key, a.salt, a.info, length);
  }),
  PBKDF2: stretching({ hash, iterations: long, salt: source }, (how, key, a, length) => {
    if (a.iterations === 0) throw failedLater();
    return binding.pbkdf2(how, key, a.salt, a.iterations, length, true);
  }),
};
const bare = (o, convert = v => v) => ({ __proto__: null, ...Object.fromEntries(Object.entries(o).map(([name, v]) => [name, convert(v)])) });
for (const [name, all] of Object.entries(ALGORITHMS)) ALGORITHMS[name] = bare({ ...all, takes: bare(all.takes, members => bare(members)) });
const NAMES = new Map(Object.keys(ALGORITHMS).map(name => [name.toLowerCase(), name]));

// -- the operations --

function permitted(key, algorithm, usage, refusal = `Unable to use this key to ${usage}`) {
  if (states.get(key).algorithm.name !== algorithm.name) throw failure("InvalidAccessError", "Key algorithm mismatch");
  if (!states.get(key).usages.includes(usage)) throw failure("InvalidAccessError", refusal);
  fitting(key, usage);
}

function fitting(key, usage) {
  const { type } = K.ofCryptoKeys.get(key),
    wanted = /^(verify|enc|wrap)/.test(usage) ? "public" : "private";
  if (type === "secret" || type === wanted) return;
  throw failure("InvalidAccessError", states.get(key).algorithm.name.startsWith("ML-") ? `Key must be a ${wanted} key` : undefined);
}

function run(what, algorithm, key, ...data) {
  return after(operation(() => ALGORITHMS[algorithm.name][what](algorithm, key, ...data)), result => {
    if (typeof result === "boolean") return result;
    if (result.length > binding.mostAllocated()) throw failure("OperationError");
    return ownBuffer(result);
  });
}

function imported(format, data, algorithm, extractable, usages) {
  const key = ALGORITHMS[algorithm.name].importKey(format, data, algorithm, extractable, usages);
  if (key.type === "private" && isBytes(data)) data.fill(0);
  if (key.type !== "public" && usages.length === 0) throw failure("SyntaxError", `Usages cannot be empty when importing a ${key.type} key.`);
  return key;
}

function exported(format, given) {
  const { algorithm, extractable, usages } = states.get(given), key = K.ofCryptoKeys.get(given);
  if (!ALGORITHMS[algorithm.name].takes.exportKey) throw failure("NotSupportedError", "The operation is not supported.");
  if (!extractable) throw failure("InvalidAccessError", "key is not extractable");
  if (format === "jwk") {
    if (Math.ceil((key.bytes?.length * 4) / 3) > binding.mostAllocated()) throw failure("OperationError");
    const alg = ALGORITHMS[algorithm.name].alg(algorithm);
    const members = { key_ops: [...usages], ext: true, ...(alg && { alg }), ...K.jwkOf(key) };
    return Object.fromEntries(Object.entries(members).sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  if (format === (key.type === "public" ? "spki" : "pkcs8") && key.type !== "secret") return ownBuffer(K.derOf(key.native ? K.fromNative(key.type, key.native) : key));
  if (format === "raw-seed" && key.type === "private" && K.hasSeed(key.kind)) return ownBuffer(binding.secretPart(key.native));
  const isRaw = (format === "raw" && algorithm.name !== "ChaCha20-Poly1305" && !K.hasSeed(key.kind)) || format === `raw-${key.type}`;
  if (isRaw && key.type !== "private" && key.kind !== "rsa") return new Uint8Array(key.bytes ?? key.point).buffer;
  if (K.hasSeed(key.kind) || format === "raw-public" || format === "raw-seed") {
    throw failure("NotSupportedError", `Unable to export ${algorithm.name} ${key.type} key using ${format} format`);
  }
  throw failure(key.type === "secret" || format === "raw-secret" || (format === "raw" && key.kind === "rsa") ? "NotSupportedError" : "InvalidAccessError");
}

function otherPrime(v) {
  if (v != null && Object(v) !== v) throw new TypeError("Type error");
  for (const name of "drt") if (v?.[name] === undefined) throw missing(`RsaOtherPrimesInfo.${name}`, "DOMString");
  return v;
}

function jwkIn(v) {
  if (v != null && (Object(v) !== v || isBytes(v))) throw new TypeError("Type error");
  const jwk = { __proto__: null };
  for (const name of "kty use alg crv x y d n e p q dp dq qi k pub priv".split(" ")) if (v?.[name] !== undefined) jwk[name] = `${v[name]}`;
  return Object.assign(jwk, { ext: v?.ext === undefined ? undefined : !!v.ext, key_ops: v?.key_ops === undefined ? undefined : listOf(v.key_ops, text), oth: v?.oth === undefined ? undefined : listOf(v.oth, otherPrime) });
}

function either(given, what, otherwise) {
  try {
    return [normalized(given, what), what];
  } catch {
    return [normalized(given, otherwise), otherwise];
  }
}

/** `usage` is the name of the operation. */
function forSharing(usage, algorithm, key, convertTheRest = () => {}, normalizeTheRest = () => {}) {
  const what = usage.slice(0, 11), name = what.slice(0, -1) + "ionKey";
  keyFor(usage, 2, name, key);
  convertTheRest();
  algorithm = normalized(algorithm, what);
  normalizeTheRest();
  if (states.get(key).algorithm.name !== algorithm.name) throw failure("InvalidAccessError", "key algorithm mismatch");
  if (!states.get(key).usages.includes(usage)) throw failure("InvalidAccessError", `${name} does not have ${usage} usage`);
  fitting(key, usage);
  return nativeOf(key);
}

function decapsulated(native, ciphertext) {
  const shared = binding.decapsulate(native, ciphertext);
  if (shared === null) throw failure("OperationError");
  return shared;
}

function sharedKey(bytes, target, extractable, usages) {
  if (ALGORITHMS[target.name].forPublic && !target.name.startsWith("ML-")) throw failure("NotSupportedError");
  return imported("raw-secret", bytes, target, !!extractable, usages);
}

function digest(algorithm, data) {
  if (!isSource(data)) throw errors.ERR_INVALID_ARG_TYPE("data", "of type ArrayBuffer, Buffer, TypedArray, or DataView", data);
  expectRoom(data);
  return after(digested(digestNamed(hash(algorithm).name), viewOf(data), true), it => it.buffer);
}

function keyData(v) {
  if (!isBytes(v)) throw typeError("Failed to execute 'importKey' on 'SubtleCrypto': 2nd argument is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.");
  return source(v);
}

const operations = {
  encrypt: (algorithm, key, data) => simple("encrypt", algorithm, key, data),
  decrypt: (algorithm, key, data) => simple("decrypt", algorithm, key, data),
  sign: (algorithm, key, data) => simple("sign", algorithm, key, data),
  verify: (algorithm, key, signature, data) => simple("verify", algorithm, key, signature, data),
  digest,
  generateKey(algorithm, extractable, usages) {
    usages = usagesOf(usages);
    algorithm = normalized(algorithm, "generateKey");
    const key = ALGORITHMS[algorithm.name].generateKey(algorithm, !!extractable, usages);
    if (usages.length === 0) throw failure("SyntaxError", "Usages cannot be empty when creating a key.");
    return key;
  },
  deriveKey(algorithm, key, kind, extractable, usages) {
    [key, usages] = [keyFor("deriveKey", 2, "baseKey", key), usagesOf(usages)];
    const [how, target, size] = [normalized(algorithm, "deriveBits"), normalized(kind, "importKey"), normalized(kind, "length")];
    if (!states.get(key).usages.includes("deriveKey")) throw failure("InvalidAccessError", "baseKey does not have deriveKey usage");
    permitted(key, how, "deriveKey");
    return after(run("deriveBits", how, key, ALGORITHMS[size.name].length(size)), bits => imported("raw-secret", Buffer.from(bits), target, !!extractable, usages));
  },
  deriveBits(algorithm, key, length = null) {
    [key, length] = [keyFor("deriveBits", 2, "baseKey", key), length === null ? null : long(length)];
    algorithm = normalized(algorithm, "deriveBits");
    if (!states.get(key).usages.includes("deriveBits")) throw failure("InvalidAccessError", "baseKey does not have deriveBits usage");
    permitted(key, algorithm, "deriveBits");
    return run("deriveBits", algorithm, key, length);
  },
  importKey(format, data, algorithm, extractable, usages) {
    format = formatFor("importKey", format);
    [data, usages] = [format === "jwk" ? jwkIn(data) : keyData(data), usagesOf(usages)];
    return imported(format, data, normalized(algorithm, "importKey"), !!extractable, usages);
  },
  exportKey: (format, key) => exported(formatFor("exportKey", format), keyFor("exportKey", 2, "key", key)),
  wrapKey(format, key, wrapping, algorithm) {
    [format, key, wrapping] = [formatFor("wrapKey", format), keyFor("wrapKey", 2, "key", key), keyFor("wrapKey", 3, "wrappingKey", wrapping)];
    const [how, what] = either(algorithm, "wrapKey", "encrypt");
    permitted(wrapping, how, "wrapKey");
    const plain = exported(format, key), json = format === "jwk" && JSON.stringify(plain);
    const bytes = Buffer.from(json ? (what === "wrapKey" ? json.padEnd((json.length + 7) & -8) : json) : plain), wrapped = run(what, how, wrapping, bytes);
    return bytes.fill(0), wrapped;
  },
  unwrapKey(format, data, unwrapping, algorithm, kind, extractable, usages) {
    [format, data, unwrapping, usages] = [formatFor("unwrapKey", format), source(data), keyFor("unwrapKey", 3, "unwrappingKey", unwrapping), usagesOf(usages)];
    const [[how, what], target] = [either(algorithm, "unwrapKey", "decrypt"), normalized(kind, "importKey")];
    permitted(unwrapping, how, "unwrapKey");
    return after(run(what, how, unwrapping, data), bytes => {
      let plain = Buffer.from(bytes);
      try {
        if (format === "jwk") plain = JSON.parse(plain.toString());
      } catch {
        throw failure("DataError", "WrappedKey cannot be converted to a JSON object");
      }
      return imported(format, format === "jwk" ? jwkIn(plain) : plain, target, !!extractable, usages);
    });
  },
  getPublicKey(key, usages) {
    [key, usages] = [keyFor("getPublicKey", 1, "key", key), usagesOf(usages)];
    if (key.type !== "private") throw failure(key.type === "secret" ? "NotSupportedError" : "InvalidAccessError", "key must be a private key");
    return imported("held", K.publicHalf(K.ofCryptoKeys.get(key)), states.get(key).algorithm, true, usages);
  },
  encapsulateBits(algorithm, key) {
    const [shared, ciphertext] = binding.encapsulate(forSharing("encapsulateBits", algorithm, key));
    return { sharedKey: ownBuffer(shared), ciphertext: ownBuffer(ciphertext) };
  },
  encapsulateKey(algorithm, key, kind, extractable, usages) {
    const [shared, ciphertext] = binding.encapsulate(
      forSharing("encapsulateKey", algorithm, key, () => (usages = usagesOf(usages)), () => (kind = normalized(kind, "importKey"))),
    );
    return { ciphertext: ownBuffer(ciphertext), sharedKey: sharedKey(shared, kind, extractable, usages) };
  },
  decapsulateBits(algorithm, key, ciphertext) {
    return ownBuffer(decapsulated(forSharing("decapsulateBits", algorithm, key, () => (ciphertext = source(ciphertext))), ciphertext));
  },
  decapsulateKey(algorithm, key, ciphertext, kind, extractable, usages) {
    const convert = () => ([ciphertext, usages] = [source(ciphertext), usagesOf(usages)]);
    const native = forSharing("decapsulateKey", algorithm, key, convert, () => (kind = normalized(kind, "importKey")));
    return sharedKey(decapsulated(native, ciphertext), kind, extractable, usages);
  },
};

function simple(what, algorithm, key, ...data) {
  keyFor(what, 2, "key", key);
  for (const v of data) expectSource(v);
  algorithm = normalized(algorithm, what);
  permitted(key, algorithm, what);
  return run(what, algorithm, key, ...data.map(viewOf));
}

function canDerive(given, length) {
  const { name, public: key } = normalized(given, "deriveBits");
  if (key === undefined) return length > 0 && length % 8 === 0;
  const { algorithm } = states.get(key);
  return algorithm.name === name && length <= ({ __proto__: null, "P-384": 384, "P-521": 528 }[algorithm.namedCurve] ?? 256);
}

function canShare(what, algorithm, more) {
  const { name, length = 256 } = normalized(more, "importKey");
  return !ALGORITHMS[name].forPublic && length === 256 && normalized(algorithm, what);
}

const canExport = algorithm => ALGORITHMS[normalized(algorithm, "importKey").name].takes.exportKey;

/** They may as well throw. */
const questions = {
  __proto__: null,
  ...Object.fromEntries(["encrypt", "decrypt", "sign", "verify", "digest", "importKey"].map(what => [what, a => normalized(a, what)])),
  generateKey: a => normalized(a, "generateKey").length !== 0,
  exportKey: canExport,
  getPublicKey: a => ALGORITHMS[normalized(a, "importKey").name].forPublic,
  deriveBits: (a, length) => canDerive(a, length == null ? null : length >>> 0),
  deriveKey(a, kind) {
    const size = (normalized(kind, "importKey"), normalized(kind, "length"));
    return canDerive(a, ALGORITHMS[size.name].length(size));
  },
  wrapKey: (a, kind) => canExport(kind) && either(a, "wrapKey", "encrypt"),
  unwrapKey: (a, kind) => normalized(kind, "importKey") && either(a, "unwrapKey", "decrypt"),
  encapsulateBits: a => normalized(a, "encapsulate"),
  decapsulateBits: a => normalized(a, "decapsulate"),
  encapsulateKey: (a, kind) => canShare("encapsulate", a, kind),
  decapsulateKey: (a, kind) => canShare("decapsulate", a, kind),
};

function expectInternal(key) {
  if (key !== internal) throw errors.ERR_ILLEGAL_CONSTRUCTOR();
}

class SubtleCrypto {
  constructor(key = undefined) {
    expectInternal(key);
  }

  static supports(what, algorithm) {
    if (this !== SubtleCrypto) throw typeError('Value of "this" must be of type SubtleCrypto constructor', "ERR_INVALID_THIS");
    if (arguments.length < 2) throw typeError("Not enough arguments", "ERR_MISSING_ARGS");
    what = `${what}`;
    try {
      return !!questions[what]?.(algorithm, arguments[2]);
    } catch {
      return false;
    }
  }
}
Object.defineProperty(SubtleCrypto, "supports", { __proto__: null, enumerable: true });
for (const [name, f] of Object.entries(operations)) {
  const isQuick = name.endsWith("portKey") || name === "generateKey" || name === "getPublicKey";
  const method = {
    [name](...args) {
      return new Promise((resolve, reject) => {
        if (this !== subtle) throw typeError(`Can only call SubtleCrypto.${name} on instances of SubtleCrypto`, "ERR_INVALID_THIS");
        if (args.length < f.length) throw errors.ERR_MISSING_ARGS.plain();
        const result = f(...args);
        if (result instanceof Promise) binding.promiseThen.call(result, resolve, reject);
        else if (isQuick) resolve(result);
        else binding.deliver(resolve, result);
      });
    },
  }[name];
  Object.defineProperty(SubtleCrypto.prototype, name, { __proto__: null, value: Object.defineProperty(method, "length", { __proto__: null, value: f.length }), writable: true, enumerable: true, configurable: true });
}
Object.defineProperty(SubtleCrypto.prototype, Symbol.toStringTag, { __proto__: null, value: "SubtleCrypto", configurable: true });
const subtle = new SubtleCrypto(internal);

errors.webInterface(CryptoKey);
for (const c of [CryptoKey, SubtleCrypto]) errors.withoutNew(c, "Illegal constructor");

function fromKeyObject(key, algorithm, extractable, usages) {
  algorithm = normalized(algorithm, "importKey");
  if ((key.type === "secret") === "forPublic" in ALGORITHMS[algorithm.name] || algorithm.name === "AES-CFB-8") throw unknown();
  if (key.kind === "dh") throw failure("OperationError", DEFAULTS.OperationError + ".");
  return imported(key.type === "secret" ? "raw-secret" : "held", key.bytes ?? key, algorithm, !!extractable, usagesOf(usages));
}

/** A record is taken at its word as to what the key is for. */
exports.fromRecord = (key, algorithm, extractable, usages) => {
  algorithm = normalized({ __proto__: null, ...algorithm }, "importKey");
  const format = key.type === "secret" ? "raw-secret" : "held";
  const result = ALGORITHMS[algorithm.name].importKey(format, key.bytes ?? key, algorithm, extractable, []);
  states.get(result).usages = usagesOf(usages);
  return result;
};

Object.assign(exports, { CryptoKey, SubtleCrypto, subtle, fromKeyObject, USAGES, stateOf: key => states.get(key) });
