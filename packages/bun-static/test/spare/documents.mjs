// Keeps records that it has parsed. Each of their fields may have been read from a small document before.
// Prints the most megabytes.
import { readFileSync } from "node:fs";

function field(n) {
  const text = `${1e6 + n}, a text of middling length`;
  return process.argv[2] === "twice" ? `${JSON.parse(`["${text}", "and another one"]`)[0]}` : text;
}
const rows = [];
for (let n = 0; n < 6e4; n++)
  rows.push(JSON.parse(JSON.stringify(Array.from({ length: 10 }, (_, k) => field(10 * n + k)))));
console.log(parseInt(readFileSync("/proc/self/status", "latin1").split("VmHWM:")[1]) / 1024);
console.log(JSON.stringify(rows.at(-1)));
