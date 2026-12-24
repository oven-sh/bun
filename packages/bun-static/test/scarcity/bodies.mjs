// Takes how many responses to make near the limit, of how many buffers, and the size of those. For brim.test.ts.
import { heapStats } from "bun:jsc";
import { readFileSync } from "node:fs";

const [responses, buffers, length] = process.argv.slice(2).map(Number);
const size = () => parseInt(readFileSync("/proc/" + process.pid + "/status", "utf8").split("RssAnon:")[1]) >> 10;
const wrappers = () => heapStats().objectTypeCounts.ArrayBuffer ?? 0;
const kept = Array.from({ length: buffers }, () => new Uint8Array(length).fill(1));
while (size() < 820) kept.push(new Uint8Array(1 << 20).fill(1));

const before = (Bun.gc(true), wrappers());
let most = 0;
for (let n = 1; n <= responses; n++) {
  new Response(kept[n % buffers].subarray(0, 17000));
  if (n % (responses / 10) === 0) most = Math.max(most, wrappers() - before);
}
console.log(most);
