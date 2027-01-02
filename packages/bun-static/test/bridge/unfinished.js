// Only the end of its statement commits such a row. The stack may keep a few of them alive.
import { Database } from "bun:sqlite";

const databases = [];
function abandon() {
  const db = new Database();
  db.run("create table t(x)");
  db.prepare("insert into t values (1) returning x").iterate().next();
  databases.push(db);
}
function isFinished(db) {
  try {
    return (db.run("savepoint s"), true);
  } catch {
    return false;
  }
}
for (let n = 0; n < 10; n++) abandon();
Bun.gc(true);
console.log(databases.filter(isFinished).length > 5);
