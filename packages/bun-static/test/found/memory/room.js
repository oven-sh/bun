// default, open
import { check, peak, zero } from "./common.js";

// The entries are larger than their keys. The room that the dead ones leave must not raise the limit for the next search.
const [first, second] = [new WeakMap(), new WeakMap()];
const area = box => (box.right - box.left) * (box.bottom - box.top);
for (let n = zero; n < 6e6; n++) {
  const ring = { key: { n }, next: null };
  const { key } = (ring.next = ring);
  first.set(key, { left: n - 0.5, right: n + 0.5, top: n / 2, bottom: n / 2 + 1 });
  second.set(ring.next.key, { left: n / 4, right: n / 4 + 2, top: n / 2, bottom: n / 2 + 1 });
  check("its values", area(first.get(key)) + area(second.get(key)) === 3);
}
check("the peak, " + peak(), peak() < 100);
console.log("done");
