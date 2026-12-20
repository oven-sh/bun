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
  total += crypto.hash("md5", text).length;
  const code = crypto.createHmac("sha256", "secret").update(text).digest();
  total += crypto.timingSafeEqual(
    code,
    crypto.createHmac("sha256", crypto.createSecretKey(secret)).update(data).digest(),
  );

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secret, iv);
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const decipher = crypto.createDecipheriv("aes-256-gcm", secret, iv).setAuthTag(cipher.getAuthTag());
  total += (decipher.update(sealed, undefined, "utf8") + decipher.final("utf8")).length;

  const key = await crypto.subtle.importKey("raw", secret, hmac, false, ["sign", "verify"]);
  total += await crypto.subtle.verify(hmac, key, await crypto.subtle.sign("HMAC", key, data), data);
  const parameters = { name: "AES-GCM", iv };
  const encrypted = await crypto.subtle.encrypt(parameters, cipherKey, data);
  total += (await crypto.subtle.digest("SHA-256", await crypto.subtle.decrypt(parameters, cipherKey, encrypted)))
    .byteLength;

  if (n % 20 === 0)
    total += crypto.verify("sha256", data, publicKey, crypto.createSign("sha256").update(text).sign(privateKey));
}
console.log(total);
