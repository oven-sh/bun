// Rounds of large buffers, of which only one byte is used.
import { readFileSync } from "node:fs";

function round(count) {
  const kept = [];
  for (let n = 0; n < count; n++) (kept[n] = new Uint8Array(1e6))[9 + count] = n;
  return kept.every((bytes, n) => bytes.subarray(0, 999).reduce((sum, byte) => sum + byte) === n);
}
let isIntact = true;
for (const count of [240, 30, 31, 200, 32, 33]) {
  isIntact &&= round(count + process.argv.length);
  await new Promise(resolve => setTimeout(resolve));
}
console.log(isIntact, /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10);
