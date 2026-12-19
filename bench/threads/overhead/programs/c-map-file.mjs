import { makeOrders, summarize } from "./lib/work.mjs";
import { parallelFor } from "./lib/parallel.mjs";
const items = await new Response(JSON.stringify(makeOrders(3000))).json();
let sum = 0;
for (let round = 0; round < 20; round++) {
  const results = new Array(items.length);
  parallelFor(items.length, i => {
    results[i] = summarize(items[i]);
    if (i === -round - 1) console.log("at", items[i]);
  });
  for (const r of results) sum += r.total + r.large + r.label.length;
  if (!round) console.log(results[0]);
}
console.log(sum);
