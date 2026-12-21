// What applications do, and how that fails in the ordinary way. None of it needs the engine.
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify, types } from "node:util";
import { checkpoint } from "../system/common.js";
import { leaf, root } from "../system/peers/network.json";
import { attempt, bytes, describe, privateKeys, withCallback } from "./common.js";

const { subtle } = crypto;
const show = (...values) => console.log(describe(values));
const sizeOf = x => x.byteLength ?? x.length;
const damaged = data => new Uint8Array(data).map((byte, n) => (n === 9 ? byte ^ 1 : byte));
const [keys, otherKeys] = [privateKeys(0), privateKeys(1)];

// These live through the start of the engine.
const pending = {
  hash: crypto.createHash("sha3-256").update("a"),
  hmac: crypto.createHmac("sha256", "key").update("a"),
  cipher: crypto.createCipheriv("aes-128-gcm", bytes(16), bytes(12)).setAAD(bytes(3)),
  sign: crypto.createSign("sha256").update("a"),
  key: await subtle.importKey("raw", bytes(16), "AES-CBC", false, ["encrypt"]),
  job: withCallback(crypto.pbkdf2, "a", "b", 20000, 16, "sha512"),
};
checkpoint();
show(pending.hash.digest(), pending.hmac.digest(), pending.cipher.final(), pending.cipher.getAuthTag());
show(pending.sign.sign(keys.RSA), await pending.job);
show(await subtle.encrypt({ name: "AES-CBC", iv: bytes(16) }, pending.key, bytes(3)));

// Digests

let rope = "";
for (let n = 0; n < 3000; n++) rope += n % 7 ? `${n}\ud83d` : "\ude00\xe9";
for (const name of crypto.getHashes().filter(name => name !== "md5-sha1")) {
  const hash = crypto.createHash(name).update("caf\xe9").update(bytes(300)).update(rope).update("00ff", "hex");
  show(name, hash.copy().update("more").digest("base64url"), hash.digest(), crypto.hash(name, rope));
  show(crypto.createHmac(name, bytes(200)).update(rope).update(bytes(1)).digest("hex"));
  await attempt("again", () => hash.digest());
}

// Ciphers

for (const name of crypto.getCiphers()) {
  const info = crypto.getCipherInfo(name);
  const start = (create, seed) =>
    create(name, bytes(info.keyLength, seed), info.ivLength ? bytes(info.ivLength) : null);
  const cipher = start(crypto.createCipheriv, 0);
  const text = cipher.update("a secret of some length", "utf8", "base64") + cipher.final("base64");
  show(info, text);
  for (const seed of [0, 1]) {
    const decipher = start(crypto.createDecipheriv, seed);
    if (info.mode === "gcm") {
      await attempt("short tag", () => decipher.setAuthTag(bytes(4)));
      decipher.setAuthTag(cipher.getAuthTag());
    }
    await attempt("decrypt", () => decipher.update(text, "base64", "hex") + decipher.final("hex"));
  }
}
await attempt("no tag", () => crypto.createDecipheriv("aes-128-gcm", bytes(16), bytes(12)).final());
await attempt("short vector", () => crypto.createDecipheriv("aes-128-cbc", bytes(16), bytes(3)));
await attempt("short key", () => crypto.createDecipheriv("aes-128-cbc", bytes(3), bytes(16)));

// Streams

const cipher = crypto.createCipheriv("aes-256-ctr", crypto.createSecretKey(bytes(32)), bytes(16));
const [hash, sign] = [crypto.createHash("sha1").setEncoding("hex"), crypto.createSign("sha1")];
await pipeline(Readable.from(["a", bytes(70000)]), cipher, crypto.createHmac("md5", "key"), hash, sign);
show(sign.sign(keys.RSA, "hex"), hash.digest(), hash instanceof crypto.Hash, sign instanceof Writable);
show(cipher instanceof Transform, cipher instanceof crypto.Cipheriv);
checkpoint();

// Keys and signatures

for (const [name, key] of Object.entries(keys)) {
  const publicKey = crypto.createPublicKey(key);
  const pem = publicKey.export({ format: "pem", type: "spki" });
  const locked = key.export({ format: "pem", type: "pkcs8", cipher: "aes-256-cbc", passphrase: "phrase" });
  show(key, publicKey, pem, key.export({ format: "jwk" }), types.isKeyObject(key), key.equals(otherKeys[name]));
  show(crypto.createPrivateKey({ key: locked, passphrase: "phrase" }).equals(key));
  await attempt("no passphrase", () => crypto.createPrivateKey(locked));
  if (/^[PX]/.test(name)) show(crypto.diffieHellman({ privateKey: otherKeys[name], publicKey }));
  if (name === "X25519") continue;
  const digest = name === "Ed25519" ? null : "sha384";
  const options = { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, dsaEncoding: "ieee-p1363" };
  const signature = await promisify(crypto.sign)(digest, bytes(9), { key, ...options });
  for (const given of [signature, damaged(signature), bytes(3)]) {
    show(crypto.verify(digest, bytes(9), { key: pem, ...options }, given));
    const verify = digest && crypto.createVerify(digest).update(bytes(9));
    await attempt("verify", () => verify?.verify({ key: publicKey, ...options }, given));
  }
}
await attempt("a secret", () => crypto.createPrivateKey("secret"));
await attempt("a secret", () => crypto.createPublicKey("secret"));
show(await promisify(crypto.generateKeyPair)("rsa", { modulusLength: 1024 }));
show(crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }), crypto.generateKeySync("aes", { length: 128 }));

