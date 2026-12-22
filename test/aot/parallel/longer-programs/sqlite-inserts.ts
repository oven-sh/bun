// A program that runs for a while: bun:sqlite with many rows, groups and classes.
import { Database } from "bun:sqlite";
const db = new Database(":memory:");
db.run("create table t (id integer primary key, name text, n real, b blob)");
db.run("create index i on t (n)");
const insert = db.prepare("insert into t (name, n, b) values (?, ?, ?)");
const many = db.transaction((from: number, to: number) => {
  for (let i = from; i < to; i++)
    insert.run("name" + (i % 97), ((i * 7919) % 1000) / 4, i % 10 ? null : new Uint8Array([i & 255, i >> 8]));
});
for (let i = 0; i < 20000; i += 2000) many(i, i + 2000);
const top = db.query<{ name: string; s: number; c: number }, [number]>(
  "select name, sum(n) as s, count(*) as c from t where n > ? group by name order by s desc, name limit 5",
);
for (const limit of [0, 100, 200])
  console.log(
    top
      .all(limit)
      .map(r => `${r.name} ${r.s} ${r.c}`)
      .join(" | "),
  );
let sum = 0;
for (const row of db
  .query<{ id: number; b: Uint8Array | null }, []>(
    "select id, b from t where b is not null order by id desc limit 1500",
  )
  .iterate())
  sum += row.id + row.b![0];
console.log(sum, db.query("select count(*) as n, max(n) as m from t").get());
try {
  many(0, 1);
  db.run("insert into nothing values (1)");
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
class Row {
  name!: string;
  get upper() {
    return this.name.toUpperCase();
  }
}
console.log(
  db
    .query("select name from t limit 2")
    .as(Row)
    .all()
    .map(r => r.upper)
    .join(),
);
db.close();
