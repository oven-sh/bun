import { Pool } from "./lib/promise-pool.mjs";
import { makeOrders, summarize, makeText, countWords, primes, distance } from "./lib/work.mjs";
const pool = new Pool(3);
let sum = 0;
for (let round = 0; round < 100; round++) {
  const orders = makeOrders(100, round),
    text = makeText(3000, round);
  const [summaries, words, found, far] = await Promise.all([
    pool.run(list => list.map(summarize), orders),
    pool.run(countWords, text),
    pool.run(primes, 50000 + round),
    pool.run(() => distance(text.slice(0, 200), text.slice(200, 400))),
  ]);
  sum += summaries.reduce((n, s) => n + s.total, 0) + words[0][1] + found.length + far;
}
pool.close();
console.log(sum);
