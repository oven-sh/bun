// default, open
import { check, large, staysSmall, zero } from "./common.js";

// The cycles outlast their keys by one search, which must not leave a little more room for them each time.
const [seen, sizes] = [new WeakSet(), new WeakMap()];
staysSmall(
  "large cycles behind keys of two collections",
  n => {
    for (let k = zero; k < 8; k++) {
      const ring = { text: large(n), next: null };
      const key = [(ring.next = ring)];
      (seen.add(key), sizes.set(key, k));
      check("its entries", seen.has(key) && sizes.get(key) < key[0].next.text.length);
    }
  },
  100,
);
console.log("done");
