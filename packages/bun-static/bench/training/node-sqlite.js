import { DatabaseSync } from "node:sqlite";

let total = 0;
for (const returnArrays of [false, true]) {
  const db = new DatabaseSync(returnArrays ? "items.db" : ":memory:", { returnArrays });
  db.exec("pragma journal_mode = wal; pragma synchronous = off; drop table if exists items");
  db.exec("create table items (id integer primary key, name text unique, price real, data blob)");
  const add = db.prepare("insert into items (name, price, data) values (?, ?, ?)");
  const change = db.prepare("update items set price = $price where id = :id returning id, price");
  const sql = db.createTagStore();
  db.function("twice", x => 2 * x);
  db.aggregate("added", { start: 0, step: (sum, x) => sum + x });
  for (let id = 1; id < 1000; id++) {
    db.exec("begin");
    for (let n = 5 * id; n < 5 * id + 5; n++)
      total += add.run(`item ${n}`, n / 4, n % 7 ? null : new Uint8Array(8)).changes;
    db.exec("commit");
    total += !!change.get({ id, $price: id + 0.5 }) + !!sql.get`select * from items where id = ${id}`;
    total += db.prepare("select id, name from items where id > ? limit ?").all(id, 5).length;
    for (const row of db.prepare("select price from items limit 3").iterate()) total += !!row;
    total += !!db.prepare("select added(twice(price)) from items where id < 5").get() + db.isTransaction;
  }
  db.close();
}
console.log(total);
