// What the program has dropped gives up its lock, although nothing needs memory.
import { Database } from "bun:sqlite";
import "./common.js";

const names = ["reading", "writing", "transaction", "kept"];
const others = names.map(name => new Database(name));
for (const db of others) db.run("pragma synchronous = off; create table t (a); insert into t values (1), (2)");
const writes = others.map(db => db.prepare("insert into t values (3)"));
function isLocked(write) {
  try {
    return !write.run();
  } catch (error) {
    return error.code;
  }
}

const [reading, writing, , kept] = names.map(name => new Database(name));
const rows = kept.prepare("select a from t").iterate();
rows.next();
function drop() {
  reading.prepare("select a from t").iterate().next();
  writing.prepare("insert into t values (4) returning a").iterate().next();
  new Database("transaction").run("begin; delete from t");
}
await new Promise(resolve => setImmediate(() => resolve(drop())));
// This has its own work at each turn.
new WeakRef(rows).deref();

let waiting = writes.slice(0, 3);
for (let n = 0; n < 40 && waiting.length; n++) {
  await Bun.sleep(250);
  // When Bun collects is not the question.
  if (!Bun.isStandaloneExecutable) Bun.gc(true);
  waiting = waiting.filter(isLocked);
}
console.log(waiting.length, isLocked(writes[3]), rows.next().value.a);
for (const db of others) console.log(db.query("select a from t").values().join());
for (const db of [reading, writing, kept]) db.close(true);
