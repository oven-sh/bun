// The engine makes and drops one buffer after another. Prints the share of their pages that took a fault.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const [size, count] = process.argv.slice(2).map(Number);
const faults = () => readFileSync("/proc/self/stat", "utf8").split(" ")[9];
const fill = vm.runInThisContext("size => new Uint8Array(size).fill(1).lastIndexOf(1)");
const kept = [];
while (kept.length < count) kept.push(new Uint8Array(1e6).fill(1));
const before = faults();
let bytes = 0;
while (bytes < 4e9) ((bytes += fill(1e6 * size)), await new Promise(resolve => setImmediate(resolve)));
console.log(kept.length && (4096 * (faults() - before)) / bytes);
