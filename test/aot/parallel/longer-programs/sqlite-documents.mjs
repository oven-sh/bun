// A program that runs for a while: documents in bun:sqlite with a cache and transactions.
import { Database } from "bun:sqlite";
const db = new Database(":memory:");
db.run("create table docs (key text primary key, value text, rev int default 1)");
const get = db.prepare("select value, rev from docs where key = $key"),
  put = db.prepare(
    "insert into docs (key, value) values ($key, $value) on conflict (key) do update set value = $value, rev = rev + 1 returning rev",
  );
class Store {
  #cache = new Map();
  get(key) {
    if (this.#cache.has(key)) return this.#cache.get(key);
    const row = get.get({ $key: key });
    const value = row ? JSON.parse(row.value) : undefined;
    this.#cache.set(key, value);
    return value;
  }
  set(key, value) {
    this.#cache.set(key, value);
    return put.get({ $key: key, $value: JSON.stringify(value) }).rev;
  }
  update(key, change) {
    return db.transaction(() => {
      const value = this.get(key) ?? { n: 0, log: [] };
      const next = change({ ...value, log: [...value.log] });
      if (next.n > 190) {
        this.#cache.delete(key);
        throw new RangeError("over at " + key);
      }
      return this.set(key, next);
    })();
  }
}
const store = new Store();
let revs = 0,
  failed = {};
for (let i = 0; i < 6000; i++) {
  try {
    revs += store.update("k" + (i % 30), v => {
      v.n++;
      if (i % 10 === 0) v.log.push(i);
      if (v.log.length > 5) v.log.shift();
      return v;
    });
  } catch (e) {
    failed[e.message] = (failed[e.message] ?? 0) + 1;
  }
}
console.log(
  revs,
  Object.keys(failed).length,
  JSON.stringify(store.get("k7")),
  JSON.stringify(store.get("none")),
  db.query("select sum(rev) as s from docs").get().s,
);
