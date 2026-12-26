// Rows that have the same list of keys. A change to one must not show in the others.
import { Database } from "bun:sqlite";

let seed = +process.argv[2] || 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
class Stamp extends function (o) {
  return o;
} {
  #mark = 1;
  static has = o => #mark in o;
}
const symbol = Symbol();
const CHANGES = [
  (row, key) => void Reflect.deleteProperty(row, key),
  (row, key) => void Reflect.set(row, key, `new ${seed}`),
  (row, key) => void Reflect.set(row, key + seed, 1),
  (row, key) => void Reflect.defineProperty(row, key, { enumerable: false }),
  (row, key) => void Reflect.defineProperty(row, key, { get: () => key, configurable: true }),
  row => void Reflect.set(row, ["added", "more", "most", 7, symbol, Symbol.toStringTag][below(6)], [seed]),
  row => Object.keys(row).forEach((key, n) => n % 9 && Reflect.deleteProperty(row, key)),
  row => Object.keys(row).forEach((key, n) => n < 20 && Reflect.defineProperty(row, key, { writable: false })),
  row => void (Object.isExtensible(row) && !Stamp.has(row) && new Stamp(row)),
  row => void Reflect.setPrototypeOf(row, below(2) ? null : Stamp.prototype),
  row => void [Object.freeze, Object.seal, Object.preventExtensions][below(3)](row),
  row => ({ ...row }),
  row => ({ ...row, added: 1, more: 2 }),
  row => ({ first: 1, ...row }),
  ({ c1, ...rest }) => rest,
  row => Object.assign({}, row),
  row => Object.create(row),
  row => structuredClone(row),
  row => {
    const copy = { ...row };
    delete copy.c1;
    copy.added = 1;
    return { count: Object.keys(copy).length };
  },
  // Caches come to depend on it.
  row => ({ read: Array.from({ length: 2000 }, () => [row.c1, row.added]).at(-1) }),
];
const shown = (row, key) => [
  [row, row[key], row.c1, row.added, key in row, Object.isFrozen(row), Stamp.has(row)],
  Reflect.ownKeys(row).map(key => [String(key), Object.getOwnPropertyDescriptor(row, key)]),
];

const db = new Database();
// Columns that the program mentions, behind those of a shared shape. Such a row already has a shared list while it is made.
for (const width of [128, 150, 240]) {
  const columns = Array.from({ length: width }, (_, n) => `i as c${n}`);
  const table = `(with t(i) as (select 1 union all select i + 1 from t where i < 500) select ${columns} from t)`;
  db.query(`select * from ${table}`).all();
  for (const tail of [["total"], ["total", "added"], ["total", `d${width}`, "more"], [..."abcdefghijklmnopqrst"]]) {
    const rows = db.query(`select *, ${tail.map(name => `c1 as ${name}`)} from ${table} limit 5`).all();
    delete rows[1].c1;
    rows[2].most = db.query(`select *, 1 from ${table}`).values().length;
    console.log(width, Bun.hash(JSON.stringify(rows.map(row => shown(row, "total")))));
  }
}

for (const width of [9, 30, 128, 150, 240, 300])
  // No shared shape has a name as long as that.
  for (const first of ["c0", "c".repeat(100), 1000]) {
    const names = Array.from({ length: width }, (_, n) => (n ? `c${n}` : first));
    const query = db.query(
      `with t(i) as (select 1 union all select i + 1 from t where i < 50) select ${names.map(name => `'row ' || i as "${name}"`)} from t`,
    );
    const all = query.all();
    const rows = all.slice(-6);
    let hash = 0n;
    for (let step = 1; step <= 60; step++) {
      const key = names[below(2) ? below(3) : width - 1 - below(3)];
      const made = below(8) ? CHANGES[below(CHANGES.length)](rows[below(6)], key) : query.get();
      if (made) rows[below(6)] = made;
      if (step % 6 === 0) hash = Bun.hash(JSON.stringify(rows.map(row => shown(row, key))), hash);
      if (step % 20 === 0) (await Bun.sleep(0), Bun.gc(true));
    }
    // Once enough rows have had the same changes, they share the result.
    let many = all.slice(0, -6);
    for (let step = 0; step < 4; step++) {
      const [change, key, start] = [CHANGES[[0, 3, 4, 5, 5, 8][below(6)]], names[below(width)], seed];
      for (const row of (many = many.slice(0, -1))) ((seed = start), change(row, key));
    }
    hash = Bun.hash(JSON.stringify(all.slice(-14, -6).map(row => shown(row, "more"))), hash);
    console.log(width, hash);
  }
