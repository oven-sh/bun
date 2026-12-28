// Keeps many different patterns. Prints their megabytes, and the least time of work that has nothing to do with them.
import { readFileSync } from "node:fs";

const hasRepeats = process.argv[2] === "repeats";
const kept = Array.from({ length: 4e5 }, (_, n) => new RegExp(`^/users/${hasRepeats && n % 8 === 0 ? n % 8000 : n}`));
Bun.gc(true);
console.log(parseInt(readFileSync("/proc/self/status", "latin1").split("RssAnon:")[1]) / 1024);

const recent = [];
function time() {
  const start = performance.now();
  for (let n = 0; n < 2e4; n++) recent[n & 3] = new Uint8Array(4000);
  return performance.now() - start;
}
console.log(Math.min(...Array.from({ length: 200 }, time)));
console.log(kept[7].test("/users/7"), recent[0][0]);
