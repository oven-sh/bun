// With threads, a short substring that becomes a key of a Map or a Set has characters of its own.
// Flags: --compile-exec-argv=--useJSThreads
import { heapStats } from "bun:jsc";
const map = new Map();
const set = new Set();
function add(number) {
  const text = Buffer.alloc(1 << 20, `${number} ${number % 4 ? "narrow" : "wıde"} text `).toString();
  map.set(text.slice(0, 30), number);
  if (!set.has(text.slice(1, 100))) set.add(text.slice(1, 100));
  const key = text.slice(2, 70);
  if (map.get(key) === undefined) map.set(key, number);
}
for (let number = 0; number < 64; number++) add(number);
Bun.gc(true);
console.log(heapStats().extraMemorySize < 16 << 20, map.size, set.size);
console.log(map.get("7 narrow text 7 narrow text 7 "), map.get("8 wıde text 8 wıde text 8 wıde"));
/* Output:
true 128 64
7 8
*/
