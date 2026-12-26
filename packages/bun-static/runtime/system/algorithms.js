// Reads the arguments of crypto.subtle. Whatever Bun would convert or refuse is undefined here, and left to the engine.

const { bufferIs, bytesOf, ofView } = require("./cryptocommon");
const { USAGES, USAGE_BITS, stateOf } = require("./cryptokey");

/** It is neither shared nor resizable. */
function bytes(x) {
  const own = $prelude.ownBytesOf(x);
  if (own) return own;
  const buffer = ArrayBuffer.isView(x) ? ofView(x, "buffer") : x;
  if (!require("node:util/types").isArrayBuffer(buffer)) return;
  if (!bufferIs(buffer, "resizable") && !bufferIs(buffer, "detached")) return bytesOf(x);
}
const text = x => (typeof x === "string" ? x : undefined);
const integer = bits => x => (Number.isInteger(x) && x >= 0 && x < 2 ** bits ? x : undefined);
const [octet, short, long] = [integer(8), integer(16), integer(32)];
const key = x => stateOf(x) && x;
const ABSENT = -1;
const optional = read => x => (x === undefined ? ABSENT : read(x));
const hash = x => entryFor(x, DIGEST)?.name;

/** The members of each, in the order in which Bun reads them. StaticWebCrypto.cpp takes them in that order. */
const DICTIONARIES = {
  None: {},
  Aead: { additionalData: optional(bytes), iv: bytes, tagLength: optional(octet) },
  AesCbcCfb: { iv: bytes },
  AesCtr: { counter: bytes, length: octet },
  AesGcm: { additionalData: optional(bytes), iv: bytes, tagLength: optional(octet) },
  AesKey: { length: short },
  EcKey: { namedCurve: text },
  EcdhKeyDerive: { public: key },
  Ecdsa: { hash },
  Hkdf: { hash, info: bytes, salt: bytes },
  HmacKey: { hash, length: optional(long) },
  MlDsa: { context: optional(x => (bytes(x)?.byteLength < 256 ? bytes(x) : undefined)) },
  Pbkdf2: { hash, iterations: long, salt: bytes },
  RsaHashedImport: { hash },
  RsaHashedKeyGen: {
    modulusLength: long,
    publicExponent: x => (require("node:util/types").isUint8Array(x) ? bytes(x) : undefined),
    hash,
  },
  RsaOaep: { label: optional(bytes) },
  RsaPss: { saltLength: long },
  X25519: { public: key },
};

// For each operation, the algorithms by their dictionaries. This follows normalizeCryptoAlgorithmParameters in SubtleCrypto.cpp.

const operation = algorithms => ({ algorithms, seen: new Map() });
const AES = "AES-CTR AES-CBC AES-GCM AES-CFB-8 AES-KW";
const RSA = "RSASSA-PKCS1-v1_5 RSA-PSS RSA-OAEP";
const ML_DSA = "ML-DSA-44 ML-DSA-65 ML-DSA-87";
const PLAIN = `Ed25519 X25519 ChaCha20-Poly1305 ${ML_DSA} ML-KEM-768 ML-KEM-1024`;
const DIGEST = operation({ None: "SHA-1 SHA-224 SHA-256 SHA-384 SHA-512 SHA3-256 SHA3-384 SHA3-512" });
const CIPHERS = {
  AesGcm: "AES-GCM",
  AesCbcCfb: "AES-CBC AES-CFB-8",
  AesCtr: "AES-CTR",
  Aead: "ChaCha20-Poly1305",
  RsaOaep: "RSA-OAEP",
};
const ENCRYPT = operation(CIPHERS);
const WRAP = operation({ ...CIPHERS, None: "AES-KW" });
const SIGN = operation({ None: "HMAC RSASSA-PKCS1-v1_5 Ed25519", Ecdsa: "ECDSA", RsaPss: "RSA-PSS", MlDsa: ML_DSA });
const GENERATE = operation({ HmacKey: "HMAC", AesKey: AES, RsaHashedKeyGen: RSA, EcKey: "ECDSA ECDH", None: PLAIN });
const DERIVE = operation({ Hkdf: "HKDF", Pbkdf2: "PBKDF2", EcdhKeyDerive: "ECDH", X25519: "X25519" });
const IMPORT = operation({
  HmacKey: "HMAC",
  RsaHashedImport: RSA,
  EcKey: "ECDSA ECDH",
  None: `${AES} HKDF PBKDF2 ${PLAIN}`,
});
const KEY_LENGTH = operation({ HmacKey: "HMAC", AesKey: AES, None: "HKDF PBKDF2 ChaCha20-Poly1305" });

