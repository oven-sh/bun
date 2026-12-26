// For integer-keys.test.ts. It keeps so many objects, prints the megabytes that they take, and then changes and checks them.
import { readFileSync } from "node:fs";

const range = (length, f) => Array.from({ length }, (_, n) => f(n));
const peak = () => /VmHWM:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
const keyOf = (n, i) => n + i * (1 + (n % 3));
function same(a, b) {
  if (a !== b) throw new Error(a + " is not " + b);
}

const before = peak();
const all = range(+process.argv[2], n => {
  const o = {};
  for (let i = 0; i < 200; i++) o[keyOf(n, i)] = i;
  return o;
});
console.log(peak() - before);

all.forEach((o, n) => {
  const map = new Map(range(200, i => [keyOf(n, i), i]));
  const keys = [keyOf(n, 199), keyOf(n, 199) + 9, n, n + 1, n - 1, -1, "name", 2 ** 31];
  const changed = keys[n % 8];
  if (n % 5 < 2) (delete o[changed], map.delete(changed));
  else if (n % 5 < 4) map.set(changed, (o[changed] = -1));
  for (const key of [changed, ...map.keys(), ...keys]) (same(key in o, map.has(key)), same(o[key], map.get(key)));
  same(Object.keys(o).length, map.size);
});
