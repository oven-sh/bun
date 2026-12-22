// A program that runs for a while: hashes, ciphers, signatures.
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
  pbkdf2Sync,
  scryptSync,
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
let mixed = 0;
for (let i = 0; i < 3000; i++) {
  const a = createHash(["sha1", "sha256", "md5", "sha512"][i % 4])
    .update("text " + i)
    .update(Buffer.from([i & 255]))
    .digest();
  const h = createHmac("sha256", "key" + (i % 10))
    .update(a)
    .digest("base64url");
  mixed = (mixed * 31 + a[i % a.length] + h.charCodeAt(i % h.length)) >>> 0;
}
console.log(mixed, createHash("sha256").update("").digest("hex").slice(0, 16));
console.log(
  pbkdf2Sync("pass", "salt", 1000, 16, "sha256").toString("hex"),
  scryptSync("pass", "salt", 16, { N: 1024 }).toString("hex"),
);
const key = createHash("sha256").update("k").digest();
let total = 0;
for (let i = 0; i < 400; i++) {
  const iv = Buffer.alloc(16, i);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update("secret " + i, "utf8"), c.final()]);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(c.getAuthTag());
  total += Buffer.concat([d.update(enc), d.final()]).toString().length + enc[0];
}
console.log(total);
try {
  const d = createDecipheriv("aes-256-gcm", key, Buffer.alloc(16));
  d.setAuthTag(Buffer.alloc(16));
  d.update(Buffer.from("x"));
  d.final();
} catch (e) {
  console.log((e as Error).constructor.name);
}
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
console.log(
  verify(null, Buffer.from("m"), publicKey, sign(null, Buffer.from("m"), privateKey)),
  verify(null, Buffer.from("n"), publicKey, sign(null, Buffer.from("m"), privateKey)),
);
const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abc"));
console.log(
  Buffer.from(digest).toString("hex").slice(0, 16),
  timingSafeEqual(Buffer.from("a"), Buffer.from("a")),
  randomBytes(8).length,
  crypto.randomUUID().length,
  Bun.hash("abc"),
  new Bun.CryptoHasher("sha1").update("a").digest("hex"),
);
