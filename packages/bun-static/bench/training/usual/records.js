// Many records that are read, indexed, sorted and reported. They last for several collections.

import { readFileSync, writeFileSync } from "node:fs";
import { file, pick, repeat, text } from "../common.js";

const DAY = 864e5;
const rowOf = (n, name) => ({
  id: n,
  name,
  kind: pick(["new", "open", "closed"], n),
  price: ((n * 7919) % 10007) / 100,
  date: new Date(Date.UTC(2020, 0, 1) + (n % 900) * DAY).toISOString(),
  tags: ["t" + (n % 50), "u" + (n % 7)].slice(n % 3),
  owner: n % 5 ? { id: n % 400, isActive: n % 2 === 0 } : null,
});
function read(count, nameOf) {
  const rows = Array.from({ length: count }, (_, n) => rowOf(n, nameOf(n)));
  writeFileSync(file(0), rows.map(row => JSON.stringify(row)).join("\n"));
  writeFileSync(file(1), JSON.stringify({ rows }, null, 2));
  const lines = readFileSync(file(0), "utf8").split("\n").filter(Boolean);
  return [...lines.map(line => JSON.parse(line)), ...JSON.parse(readFileSync(file(1)).toString()).rows];
}
function index(rows) {
  const [byName, byOwner, byMonth, counts, tags] = [new Map(), {}, {}, Object.create(null), new Set()];
  for (const row of rows) {
    const date = new Date(Date.parse(row.date));
    const month = date.getUTCFullYear() + "-" + String(date.getUTCMonth() + 1).padStart(2, "0");
    const sum = (byMonth[month] ??= { count: 0, total: 0, squares: 0, least: Infinity });
    (sum.count++, (sum.total += row.price), (sum.squares += row.price ** 2));
    sum.least = Math.min(sum.least, Math.round(row.price * Math.pow(1.01, date.getUTCDay())));
    if (!byName.has(row.name)) byName.set(row.name, []);
    byName.get(row.name).push({ ...row, date, month });
    (byOwner[row.owner?.id ?? 0] ||= []).push(row);
    counts[row.kind + "/" + row.name] = (counts[row.kind + "/" + row.name] || 0) + 1;
    for (const tag of row.tags) tags.has(tag) || tags.add(tag);
  }
  for (const key of Object.keys(counts)) if (key.endsWith("7")) (delete counts[key], byName.delete(key.split("/")[1]));
  return { byName, byOwner, byMonth, counts: { ...counts }, tags: [...tags].sort() };
}
function report({ byName, byOwner, byMonth, tags }) {
  let out = tags.toSorted((a, b) => b.localeCompare(a)).join(", ") + "\n";
  for (const [month, { count, total, squares }] of Object.entries(byMonth).sort(([a], [b]) => (a < b ? -1 : 1)))
    out += month.padEnd(9) + (total / count).toFixed(2).padStart(8) + " " + Math.sqrt(squares) + "\n";
  const rows = [...byName.values()].flat().sort((a, b) => b.price - a.price || a.date - b.date);
  for (const [n, { name, price, month }] of rows.entries()) out += [n, name.replaceAll("\n", " "), price, month] + "\n";
  const totals = Object.values(byOwner).map(rows => rows.reduce((sum, row) => sum + Math.log(1 + row.price), 0));
  writeFileSync(file(2), out + JSON.stringify(totals, (_, value) => value));
}

const kept = [];
await repeat(4, n => {
  kept[n % 3] = index(read(6000, n % 2 ? text : id => "name " + id));
  report(kept[n % 3]);
});
