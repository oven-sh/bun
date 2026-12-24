import sqlite, { backup, constants, DatabaseSync } from "node:sqlite";

function show(...fs) {
  for (const f of fs)
    try {
      console.log(f());
    } catch (error) {
      console.log(`${error}`, error.code, { ...error });
    }
}
const members = o =>
  Reflect.ownKeys(o).map(key => {
    const { value, get, set, ...flags } = Object.getOwnPropertyDescriptor(o, key);
    return [String(key), value?.name, value?.length, typeof get, typeof set, ...Object.values(flags)].join(" ");
  });

const db = new DatabaseSync("first.db", { limits: { attach: 2 }, timeout: 5 });
db.exec("pragma journal_mode = wal; create table t (id integer primary key, x)");
const [echo, add] = [db.prepare("select ?1 as x, typeof(?1) as type"), db.prepare("insert into t (x) values (?)")];
const [session, tags] = [db.createSession(), db.createTagStore(2)];
console.log(Object.keys(sqlite), backup.length, DatabaseSync.length, constants);
for (const o of [db, echo, echo.iterate(), session, tags]) console.log(members(o), members(Object.getPrototypeOf(o)));

// prettier-ignore
for (const x of [1, -0, 1.5, NaN, "", "é\0😀", null, 5n, 2n ** 53n, 1n - 2n ** 53n, 2n ** 63n, true, undefined, Symbol(), new Uint8Array(), Int16Array.of(-2), new DataView(new ArrayBuffer(2)), BigInt64Array.of(1n)])
  show(() => echo.get(x), () => echo.all(x), () => [...echo.iterate(x)], () => add.run(x));
show(
  () => echo.get(1, 2),
  () => [echo.sourceSQL, echo.expandedSQL, db.prepare("select id, 1 from t").columns()],
  () => db.prepare("select * from t", { readBigInts: true, returnArrays: true }).all(),
  () => db.prepare("select 1 as a, 2 as a, 3 as '0', 4 as __proto__ from t limit 2").all(),
  () => db.prepare("select $a, ?, :b").get({ a: 1, ":b": 2 }, 3),
  () => db.prepare("select $a, :a").get({}),
  () => db.prepare("select $a").get({ b: 1 }),
  () => db.prepare("").run(),
  () => db.prepare("selec"),
  () => db.exec("insert into t values (1, 1)"),
  () => [tags.get`select ${1}`, tags.all`select 2`, tags.run`select 3`, tags.size, tags.db === db],
  () => [{ ...db.limits }, (db.limits.attach = 1), db.limits.attach, db.location("temp"), db.isTransaction],
  () => new DatabaseSync("none/none"),
);

// A function may use its connection, but not the statement that calls it.
const outer = (db.function("f", x => inner(x)), db.prepare("select f(1) as y"));
let inner;
for (inner of [
  x => echo.get(x).type,
  () => outer.get(),
  () => outer.close(),
  () => outer.columns().length,
  () => session.close(),
  () => db.deserialize(),
  async () => {},
  () => 2n ** 70n,
  () => Bun.gc(true) && null,
])
  show(
    () => outer.get(),
    () => outer.run(),
    () => outer.iterate().next(),
  );
db.aggregate("w", { start: () => 0, step: (sum, x) => sum + x, inverse: (sum, x) => sum - x, result: String });
show(() => db.prepare("select w(id) over (rows 1 preceding) as w from t limit 3").all());
db.setAuthorizer((action, ...rest) => (console.log(action, rest), action === constants.SQLITE_READ ? 1 : 0));
show(
  () => db.prepare("select id from t"),
  () => db.setAuthorizer(null),
);

const other = new DatabaseSync(":memory:");
other.exec("create table t (id integer primary key, x)");
show(
  () => other.applyChangeset(session.changeset(), { filter: name => !console.log(name) }),
  () => other.applyChangeset(session.patchset()),
  () => other.applyChangeset(session.changeset(), { onConflict: () => constants.SQLITE_CHANGESET_OMIT }),
  () => other.applyChangeset(session.changeset(), { onConflict: () => "" }),
  () => other.deserialize(other.serialize()),
  () => other.prepare("select count(*) from t").get(),
);
console.log(await backup(db, "second.db", { rate: 1, progress: console.log }));
console.log(await backup(db, "none/none").catch(error => error.errcode));

for (let n = 0; n < 300; n++)
  (other.createSession(), other.prepare("select id from t").iterate().next(), new DatabaseSync(":memory:"));
Bun.gc(true);
inner = () => (
  db.close(),
  show(
    () => db.open(),
    () => echo.get(),
  ),
  7
);
show(
  () => outer.all(),
  () => db.isOpen,
  () => outer.get(),
  () => db.open(),
  () => session.changeset(),
  () => db.prepare("select f(1)"),
);
