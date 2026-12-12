import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
const words = vocabulary(500), customers = Array.from({ length: 20000 }, (_, id) => ({ id, name: pick(words), region: words[rand(12)] }));
const orders = Array.from({ length: 150000 }, (_, id) => ({ id, customerId: rand(20000), status: pick(["paid", "paid", "open", "void"]), items: Array.from({ length: 1 + rand(4) }, () => ({ sku: pick(words), qty: 1 + rand(5), price: rand(10000) / 100 })) }));
start(); let sum = 0; for (let r = 0; r < 8; r++) { const byId = new Map(customers.map(c => [c.id, c]));
  const rows = orders.filter(o => o.status !== "void").flatMap(o => o.items.map(i => ({ ...i, order: o.id, region: byId.get(o.customerId).region, total: i.qty * i.price })));
  const groups = {}; for (const row of rows) ((groups[row.region] ??= {})[row.sku] ??= []).push(row);
  for (const [region, skus] of Object.entries(groups)) sum += Object.entries(skus).map(([sku, l]) => ({ region, sku, total: l.reduce((s, x) => s + x.total, 0) })).sort((a, b) => b.total - a.total)[0].total; } done(sum.toFixed(2));
if (process.argv.length > 9) console.log(words, customers, orders, sum);