const sealed = crypto.publicEncrypt({ key: keys.RSA, oaepHash: "sha256" }, bytes(9));
show(crypto.privateDecrypt({ key: keys.RSA, oaepHash: "sha256" }, sealed));
await attempt("mask", () => crypto.privateDecrypt({ key: keys.RSA, oaepHash: "sha256", mgf1Hash: "sha1" }, sealed));
show(crypto.publicDecrypt(keys.RSA, crypto.privateEncrypt(keys.RSA, bytes(9))));

for (const curve of crypto.getCurves()) {
  const [a, b] = [crypto.createECDH(curve), new crypto.ECDH(curve)];
  const points = [a.generateKeys(), b.generateKeys("hex", "compressed")];
  show(curve, a.computeSecret(points[1], "hex").equals(b.computeSecret(points[0])));
  await attempt("no point", () => a.computeSecret(damaged(points[0])));
}

const [certificate, authority] = [leaf, root].map(pem => new crypto.X509Certificate(pem));
for (const name of Object.keys(crypto.X509Certificate.prototype).sort()) show(name, certificate[name], authority[name]);
for (const name of ["LOCALHOST", "other", "a@localhost"])
  show(certificate.checkHost(name), certificate.checkEmail(name));
show(certificate.checkIP("127.0.0.1"), certificate.checkIP("::2"), certificate.verify(authority.publicKey));

for (const data of [undefined, null, 1]) await attempt("no data", () => crypto.createHash("sha1").update(data));
const words = new BigUint64Array(new Uint8Array(bytes(24)).buffer);
show(await crypto.subtle.digest("SHA-1", words), crypto.createHmac("sha1", words).update(words).digest());
show(Object.keys({ ...crypto }).length, crypto.fips);

// Derivation and random numbers. A callback keeps its context, and the input may change meanwhile.

const storage = new AsyncLocalStorage();
for (const [name, argumentsFor] of Object.entries({
  pbkdf2: secret => [secret, "salt", 100, 32, "sha256"],
  scrypt: secret => [secret, "salt", 32, { N: 256 }],
  hkdf: secret => ["sha512", secret, "salt", "info", 80],
  argon2: message => ["argon2id", { message, nonce: bytes(8), parallelism: 2, tagLength: 8, memory: 64, passes: 2 }],
})) {
  const secret = bytes(9);
  const { promise, resolve } = Promise.withResolvers();
  show(crypto[name + "Sync"](...argumentsFor(secret)));
  storage.run(name, crypto[name], ...argumentsFor(secret), (...args) => resolve([storage.getStore(), args]));
  secret.fill(0);
  show(await promise);
}
const [, filled] = await withCallback(crypto.randomFill, new Uint32Array(6), 1, 4);
show(filled[0], filled[5], filled.some(Boolean), new Set(bytes(300).map(() => crypto.randomInt(3, 7))).size);
show(sizeOf(crypto.randomUUID({ disableEntropyCache: true })), Bun.randomUUIDv7() < crypto.randomUUIDv7());
show(Bun.randomUUIDv5("name", "dns"), Bun.randomUUIDv7("hex", 5).slice(0, 15), crypto.getFips());
for (const other of [bytes(4), bytes(4, 1), bytes(5)])
  await attempt("equal", () => crypto.timingSafeEqual(bytes(4), other));
checkpoint();

// Bun

for (const name of Bun.CryptoHasher.algorithms.filter(name => !/blake2s|shake/.test(name))) {
  const hasher = new Bun.CryptoHasher(name).update("a").update(new ArrayBuffer(3));
  show(hasher.algorithm, hasher.byteLength, hasher.copy().digest("hex"), hasher.digest(), hasher.digest(bytes(70)));
  show(new Bun.CryptoHasher(name, "key").update("a").digest(), Bun.CryptoHasher.hash(name, "a", "base64"));
}
show(new Bun.MD5().update("a").digest(), Bun.SHA256.hash("a", "hex"), Bun.sha("a"));
for (const algorithm of [undefined, { algorithm: "bcrypt", cost: 4 }, { algorithm: "argon2i", memoryCost: 8 }]) {
  const hashed = await Bun.password.hash("right", algorithm);
  show(hashed.slice(0, 7), await Bun.password.verify("right", hashed), Bun.password.verifySync("wrong", hashed));
}
await attempt("no hash", () => Bun.password.verify("right", "text"));
const token = Bun.CSRF.generate("secret", { sessionId: "a" });
show(["a", "b"].map(sessionId => Bun.CSRF.verify(token, { secret: "secret", sessionId })));

