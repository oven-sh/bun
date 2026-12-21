// query.cursor(rows, fn?) and sql.CLOSE: what is the same on every adapter. See sql-mysql-cursor.test.ts and
// postgres-cursor.test.ts for how each of the two reads its socket.
import { SQL, randomUUIDv7 } from "bun";
import { beforeAll, describe, expect, test } from "bun:test";
import { describeWithContainer, tempDir } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";

const outcome = (promise: PromiseLike<unknown>) =>
  promise.then(
    () => "fulfilled",
    e => e,
  );
/** The batch, the end of the iteration or the error. */
const next = (iterator: AsyncIterator<unknown>): Promise<any> =>
  iterator.next().then(
    batch => batch,
    e => e,
  );
const tick = () => new Promise(resolve => setImmediate(resolve));

async function batchesOf(batches: AsyncIterable<any[]>, pick: (row: any) => unknown = row => row.x) {
  const all: unknown[][] = [];
  for await (const rows of batches) all.push(rows.map(pick));
  return all;
}

type Dialect = "sqlite" | "postgres" | "mysql" | "mariadb";

function suite(dialect: Dialect, url: () => string) {
  const connect = (options: object = {}) => new SQL(url(), { max: 1, ...options } as never);
  const isMySQL = dialect === "mysql" || dialect === "mariadb";
  const isSQLite = dialect === "sqlite";
  const prefix = `ERR_${isMySQL ? "MYSQL" : dialect.toUpperCase()}_`;
  const cancelled = prefix + "QUERY_CANCELLED";
  /** The server has the query of a cursor that ends after its first batch, and PostgreSQL has a field to say so. */
  const sent = dialect === "postgres" ? { hint: expect.stringContaining("may still run it") } : {};

  /** `select x`, for x from 1 to `rows`. */
  const series = (sql: SQL, rows: number) =>
    sql`with recursive c(x) as (select 1 union all select x + 1 from c where x < ${rows}) select x from c where ${rows} > 0`;
  const upTo = (rows: number) => Array.from({ length: rows }, (_, i) => i + 1);

  /** A table `(x int)` that is dropped with the client. */
  async function table(options: object = {}) {
    const sql = connect(options);
    const name = "cursor_" + randomUUIDv7("hex").replaceAll("-", "");
    await sql.unsafe(`create table ${name} (x int)`);
    return {
      sql,
      t: sql(name),
      stored: async () => (await sql`select x from ${sql(name)} order by x`.values()).flat(),
      async [Symbol.asyncDispose]() {
        // The client of a test that failed can have a cursor open.
        await using cleanup = isSQLite ? sql : connect();
        await cleanup.unsafe(`drop table if exists ${name}`);
        await sql.close({ timeout: 0 });
      },
    };
  }

  test.each([
    [7, [7, 7, 6]],
    [10, [10, 10]],
    [20, [20]],
    [21, [20]],
  ])("cursor(%d, fn) gives the callback 20 rows in batches of %j", async (rows, sizes) => {
    await using sql = connect();
    // A statement that is prepared is prepared by the first run.
    for (let run = 0; run < 2; run++) {
      const seen: number[][] = [];
      const result = await series(sql, 20).cursor(rows, batch => {
        seen.push(batch.map((row: { x: number }) => row.x));
      });
      expect(seen.map(batch => batch.length)).toEqual(sizes);
      expect(seen.flat()).toEqual(upTo(20));
      expect({ rows: [...result], count: result.count, affectedRows: result.affectedRows }).toEqual({
        rows: [],
        count: 20,
        affectedRows: 0,
      });
    }
  });

  test("cursor(fn) reads one row at a time and waits for the callback before the next one", async () => {
    await using sql = connect();
    const order: string[] = [];
    await series(sql, 3).cursor(async ([row]) => {
      order.push(row.x + "a");
      await tick();
      order.push(row.x + "b");
    });
    expect(order.join("")).toBe("1a1b2a2b3a3b");
  });

  test("a result without rows never calls the callback", async () => {
    await using sql = connect();
    let calls = 0;
    const result = await series(sql, 0).cursor(5, () => void calls++);
    expect({ calls, count: result.count, rows: [...result] }).toEqual({ calls: 0, count: 0, rows: [] });
    expect(await batchesOf(series(sql, 0).cursor(5))).toEqual([]);
  });

  test("cursor(rows) is an async iterable of the batches", async () => {
    await using sql = connect();
    expect((await batchesOf(series(sql, 20).cursor(11))).map(batch => batch.length)).toEqual([11, 9]);
    expect(await batchesOf(series(sql, 3).cursor())).toEqual([[1], [2], [3]]);
    expect(await batchesOf(sql.unsafe("select 1 as x union all select 2 union all select 3").cursor(2))).toEqual([
      [1, 2],
      [3],
    ]);
  });

  test("the query of an iterator starts at the first next(), and not at all after return()", async () => {
    await using db = await table();
    const { sql, t } = db;
    const iterator = sql`insert into ${t} values (1)`.cursor()[Symbol.asyncIterator]();
    expect(await db.stored()).toEqual([]);
    expect(await iterator.return!()).toEqual({ value: undefined, done: true });
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
    expect(await db.stored()).toEqual([]);

    expect(await batchesOf(sql`insert into ${t} values (2)`.cursor())).toEqual([]);
    expect(await db.stored()).toEqual([2]);
  });

  test("then() does not start the query of an iterator, and has its metadata after the loop", async () => {
    await using sql = connect();
    const early = series(sql, 5);
    const batches = early.cursor(2);
    expect(await outcome(early)).toMatchObject({ code: "ERR_INVALID_STATE" });
    expect(await outcome(batchesOf(batches))).toMatchObject({ code: "ERR_INVALID_STATE" });

    const query = series(sql, 5);
    expect(await batchesOf(query.cursor(2))).toEqual([[1, 2], [3, 4], [5]]);
    const result = await query;
    expect({ rows: [...result], count: result.count }).toEqual({ rows: [], count: 5 });
  });

  test("a loop that breaks reads no more rows, and the next query runs", async () => {
    await using sql = connect();
    const seen: number[] = [];
    for await (const [row] of series(sql, 20).cursor()) {
      seen.push(row.x);
      if (row.x === 3) break;
    }
    expect(seen).toEqual([1, 2, 3]);
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  // A result of which the server has computed nothing but what was asked for. MySQL sends a result unasked.
  test.skipIf(isMySQL)("a result without an end is read as far as the consumer asks", async () => {
    await using sql = connect();
    const endless = sql`with recursive c(x) as (select 1 union all select x + 1 from c) select x from c`;
    const seen: number[] = [];
    for await (const rows of endless.cursor(2)) {
      seen.push(...rows.map(row => row.x));
      if (seen.length === 6) break;
    }
    expect(seen).toEqual(upTo(6));
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("an iterable that was read to its end is empty the second time", async () => {
    await using sql = connect();
    const batches = series(sql, 3).cursor(2);
    expect(await batchesOf(batches)).toEqual([[1, 2], [3]]);
    expect(await batchesOf(batches)).toEqual([]);
  });

  test("a next() that waits for its batch keeps the iterator from being collected", async () => {
    await using sql = connect();
    // Nothing but the promise is held here.
    const first = series(sql, 3).cursor(2)[Symbol.asyncIterator]().next();
    Bun.gc(true);
    await tick();
    Bun.gc(true);
    expect((await first).value).toEqual([{ x: 1 }, { x: 2 }]);
  });

  test("an iterator that is dropped gives its connection back when it is collected", async () => {
    await using sql = connect();
    await (async () => {
      const iterator = series(sql, 20).cursor()[Symbol.asyncIterator]();
      await iterator.next();
    })();
    let settled = false;
    const query = sql`select 42 as x`.then(rows => ((settled = true), rows));
    while (!settled) {
      Bun.gc(true);
      await tick();
    }
    expect(await query).toEqual([{ x: 42 }]);
  });

  // SQLite has read the batch when next() returns.
  test.skipIf(isSQLite)("next() rejects while the batch of the call before it has not arrived", async () => {
    await using sql = connect();
    const iterator = series(sql, 3).cursor()[Symbol.asyncIterator]();
    const first = iterator.next();
    expect(await next(iterator)).toMatchObject({ code: "ERR_INVALID_STATE" });
    expect((await first).value).toEqual([{ x: 1 }]);
    expect(await iterator.return!()).toEqual({ value: undefined, done: true });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("return() while a next() waits ends both, and the next query runs", async () => {
    await using sql = connect();
    const iterator = series(sql, 20).cursor(3)[Symbol.asyncIterator]();
    const [batch, left] = await Promise.all([next(iterator), iterator.return!("left")]);
    // The batch arrived, or the consumer left first.
    expect([
      { value: [{ x: 1 }, { x: 2 }, { x: 3 }], done: false },
      { value: undefined, done: true },
    ]).toContainEqual(batch);
    expect(left).toEqual({ value: "left", done: true });
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("sql.CLOSE from the callback ends the cursor, and the query resolves with what it knows", async () => {
    await using sql = connect();
    expect(typeof sql.CLOSE).toBe("symbol");
    expect([sql.END, SQL.CLOSE, SQL.END, Bun.sql.CLOSE]).toEqual([sql.CLOSE, sql.CLOSE, sql.CLOSE, sql.CLOSE]);

    const seen: number[] = [];
    const result = await series(sql, 20).cursor(2, async batch => {
      seen.push(...batch.map((row: { x: number }) => row.x));
      if (seen.length === 4) return sql.CLOSE;
    });
    expect(seen).toEqual([1, 2, 3, 4]);
    // The rows that the callback got. The server has not said what it says at the end of a result.
    expect({ rows: [...result], count: result.count }).toEqual({ rows: [], count: 4 });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);

    const closed = await sql.begin(async tx => {
      expect(tx.CLOSE).toBe(sql.CLOSE);
      return (await series(tx, 20).cursor(() => tx.END)).count;
    });
    expect(closed).toBe(1);
  });

  test("what the callback throws rejects the query, and no more rows are read", async () => {
    await using sql = connect();
    const thrown = new Error("watty");
    for (const fn of [
      () => {
        throw thrown;
      },
      async () => {
        throw thrown;
      },
    ]) {
      let calls = 0;
      const query = series(sql, 20).cursor(() => (calls++, fn()));
      expect(await outcome(query)).toBe(thrown);
      expect(calls).toBe(1);
    }
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("a statement that fails rejects the query and the iterator", async () => {
    await using sql = connect();
    const failing = () => sql`select x from cursor_table_that_is_missing`;
    expect(await outcome(failing().cursor(() => {}))).toBeInstanceOf(SQL.SQLError);
    const iterator = failing().cursor()[Symbol.asyncIterator]();
    expect(await next(iterator)).toBeInstanceOf(SQL.SQLError);
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test(".values() and .raw() give the rows of a batch as arrays", async () => {
    await using sql = connect();
    // Two columns of one name: an object has one of them.
    const duplicates = sql.unsafe("select 1 as x, 11 as x union all select 2, 12 union all select 3, 13");
    expect(await batchesOf(duplicates.values().cursor(2), row => row.map(Number))).toEqual([
      [
        [1, 11],
        [2, 12],
      ],
      [[3, 13]],
    ]);
    const [[raw]] = await batchesOf(sql`select 'a' as a, null as b`.raw().cursor(), row => row);
    expect(raw).toEqual([new Uint8Array([0x61]), null]);
  });

  test("a statement that writes and returns no rows runs once", async () => {
    await using db = await table();
    const { sql, t } = db;
    let calls = 0;
    const inserted = await sql`insert into ${t} values (1), (2), (3)`.cursor(() => void calls++);
    expect({ calls, count: inserted.count, affectedRows: inserted.affectedRows, rows: [...inserted] }).toEqual({
      calls: 0,
      count: 3,
      affectedRows: 3,
      rows: [],
    });
    const updated = await sql`update ${t} set x = x + 1`.cursor(2, () => void calls++);
    expect({ calls, count: updated.count, affectedRows: updated.affectedRows }).toEqual({
      calls: 0,
      count: 3,
      affectedRows: 3,
    });
    expect(await db.stored()).toEqual([2, 3, 4]);
  });

  // MySQL has no RETURNING.
  test.skipIf(dialect === "mysql")(
    "a statement that writes and returns rows says what it says without a cursor",
    async () => {
      await using db = await table();
      const { sql, t } = db;
      const insert = () => sql`insert into ${t} values (1), (2), (3) returning x`;
      const awaited = await insert();
      // MariaDB reports the rows as a result, and no rows as written.
      const expected = { count: 3, affectedRows: dialect === "mariadb" ? 0 : 3 };
      expect({ count: awaited.count, affectedRows: awaited.affectedRows }).toEqual(expected);
      for (const rows of [1, 2, 3, 4]) {
        const returned: number[][] = [];
        const inserted = await insert().cursor(rows, batch => {
          returned.push(batch.map((row: { x: number }) => row.x));
        });
        expect(returned.flat()).toEqual([1, 2, 3]);
        expect({ count: inserted.count, affectedRows: inserted.affectedRows }).toEqual(expected);
      }
      expect(await db.stored()).toHaveLength(15);
    },
  );

  test("the callback runs in the async context of the call to cursor()", async () => {
    await using sql = connect();
    const storage = new AsyncLocalStorage<string>();
    const seen: (string | undefined)[] = [];
    const query = storage.run("caller", () => series(sql, 2).cursor(() => void seen.push(storage.getStore())));
    await query;
    expect(seen).toEqual(["caller", "caller"]);
  });

  test("cancel() from the callback rejects the query, and the next query runs", async () => {
    await using sql = connect();
    for (const wait of [() => {}, tick]) {
      let calls = 0;
      const query: SQL.Query<any> = series(sql, 20).cursor(async () => {
        calls++;
        await wait();
        query.cancel();
      });
      expect(await outcome(query)).toMatchObject({ code: cancelled, message: "Query cancelled", ...sent });
      expect(calls).toBe(1);
      expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
    }
  });

  test("cancel() before the query has a connection rejects without a hint", async () => {
    await using sql = connect();
    const query = series(sql, 20).cursor(() => {});
    query.execute();
    query.cancel();
    const error: any = await outcome(query);
    expect({ code: error.code, hint: error.hint }).toEqual({ code: cancelled, hint: undefined });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("a cursor that is open when its transaction ends is closed, and the transaction rolls back", async () => {
    await using db = await table();
    const { sql, t } = db;
    let iterator!: AsyncIterator<{ x: number }[]>;
    const transaction = sql.begin(async tx => {
      await tx`insert into ${t} values (100)`;
      iterator = series(tx, 20).cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual([{ x: 1 }]);
    });
    const expected = { code: cancelled, message: "the transaction ended before the cursor did", ...sent };
    expect(await outcome(transaction)).toMatchObject(expected);
    expect(await next(iterator)).toMatchObject(expected);
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
    expect(await db.stored()).toEqual([]);
  });

  // The server has ended the result, and the consumer has not asked for what follows its last batch.
  test("a cursor whose last batch the consumer holds is closed with its transaction, and by cancel()", async () => {
    await using db = await table();
    const { sql, t } = db;
    let iterator!: AsyncIterator<{ x: number }[]>;
    const transaction = sql.begin(async tx => {
      await tx`insert into ${t} values (100)`;
      iterator = series(tx, 3).cursor(5)[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toHaveLength(3);
    });
    const expected = { code: cancelled, message: "the transaction ended before the cursor did", ...sent };
    expect(await outcome(transaction)).toMatchObject(expected);
    expect(await next(iterator)).toMatchObject(expected);
    expect(await db.stored()).toEqual([]);

    const query = series(sql, 3);
    const batches = query.cursor(5)[Symbol.asyncIterator]();
    expect((await batches.next()).value).toHaveLength(3);
    query.cancel();
    expect(await outcome(query)).toMatchObject({ code: cancelled, message: "Query cancelled", ...sent });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("a cursor that is open when its savepoint ends is closed, and the savepoint rolls back", async () => {
    await using db = await table();
    const { sql, t } = db;
    const expected = { code: cancelled, message: "the savepoint ended before the cursor did", ...sent };
    await sql.begin(async tx => {
      await tx`insert into ${t} values (1)`;
      let iterator!: AsyncIterator<{ x: number }[]>;
      const savepoint = tx.savepoint(async sp => {
        await sp`insert into ${t} values (2)`;
        iterator = series(sp, 20).cursor()[Symbol.asyncIterator]();
        await iterator.next();
      });
      expect(await outcome(savepoint)).toMatchObject(expected);
      expect(await next(iterator)).toMatchObject(expected);
      expect(await tx`select 42 as x`).toEqual([{ x: 42 }]);
    });
    expect(await db.stored()).toEqual([1]);
  });

  test("cursors inside a transaction see what it wrote, and the transaction goes on after a break", async () => {
    await using db = await table();
    const { sql, t } = db;
    const seen = await sql.begin(async tx => {
      await tx`insert into ${t} values (1), (2), (3)`;
      const first = await batchesOf(tx`select x from ${t} order by x`.cursor(2));
      for await (const _ of tx`select x from ${t}`.cursor()) break;
      await tx`insert into ${t} values (4)`;
      return [first, await batchesOf(tx`select x from ${t} order by x desc`.cursor(3))];
    });
    expect(seen).toEqual([
      [[1, 2], [3]],
      [[4, 3, 2], [1]],
    ]);
    expect(await db.stored()).toEqual([1, 2, 3, 4]);
  });

  test("a transaction by hand on a pool of one connection survives a cursor that breaks", async () => {
    await using db = await table();
    const { sql, t } = db;
    await sql.unsafe(isMySQL ? "start transaction" : "begin");
    await sql`insert into ${t} values (1)`;
    for await (const rows of series(sql, 20).cursor(2)) {
      expect(rows).toHaveLength(2);
      break;
    }
    await sql.unsafe("commit");
    expect(await db.stored()).toEqual([1]);
  });

  // SQLite runs a query inside the call that starts it.
  test.skipIf(isSQLite)("a query on the connection of a cursor is answered when the cursor has ended", async () => {
    await using sql = connect();
    const order: string[] = [];
    const behind: Promise<unknown>[] = [];
    await sql.begin(async tx => {
      await series(tx, 3).cursor(([row]) => {
        order.push("batch " + row.x);
        // Not awaited here: the cursor would wait for it, and it for the cursor.
        behind.push(tx`select 42 as x`.then(rows => (order.push("behind"), rows)));
      });
      order.push("cursor");
      expect(await Promise.all(behind)).toEqual([[{ x: 42 }], [{ x: 42 }], [{ x: 42 }]]);
    });
    expect(order).toEqual(["batch 1", "batch 2", "batch 3", "cursor", "behind", "behind", "behind"]);
  });

  test("a client that closes ends its cursors", async () => {
    const sql = connect();
    const iterator = series(sql, 20).cursor()[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual([{ x: 1 }]);
    await sql.close({ timeout: 0 });
    expect(await next(iterator)).toMatchObject({ code: prefix + "CONNECTION_CLOSED" });
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
  });

  test("sql.file() takes a cursor", async () => {
    using dir = tempDir("sql-cursor-file", {
      "series.sql": "select 1 as x union all select 2 union all select 3",
    });
    await using sql = connect();
    const path = join(String(dir), "series.sql");
    expect(await batchesOf(sql.file(path).cursor(2))).toEqual([[1, 2], [3]]);
    for await (const _ of sql.file(path).cursor()) break;
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });

  test("cursor() checks its arguments and the state of the query", async () => {
    await using sql = connect();
    for (const rows of [0, -1, 1.5, 2 ** 31, NaN]) {
      expect(() => sql`select 1`.cursor(rows)).toThrow(expect.objectContaining({ code: "ERR_OUT_OF_RANGE" }));
    }
    // @ts-expect-error
    expect(() => sql`select 1`.cursor("2")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    // @ts-expect-error
    expect(() => sql`select 1`.cursor(1, "fn")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    // The batch size goes first.
    // @ts-expect-error
    expect(() => sql`select 1`.cursor(() => {}, 100)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );

    const started = sql`select 1 as x`.execute();
    expect(() => started.cursor()).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
    expect(await started).toEqual([{ x: 1 }]);

    const twice = sql`select 1`;
    twice.cursor();
    expect(() => twice.cursor()).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
    // Only PostgreSQL has the streams of COPY.
    expect(() => twice.readable()).toThrow(
      dialect === "postgres"
        ? expect.objectContaining({ code: "ERR_INVALID_STATE", message: expect.stringContaining("has a cursor") })
        : "readable() and writable() are not supported by this adapter (PostgreSQL only)",
    );

    expect(() => sql("t").cursor()).toThrow(expect.objectContaining({ code: prefix + "NOT_TAGGED_CALL" }));
  });

  // SQLite has one connection, and nothing to reserve.
  describe.skipIf(isSQLite)("with more than one connection", () => {
    test("a cursor that is open when its reservation is released is closed", async () => {
      await using sql = connect();
      const reserved = await sql.reserve();
      const iterator = series(reserved, 20).cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual([{ x: 1 }]);
      await reserved.release();
      expect(await next(iterator)).toMatchObject({
        code: cancelled,
        message: "the reservation ended before the cursor did",
        ...sent,
      });
      expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
    });

    test("two pooled cursors have a connection each, and a third query waits for one of them", async () => {
      await using sql = connect({ max: 2 });
      const first = series(sql, 4).cursor(2)[Symbol.asyncIterator]();
      const second = series(sql, 4).cursor(2)[Symbol.asyncIterator]();
      expect([(await first.next()).value.length, (await second.next()).value.length]).toEqual([2, 2]);

      let settled = false;
      const third = sql`select 42 as x`.then(rows => ((settled = true), rows));
      // A round trip on each connection: the third query would have been answered behind either batch.
      expect([(await first.next()).value.length, (await second.next()).value.length]).toEqual([2, 2]);
      expect(settled).toBe(false);

      expect(await first.next()).toEqual({ value: undefined, done: true });
      expect(await third).toEqual([{ x: 42 }]);
      expect(await second.return!()).toEqual({ value: undefined, done: true });
    });
  });
}

test("a query is not itself an async iterable: only what cursor() returns is", () => {
  const sql = new SQL({ adapter: "sqlite", filename: ":memory:" });
  const query = sql`select 1`;
  expect(Symbol.asyncIterator in query).toBe(false);
  expect(typeof query.cursor()[Symbol.asyncIterator]).toBe("function");
});

describe.concurrent("sqlite", () => {
  suite("sqlite", () => "sqlite://:memory:");

  async function database(options: object = {}) {
    const sql = new SQL({ adapter: "sqlite", filename: ":memory:", ...options } as never);
    await sql`create table t (x integer)`;
    return sql;
  }

  test("a statement that writes runs to its end before the first batch, and leaves the database unlocked", async () => {
    await using sql = await database();
    const iterator = sql`insert into t values (1), (2), (3) returning x`.cursor()[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual([{ x: 1 }]);
    // Between two batches: every row is stored, and a transaction can commit.
    expect(await sql`select count(*) as stored from t`).toEqual([{ stored: 3 }]);
    await sql.begin(tx => tx`insert into t values (4)`);
    expect((await iterator.next()).value).toEqual([{ x: 2 }]);
    await iterator.return!();
    expect((await sql`select x from t order by x`.values()).flat()).toEqual([1, 2, 3, 4]);
  });

  test("the statements behind the first one run when the cursor has read every row, not when it stops early", async () => {
    await using sql = await database();
    await sql`insert into t values (1), (2), (3)`;
    const text = "select x from t order by x; delete from t where x = 1";

    await sql.unsafe(text).cursor(() => sql.CLOSE);
    const thrown = new Error("watty");
    const threw = sql.unsafe(text).cursor(() => {
      throw thrown;
    });
    expect(await outcome(threw)).toBe(thrown);
    for await (const _ of sql.unsafe(text).cursor()) break;
    expect(await sql`select count(*) as stored from t`).toEqual([{ stored: 3 }]);

    expect(await batchesOf(sql.unsafe(text).cursor(2))).toEqual([[1, 2], [3]]);
    expect(await sql`select count(*) as stored from t`).toEqual([{ stored: 2 }]);
  });

  test("safeIntegers gives the values of a batch as without a cursor", async () => {
    await using sql = await database({ safeIntegers: true });
    const text = "select 9007199254740993 as big, 1 as small";
    const [expected] = await sql.unsafe(text);
    expect(expected).toEqual({ big: 9007199254740993n, small: 1n });
    expect(await batchesOf(sql.unsafe(text).cursor(), row => row)).toEqual([[expected]]);
    expect(await batchesOf(sql.unsafe(text).values().cursor(), row => row)).toEqual([[[9007199254740993n, 1n]]]);
  });

  test("transform.column.from names the columns of a batch, and one that closes the client ends the cursor", async () => {
    await using sql = await database({ transform: { column: { from: (name: string) => name.toUpperCase() } } });
    expect(await batchesOf(sql`select 1 as x union all select 2`.cursor(), row => row)).toEqual([
      [{ X: 1 }],
      [{ X: 2 }],
    ]);

    let closing: Promise<void> | undefined;
    const closes = new SQL({
      adapter: "sqlite",
      filename: ":memory:",
      transform: { column: { from: (name: string) => ((closing ??= closes.close()), name) } },
    } as never);
    const iterator = closes`select 1 as x union all select 2`.cursor()[Symbol.asyncIterator]();
    expect(await next(iterator)).toMatchObject({ code: "ERR_SQLITE_CONNECTION_CLOSED" });
    await closing;
  });

  test("a client that closes lets go of a file that a cursor was reading", async () => {
    using dir = tempDir("sql-cursor-close", {});
    const filename = join(String(dir), "cursor.db");
    const sql = new SQL({ adapter: "sqlite", filename });
    await sql`create table t (x integer)`;
    await sql`insert into t values (1), (2), (3)`;
    const iterator = sql`select x from t`.cursor()[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual([{ x: 1 }]);
    await sql.close();
    expect(await next(iterator)).toMatchObject({ code: "ERR_SQLITE_CONNECTION_CLOSED" });

    // With its statement on a row, the first client would still have its read lock on the file.
    await using other = new SQL({ adapter: "sqlite", filename });
    await other`pragma locking_mode = exclusive`.values();
    await other`insert into t values (4)`;
    expect(await other`select count(*) as stored from t`).toEqual([{ stored: 4 }]);
  });
});

for (const [dialect, image, url] of [
  ["postgres", "postgres_plain", "postgres://bun_sql_test@"],
  ["mysql", "mysql_plain", "mysql://root@"],
  ["mariadb", "mariadb_plain", "mysql://root@"],
] as const) {
  describeWithContainer(dialect, { image, concurrent: true }, container => {
    beforeAll(() => container.ready);
    suite(dialect, () => `${url}${container.host}:${container.port}/bun_sql_test`);
  });
}
