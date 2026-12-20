import { readFileSync } from "node:fs";

const resident = () => parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]) >> 10;
function work(length, count) {
  let total = 0;
  for (let n = 0; n < count; n++) total += new Float64Array(length).fill(n)[7];
  return total;
}
const before = resident();
const total = work(+process.argv[2], +process.argv[3]);
const faults = readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[7];
// Free pages go soon after the last buffer, long before the program rests. How many are not collected yet depends on the count.
for (let count = 100; count < 110; count++) {
  work(+process.argv[2], count);
  for (let n = 0; n < 3; n++) await new Promise(resolve => setTimeout(resolve, 200));
  if (resident() - before < 22) break;
}
console.log(total, faults, resident() - before);
