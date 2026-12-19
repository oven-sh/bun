const items = Array.from({ length: 2000000 }, (_, i) => ({ x: i, y: i / 2 }));
const results = new Array(items.length);
const next = { i: 0 };
const workers = Array.from(
  { length: 3 },
  () =>
    new Thread(() => {
      for (;;) {
        const i = Atomics.add(next, "i", 1);
        if (i >= items.length) return;
        results[i] = Math.sqrt(items[i].x * items[i].x + items[i].y * items[i].y);
      }
    }),
);
workers.forEach(t => t.join());
let sum = 0;
for (const r of results) sum += r;
console.log(sum);
