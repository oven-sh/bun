// Uses a password that it only has as 16-bit text, or as bytes that it wipes, and waits for the test to search its memory.
import crypto from "node:crypto";
import { readSync } from "node:fs";
import { promisify } from "node:util";

const [use, list] = process.argv.slice(2);
const codes = JSON.parse(list);
const text = String.fromCharCode(...codes, 0xd800);
const hex = codes.map(code => code.toString(16)).join("");
const cheap = { algorithm: "argon2id", memoryCost: 8, timeCost: 1 };
const argon2 = { message: text, secret: text, nonce: "12345678", parallelism: 1, tagLength: 16, memory: 8, passes: 1 };
const ecdh = () => crypto.createECDH("secp521r1").setPrivateKey(hex, "hex");
async function withBytes(f) {
  // As long as the text. The test depends on that length.
  const bytes = new Uint8Array(codes.length + 1);
  codes.forEach((code, n) => (bytes[n] = code));
  await f(bytes);
  if (codes.some((code, n) => bytes[n] !== code)) throw new Error("The program's own bytes have changed");
  bytes.fill(0);
}
const uses = {
  "a Buffer": () => Buffer.from(text),
  "pbkdf2": () => promisify(crypto.pbkdf2)(text, "", 1, 16, "sha256"),
  "pbkdf2 of bytes": () => withBytes(bytes => promisify(crypto.pbkdf2)(bytes, bytes, 1, 16, "sha256")),
  "pbkdf2Sync": () => crypto.pbkdf2Sync(text, "", 1, 16, "sha256"),
  "pbkdf2Sync of bytes": () => withBytes(bytes => crypto.pbkdf2Sync(bytes, "", 1, 16, "sha256")),
  "scrypt": () => promisify(crypto.scrypt)(text, "", 16, { N: 2, r: 1 }),
  "scryptSync": () => crypto.scryptSync(text, "", 16, { N: 2, r: 1 }),
  "argon2": () => promisify(crypto.argon2)("argon2id", argon2),
  "argon2Sync": () => crypto.argon2Sync("argon2id", argon2),
  "hash": () => Bun.password.hash(text, cheap),
  "hashSync": () => Bun.password.hashSync(text, cheap),
  "verify": () => Bun.password.verify(text, "not a hash").catch(() => {}),
  "verifySync": () => Bun.password.verifySync(text, Bun.password.hashSync("a", cheap)),
  "getPrivateKey": () => ecdh().getPrivateKey("base64"),
  "computeSecret": () => ecdh().computeSecret(ecdh().getPublicKey(), undefined, "hex"),
  "base64": (_, n) => crypto.createSecretKey(text + " ".repeat(40 * n), "base64"),
};
if (use) {
  globalThis.kept = await Promise.all(Array.from({ length: 16 }, uses[use]));
  console.log("ready");
  readSync(0, Buffer.alloc(1));
} else console.log(JSON.stringify(Object.keys(uses)));
