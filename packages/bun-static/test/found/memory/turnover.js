// default, open, parts, parts --check
import { check, zero } from "./common.js";

// A table whose entries are replaced bit by bit is rebuilt in its own storage. Iterators that wait meanwhile find their place.
function attempt(size, waits) {
  const [map, set] = [new Map(), new Set()];
  const [values, keys] = [map.values(), set.keys()];
  for (let n = 0, seen = -1; n < 12 * size; n++) {
    (map.set("k" + n, { n }), set.add("k" + n), map.delete("k" + (n - size)), set.delete("k" + (n - size)));
    const oldest = Math.max(n - size + 1, 0);
    check("get", map.get("k" + oldest).n === oldest && set.has("k" + oldest) && !map.has("k" + (oldest - 1)));
    for (let k = 0; waits && n % waits === 0 && k < size / 2 && seen < n; k++) {
      seen = Math.max(seen + 1, oldest);
      check("step", values.next().value.n === seen && keys.next().value === "k" + seen);
    }
  }
  check("order", map.size === size && [...map].every(([key, { n }], at) => n === 11 * size + at && set.has(key)));
}
for (const size of [5, 400, 1300]) for (const waits of [0, 3, 211, 5000]) attempt(size + zero, waits);
console.log("done");
