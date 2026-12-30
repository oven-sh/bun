// There is no memory for all of the calls at once. Each either fails or gives what a single call does.
import crypto from "node:crypto";
import { promisify } from "node:util";

const use = process.argv[2];
const costs = {
  nonce: "12345678",
  secret: "a",
  associatedData: "b",
  parallelism: 2,
  tagLength: 8,
  memory: 2 ** 18,
  passes: 1,
};
const derive = {
  scrypt: bytes => promisify(crypto.scrypt)(bytes, "salt", 8, { cost: 2 ** 17, blockSize: 16, maxmem: 2 ** 30 }),
  argon2: message => promisify(crypto.argon2)("argon2i", { message, ...costs }),
  long: () => promisify(crypto.pbkdf2)("\u9375".repeat(1e8), "salt", 1, 8, "sha1"),
  many: () => promisify(crypto.pbkdf2)("ab".repeat(2 ** 18), "salt", 1, 8, "sha1"),
}[use];
const start = performance.now();
const expected = await derive(Buffer.alloc(8, 1));
const duration = performance.now() - start;

const bytes = Buffer.alloc(8, 1);
const calls = Array.from({ length: use === "many" ? 3200 : 8 }, async () => derive(bytes));
bytes.fill(2);
// The threads end before the first callback.
Bun.sleepSync(3 * duration);
const keys = (await Promise.allSettled(calls)).filter(({ value }) => value);
console.log(keys.length > 0 && keys.every(({ value }) => value.equals(expected)));
