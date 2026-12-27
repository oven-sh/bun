// Run `node --experimental-sqlite bench/sqlite/node.mjs` to run the script.
// You will need `--experimental-sqlite` flag to run this script and node v22.5.0 or higher.
import { DatabaseSync as Database } from "node:sqlite";
import { bench, run } from "../runner.mjs";

const db = new Database("./src/northwind.sqlite");

{
  const sql = db.prepare(`SELECT * FROM "Order"`);

  bench('SELECT * FROM "Order"', () => {
    sql.all();
  });
}

{
  const sql = db.prepare(`SELECT * FROM "Product"`);

  bench('SELECT * FROM "Product"', () => {
    sql.all();
  });
}

{
  const sql = db.prepare(`SELECT * FROM "OrderDetail"`);

  bench('SELECT * FROM "OrderDetail"', () => {
    sql.all();
  });
}

{
  const memory = new Database(":memory:");

  for (const statements of [1000, 2000, 4000, 8000]) {
    const sql = Buffer.alloc(statements * 9, "select 1;").toString();
    bench(`db.exec(sql): ${statements} statements`, () => {
      memory.exec(sql);
    });
  }
}

{
  const memory = new Database(":memory:");
  memory.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, g INTEGER NOT NULL, pos INTEGER NOT NULL)");
  memory.exec("CREATE UNIQUE INDEX t_g_pos ON t (g, pos)");
  const insert = memory.prepare("INSERT INTO t (g, pos) VALUES (?, ?)");
  memory.exec("BEGIN");
  for (let g = 0; g < 2000; g++) insert.run(g, 0);
  memory.exec("COMMIT");

  // SQLite compiles a statement again when a value that its plan read moves between {0, 1} and another value.
  // A BigInt is bound as an INTEGER, as a number is in bun:sqlite.
  const ordered = "SELECT id FROM t WHERE g = ? ORDER BY pos";
  for (const [name, sql, value] of [
    ["2..1001", ordered, i => BigInt((i % 1000) + 2)],
    ["0, 1 in turns", ordered, i => BigInt(i & 1)],
    ["1, 2, 3 in turns", ordered, i => BigInt((i % 3) + 1)],
    ["2..1001", "SELECT id FROM t WHERE g = ?", i => BigInt((i % 1000) + 2)],
  ]) {
    const statement = memory.prepare(sql);
    let i = 0;
    bench(`${sql} <- ${name}`, () => {
      statement.get(value(i++));
    });
  }
}

await run();
