// One side keeps the latest so many values of the other. Prints the bytes that the peak has grown by, and the microseconds.
import { readFileSync } from "node:fs";
import { createContext, runInThisContext } from "node:vm";

const peak = () => /VmHWM:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] << 10;
const [kind, count, most] = process.argv.slice(2);
const keeper = (all, most) => (x, n) => void (all[n % most] = x);
const keep = kind === "theirs" ? keeper([], +most) : runInThisContext(`(${keeper})([], ${most})`);
const whole = Buffer.alloc(100);
const make = {
  short: () => Buffer.alloc(1),
  long: () => Buffer.alloc(1000, 1),
  slice: () => whole.subarray(1),
  theirs: runInThisContext("() => Buffer.alloc(1)"),
  promise: () => Promise.resolve(),
}[kind];
if (kind === "theirs") createContext();
const before = peak();
for (let n = 0; n < count; n++) if ((keep(make(), n), n % 10_000 === 0)) await new Promise(setImmediate);
console.log(JSON.stringify({ bytes: peak() - before, time: process.cpuUsage().user }));
