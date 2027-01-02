// default, open
import { check, peak, zero } from "./common.js";

// Dead cycles hold the keys of a few heavy entries, among many that last.
const [weak, lasting] = [new WeakMap(), []];
for (let n = zero; n < 50000; n++) weak.set((lasting[n] = { n }), null);
for (let n = zero; n < 20000; n++) {
  const ring = { key: { n }, me: null };
  ring.me = ring;
  weak.set(ring.me.key, { lines: Array.from({ length: 200 }, () => `${n}`.padEnd(480)) });
  check("its entry", weak.get(ring.key).lines[n % 200].length === 480);
}
check("the peak, " + peak(), peak() < 300);
check(
  "the others",
  lasting.every(key => weak.has(key)),
);
console.log("done");
