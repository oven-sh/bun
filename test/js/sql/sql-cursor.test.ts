// query.cursor(rows, fn?) and sql.CLOSE: what is the same on every adapter, with SQLite, which needs no server.
// See sql-mysql-cursor.test.ts and postgres-cursor.test.ts for the two that read a socket.
import { SQL } from "bun";
import { expect, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";

const outcome = (promise: PromiseLike<unknown>) =>
  promise.then(
    () => "fulfilled",
    e => e,
  );

/** A database with the table `t (x integer)` and the rows 1 to `rows`. */
async function database(rows = 20, options: Bun.SQL.Options = {}) {
  const sql = new SQL({ adapter: "sqlite", filename: ":memory:", ...options });
  await sql`create table t (x integer)`;
  if (rows > 0) {
    await sql`insert into t ${sql(Array.from({ length: rows }, (_, i) => ({ x: i + 1 })))}`;
  }
  return sql;
}

async function batchesOf<T>(batches: AsyncIterable<T[]>, pick: (row: T) => unknown = (row: any) => row.x) {
  const all: unknown[][] = [];
  for await (const rows of batches) all.push(rows.map(pick));
  return all;
}

test.concurrent.each([
  [7, [7, 7, 6]],
  [10, [10, 10]],
  [20, [20]],
  [21, [20]],
])("cursor(%d, fn) gives the callback 20 rows in batches of %j", async (rows, sizes) => {
  await using sql = await database();
  const seen: number[][] = [];
  const result = await sql`select x from t order by x`.cursor(rows, batch => {
    seen.push(batch.map((row: { x: number }) => row.x));
  });
  expect(seen.map(batch => batch.length)).toEqual(sizes);
  expect(seen.flat()).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  expect({ rows: [...result], count: result.count, command: result.command }).toEqual({
    rows: [],
    count: 20,
    command: "SELECT",
  });
});

test.concurrent("cursor(fn) reads one row at a time and waits for the callback before the next one", async () => {
  await using sql = await database(3);
  const order: string[] = [];
  await sql`select x from t order by x`.cursor(async ([row]) => {
    order.push(row.x + "a");
    await Promise.resolve();
    await Promise.resolve();
    order.push(row.x + "b");
  });
  expect(order.join("")).toBe("1a1b2a2b3a3b");
});

test.concurrent("a result without rows never calls the callback", async () => {
  await using sql = await database(0);
  let calls = 0;
  const result = await sql`select x from t`.cursor(5, () => void calls++);
  expect({ calls, count: result.count, rows: [...result] }).toEqual({ calls: 0, count: 0, rows: [] });
  expect(await batchesOf(sql`select x from t`.cursor(5))).toEqual([]);
});

test.concurrent("cursor(rows) is an async iterable of the batches", async () => {
  await using sql = await database();
  expect((await batchesOf(sql`select x from t order by x`.cursor(11))).map(batch => batch.length)).toEqual([11, 9]);
  expect(await batchesOf(sql`select x from t where x < 4 order by x`.cursor())).toEqual([[1], [2], [3]]);
  expect(await batchesOf(sql.unsafe("select x from t where x < 4 order by x").cursor(2))).toEqual([[1, 2], [3]]);
});

test.concurrent("the query of an iterator starts at the first next(), and not at all after return()", async () => {
  await using sql = await database(0);
  const inserted = sql`insert into t values (1) returning x`.cursor();
  expect(await sql`select count(*) as rows from t`).toEqual([{ rows: 0 }]);
  const iterator = inserted[Symbol.asyncIterator]();
  expect(await iterator.return!()).toEqual({ value: undefined, done: true });
  expect(await iterator.next()).toEqual({ value: undefined, done: true });
  expect(await sql`select count(*) as rows from t`).toEqual([{ rows: 0 }]);

  expect(await batchesOf(sql`insert into t values (2) returning x`.cursor())).toEqual([[2]]);
  expect(await sql`select x from t`).toEqual([{ x: 2 }]);
});

test.concurrent("a loop that breaks reads no more rows, and the next query runs", async () => {
  await using sql = await database();
  const seen: number[] = [];
  for await (const [row] of sql`select x from t order by x`.cursor()) {
    seen.push(row.x);
    if (row.x === 3) break;
  }
  expect(seen).toEqual([1, 2, 3]);
  expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
});

test.concurrent("an iterable that was read to its end is empty the second time", async () => {
  await using sql = await database(3);
  const batches = sql`select x from t order by x`.cursor(2);
  expect(await batchesOf(batches)).toEqual([[1, 2], [3]]);
  expect(await batchesOf(batches)).toEqual([]);
});

test.concurrent("sql.CLOSE from the callback ends the cursor, and the query resolves", async () => {
  await using sql = await database();
  expect(typeof sql.CLOSE).toBe("symbol");
  expect([sql.END, SQL.CLOSE, SQL.END, Bun.sql.CLOSE]).toEqual([sql.CLOSE, sql.CLOSE, sql.CLOSE, sql.CLOSE]);

  const seen: number[] = [];
  const result = await sql`select x from t order by x`.cursor(2, async batch => {
    seen.push(...batch.map((row: { x: number }) => row.x));
    if (seen.length === 4) return sql.CLOSE;
  });
  expect({ seen, count: result.count }).toEqual({ seen: [1, 2, 3, 4], count: 4 });

  const closed = await sql.begin(async tx => {
    expect(tx.CLOSE).toBe(sql.CLOSE);
    return (await tx`select x from t`.cursor(() => tx.END)).count;
  });
  expect(closed).toBe(1);
});

test.concurrent("what the callback throws rejects the query, and no more rows are read", async () => {
  await using sql = await database();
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
    const query = sql`select x from t`.cursor(row => (calls++, fn()));
    expect(await outcome(query)).toBe(thrown);
    expect(calls).toBe(1);
  }
  expect(await sql`select count(*) as rows from t`).toEqual([{ rows: 20 }]);
});

