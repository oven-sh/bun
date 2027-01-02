// Prints how many pauses are long, while a script makes cycles next to a large heap.
import vm from "node:vm";

const now = () => process.cpuUsage().user + process.cpuUsage().system;
const kept = Array.from({ length: 1e6 * process.argv.length }, (_, n) => ({ n, list: [n], text: "a" + n }));
const building = now();
const answer = vm.runInNewContext("o => ({ o, n: o.n })");
let [long, sum] = [0, 0];
for (let round = 0; round < 8000; round++) {
  const before = now();
  for (let n = 0; n < 100; n++) {
    const o = { n };
    sum += (o.answer = answer(o)).n;
  }
  await new Promise(resolve => void setImmediate(resolve));
  if (round > 1000 && now() - before > building / 6) long++;
}
for (const { n, list, text } of kept) sum += n - list[0] + !text;
console.log(JSON.stringify({ long, sum }));
