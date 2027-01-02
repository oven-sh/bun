// A cache drops three of four entries. Prints its peaks before and after that, in megabytes.
import { readFileSync } from "node:fs";

const peak = () => /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
const turn = () => new Promise(setImmediate);
const all = [];
for (let n = 0; n < process.argv[2]; n++) {
  all.push({ n, text: ("entry " + n).padEnd(100 + (n % 97), "x").toUpperCase(), list: [n, { n }, "item " + n] });
  if (n % 5000 === 0) await turn();
}
const before = peak();
for (let n = 0; n < all.length; n++) if (n % 4) all[n] = null;
for (let n = 0; n < 3; n++) (await turn(), Bun.gc(true), await turn());
console.log(before, peak(), JSON.stringify(all[4]).length);