test.concurrent("a statement that fails rejects the query and the iterator", async () => {
  await using sql = await database();
  expect(await outcome(sql`select x from missing`.cursor(() => {}))).toMatchObject({ code: "SQLITE_ERROR" });
  const iterator = sql`select x from missing`.cursor()[Symbol.asyncIterator]();
  expect(await outcome(iterator.next())).toMatchObject({ code: "SQLITE_ERROR" });
  expect(await iterator.next()).toEqual({ value: undefined, done: true });
});

test.concurrent(".values() and .raw() give the rows of a batch as arrays", async () => {
  await using sql = await database(3);
  // Two columns of one name: an object has one of them.
  expect(await batchesOf(sql`select x, x + 10 as x from t order by 1`.values().cursor(2), (row: any) => row)).toEqual([
    [
      [1, 11],
      [2, 12],
    ],
    [[3, 13]],
  ]);
  const [[raw]] = await batchesOf(sql`select 'a' as a, null as b`.raw().cursor(), (row: any) => row);
  expect(raw).toEqual([new Uint8Array([0x61]), null]);
});

test.concurrent("a statement that writes runs once, with its rows in batches", async () => {
  await using sql = await database(0);
  const returned: number[][] = [];
  const inserted = await sql`insert into t values (1), (2), (3) returning x`.cursor(2, batch => {
    returned.push(batch.map((row: { x: number }) => row.x));
  });
  expect({ returned, count: inserted.count, affectedRows: inserted.affectedRows, command: inserted.command }).toEqual({
    returned: [[1, 2], [3]],
    count: 3,
    affectedRows: 3,
    command: "INSERT",
  });

  let calls = 0;
  const updated = await sql`update t set x = x + 1`.cursor(() => void calls++);
  expect({ calls, count: updated.count, command: updated.command }).toEqual({ calls: 0, count: 3, command: "UPDATE" });
  expect(await sql`select x from t order by x`.values()).toEqual([[2], [3], [4]]);
});

