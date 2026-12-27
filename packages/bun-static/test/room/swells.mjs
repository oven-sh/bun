// Prints how many times the first round's page faults all rounds take.
import { readFileSync } from "node:fs";

const faults = () => +readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[7];
const headers = process.argv[2] === "engine" ? new Headers() : undefined;
function work(length) {
  let rows = [];
  for (let id = 0; id < 200_000; id++) {
    const row = { self: null, text: ("n" + id).padEnd(900, "x").toUpperCase() };
    if (rows.push((row.self = row)) >= length) (headers?.has(rows[id % length].self.text), (rows = []));
  }
}
await new Promise(resolve => setTimeout(resolve));
const start = faults();
work(200_000);
const first = faults() - start;
for (let n = 0; n < 15; n++) work(100);
console.log((faults() - start) / first);
