import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
const words = vocabulary(300), rows = [];
for (let i = 0; i < 200000; i++) rows.push(`10.${rand(4)}.${rand(40)}.${rand(250)} 2024-03-${10 + rand(19)}T${10 + rand(13)}:${10 + rand(49)} ${pick(["GET", "GET", "POST"])} /${pick(words)}/${rand(1000)}?q=${pick(words)} ${pick([200, 200, 200, 404, 500])} ${rand(50000)} ${rand(9000) / 10}`);
const text = rows.join("\n"); start(); let sum = 0;
for (let r = 0; r < 6; r++) { const routes = new Map();
  for (const line of text.split("\n")) { const [ip, time, method, url, status, bytes, ms] = line.split(" "); const key = `${method} ${url.slice(0, url.indexOf("/", 1))}`;
    let s = routes.get(key); if (!s) routes.set(key, s = { hits: 0, errors: 0, bytes: 0, times: [], clients: new Set(), hours: {} });
    s.hits++; if (Number(status) >= 400) s.errors++; s.bytes += parseInt(bytes, 10); s.times.push(parseFloat(ms)); s.clients.add(ip); const hour = time.substring(11, 13); s.hours[hour] = (s.hours[hour] || 0) + 1; }
  for (const [, s] of [...routes].sort((a, b) => b[1].hits - a[1].hits)) sum += s.times.sort((a, b) => a - b)[Math.floor(s.hits * 0.95)] + s.clients.size + s.errors; }
done(sum.toFixed(1));
if (process.argv.length > 9) console.log(words, rows, text, sum);
