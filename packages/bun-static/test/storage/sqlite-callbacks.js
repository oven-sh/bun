import { Database } from "bun:sqlite";
import { readdirSync } from "node:fs";
import { checkpoint, show } from "./common.js";

process.on("uncaughtException", error => show(() => ["uncaught", error]));
const db = new Database();
db.run("create table t (a, b); insert into t values (1, 'x'), (2, 'x'), (3, 'y'), (4, 'y'), (5, 'z')");
const values = (sql, ...args) => db.prepare(sql).values(...args);
const fail = what => () => {
  throw new RangeError(what);
};

// Functions

let result;
db.function("give", () => result);
db.function("tell", { varargs: true }, (...args) => show(() => args));
db.function("exact", { safeIntegers: true }, x => x * 2n);
for (result of [undefined, true, -0, 2 ** 53, 2n ** 64n + 1n, "é\0", new Uint16Array(1), new ArrayBuffer(0), {}, fail])
  show(() => values("select give(), typeof(give())"));
show(
  () => values("select tell(), tell(1, 1.5, 'é', x'01', null, '', x'')"),
  () => values("select exact(3)"),
  () => values("select exact(9223372036854775807)"),
  () => db.function("GIVE", () => "replaced") && values("select give()"),
  () => db.function("give", x => x) && values("select give(), give(1)"),
  () => db.function("x".repeat(300), () => {}),
  () => db.function("many", Object.defineProperty(fail(), "length", { value: 2000 })),
  () => db.function("many", Object.defineProperty(fail(), "length", { value: 2 ** 31 })),
  () => db.run("create index i on t (give(a))"),
  () => db.function("direct", { directOnly: true }, () => 1).run("create view v as select direct(); select * from v"),
  () => db.function("bad", x => (x > 3 ? fail("late")() : x)).run("update t set a = -bad(a)"),
  () => values("select bad(a) from t"),
  () => values("select a from t"),
  () =>
    db.function("trace", () => /caller/.test(new Error().stack)) &&
    (function caller() {
      return [values("select trace()")];
    })(),
);
const other = new Database().function("inner", x => (x === 3 && checkpoint(), x + 1));
db.function("nested", x => other.prepare("select `inner`(?) y").get(x).y * 10);
show(() => values("select nested(a), b from t"));

// Nothing may use a connection that is calling.
const statement = db.function("during", () => result()).prepare("select during(), ?");
const idle = db.prepare("select 1");
for (result of [
  ...["all", "finalize", "as", "toString"].flatMap(key => [() => statement[key](), () => idle[key]()]),
  ...["run", "prepare", "close", "serialize"].map(key => () => db[key]("main")),
  () => db.function("f", () => {}),
  () => db.onInsert,
  () => idle.isFinalized,
  function recurse() {
    return 1 + recurse();
  },
])
  show(() => statement.values(1));
const rows = db.prepare("select * from t").iterate();
show(
  () => rows.next() && db.function("give", () => 0),
  () => rows.return(),
);

// Aggregates

const step = (sum, x) => sum + x;
db.aggregate("sum2", { start: 0, step, inverse: (sum, x) => sum - x });
db.aggregate("latest", { start: NaN, step: (_, x) => x ?? NaN, result: String });
show(() => db.query("select latest(column1) from (values (1), (null))").values());
db.aggregate("list", { start: () => [], step: (list, x) => void list.push(x), result: list => list.join("+") });
show(
  () => values("select sum2(a), list(a), list(b) from t group by b"),
  () => values("select sum2(a), list(a) from t where 0"),
  () => values("select sum2(a) over (order by a rows 1 preceding), sum2(a) over (partition by b) from t"),
  () => values("select list(a) over () from t"),
);
const windows = [0, 1].map(() => db.prepare("select sum2(a) over (order by a) n from t").iterate());
show(() => [0, 0, 1, 0, 1].map(n => windows[n].next().value));
checkpoint();
show(() => [windows[0].return(), ...windows[1]]);
for (const key of ["start", "step", "inverse", "result"]) {
  db.aggregate("broken", { step, inverse: step, varargs: true, [key]: fail(key) });
  show(
    () => values("select broken(a), list(a) from t"),
    () => values("select broken(a) over (rows 1 preceding) from t"),
  );
}

// Hooks

function hook(database, ...args) {
  show(() => [this === database, args]);
}
for (const safeIntegers of [false, true]) {
  const db = new Database("", { safeIntegers });
  db.onInsert = db.onUpdate = hook;
  show(
    () => [db.onInsert, db.onDelete],
    () =>
      db.run("create table é (a); insert into é values (1), (2); update é set a = 3; delete from é where rowid = 1"),
    () => (db.onDelete = 1),
    () => ((db.onInsert = () => db.run("select 1")), db.run("insert into é values (4)")),
    () => ((db.onInsert = null), db.run("insert into é values (5)")),
    () => (db.close(), db.onUpdate),
    () => (db.onUpdate = hook),
  );
}

// What the program drops is released, even if it never waits.

const descriptors = () => readdirSync("/proc/self/fd").length;
const before = descriptors();
for (let n = 0; n < 300; n++) {
  const db = new Database("file");
  db.function("f", () => db.filename);
  db.prepare("select f() from sqlite_schema").all();
}
Bun.gc(true);
show(() => descriptors() - before < 50);
db.run("create virtual table words using fts5(a)");
db.onInsert = () => {};
for (let n = 0; n < 20; n++) db.prepare("insert into t values (0, 0) returning a").iterate().next();
result = () => void Bun.gc(true);
show(
  () => statement.values(1),
  () => values("select count(*) from t"),
);

const last = new Database("last").function("leave", () => process.exit());
last.run("pragma journal_mode = wal; create table t (a)");
new Database("other").run("pragma journal_mode = wal; create table t (a)");
last.run("insert into t values (leave())");
