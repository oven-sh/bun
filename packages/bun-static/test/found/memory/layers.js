// default, open
import { check, staysSmall, zero } from "./common.js";

// It takes the collector, a trace and a sweep to free such a key, and most of the heap is the storage of the entries.
const [owners, numbers] = [new WeakMap(), new WeakMap()];
staysSmall("a small key that a dead cycle and its value hold", n => {
  for (let k = zero; k < 400; k++) {
    const ring = { key: { n }, next: null };
    const { key } = (ring.next = ring);
    (owners.set(key, { key, k }), numbers.set(ring.next.key, k));
    check("its values", owners.get(key).key.n === n && numbers.get(key) === k);
  }
});
console.log("done");
