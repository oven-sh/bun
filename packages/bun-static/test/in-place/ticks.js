// Random trees of ticks and jobs, of the program and of the engine.
import { AsyncLocalStorage } from "node:async_hooks";
import { runInThisContext } from "node:vm";

const ofEngine = runInThisContext(`[
  f => process.nextTick(f),
  f => queueMicrotask(f),
  f => process.nextTick(() => queueMicrotask(f)),
  f => queueMicrotask(() => process.nextTick(f)),
]`);
const storage = new AsyncLocalStorage();
const own = [
  f => process.nextTick(f),
  f => queueMicrotask(f),
  f => Promise.resolve().then(f),
  async f => (await 0, await 0, f()),
  async f => (await new Promise(resolve => process.nextTick(resolve)), f()),
  f => storage.run(random(9), () => process.nextTick(f)),
];
let seed = 1;
const random = limit => (seed = (seed * 48271) % 0x7fffffff) % limit;

for (let round = 0; round < 300; round++) {
  const order = [];
  let count = 0;
  function step(id) {
    order.push(`${id}:${storage.getStore() ?? ""}`);
    for (let n = random(4) ? 1 : 2; n > 0 && count < 40; n--) {
      const [next, ways] = [++count, random(12) < round % 4 ? ofEngine : own];
      ways[random(ways.length)](() => step(next));
    }
  }
  await new Promise(resolve => setImmediate(() => (step(0), setImmediate(resolve))));
  console.log(order.join(" "));
}
