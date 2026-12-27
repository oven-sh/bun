// Each object of the engine has a weak key of the program, whose value is the next object. Prints the microseconds.
import { runInThisContext } from "node:vm";

const make = process.argv[2] === "views" ? () => Buffer.alloc(1) : () => ({});
const wrap = runInThisContext("key => ({ key })");
const next = new WeakMap();
let first;
for (let n = 0; n < 16_000; n++) {
  const key = make();
  (next.set(key, first), (first = wrap(key)));
}
Bun.gc(true);
let length = 0;
for (; first; first = next.get(first.key)) length++;
console.log(JSON.stringify({ length, time: process.cpuUsage().user }));
