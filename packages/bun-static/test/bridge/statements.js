import { Database } from "bun:sqlite";

const db = new Database();
function attempt(f) {
  try {
    return JSON.stringify(f());
  } catch (error) {
    return error.message;
  }
}
function bind(value) {
  const statement = db.query("select $a as v");
  console.log(attempt(() => statement.get(value)));
  console.log(attempt(() => statement.all(value)));
  console.log(attempt(() => statement.values(value)));
  console.log(attempt(() => statement.raw(value).length));
  console.log(attempt(() => statement.run(value)));
  console.log(attempt(() => statement.iterate(value).toArray()));
  console.log(attempt(() => db.run("select ?", value)));
  console.log(attempt(() => db.run("select 1", value)));
  console.log(attempt(() => db.query("select ?, ? as w").get(value, 2)));
  console.log(attempt(() => statement.get.call(statement, value)));
  console.log(attempt(() => statement.all.apply(statement, [value])));
  console.log(attempt(() => db.transaction(statement.get.bind(statement))(value)));
  console.log(attempt(() => db.prepare("select $a as v", value).get()));
}
class Parameters {
  $a = 2;
}
class Table extends Map {}
bind({ $a: 1 });
bind(new Parameters());
bind([3]);
bind(new Map([["$a", 4]]));
bind(new Table());
bind(new Set([5]));
bind(new WeakMap());
bind(() => 6);
bind(new Error("7"));
bind((function* () {})());
bind([9].values());
bind(Object.assign(new WeakRef(Table), { $a: 8 }));
