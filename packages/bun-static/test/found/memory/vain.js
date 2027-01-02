// open
import { check, peak, zero } from "./common.js";

// After many searches that have found nothing, a few heavy keys that are also targets must still go when the heap grows.
const [weak, lasting, refs] = [new WeakMap(), [], []];
for (let n = zero; n < 1300; n++) (weak.set((lasting[n] = { n }), n), refs.push(new WeakRef(lasting[n])));
for (let n = zero; n < 17; n++) Bun.gc(true);
function add(n) {
  const key = { text: `${n}`.padEnd(3e6) };
  (weak.set(key, n), refs.push(new WeakRef(key)));
}
for (let n = zero; n < 200; n++) (add(n), await new Promise(resolve => setImmediate(resolve)));
check("the peak, " + peak(), peak() < 200);
check(
  "the others",
  lasting.every((key, n) => weak.get(refs[n].deref()) === key.n),
);
console.log("done");
