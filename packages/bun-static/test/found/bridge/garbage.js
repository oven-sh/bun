// Each loop makes about 800 MB of garbage that the bridge has seen.
import { AsyncLocalStorage } from "node:async_hooks";
import vm from "node:vm";

const isSmall = () => process.memoryUsage.rss() < 400e6;
const storage = new AsyncLocalStorage();
for (let n = new Bun.CookieMap("a=1").size; n < 16000; n++) {
  const cycle = { load: new Array(12000).fill(n) };
  await storage.run((cycle.self = cycle), () => new Promise(resolve => setImmediate(resolve)));
}
console.log(isSmall());

const [read, table, kept] = [vm.runInNewContext("(o, keep) => keep ? () => o : o.a"), new WeakMap(), []];
for (let n = 0; n < 16000; n++) {
  const key = { a: n };
  table.set(key, new Array(6000).fill(n));
  n % 100 ? read(key) : (kept.push(read(key, true)), await Bun.sleep(0));
}
console.log(
  isSmall(),
  kept.every(f => table.get(f())[0] === f().a),
);

// Collecting this took minutes.
let head = {};
for (let n = 0; n < 60000; n++) head = new MessageEvent("a", { data: { head } });
let length = (Bun.gc(true), 0);
for (; head.data; head = head.data.head) length++;
console.log(length);
