// One long key is looked up in each of many rows.
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ ({
  table: {},
  keep(key) { this.table[key] = 1; },
  count: (rows, key) => rows.filter(row => key in row).length,
  repeat(count, f) { for (let n = 0; n < count; n++) for (const key in this.table) f(key); },
  get: (row, key) => row[key],
  look(key) { return this.table[key]; },
  measure: key => key.length,
  rest: (key, n) => key.slice(n),
})`);
const [kind, length, count] = process.argv.slice(2);
const { key, rows } = JSON.parse(`{"key":"${"k".repeat(length)}","rows":[${Array(+count).fill("{}")}]}`);
rows.push({ [key]: 1 });

if (kind === "argument") console.log(engine.count(rows, key));
if (kind === "kept") {
  let total = 0;
  engine.keep(key);
  Bun.gc(true);
  engine.repeat(+count, key => (total += key.length));
  console.log(total);
}
if (kind === "get") console.log(rows.filter(row => engine.get(row, key)).length);
if (kind === "look") (engine.keep(key), console.log(rows.filter(() => engine.measure(key) && engine.look(key)).length));
if (kind === "slices") console.log(rows.map((_, n) => engine.look(key) ?? engine.rest(key, n)).at(-1).length);
