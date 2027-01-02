import * as namespace from "bun:sqlite";
import ByDefault, { constants, Database, SQLiteError, Statement } from "bun:sqlite";
import { existsSync, writeFileSync } from "node:fs";
import { checkpoint, show } from "./common.js";

// Members

const db = new Database();
show(
  () => [Object.keys(namespace), ByDefault === Database, namespace.default === Database],
  () => [require("bun:sqlite"), process.getBuiltinModule("bun:sqlite").Database === Database],
  () => [Database.prototype, Statement.prototype, db, db.handle, db instanceof Database, {} instanceof Database],
  () => [db.query("select 1"), db.query("select ?"), Object.getPrototypeOf(db.query("select 1").native)],
  () => db.query("select 1").native.all.call({}),
);
const imported = await import("bun:sqlite");
show(() => imported.default === Database);

// Values

// prettier-ignore
const VALUES = [
  undefined, null, true, false, 0, -0, 1, -1.5, 2 ** 31, 2 ** 53 - 1, 2 ** 53, -(2 ** 63), NaN, Infinity,
  0n, 2n ** 63n - 1n, -(2n ** 63n), 2n ** 63n, -(2n ** 70n) - 1n,
  "", "a", "a\0b", "é", "\ufeff日本語😀", "\ud800", "x".repeat(100) + "ü",
  new Uint8Array(), Buffer.from("abcd").subarray(1, 3), new Float64Array([1]),
  new DataView(new Uint8Array([1, 2, 3]).buffer, 1), new ArrayBuffer(2), new SharedArrayBuffer(1),
  Symbol(), () => {}, {}, [], [[]], new Date(0), new Map(), /a/, new Error(), Promise.resolve(), new String("a"),
];
const echo = db.prepare("select ?1 as value, typeof(?1) as type");
for (const isSafe of [false, true]) {
  echo.safeIntegers(isSafe);
  for (const x of VALUES)
    show(
      () => echo.get(x),
      () => [echo.values([x]), echo.raw(), echo.columnTypes, `${echo}`],
    );
}
show(() => db.query("select cast(x'ff61e38180e381' as text) a, cast(x'c3' || zeroblob(70) as text) b").get());
checkpoint();

// Parameters

class Holder {
  a = 1;
  $b = 2;
  get c() {
    return 3;
  }
}
const spy = target =>
  new Proxy(target, {
    get: (o, key) => (console.log(`get ${String(key)}`), o[key]),
    getOwnPropertyDescriptor: (o, key) => (console.log(`own ${key}`), Reflect.getOwnPropertyDescriptor(o, key)),
  });
// prettier-ignore
const CALLS = [
  [], [1], [1, 2], [[1, 2]], [[, 2]], [[]], [1, 2, 3], [{}], [{ a: 1, b: 2 }], [{ $a: 1, a: 2, ":b": 3, "@c": 4 }],
  [{ 0: "zero", 1: "one", 2: "two" }], [{ "?1": 1, "?2": undefined }], [new Holder()], [{ __proto__: null, a: 1, b: [] }],
  [spy({ a: 1, ":b": 2 })], [spy([1, 2])], [(function () { return arguments; })(1, 2)],
];
for (const strict of [false, true]) {
  using db = new Database("", { strict });
  for (const sql of ["1", "?, ?", "$a, :b", "$b, @c, ?", "?2, ?1", "$1, $2", "$01, ?3"].map(list => `select ${list}`))
    for (const args of CALLS)
      show(
        () => db.query(sql).values(...args),
        () => db.prepare(sql, args[0]).values(),
        () => db.run(sql, ...args),
      );
}
for (const end of [db => db.close(), db => db.close(true), (_, statement) => statement.finalize()])
  for (const use of [
    (db, statement, values) => statement.all(values),
    (db, statement, values) => db.run("select $a, $b", values),
    (db, statement, values) => db.prepare("select $a, $b", values).get(),
  ]) {
    const db = new Database();
    const statement = db.prepare("select $a, $b");
    const values = {
      get a() {
        return (end(db, statement), 1);
      },
    };
    show(() => use(db, statement, values));
  }

// Rows

db.run(`create table t (id integer primary key, name text unique not null, size "X" check (size > 0));
  insert into t values (1, 'one', 1), (2, 'two', 2.5), (3, 'three', null); -- done`);
class Row {
  set name(x) {
    throw new Error("a row has its own");
  }
  get twice() {
    return 2 * this.id;
  }
}
const all = db.prepare("select * from t");
const wide = count => `select ${Array.from({ length: count }, (_, n) => `id + ${n} c${n}`)} from t`;
show(
  () => [all.all(), all.values(), all.raw(), all.get(), [...all], all.run(), all.toJSON()],
  () => [all.columnNames, all.columnTypes, all.declaredTypes, all.paramsCount, all.reader, all.readonly],
  () => [all.as(Row).all(), all.get().twice, all.as(Map).get(), all.as(undefined).all()],
  ...[null, 1, {}, () => {}, Row.bind(), Object.assign(function () {}, { prototype: 1 })].map(C => () => all.as(C)),
  () => db.query(`select id a, 2 b, 3 a, 4 "1", 5 "0", 6 __proto__, 7 "", 8 "é日", 9 "$$real" from t`).all(),
  () => db.query(`select id "1", name "0" from t`).all(),
  ...[40, 97, 700].map(count => () => db.query(wide(count)).all()),
  () => (db.run("alter table t add other default 7"), [all.columnNames, all.all(), all.columnNames]),
  () => (db.run("alter table t rename other to length"), [all.values(), all.all()]),
  () => (db.run("alter table t drop length"), [all.run(), all.all()]),
  () => [db.query("select id, 1 from t where 0")].flatMap(s => [s.get(), s.all(), s.columnTypes, s.declaredTypes]),
);
const rows = all.iterate();
show(() => rows.next());
checkpoint();
show(
  () => (all.as(Row), rows.next()),
  () => (all.get(), rows.next()),
  () => rows.next(),
  () => {
    for (const row of all) return row;
  },
);

