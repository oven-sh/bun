// Keys and other handles in the engine, and what they look like.
import assert from "node:assert";
import crypto from "node:crypto";
import { inspect, isDeepStrictEqual, types } from "node:util";
import { leaf } from "../system/peers/network.json";
import { attempt, bytes, describe, privateKeys } from "./common.js";

const { subtle } = crypto;
const show = (...values) => console.log(describe(values));
const keys = privateKeys(0);
const secret = crypto.createSecretKey(bytes(16));
const hmacKey = seed => subtle.importKey("raw", bytes(16, seed), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
const certificate = new crypto.X509Certificate(leaf);
const key = await hmacKey(0);

// A member that Bun gains has to be added to the library, or left to the engine there.
const membersOf = o =>
  Reflect.ownKeys(o)
    .map(key => `${String(key)}/${Object.getOwnPropertyDescriptor(o, key).value?.length}`)
    .filter(text => !/^(constructor|prototype|name|.*hasInstance\))\//.test(text))
    .sort();
const handles = [
  ...[secret, keys.RSA, crypto.createPublicKey(keys.RSA), key, crypto.createECDH("prime256v1")],
  ...[new Bun.CryptoHasher("md5"), new Bun.SHA1(), crypto.createHash("md5"), crypto.createHmac("md5", "")],
  ...[crypto.createCipheriv("aes-128-ecb", secret, null), crypto.createDecipheriv("aes-128-ecb", secret, null)],
  ...[new crypto.Sign("md5"), crypto.Verify("md5"), certificate],
];
for (const handle of handles)
  for (let o = handle; o !== Object.prototype && o !== require("node:stream").prototype; o = Object.getPrototypeOf(o))
    show(o.constructor.name.replace(/iv2$/, "iv"), membersOf(o), Object.keys(o).sort());
for (const o of [Bun.password, Bun.CSRF, Bun.CryptoHasher, Bun.SHA1, crypto.KeyObject, crypto.ECDH, CryptoKey])
  show(membersOf(o), o.length);
for (const [name, f] of Object.entries(crypto)) if (typeof f === "function") show(name, f.length);
show(crypto.constants, crypto.webcrypto === globalThis.crypto, subtle === globalThis.crypto.subtle);

for (const each of [secret, keys["P-256"], crypto.createPublicKey(keys.Ed25519), key]) {
  const clone = structuredClone({ each }).each;
  console.log(each, inspect(each), JSON.stringify(each));
  show(clone, types.isKeyObject(each), types.isCryptoKey(each), each.equals?.(clone), clone.equals?.(each));
  show(isDeepStrictEqual(each, clone));
}
show(await subtle.sign("HMAC", structuredClone(key), bytes(1)), await subtle.sign("HMAC", key, bytes(1)));
await attempt("not extractable", () => subtle.exportKey("raw", structuredClone(key)));
show(crypto.createSign("sha1").update("a").sign(structuredClone(keys.RSA)));
show(crypto.createHmac("sha1", structuredClone(secret)).update("a").digest());
show(crypto.createCipheriv("aes-128-ecb", structuredClone(secret), null).final());

// Equality is that of the contents.
for (const seed of [0, 1])
  for (const pair of [
    [crypto.createSecretKey(bytes(16)), crypto.createSecretKey(bytes(16, seed))],
    [privateKeys(0).RSA, privateKeys(seed).RSA],
    [await hmacKey(0), await hmacKey(seed)],
  ]) {
    const throws = f =>
      Promise.try(f, ...pair).then(
        () => false,
        () => true,
      );
    show(isDeepStrictEqual(...pair), Bun.deepEquals(...pair), Bun.deepEquals(...pair, true));
    show(
      await throws(assert.deepEqual),
      await throws(assert.deepStrictEqual),
      await throws(assert.partialDeepStrictEqual),
    );
  }

// What a program writes on a key changes nothing.
const forged = await hmacKey(0);
forged.usages.push("verify");
forged.algorithm.hash.name = "SHA-256";
Object.defineProperty(forged, "extractable", { value: true });
await attempt("forged", () => subtle.exportKey("raw", forged));
await attempt("forged", () => subtle.verify("HMAC", forged, bytes(20), bytes(1)));
await attempt("forged", () => subtle.sign("HMAC", forged, bytes(1)));
for (const fake of [Object.create(key), new Proxy(key, {}), Object.create(CryptoKey.prototype)])
  await attempt("fake", () => subtle.sign("HMAC", fake, bytes(1)));
await attempt("fake", () => crypto.createHmac("md5", Object.create(secret)));
await attempt("fake", () => secret.export.call(keys.RSA));
await attempt("fake", () => keys.RSA.export.call(crypto.createPublicKey(keys.RSA), { format: "jwk" }));
for (const C of [CryptoKey, crypto.KeyObject, secret.constructor]) await attempt("new", () => new C("secret", {}));

// Calls that only the engine has
const decipher = crypto.createDecipheriv("aes-128-ecb", secret, null);
show(decipher.update(bytes(32)));
await attempt("padding", () => decipher.setAutoPadding(false).final());
console.log(inspect(certificate), certificate.checkHost("localhost", { subject: "never" }));
await attempt("address", () => certificate.checkIP("other"));
// Only the bytes of a view count, and not what it says of them.
const four = () => Uint8Array.of(1, 2, 3, 4).buffer;
for (const input of [
  Object.defineProperties(new DataView(four()), { byteLength: { value: 1 }, buffer: { value: new ArrayBuffer(4) } }),
  Object.defineProperty(four(), "detached", { value: true }),
  new Uint8Array(new ArrayBuffer(2 ** 25 + 1, { maxByteLength: 2 ** 26 })),
]) {
  await attempt("hash", () => crypto.createHash("md5").update(input).digest("hex"));
  await attempt("key", () => crypto.createHmac("md5", input).digest("hex"));
  await attempt("digest", () => crypto.subtle.digest("SHA-1", input));
}

// This one is too large to be copied from the engine at once.
const large = Buffer.alloc(2 ** 29 + 1);
for (const hash of [crypto.createHmac("sha1", "key"), new Bun.CryptoHasher("sha1"), new Bun.SHA1()])
  console.log(hash.update(large).digest("hex"));

const memory = new WebAssembly.Memory({ initial: 1 });
// Without a module for it, it would be the engine's.
const importer = new WebAssembly.Module(Buffer.from("0061736d01000000020801016d016d020000", "hex"));
new WebAssembly.Instance(importer, { m: { m: memory } });
const filled = new Promise(resolve => crypto.randomFill(new Uint8Array(memory.buffer, 16, 32), 16, resolve));
memory.grow(1);
console.log(
  await filled,
  [16, 32, 48].map(at => new Uint8Array(memory.buffer, at, 16).some(Boolean)),
);

const gone = new ArrayBuffer(16);
const detached = [new Uint8Array(gone), new DataView(gone), gone];
gone.transfer();
for (const data of detached)
  for (const use of [
    () => crypto.createCipheriv("aes-128-ctr", bytes(16), bytes(16)).update(data),
    () => crypto.createCipheriv("aes-128-gcm", bytes(16), data),
    () => crypto.createHash("md4").update(data).digest(),
    () => crypto.createHmac("sha1", data).digest(),
    () => crypto.createSign("sha1").update(data).sign(keys.RSA),
    () => new Bun.CryptoHasher("sha1").update(data).digest(),
  ])
    await attempt("detached", use);

const ended = crypto.createHash("md5").end("a");
for (const data of ["", "b"]) await attempt("after the end", () => ended.update(data) === ended);
for (const hasher of [new Bun.CryptoHasher("md5"), new Bun.SHA256()])
  await attempt("clone", () => structuredClone(hasher));

// This is copied for a thread.
const cipherKey = await subtle.importKey("raw", bytes(16), "AES-GCM", false, ["encrypt"]);
const changing = Buffer.alloc(100_000);
const encrypted = subtle.encrypt({ name: "AES-GCM", iv: bytes(12) }, cipherKey, changing);
changing[0] = 1;
console.log(Buffer.from(await encrypted, changing.length).toString("hex"));

const exchange = crypto.createECDH("prime256v1").setPrivateKey(bytes(9));
await attempt("hybrid", () => exchange.getPublicKey("hex", "hybrid"));
show(exchange.setPrivateKey(bytes(10)) === exchange, exchange.getPublicKey());
show(
  keys.Ed25519.export({ format: "raw-private" }),
  crypto.createHash("shake128", { outputLength: 9 }).update("a").digest(),
);
show(await subtle.getPublicKey(keys.Ed25519.toCryptoKey("Ed25519", false, ["sign"]), ["verify"]));
show(new Bun.CryptoHasher("shake128") instanceof Bun.CryptoHasher, new Bun.MD5().update(new Blob(["a"])).digest());

class Hasher extends Bun.CryptoHasher {
  twice(data) {
    return this.update(data).update(data);
  }
}
for (const name of ["md5", "shake128"]) show(new Hasher(name).twice("a").digest(), new Hasher(name) instanceof Hasher);

// A public key that shares a private one cannot be used as that.
for (const [name, privateKey] of Object.entries(privateKeys(0))) {
  const key = crypto.createPublicKey(privateKey);
  await attempt(name, () => crypto.sign(null, bytes(9), key));
  await attempt(name, () => crypto.createSign("sha256").sign({ key }));
  await attempt(name, () => crypto.privateEncrypt(key, bytes(9)));
  await attempt(name, () => crypto.privateDecrypt(key, bytes(256)));
  await attempt(name, () => crypto.diffieHellman({ privateKey: key, publicKey: key }));
  await attempt(name, () => crypto.createPrivateKey(key));
  await attempt(name, () => key.export({ type: "pkcs8", format: "pem" }));
  await attempt(name, () => privateKey.export.call(key, { format: "jwk" }));
}
