// Waits until its tables take little memory, uses them, and waits for that again.
import { readFileSync } from "node:fs";

const megabytes = () => readFileSync("/proc/self/status", "utf8").match(/RssAnon:\s*(\d+)/)[1] / 1024;
async function until(isDone) {
  for (let left = 240; left-- && !isDone();) await new Promise(resolve => setTimeout(resolve, 500));
  return isDone();
}
const start = megabytes();
const valueAt = n => (n % 2 ? 1 + (n >> 8) : 32);
const tables = [1, 2, 3].map(() => new Int32Array(1 << 19).map((_, n) => valueAt(n)));
const sparse = new Uint8Array(1 << 20).fill(1, 0, 20_000);
for (let round = 0; round < 2; round++) {
  const before = megabytes();
  console.log(before > start + 5, await until(() => megabytes() < start + 3));
  console.log(tables[0][12345], megabytes() < start + 3.5);
  console.log(
    tables.every(table => table.every((x, n) => x === valueAt(n))),
    sparse.lastIndexOf(1),
  );
}
