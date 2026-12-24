// Rows and tables with keys of the heap, some from before the upper heap starts and some from after. The argument is the number of strings per round.
const assert = require("node:assert");
const ballast = [];
const copyOf = text => [...text].join("");
function rowOf(keys, value) {
  const row = {};
  for (const key of keys) row[key] = value;
  return row;
}
function make(round) {
  const keys = Array.from({ length: 2 + (round % 11) }, (_, n) => `key ${round} ${n}`.repeat(1 + (n % 3)));
  class Kind {
    get round() {
      return round;
    }
    keys() {
      return keys;
    }
  }
  const rows = Array.from({ length: 600 }, (_, n) => rowOf(keys, n));
  return { keys, rows, Kind, instance: new Kind(), map: new Map(), set: new Set(), weak: new WeakMap() };
}
function use({ keys, rows, Kind, map, set, weak }, round) {
  const copies = keys.map(copyOf);
  for (let n = 0; n < 40; n++) {
    const [value, added] = [{ n }, rowOf(n & 1 ? keys : copies, n)];
    assert.strictEqual(`${Object.entries(added)}`, `${keys.map(key => [key, n])}`);
    for (const row of [rows[n], rows.at(-2 * n), added])
      for (const [at, key] of keys.entries()) {
        row[key] = value;
        assert(key === copies[at] && row[copies[at]] === value && key in row && Object.hasOwn(row, copies[at]));
      }
    (rows.push(added), set.add(added), weak.set(added, n), map.set(keys[0] + rows.length, added));
  }
  for (let n = 600; n < rows.length; n++) {
    const [key, row] = [copies[0] + (n + 1), rows[n]];
    assert(map.get(key) === row && set.has(row) && weak.get(row) === n % 40);
    if (n % 3 === round % 3) assert(map.delete(key) && !map.has(key) && map.set(key, row));
  }
  for (const [n, other] of all.entries()) {
    assert(other.instance.round === n && other.instance.keys() === other.keys);
    assert.strictEqual(other.instance instanceof Kind, other.keys === keys);
    assert.strictEqual(new Set(copies).has(other.keys[0]), other.keys === keys);
  }
}
const all = [];
for (let round = 0; round < 24; round++) {
  all.push(make(round));
  for (const made of all) use(made, round);
  const strings = Array.from({ length: +process.argv[2] }, (_, n) => "s" + n);
  ballast.push(strings);
}
console.log(all.length, ballast.at(-1).at(-1));
