// open
import { check, peak, zero } from "./common.js";

// Dead keys that are in cycles must not wait for the collector once they are found. About 10 MB are alive.
const [weak, recent] = [new WeakMap(), []];
for (let n = zero; n < 10000; n++) {
  const key = { me: null, lines: Array.from({ length: 200 }, () => `${n}`.padEnd(480)) };
  weak.set((key.me = recent[n % 100] = key), { key });
  check("its entry", weak.get(recent[0].me).key.lines[n % 200].length === 480);
}
check("the peak, " + peak(), peak() < 40);
console.log("done");
