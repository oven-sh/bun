// What a caller leaves out does not come from Object.prototype, and a view has no say in its size.
import { createCipheriv, randomFill, randomInt } from "node:crypto";

async function isFilled(target, bytes = target) {
  await new Promise(resolve => randomFill(target, resolve));
  return bytes.subarray(0, 16).some(Boolean) && bytes.subarray(16, 32).some(Boolean);
}
for (const added of [
  {},
  { 0: "x" },
  { 0: 31 },
  { 1: "x" },
  { 1: 6 },
  { BYTES_PER_ELEMENT: "x" },
  { encoding: "hex" },
]) {
  Object.assign(Object.prototype, added);
  const bytes = new Uint8Array(32);
  const cipher = createCipheriv("aes-256-gcm", bytes, bytes);
  cipher.setAAD("user").final();
  const results = [
    cipher.getAuthTag().toString("hex"),
    new Bun.CryptoHasher("sha1").digest("hex"),
    randomInt(1),
    await isFilled(new Uint8Array(32)),
    await isFilled(bytes.buffer, bytes),
  ];
  for (const key of Object.keys(added)) delete Object.prototype[key];
  console.log(results.join());
}

class Used extends Uint8Array {
  get byteLength() {
    return 4;
  }
}
console.log(await isFilled(new Used(32)));
