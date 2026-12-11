import { makeOrders, summarize } from "./lib/work.mjs";
const items = makeOrders(50000);
const results = new Array(items.length);
const next = { i: 0 };
const workers = Array.from(
  { length: 3 },
  () =>
    new Thread(() => {
      for (;;) {
        const i = Atomics.add(next, "i", 1);
        if (i >= items.length) return;
        results[i] = summarize(items[i]);
      }
    }),
);
workers.forEach(t => t.join());
console.log(results.reduce((sum, r) => sum + r.total + r.large + r.label.length, 0));
