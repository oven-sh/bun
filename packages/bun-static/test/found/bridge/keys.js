// A script keeps something beside a static object.
import { runInNewContext } from "node:vm";

const Table = runInNewContext(
  `(class { #map = new WeakMap(); set(o) { this.#map.set(o, ${process.argv.length}); } get(o) { return this.#map.get(o); } })`,
);
const [table, keys] = [new Table(), Array.from({ length: 50 }, () => ({}))];
for (const key of keys) table.set(key);
await Bun.sleep(1);
Bun.gc(true);
console.log(keys.filter(key => table.get(key)).length);