test.concurrent("an INSERT ... RETURNING that is left after its first row has stored every row", async () => {
  await using sql = await database(0);
  for await (const [row] of sql`insert into t values (1), (2), (3) returning x`.cursor()) {
    expect(row).toEqual({ x: 1 });
    break;
  }
  expect(await sql`select x from t order by x`.values()).toEqual([[1], [2], [3]]);
});

test.concurrent("the callback runs in the async context of the call to cursor()", async () => {
  await using sql = await database(2);
  const storage = new AsyncLocalStorage<string>();
  const seen: (string | undefined)[] = [];
  const query = storage.run("caller", () => sql`select x from t`.cursor(() => void seen.push(storage.getStore())));
  await query;
  expect(seen).toEqual(["caller", "caller"]);
});

test.concurrent("cancel() from the callback rejects the query", async () => {
  await using sql = await database();
  let calls = 0;
  const query = sql`select x from t`.cursor(() => {
    calls++;
    query.cancel();
  });
  expect(await outcome(query)).toMatchObject({ code: "ERR_SQLITE_QUERY_CANCELLED" });
  expect(calls).toBe(1);
  expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
});

test.concurrent(
  "a cursor that is open when its transaction ends is closed, and the transaction rolls back",
  async () => {
    await using sql = await database(5);
    let iterator!: AsyncIterator<{ x: number }[]>;
    const transaction = sql.begin(async tx => {
      await tx`insert into t values (100)`;
      iterator = tx`select x from t order by x`.cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual([{ x: 1 }]);
    });
    const expected = { code: "ERR_SQLITE_QUERY_CANCELLED", message: "the transaction ended before the cursor did" };
    expect(await outcome(transaction)).toMatchObject(expected);
    expect(await outcome(iterator.next())).toMatchObject(expected);
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
    expect(await sql`select count(*) as rows from t`).toEqual([{ rows: 5 }]);
  },
);

test.concurrent("cursors inside a transaction see what it wrote", async () => {
  await using sql = await database(2);
  const seen = await sql.begin(async tx => {
    await tx`insert into t values (3)`;
    const first = await batchesOf(tx`select x from t order by x`.cursor(2));
    for await (const _ of tx`select x from t`.cursor()) break;
    return [first, await batchesOf(tx`select x from t order by x desc`.cursor(3))];
  });
  expect(seen).toEqual([[[1, 2], [3]], [[3, 2, 1]]]);
});

test.concurrent("cursor() checks its arguments and the state of the query", async () => {
  await using sql = await database(1);
  for (const rows of [0, -1, 1.5, 2 ** 31, NaN]) {
    expect(() => sql`select 1`.cursor(rows)).toThrow(expect.objectContaining({ code: "ERR_OUT_OF_RANGE" }));
  }
  // @ts-expect-error
  expect(() => sql`select 1`.cursor("2")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
  // @ts-expect-error
  expect(() => sql`select 1`.cursor(1, "fn")).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));

  const started = sql`select 1 as x`.execute();
  expect(() => started.cursor()).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
  expect(await started).toEqual([{ x: 1 }]);

  const twice = sql`select 1`;
  twice.cursor();
  expect(() => twice.cursor()).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));
  expect(() => twice.readable()).toThrow();

  expect(() => sql("t").cursor()).toThrow(expect.objectContaining({ code: "ERR_SQLITE_NOT_TAGGED_CALL" }));
});

test("a query is not itself an async iterable: only what cursor() returns is", () => {
  const sql = new SQL({ adapter: "sqlite", filename: ":memory:" });
  const query = sql`select 1`;
  expect(Symbol.asyncIterator in query).toBe(false);
  expect(typeof query.cursor()[Symbol.asyncIterator]).toBe("function");
});
