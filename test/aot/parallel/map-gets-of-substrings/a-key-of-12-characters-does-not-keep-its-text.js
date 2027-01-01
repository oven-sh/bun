// Without threads too, a substring of 12 characters that becomes a key has characters of its own.
import { heapStats } from "bun:jsc";
const map = new Map();
const set = new Set();
function add(number) {
  const text = Buffer.alloc(1 << 20, `${number} text `).toString();
  map.set(text.slice(0, 12), number);
  if (!set.has(text.slice(1, 13))) set.add(text.slice(1, 13));
}
for (let number = 0; number < 64; number++) add(number);
Bun.gc(true);
console.log(heapStats().extraMemorySize < 16 << 20, map.size, set.size, map.get("7 text 7 tex"));
/* Output:
true 64 64 7
*/
