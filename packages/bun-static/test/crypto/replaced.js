// Keys and results do not go through what the program puts in the place of Buffer and of the functions of JSON.
import crypto from "node:crypto";
import { promisify, types } from "node:util";

const { subtle } = crypto;
const Real = Buffer;
const secret = Real.alloc(16, 1);
globalThis.Buffer = undefined;
JSON.parse = JSON.stringify = () => console.log("replaced");

console.log(crypto.createHash("md5").update("-_-_", "base64url").digest().toString("base64url"));
console.log(crypto.createHmac("sha1", "key").update("61", "hex").digest() instanceof Real);
console.log(crypto.createCipheriv("aes-128-ctr", secret, secret).update("-_-_", "base64url", "hex"));
console.log(crypto.pbkdf2Sync("a", "b", 1, 8, "sha1").toString("hex"));
const pem = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
console.log(crypto.createPrivateKey(pem).asymmetricKeyType);

const webKey = { kty: "oct", k: secret.toString("base64url"), x: "\ud800\0" };
const key = await subtle.importKey("jwk", webKey, "AES-KW", true, ["wrapKey", "unwrapKey"]);
const wrapped = await subtle.wrapKey("jwk", key, key, "AES-KW");
console.log(Real.from(await subtle.digest("SHA-1", wrapped)).toString("hex"));
console.log((await subtle.unwrapKey("jwk", wrapped, key, "AES-KW", "AES-KW", false, ["wrapKey"])).usages);

for (const x of [key, crypto.createSecretKey(secret)])
  for (const prototype of [CryptoKey.prototype, crypto.KeyObject.prototype, null])
    console.log(types.isKeyObject(Object.setPrototypeOf(x, prototype)), types.isCryptoKey(x));
Object.defineProperty(globalThis, "crypto", { value: {} });
console.log(crypto.webcrypto.randomUUID().length, crypto.webcrypto.getRandomValues(new Uint8Array(1)).length);
for (const size of [16, 100_000]) console.log((await promisify(crypto.randomBytes)(size)).length);
