import { readFileSync } from "node:fs";

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
const before = peak();
let total = 0;
for (let n = 0; n < 100; n++) total += new Uint8Array(process.argv[2] << 20).fill(n, 0, 100)[7];
console.log(total, peak() - before);
