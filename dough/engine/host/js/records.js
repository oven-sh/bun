"use strict";
// Keys, certificates and blobs as bytes
const K = () => require("internal/crypto-keys");
const ALGORITHMS = [
  "RSAES-PKCS1-v1_5 RSASSA-PKCS1-v1_5 RSA-PSS RSA-OAEP ECDSA ECDH AES-CTR AES-CBC - AES-GCM AES-CFB-8 AES-KW HMAC - SHA-1 SHA-224 SHA-256",
  "SHA-384 SHA-512 - HKDF PBKDF2 Ed25519 X25519 SHA3-256 SHA3-384 SHA3-512 ChaCha20-Poly1305",
  "ML-DSA-44 ML-DSA-65 ML-DSA-87 ML-KEM-768 ML-KEM-1024",
]
  .join(" ")
  .split(" ");
const CLASSES = [/^HMAC$/, /^AES-/, /^RSA/, /^EC/, /^(HKDF|PBKDF2|ChaCha20-Poly1305)$/, /25519$/, /^ML-/];
const [HMAC, AES, RSA, EC, RAW, , LATTICE] = CLASSES.keys();
const [CRYPTO_KEY, KEY_OBJECT, CERTIFICATE, BLOB] = [33, 252, 253, 254];
const TYPES = ["public", "private", "secret"];
const NARROW = 0x80000000;

const u8 = n => Buffer.of(n);
const u32 = n => Buffer.of(n, n >>> 8, n >>> 16, n >>> 24);
const counted = bytes => Buffer.concat([u32(bytes.length), bytes]);

function material(key, { name, hash, namedCurve }) {
  const kind = CLASSES.findIndex(names => names.test(name));
  const [algorithm, type] = [u8(ALGORITHMS.indexOf(name)), u8(TYPES.indexOf(key.type))];
  if (kind === HMAC) return [u8(kind), counted(key.bytes), u8(ALGORITHMS.indexOf(hash.name))];
  if (kind === AES || kind === RAW) return [u8(kind), algorithm, counted(key.bytes)];
  if (kind === EC) {
    const bytes = key.type === "public" ? key.point : K().derOf(key);
    return [u8(kind), algorithm, u32(namedCurve.length + NARROW), Buffer.from(namedCurve), type, counted(bytes)];
  }
  if (kind === LATTICE) return [u8(kind), algorithm, type, counted(key.type === "public" ? key.point : K().derOf(key))];
  const jwk = K().jwkOf(key);
  const part = member => Buffer.from(jwk[member], "base64url");
  if (kind === RSA) {
    const secret = key.type === "public" ? [] : [counted(part("d")), u32(2), ...["p", "dp", "q", "dq", "qi"].map(m => counted(part(m)))];
    return [u8(kind), algorithm, u32(1), u8(ALGORITHMS.indexOf(hash.name)), type, counted(part("n")), counted(part("e")), ...secret];
  }
  if (name === "X25519") return [u8(kind), algorithm, u8(0), type, counted(part(key.type === "public" ? "x" : "d"))];
  return [u8(kind), algorithm, u8(1), counted(key.type === "public" ? part("x") : Buffer.concat([part("d"), part("x")]))];
}

/** Nothing if it cannot be cloned. What is stored can be read by scripts. */
exports.encode = (o, isStored) => {
  if (binding.net().isBlob(o)) return binding.net().blobToWire(o);
  if (K().ofCryptoKeys.has(o)) {
    const { stateOf, USAGES } = require("internal/webcrypto");
    const { algorithm, extractable, usages } = stateOf(o);
    if (isStored && !extractable) return;
    const head = [u32(14), u32(2), u32(+extractable), u32(usages.length), Buffer.from(usages.map(u => USAGES.indexOf(u)))];
    return Buffer.concat([u8(CRYPTO_KEY), counted(Buffer.concat([...head, ...material(K().ofCryptoKeys.get(o), algorithm)]))]);
  }
  if (K().keys.has(o)) {
    const { type, bytes } = K().keys.get(o);
    if (type === "secret") return Buffer.concat([u8(KEY_OBJECT), u8(2), counted(bytes)]);
    const pem = Buffer.from(o.export({ __proto__: null, type: type === "public" ? "spki" : "pkcs8", format: "pem" }));
    return Buffer.concat([u8(KEY_OBJECT), u8(TYPES.indexOf(type)), u32(pem.length), u32(0), pem]);
  }
  if (require("internal/certificates").isCertificate(o)) return Buffer.concat([u8(CERTIFICATE), counted(o.raw)]);
};

