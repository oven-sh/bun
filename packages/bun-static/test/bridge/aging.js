// Each collection of the engine is a joint one, and makes a few of its arrays old.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const own = () => +/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
const length = process.argv[2] ?? 6000;
const keep = vm.runInThisContext(`(recent => (n, o) => void (recent[n % 4] = new Array(${length}).fill(n)))([])`);
keep(0, {});
const before = own();
let most = 0;
for (let n = 0; n < 4000; n++) {
  keep(n, { list: new Array(12000).fill(n + 0.5) });
  if (n % 16 === 0) most = Math.max(most, own());
}
console.log(most - before);
