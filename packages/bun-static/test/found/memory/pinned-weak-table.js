// parts, parts --check
import { check, zero } from "./common.js";

// The stack still points to the old table when a collection starts, and only its card leads to the young value.
for (const make of [n => ("a,b" + n).split(","), n => JSON.stringify({ n })]) {
  const [map, a, b] = [new WeakMap(), {}, {}];
  map.set(a, 1);
  for (let round = zero; round < 10; round++) {
    map.set(b, { round });
    for (let n = 1; n < 1e5; n++) (map.delete(make), (globalThis.junk = make(n)));
    for (let n = 0; n < 1e5; n++) globalThis.junk = { round: -1 };
    check(round, map.get(b).round === round);
  }
}
console.log("done");