// crypto.subtle

const common = { hash: "SHA-256", namedCurve: "P-256", modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]) };
for (const name of ["HMAC", "ECDSA", "Ed25519", "RSA-PSS", "RSASSA-PKCS1-v1_5", "ML-DSA-44"]) {
  const algorithm = { name, ...common, saltLength: 32 };
  const made = await subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const { privateKey = made, publicKey = made } = made;
  const key = await subtle.importKey("jwk", await subtle.exportKey("jwk", publicKey), algorithm, false, ["verify"]);
  const signature = await subtle.sign(algorithm, privateKey, bytes(9));
  show(made, key, types.isCryptoKey(key), String(key));
  for (const given of [signature, damaged(signature), bytes(3)])
    show(await subtle.verify(algorithm, key, given, bytes(9)));
  await attempt("wrong use", () => subtle.sign(algorithm, key, bytes(9)));
  await attempt("not extractable", () => subtle.exportKey("jwk", key));
}
const password = await subtle.importKey("raw", bytes(9), "PBKDF2", false, ["deriveKey"]);
const stretching = { name: "PBKDF2", hash: "SHA-512", salt: bytes(8), iterations: 100 };
for (const name of ["AES-GCM", "AES-CBC", "AES-CTR", "ChaCha20-Poly1305"]) {
  const algorithm = { name, length: 128, iv: bytes(name === "AES-CBC" ? 16 : 12), counter: bytes(16) };
  const usages = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];
  const key = await subtle.deriveKey(stretching, password, algorithm, true, usages);
  for (const size of [9, 100000]) {
    const data = await subtle.encrypt(algorithm, key, bytes(size));
    show(await subtle.digest("SHA-1", data), sizeOf(await subtle.decrypt(algorithm, key, data)));
    await attempt("damaged", () => subtle.decrypt(algorithm, key, damaged(data)), sizeOf);
  }
  const wrapped = await subtle.wrapKey("jwk", key, key, algorithm);
  show(wrapped, await subtle.unwrapKey("jwk", wrapped, key, algorithm, name, false, ["encrypt"]));
  show(crypto.KeyObject.from(key).export());
}
const exchange = { name: "ECDH", namedCurve: "P-384" };
const peer = crypto.createPublicKey(otherKeys["P-384"]).toCryptoKey(exchange, true, []);
const own = keys["P-384"].toCryptoKey(exchange, false, ["deriveBits"]);
for (const bits of [null, 100, 385])
  await attempt("agree", () => subtle.deriveBits({ name: "ECDH", public: peer }, own, bits));

// Only the last keys stay parsed. The others have to come back the same from each of their forms.
const earlier = [];
for (const name of ["HMAC", "ECDSA", "Ed25519", "RSA-PSS", "ML-DSA-44"]) {
  const algorithm = { name, ...common };
  const made = await subtle.generateKey(algorithm, true, ["sign", "verify"]);
  for (const key of name === "HMAC" ? [made] : Object.values(made))
    for (const format of ["jwk", { secret: "raw", public: "spki", private: "pkcs8" }[key.type]]) {
      const copy = await subtle.importKey(format, await subtle.exportKey(format, key), algorithm, true, key.usages);
      const jwk = await subtle.exportKey("jwk", key);
      const padded = { ...jwk, [name === "HMAC" ? "n" : "k"]: "A".repeat(5000) };
      earlier.push([
        JSON.stringify(jwk),
        key,
        copy,
        await subtle.importKey("jwk", padded, algorithm, true, key.usages),
      ]);
    }
}
const halves = Object.values(keys).map(key => crypto.createPublicKey(key));
for (let n = 0; n < 100; n++) crypto.generateKeyPairSync("ed25519").publicKey.toCryptoKey("Ed25519", true, []);
for (const [text, ...both] of earlier)
  for (const key of both) show(key, JSON.stringify(await subtle.exportKey("jwk", key)) === text);

// A public key that shares a private one does not give it away.
for (const key of halves) show(key.export({ format: "jwk" }), key.export({ type: "spki", format: "der" }));
show(halves[0].export({ type: "pkcs1", format: "pem" }));

for (const name of ["md5", "sha256", "sha384"])
  for (const size of [1, 63, 64, 65, 127, 128, 129])
    for (const key of [bytes(size), crypto.createSecretKey(bytes(size))])
      show(crypto.createHmac(name, key).update("a").digest());

const inputs = ["", "abc", "é", "\ud800€", bytes(99), new Float64Array(2), new DataView(new ArrayBuffer(3))];
const seeds = [undefined, -0, 1, -1, 2 ** 32, 2 ** 50, 0n, -1n, 2n ** 63n, 2n ** 70n + 1n, "1", null, true, {}];
for (const hash of Object.values(Bun.hash)) for (const input of inputs) show(seeds.map(seed => hash(input, seed)));
