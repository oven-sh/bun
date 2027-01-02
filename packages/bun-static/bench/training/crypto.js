// Digests, signed tokens and encrypted cookies.
import crypto from "node:crypto";

const secret = crypto.pbkdf2Sync("password", "salt", 10, 32, "sha256");
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const hmac = { name: "HMAC", hash: "SHA-256" };
const cipherKey = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["encrypt", "decrypt"]);

let total = 0;
for (let n = 0; n < 2000; n++) {
  const text = `session ${n}`;
  const data = Buffer.from(text);
  total += crypto.createHash("sha256").update(text).digest("hex").length;
  total += crypto.createHash("sha1").update(data).digest("base64").length;
  total += crypto.hash("md5", text).length + crypto.hash("sha1", data, "base64url").length;
  const code = crypto.createHmac("sha256", "secret").update(text).digest();
  total += crypto.timingSafeEqual(
    code,
    crypto.createHmac("sha256", crypto.createSecretKey(secret)).update(data).digest(),
  );

  total += crypto.createHash("sha3-256").update(text).copy().digest("hex").length;
  total += new Bun.CryptoHasher("sha256").update(text).digest("hex").length;
  total += new Bun.CryptoHasher("sha256", "secret").update(data).digest().length;
  total += Bun.CryptoHasher.hash("sha256", text, "base64").length + Bun.SHA1.hash(data, "hex").length;
  total += Bun.hash(text).toString(36).length + Bun.hash.crc32(data);
  total += Bun.randomUUIDv7().length + Bun.randomUUIDv5(text, "url").length + crypto.randomInt(1);
  total += Bun.CSRF.verify(Bun.CSRF.generate("secret"), { secret: "secret" });
  total += crypto.hkdfSync("sha256", crypto.pbkdf2Sync(text, "salt", 1, 32, "sha1"), "salt", "info", 32).byteLength;

  const blocks = crypto.createCipheriv("aes-256-cbc", secret, crypto.randomBytes(16));
  total += (blocks.update(data, undefined, "hex") + blocks.final("hex")).length;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, iv);
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const decipher = crypto.createDecipheriv("aes-256-gcm", secret, iv).setAuthTag(cipher.getAuthTag());
  total += (decipher.update(sealed, undefined, "utf8") + decipher.final("utf8")).length;

  const key = await crypto.subtle.importKey("raw", secret, hmac, true, ["sign", "verify"]);
  total += await crypto.subtle.verify(hmac, key, await crypto.subtle.sign("HMAC", key, data), data);
  total += key.type === "secret" && key.algorithm.hash.name === hmac.hash && key.usages.includes("sign");
  total += (await crypto.subtle.exportKey("raw", key)).byteLength;
  const parameters = { name: "AES-GCM", iv };
  const encrypted = await crypto.subtle.encrypt(parameters, cipherKey, data);
  total += (await crypto.subtle.digest("SHA-256", await crypto.subtle.decrypt(parameters, cipherKey, encrypted)))
    .byteLength;

  if (n % 20) continue;
  const webKey = publicKey.export({ format: "jwk" });
  const pem = crypto.createPublicKey({ key: webKey, format: "jwk" }).export({ type: "spki", format: "pem" });
  total += crypto.verify("sha256", data, publicKey, crypto.createSign("sha256").update(text).sign(privateKey));
  total += crypto
    .createVerify("sha256")
    .update(text)
    .verify(pem, crypto.sign("sha256", data, privateKey));
  await crypto.subtle.importKey("jwk", webKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}
console.log(total);