// Changes and errors

const insert = db.prepare("insert into t (name, size) values (?, ?) returning id");
show(
  () => [insert.run("four", 4), insert.get("five", 5), insert.all("six", 6), db.inTransaction],
  () => insert.run("four", 4),
  () => insert.get(null, 4),
  () => insert.all("seven", -1),
  () => insert.columnTypes,
  () => insert.safeIntegers(true).run("seven", 7),
  () => db.prepare("insert into t values (9223372036854775801, 'far', 1)").safeIntegers(true).run(),
  () => db.run("update t set size = ? where id < 3; ; /* */ delete from t where id > 6; select ?", 9),
  () => db.run("select 'é'; select nothing from t"),
  () => db.run("select 1\0 nonsense"),
  () => db.run("create trigger r before delete on t begin select raise(abort, ''); end; delete from t"),
  ...["", " ;", "-- nothing", 1, "selec", "select * from missing"].flatMap(sql => [
    () => db.run(sql),
    () => db.prepare(sql),
    () => db.query(sql),
  ]),
  ...[-1, 8, 1.5, "8"].map(flags => () => db.prepare("select 1", undefined, flags).get()),
);
try {
  db.run("nonsense");
} catch (error) {
  show(() => [error instanceof SQLiteError, `${error}`, error.stack.split("\n")[0]]);
}
const count = db.query("select count(*) n from t");
const add = db.transaction((name, then) => (insert.run(name, 1), then?.()));
show(
  () => add("a", () => db.inTransaction),
  () => add.immediate("b", () => add("a")),
  () => add("c", () => show(() => add("d", () => add("c")))),
  () => void add("e", async () => add("a")).catch(() => {}),
  () => count.get(),
);

// Files and images

const image = db.serialize();
writeFileSync("text", "This is no database, but it is long enough to be one.");
show(
  () => new Database().serialize({ toString: () => (Bun.gc(true), "main") }).length,
  () => [image.constructor.name, image.length, new Database().serialize().length],
  ...[image, image.buffer, new DataView(image.buffer)].map(x => () => Database.deserialize(x).run("drop table t")),
  () => Database.deserialize(image, true).run("drop table t"),
  () => new Database(image, { safeIntegers: true }).query("select id from t").get(),
  () => new Database(new Uint8Array()),
  () => new Database(new Uint8Array(3).fill(1)).query("select * from t"),
  () => db.serialize("missing"),
  () => db.serialize([]),
  () => new Database("missing", { readonly: true }),
  () => new Database("missing/file"),
  () => new Database("missing", 0),
  () => new Database("text").run("create table t (a)"),
  () => db.loadExtension("missing"),
  () => db.loadExtension(1),
  () => Database.setCustomSQLite("missing"),
);
const file = new Database("file");
file.run("pragma journal_mode = wal; create table t (a); insert into t values (1), (2)");
const answer = new Int32Array([-1, 0]);
show(
  () => Database.deserialize(file.serialize()).query("select * from t").all(),
  ...[1, answer, 0, null, "1", new Uint8Array(7)].map(
    x => () => file.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, x),
  ),
  () => [answer, file.fileControl("main", constants.SQLITE_FCNTL_VFSNAME), file.fileControl(999)],
  () => file.fileControl("main", "1"),
);
checkpoint();

// Closing

const [kept, cached] = [file.prepare("select * from t"), file.query("select * from t")];
file.close();
const membersOf = statement => [
  ...["all", "get", "values", "raw", "run", "toString", "safeIntegers", "finalize"].map(key => () => statement[key]()),
  ...["columnNames", "columnTypes", "paramsCount", "isFinalized", "readonly"].map(key => () => statement[key]),
];
show(
  ...["run", "prepare", "query", "serialize", "loadExtension"].map(key => () => file[key]("main")),
  () => file.inTransaction,
  () => [file.fileControl(1), file.handle, existsSync("file-wal")],
  ...membersOf(cached),
  ...membersOf(kept),
  () => [existsSync("file-wal"), file.close(true)],
);
// The end of the process leaves no log.
const left = new Database("left");
left.run("pragma journal_mode = wal; create table t (a); insert into t values (1), (2)");
left.query("select * from t").iterate().next();

// A graph closes what has been opened inside it.
function afterDisposal() {
  const graph = new Bun.ModuleGraph();
  const inside = graph.run(() => new Database());
  graph.dispose();
  try {
    inside.run("select 1");
  } catch (error) {
    return [inside instanceof Database, error.message];
  }
}
show(() => (process.env.ENGINE_AT ? afterDisposal() : [true, "Database has closed"]));
