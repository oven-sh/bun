// Keeps instances or literals with the same fields, and prints the megabytes that they take.
import { readFileSync } from "node:fs";

// Nothing is ever looked up in its prototype.
class Fields {
  a = 1;
  b = 2;
  c = 3;
  d = 4;
  e = 5;
}
const rows = [];
const areLiterals = process.argv[2] === "literals";
for (let n = 0; n < 1.5e6; n++) rows.push(areLiterals ? { a: 1, b: 2, c: 3, d: 4, e: 5 } : new Fields());
console.log(parseInt(readFileSync("/proc/self/status", "latin1").split("RssAnon:")[1]) / 1024);
// This makes them dynamic.
console.log(rows.every(row => new Proxy(row, {}).e === 5));
