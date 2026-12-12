// Encodes and decodes orders. Objects and strings that the runtime makes.
import { Random, mix, run } from "./common.mjs";

run(150000, job => {
  const random = new Random(job);
  const items = [];
  for (let n = 5 + random.below(20); n > 0; n--)
    items.push({ sku: "sku-" + random.below(100000), count: random.below(9), price: random.below(5000) });
  const text = JSON.stringify({ id: job, customer: "customer number " + random.below(1000000), items });
  let hash = text.length;
  for (const item of JSON.parse(text).items) hash = mix(hash, item.count * item.price + item.sku.length);
  return hash;
});
