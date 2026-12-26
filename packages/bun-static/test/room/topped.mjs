import { readFileSync } from "node:fs";

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
const [before, rows] = [peak(), []];
for (let n = 0; n < +process.argv[2]; n++) {
  const row = [];
  for (let i = 0; i < 1000; i++) row.push(i + 0.5);
  row.length = 50;
  row.push(n);
  rows.push(row);
}
console.log(rows.at(-1)[50], peak() - before);
