// An incremental vacuum has a row without columns for each page that it frees.
import { Database } from "bun:sqlite";
import "./common.js";

class Row {}
for (const read of [
  statement => statement.get(),
  statement => statement.all(),
  statement => statement.values(),
  statement => statement.raw(),
  statement => [...statement.iterate()],
  statement => statement.as(Row).get() instanceof Row,
  statement => statement.all().map((row, n) => Object.assign(row, { n })),
  statement => statement.run(),
]) {
  const db = new Database(":memory:");
  db.run("pragma auto_vacuum = incremental; create table t (x); insert into t values (zeroblob(20000)); delete from t");
  const vacuum = db.prepare("pragma incremental_vacuum(3)");
  for (let n = 0; n < 3; n++) console.log(JSON.stringify([read(vacuum), db.query("pragma freelist_count").get()]));
}