function entryFor(algorithm, { algorithms, seen }) {
  const given = $isObject(algorithm) ? algorithm.name : algorithm;
  if (typeof given !== "string") return;
  const known = seen.get(given);
  if (known || !/^[\w-]+$/.test(given)) return known;
  for (const [dictionary, names] of Object.entries(algorithms)) {
    const name = names.split(" ").find(name => name.toLowerCase() === given.toLowerCase());
    if (!name) continue;
    const entry = { dictionary, name, members: Object.entries(DICTIONARIES[dictionary]) };
    seen.set(given, entry);
    return entry;
  }
}

/** The arguments for C++: the name of the dictionary, that of the algorithm, and three members. */
function parametersOf(algorithm, operation) {
  const entry = entryFor(algorithm, operation);
  if (!entry) return;
  const given = $isObject(algorithm) ? algorithm : {};
  const parameters = [entry.dictionary, entry.name, ABSENT, ABSENT, ABSENT];
  for (let n = 0; n < entry.members.length && n < 3; n++) {
    const { 0: member, 1: read } = entry.members[n];
    const value = read(given[member]);
    if (value === undefined) return;
    parameters[2 + n] = read === key ? stateOf(value).sealed : value;
  }
  return parameters;
}

/** The reverse, for those of an import. */
function algorithmOf([dictionary, name, ...values]) {
  const members = Object.keys(DICTIONARIES[dictionary]).map((member, n) => [member, values[n]]);
  return { __proto__: null, name, ...Object.fromEntries(members.filter(([, value]) => value !== ABSENT)) };
}

function bitsOfUsages(usages) {
  if (!Array.isArray(usages)) return;
  let bits = 0;
  for (const usage of usages) {
    const bit = typeof usage === "string" && USAGE_BITS[usage];
    if (!bit) return;
    bits |= bit;
  }
  return bits;
}

// prettier-ignore
const JWK_MEMBERS = ["alg", "crv", "d", "dp", "dq", "e", "ext", "k", "key_ops", "kty", "n", "oth", "p", "priv", "pub", "q", "qi", "use", "x", "y"];
/** As "webKeyOf" takes it in C++. */
function textOfWebKey(given) {
  if (!$isObject(given) || ArrayBuffer.isView(given) || $prelude.sizeOfBuffer(given) !== undefined) return;
  if ($prelude.isHost(given) && require("node:util/types").isAnyArrayBuffer(given)) return;
  let members = "";
  for (let n = 0; n < JWK_MEMBERS.length; n++) {
    const name = JWK_MEMBERS[n];
    const value = given[name];
    if (value === undefined) continue;
    if (name === "ext") members += value ? "ext=1:" : "ext=0:";
    else if (name === "key_ops") {
      const bits = bitsOfUsages(value);
      if (bits === undefined || new Set(value).size !== [...value].length) return;
      members += `key_ops=${bits}:`;
    } else if (typeof value === "string" && name !== "oth") members += `${name}=${value.length}:${value}`;
    else return;
  }
  return members;
}
/** Takes what "membersOf" returns in C++. */
function webKeyOf(members) {
  const key = Object.fromEntries(members.sort(([a], [b]) => (a < b ? -1 : 1)));
  if (Object.hasOwn(key, "key_ops")) key.key_ops = key.key_ops.map(position => USAGES[position]);
  return key;
}

// prettier-ignore
module.exports = { ABSENT, DERIVE, ENCRYPT, GENERATE, IMPORT, KEY_LENGTH, SIGN, WRAP, algorithmOf, bitsOfUsages, bytes, hash, long, parametersOf, textOfWebKey, webKeyOf };
