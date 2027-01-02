const db = new Bun.SQL("sqlite://:memory:");
const query = async () =>
  await db.unsafe(
    "select 1 as a, 'é\"' as b, null as c union all select 2.5, '☃', 1e999 union all values (3, 4, 5), (6, 7, 8)",
  );
const show = (...args) => {
  try {
    console.log(JSON.stringify(...args));
  } catch (error) {
    console.log(error.name, error.message);
  }
};
const changes = [
  rows => {},
  rows => (rows.length = 6),
  rows => (rows[1].a = undefined),
  rows => (rows[1].a = new Date(0)),
  rows => (rows[1].a = 1n),
  rows => (rows[1].a = rows),
  rows => (rows[1].a = new Number(3)),
  rows => (rows[1].toJSON = key => "row " + key),
  rows =>
    (rows.toJSON = function () {
      return (console.log("once"), this);
    }),
  rows => Object.defineProperty(rows[1], "a", { get: () => console.log("read") }),
  rows => rows.push(new Proxy({ a: 1 }, { ownKeys: o => (console.log("keys"), Reflect.ownKeys(o)) })),
  rows => ((rows[1].a = 1n), (BigInt.prototype.toJSON = () => "big")),
  rows => ((rows[1].a = new Date(0)), (Date.prototype.toJSON = () => "date")),
];
for (const change of changes) {
  const rows = await query();
  (change(rows), show(rows), show({ rows }), show(rows, ["b"]), show(rows, null, 1));
}
