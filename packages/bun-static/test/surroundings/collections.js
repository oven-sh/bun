// What asks for a collection or for the size of the heap, with and without the engine.
import { edenGC, fullGC, gcAndSweep, heapSize, heapStats } from "bun:jsc";
import { checkpoint, log } from "../system/common.js";

const turn = () => new Promise(resolve => setTimeout(resolve, 1));
const collectors = { gcAndSweep, fullGC, gc: () => Bun.gc(true) };
const sizes = { ...collectors, edenGC, heapSize };
const makers = { plain: () => ({}) };

checkpoint();
log([edenGC, fullGC, gcAndSweep, heapSize, heapStats].map(f => [f.name, f.length]));
if (process.env.ENGINE_AT) {
  const hold = new Function("x", "/* bun:jsc */ return { x }");
  Object.assign(makers, {
    engine: () => hold(1),
    shown: (x = {}) => (hold(x), x),
    cycle: (x = {}) => ((x.holder = hold(x)), x),
  });
  Object.assign(sizes, { stats: () => heapStats().heapSize });
  const stats = heapStats();
  log(Object.keys(stats), stats.objectCount > 0, stats.heapCapacity >= stats.heapSize);
}

for (const [name, collect] of Object.entries(collectors))
  for (const [kind, make] of Object.entries(makers)) {
    const kept = make();
    const [keptRef, refs] = [new WeakRef(kept), Array.from({ length: 100 }, () => new WeakRef(make()))];
    // Stale words on the stack may keep some for a while.
    let areGone = false;
    for (let tries = 0; tries < 5 && !areGone; tries++) {
      await turn();
      collect();
      areGone = refs.filter(ref => ref.deref()).length < 10;
    }
    log(name, kind, areGone, keptRef.deref() === kept);
  }

// One stale word could keep all that a single list has had.
const lists = Array.from({ length: 100 }, () => []);
for (const [name, size] of Object.entries(sizes)) {
  const measure = async () => (await turn(), gcAndSweep(), size());
  const before = await measure();
  for (let n = 0; n < 1e5; n++) lists[Math.floor(n / 1000)].push({ n, pair: [n, name] });
  const full = await measure();
  let count = 0;
  for (const list of lists) {
    for (const { pair } of list) if (pair[1] === name) count++;
    list.length = 0;
  }
  log(name, count, before > 0, full - before > 2e6, full - (await measure()) > 2e6);
}
