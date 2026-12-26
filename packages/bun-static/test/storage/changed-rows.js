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
for (const width of [9, 30, 128, 150, 240, 300])
  // No shared shape has a name as long as that.
  for (const first of ["c0", "c".repeat(100), 1000]) {
    const names = Array.from({ length: width }, (_, n) => (n ? `c${n}` : first));
    const query = db.query(
      `with t(i) as (select 1 union all select i + 1 from t where i < 50) select ${names.map(name => `'row ' || i as "${name}"`)} from t`,
    );
    const rows = query.all().slice(-6);
    let hash = 0n;
    for (let step = 1; step <= 60; step++) {
      const key = names[below(2) ? below(3) : width - 1 - below(3)];
      const made = below(8) ? CHANGES[below(CHANGES.length)](rows[below(6)], key) : query.get();
      if (made) rows[below(6)] = made;
      if (step % 6 === 0) hash = Bun.hash(JSON.stringify(rows.map(row => shown(row, key))), hash);
      if (step % 20 === 0) (await Bun.sleep(0), Bun.gc(true));
    }
    console.log(width, hash);
  }
