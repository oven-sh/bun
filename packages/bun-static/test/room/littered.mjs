import { readFileSync } from "node:fs";

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
const [list, ring] = [[], []];
function litter(count) {
  for (let i = 0; i < count; i++) ring[i % 100] = { pair: [i, i], other: ring[(i + 7) % 100]?.pair };
}
for (let i = 0; i < +process.argv[2]; i++) list.push(i + 0.5);
litter(3e6);
const before = peak();
list.length = 1;
litter(1e7);
console.log(list[0], peak() - before);