function expect(holds) {
  if (!holds) throw new TypeError("Unable to deserialize data.");
}

class Cursor {
  constructor(bytes, at) {
    this.bytes = bytes;
    this.at = at;
  }
  take(count) {
    expect(count <= this.bytes.length - this.at);
    return Buffer.from(this.bytes.subarray(this.at, (this.at += count)));
  }
  u8() {
    return this.take(1)[0];
  }
  u32() {
    return this.take(4).readUInt32LE();
  }
  counted() {
    return this.take(this.u32());
  }
  type() {
    const type = this.u8();
    expect(type < 2);
    return TYPES[type];
  }
}

/** The key and its algorithm */
function keyIn(from) {
  const kind = from.u8();
  if (kind === HMAC) return [{ __proto__: null, type: "secret", bytes: from.counted() }, { name: "HMAC", hash: ALGORITHMS[from.u8()] }];
  const name = ALGORITHMS[from.u8()];
  expect(CLASSES[kind]?.test(name));
  if (kind === AES || kind === RAW) return [{ __proto__: null, type: "secret", bytes: from.counted() }, { name }];
  if (kind === EC) {
    const namedCurve = from.take(from.u32() - NARROW).latin1Slice();
    const isPublic = from.type() === "public";
    const bytes = from.counted();
    return [isPublic ? K().fromRaw("public", "ec", K().curveNamed(namedCurve), bytes) : K().fromDer("PRIVATE KEY", bytes), { name, namedCurve }];
  }
  if (kind === LATTICE) {
    const isPublic = from.type() === "public";
    const bytes = from.counted();
    const key = isPublic ? K().fromRaw("public", name.toLowerCase(), undefined, bytes) : K().fromDer("PRIVATE KEY", bytes);
    expect(key?.kind === name.toLowerCase());
    return [key, { name }];
  }
  if (kind === RSA) {
    expect(from.u32() !== 0);
    const hash = ALGORITHMS[from.u8()];
    const jwk = { __proto__: null, kty: "RSA" };
    const read = members => members.forEach(m => expect((jwk[m] = from.counted().toString("base64url")) !== ""));
    read(from.type() === "public" ? ["n", "e"] : ["n", "e", "d"]);
    if (jwk.d !== undefined) expect(from.u32() === 2), read(["p", "dp", "q", "dq", "qi"]);
    return [K().fromJwk(jwk, false), { name, hash }];
  }
  expect(from.u8() === +(name === "Ed25519"));
  const said = name === "X25519" ? from.type() : undefined;
  const bytes = from.counted();
  expect(bytes.length === 32 || (said === undefined && bytes.length === 64));
  return [K().fromRaw(said ?? TYPES[bytes.length >> 6], name.toLowerCase(), undefined, bytes.subarray(0, 32)), { name }];
}

function cryptoKeyIn(from) {
  expect(from.u32() <= 14 && from.u32() <= 2);
  const { fromRecord, USAGES } = require("internal/webcrypto");
  const extractable = from.u32() !== 0;
  const usages = Array.from(from.counted(), i => USAGES[i]);
  const [key, algorithm] = keyIn(from);
  return fromRecord(key, algorithm, extractable, usages);
}

function keyObjectIn(from) {
  const type = TYPES[from.u8()];
  if (type === "secret") return K().objectFor({ type, bytes: from.counted() });
  const size = from.u32();
  expect(type !== undefined && from.u32() === 0);
  return K().objectFor(K().asymmetric(from.take(size), type === "private", true));
}

/** The object whose tag is at that place, and the place after it */
exports.decode = (bytes, at) => {
  if (bytes[at] === BLOB) return binding.net().blobFromWire(bytes, at);
  const from = new Cursor(bytes, at);
  const tag = from.u8();
  if (tag === CRYPTO_KEY) return [cryptoKeyIn(new Cursor(from.counted(), 0)), from.at];
  if (tag === KEY_OBJECT) return [keyObjectIn(from), from.at];
  expect(tag === CERTIFICATE);
  const der = from.counted();
  expect(der[0] === 0x30);
  return [require("internal/certificates").x509Of(der), from.at];
};
