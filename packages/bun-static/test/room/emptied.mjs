import { readFileSync } from "node:fs";

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
const [count, length] = process.argv.slice(2).map(Number);
const rows = Array.from({ length: count }, () => new Array(length).fill(0.5));
const before = peak();
for (const row of rows) {
  row.length = 0;
  for (let i = 0; i < length; i++) row.push(i);
}
console.log(rows.at(-1).at(-1), peak() - before);
