// A job queue in SQLite, with retries, fed through all three drivers.
import { Database } from "bun:sqlite";
import { DatabaseSync } from "node:sqlite";
import { SQL } from "bun";
import fs from "node:fs";
import os from "node:os";
import { eq, par, range, rounds } from "./lib/shared.ts";

const dir = fs.mkdtempSync(os.tmpdir() + "/q-"),
  file = dir + "/q.db";
const open = () => {
  const db = new Database(file, { strict: true });
  db.run("PRAGMA busy_timeout=60000");
  db.run("PRAGMA synchronous=OFF");
  return db;
};
const main = open();
main.run("PRAGMA journal_mode=WAL");
main.run(
  "CREATE TABLE jobs(id INTEGER PRIMARY KEY, payload TEXT, data BLOB, state TEXT DEFAULT 'new', tries INT DEFAULT 0, result REAL)",
);
class Job {
  declare id: number;
  declare payload: string;
  declare tries: number;
  declare data: Uint8Array;
  get n(): number {
    return JSON.parse(this.payload).n;
  }
}
const conn = new ThreadLocal<Database>();
const db = () => (conn.value ??= open());
try {
  for await (const r of rounds()) {
    const st = { producers: 3, done: 0 };
    const ids = new Map<number, number>(),
      lock = new Lock();
    await Promise.all([
      par(3, async p => {
        if (p == 0) {
          for (const n of range(40)) {
            const id = Number(
              db()
                .query("INSERT INTO jobs(payload,data) VALUES($p,$d)")
                .run({ p: JSON.stringify({ n }), d: new Uint8Array(n) }).lastInsertRowid,
            );
            lock.hold(() => ids.set(id, n));
          }
        }
        if (p == 1) {
          const d = new DatabaseSync(file, { timeout: 60000 });
          d.exec("PRAGMA synchronous=OFF");
          d.function("mk", n => JSON.stringify({ n }));
          const s = d.prepare("INSERT INTO jobs(payload,data) VALUES(mk(?),?)");
          for (const n of range(40)) {
            const id = Number(s.run(n, new Uint8Array(n)).lastInsertRowid);
            lock.hold(() => ids.set(id, n));
          }
        }
        if (p == 2) {
          await using sql = new SQL("sqlite://" + file);
          await sql`PRAGMA busy_timeout=60000`;
          await sql`PRAGMA synchronous=OFF`;
          for (const n of range(40)) {
            const [{ id }] =
              await sql`INSERT INTO jobs ${sql({ payload: JSON.stringify({ n }), data: new Uint8Array(n) })} RETURNING id`;
            lock.hold(() => ids.set(id, n));
          }
        }
        Atomics.sub(st, "producers", 1);
      }),
      par(4, async () => {
        const claim = db().transaction(() =>
          db()
            .query(
              "UPDATE jobs SET state='run', tries=tries+1 WHERE id=(SELECT id FROM jobs WHERE state='new' LIMIT 1) RETURNING *",
            )
            .as(Job)
            .get(),
        );
        while (Atomics.load(st, "done") < 120) {
          const j = claim.immediate();
          if (!j) {
            await Bun.sleep(1);
            continue;
          }
          try {
            db()
              .transaction(() => {
                db().run("UPDATE jobs SET state='done', result=? WHERE id=?", [j.n / 2, j.id]);
                if (j.n % 5 == 0 && j.tries == 1) throw new RangeError("retry");
              })
              .immediate();
            Atomics.add(st, "done", 1);
          } catch (e) {
            if (!(e instanceof RangeError)) throw e;
            db().run("UPDATE jobs SET state='new' WHERE id=?", [j.id]);
          }
        }
      }),
    ]);
    let n = 0;
    for (const row of main.query<any, []>("SELECT * FROM jobs").iterate()) {
      n++;
      eq(row.result, ids.get(row.id)! / 2);
      eq(row.tries, ids.get(row.id)! % 5 ? 1 : 2);
    }
    eq(n, 120);
    main.run("DELETE FROM jobs");
  }
} finally {
  main.close();
  fs.rmSync(dir, { recursive: true });
}
