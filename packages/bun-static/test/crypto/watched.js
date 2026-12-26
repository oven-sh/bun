// The bytes of a key, and what a key or a hash keeps to itself, do not go through the built-ins that a program replaces.
import crypto from "node:crypto";
import types from "node:util/types";

const { subtle } = crypto;
const { apply, construct, getOwnPropertyDescriptor, getPrototypeOf, ownKeys } = Reflect;
const given = new Set();
const known = bytes => (given.add(Buffer.from(bytes).toString("hex")), bytes);
const [iv, data] = [known(Buffer.alloc(16, 1)), known(Buffer.alloc(16, 2))];
const large = known(Buffer.alloc(100_000, 3));
const secret = Buffer.from("0123456789abcdef");
const webKey = { kty: "oct", k: secret.toString("base64url") };
const sources = [secret, new Uint8Array(secret).buffer, new DataView(new Uint8Array(secret).buffer)];

const TypedArray = getPrototypeOf(Uint8Array);
// prettier-ignore
const classes = [Object, Array, ArrayBuffer, TypedArray, Uint8Array, DataView, Buffer, String, Number, Map, Set, WeakMap];
const holders = [...classes, ...classes.map(C => C.prototype), getPrototypeOf([].values()), Reflect, JSON, types];
const members = holders.flatMap(o => ownKeys(o).map(key => ({ o, key, ...getOwnPropertyDescriptor(o, key) })));
const methods = members.filter(({ key, value, writable }) => writable && value?.call && key !== "constructor");
methods.push(...["Uint8Array", "Set"].map(key => ({ o: globalThis, key, value: globalThis[key] })));

let seen;
for (const method of methods) {
  const { value } = method;
  method.watcher = function (...args) {
    const result = new.target ? construct(value, args) : apply(value, this, args);
    seen = { earlier: seen, values: [holderless(this), args, result] };
    return result;
  };
  Object.defineProperty(method.watcher, "length", { value: value.length });
  if (value.prototype) method.watcher.prototype = value.prototype;
}
function holderless(x) {
  for (let n = 0; n < holders.length; n++) if (holders[n] === x) return;
  return x === globalThis ? undefined : x;
}
function install(which) {
  for (let n = 0; n < methods.length; n++) methods[n].o[methods[n].key] = methods[n][which];
}
const ownValues = o => ownKeys(o).map(key => getOwnPropertyDescriptor(o, key).value);
function isPrivate(x, visited) {
  if (typeof x === "string") return x.includes(webKey.k);
  if (typeof x !== "object" || !x || visited.has(x)) return false;
  visited.add(x);
  const bytes = ArrayBuffer.isView(x) ? x.buffer : x;
  if (types.isArrayBuffer(bytes)) return bytes.byteLength > 0 && !given.has(Buffer.from(bytes).toString("hex"));
  return (types.isMap(x) ? [...x.values()] : ownValues(x)).some(value => isPrivate(value, visited));
}
async function watch(name, use) {
  seen = undefined;
  install("watcher");
  const result = await use();
  install("value");
  let count = 0;
  for (const visited = new Set(); seen; seen = seen.earlier) count += isPrivate(seen.values, visited);
  console.log(name, count, result instanceof ArrayBuffer ? result.byteLength : (result.type ?? typeof result));
  return result;
}

const [hmac, aes, ec] = [
  { name: "HMAC", hash: "SHA-256" },
  { name: "AES-GCM", length: 128, iv },
  { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" },
];
for (const source of sources) await watch("raw", () => subtle.importKey("raw", source, hmac, false, ["sign"]));
const key = await watch("jwk", () => subtle.importKey("jwk", webKey, hmac, false, ["sign", "verify"]));
await watch("algorithm", () => key.algorithm);
await watch("sign", () => subtle.sign(hmac, key, data));
await watch("sign much", () => subtle.sign(hmac, key, large));
await watch("verify", () => subtle.verify(hmac, key, iv, data));
await watch("export", () => subtle.exportKey("raw", key).catch(error => error.name));

const pair = await watch("generate", () => subtle.generateKey(ec, false, ["sign", "verify"]));
await watch("sign in a thread", () => subtle.sign(ec, pair.privateKey, data));
const { privateKey, publicKey } = await subtle.generateKey("X25519", false, ["deriveKey", "deriveBits"]);
const agreement = { name: "X25519", public: publicKey };
await watch("agree", () => subtle.deriveKey(agreement, privateKey, aes, false, ["encrypt"]));
await watch("bits", () => subtle.deriveBits(agreement, privateKey));
for (const name of ["HKDF", "PBKDF2"]) {
  const base = await subtle.importKey("raw", secret, name, false, ["deriveKey"]);
  const algorithm = { name, hash: "SHA-1", salt: iv, info: iv, iterations: 1 };
  await watch(name, () => subtle.deriveKey(algorithm, base, aes, false, ["encrypt"]));
}

const wrapper = await subtle.generateKey(aes, false, ["encrypt", "wrapKey", "unwrapKey"]);
await watch("encrypt", () => subtle.encrypt(aes, wrapper, data));
await watch("wrap", () => subtle.wrapKey("raw", key, wrapper, aes).catch(error => error.name));
const extractable = await subtle.importKey("raw", secret, hmac, true, ["sign"]);
for (const format of ["raw", "jwk"]) {
  const wrapped = known(await subtle.wrapKey(format, extractable, wrapper, aes));
  await watch("unwrap", () => subtle.unwrapKey(format, wrapped, wrapper, aes, hmac, false, ["sign"]));
}

await watch("copy", () => crypto.createHash("sha1").update("a").copy().digest("hex"));
await watch("hmac", () => crypto.createHmac("sha1", "key").update(new DataView(data.buffer)).digest("hex"));
await watch("hasher", () => new Bun.CryptoHasher("sha1").update("a").copy().digest("hex"));

const moved = known(new ArrayBuffer(200_000));
await watch("transfer meanwhile", () => [subtle.sign(ec, pair.privateKey, data), moved.transfer()][0]);
