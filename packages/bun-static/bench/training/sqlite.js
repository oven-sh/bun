import { Database } from "bun:sqlite";

class Order {}
let total = 0;
for (const strict of [false, true]) {
  const db = new Database(strict ? "orders.db" : ":memory:", { create: true, strict });
  db.exec("pragma journal_mode = wal; pragma synchronous = off; drop table if exists orders");
  db.run("create table orders (id integer primary key, name text unique, price real, note text, data blob)");
  const add = db.prepare("insert into orders (name, price, note, data) values (?, ?, ?, ?)");
  const change = db.query("update orders set price = $price where id = $id returning id, price");
  db.function("twice", x => 2 * x);
  db.aggregate("added", { start: 0, step: (sum, x) => sum + x });
  const addTen = db.transaction(first => {
    for (let n = first; n < first + 10; n++)
      total += add.run(`order ${n}`, n / 4, n % 3 ? null : "é", n % 7 ? null : new Uint8Array(8)).lastInsertRowid;
  });
  for (let id = 1; id < 1000; id++) {
    id % 2 ? addTen(id * 10) : addTen.immediate(id * 10);
    total += change.get(strict ? { id, price: id } : { $id: id, $price: id + 0.5 }).price;
    total += db.query("select * from orders where id = ?").get(id).name.length;
    total += db.query("select id from orders where name = ?1").get("none")?.id ?? 0;
    total += db.query("select id, name from orders where id > ? limit ?").all(id, 5).length;
    total += db.query("select price, note from orders limit 3").values().length;
    total += db.query("select name, note, data from orders limit 2").as(Order).all().length;
    for (const { price } of db.query("select price from orders limit 3").iterate()) total += price;
    total += db.run("update orders set note = ? where id = ?", [id % 2 === 0, id]).changes;
    total += db.prepare("select max(id) as last from orders").get().last;
    total += db.query("select added(twice(price)) as price from orders where id < 5").get().price;
    try {
      if (id % 20 === 0) addTen(10);
    } catch (error) {
      total += error.code.length;
    }
  }
  db.close();
}
console.log(total);
