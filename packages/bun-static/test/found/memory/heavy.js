// open
import { check, peak, zero } from "./common.js";

// A few dead entries hold most of the heap, in small cells.
const weak = new WeakMap();
function addHeavy(n) {
  const key = { n };
  weak.set(key, { key, lines: Array.from({ length: 200 }, () => `${n}`.padEnd(480)) });
  check("its entry", weak.get(key).key === key && weak.get(key).lines[n % 200].length === 480);
}
const [other, lasting, recent] = [new WeakMap(), [], []];
for (let n = zero; n < 4000; n++) {
  for (let k = zero; k < 50; k++) weak.set((recent[(50 * n + k) % 500] = { n }), null);
  addHeavy(n);
}
check("among keys that come and go, " + peak(), peak() < 50);
for (let n = zero; n < 8000; n++) addHeavy(n);
check("alone, " + peak(), peak() < 100);
for (let n = zero; n < 50000; n++) other.set((lasting[n] = { n }), n);
for (let n = zero; n < 8000; n++) addHeavy(n);
check("beside a large collection, " + peak(), peak() < 100);
check("the others", other.get(lasting[7]) === 7 && weak.has(recent[7]));
console.log("done");
