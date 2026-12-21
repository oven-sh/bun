// query.cursor() on PostgreSQL: a portal that is read one Execute at a time. See sql-cursor.test.ts for what every
// adapter does. The tests with capitalized names, and "concurrent cursors", are those of the `postgres` package,
// which sql.test.ts has in comments.
import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, describeWithContainer } from "harness";
import type { Socket } from "node:net";
import {
  outputAround,
  pgBindComplete,
  pgCloseComplete,
  pgCommandComplete,
  pgDataRow,
  pgErrorResponse,
  pgMockServer,
  pgParameterDescription,
  pgParseComplete,
  pgRaw,
  pgReadyForQuery,
  pgRowDescription,
} from "./wire-frames";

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

type Container = { host: string; port: number; ready: Promise<void> };

describeWithContainer("postgres", { image: "postgres_plain", concurrent: true }, (container: Container) => {
  const connect = async (options: Bun.SQL.Options = {}) => {
    await container.ready;
    return new SQL(`postgres://bun_sql_test@${container.host}:${container.port}/bun_sql_test`, {
      max: 1,
      ...options,
    });
  };
  const pidOf = async (sql: SQL) => (await sql`select pg_backend_pid() as pid`)[0].pid as number;
  const sent = { hint: "The server has received the query and may still run it. Its result is discarded." };

  describe.each([
    ["named statements", {}],
    ["prepare: false", { prepare: false }],
  ] as [string, Bun.SQL.Options][])("%s", (_, options) => {
    test("Cursor", async () => {
      await using sql = await connect(options);
      const order: string[] = [];
      await sql`select 1 as x union select 2 as x`.cursor(async ([x]) => {
        order.push(x.x + "a");
        await tick();
        order.push(x.x + "b");
      });
      expect(order.join("")).toBe("1a1b2a2b");
    });

    test("Unsafe cursor", async () => {
      await using sql = await connect(options);
      const order: string[] = [];
      await sql.unsafe("select 1 as x union select 2 as x").cursor(async ([x]) => {
        order.push(x.x + "a");
        await tick();
        order.push(x.x + "b");
      });
      expect(order.join("")).toBe("1a1b2a2b");
    });

    test.each([
      ["Cursor custom n", 10, "10,10"],
      ["Cursor custom with rest n", 11, "11,9"],
      ["Cursor custom with less results than batch size", 21, "20"],
    ])("%s", async (_, rows, sizes) => {
      await using sql = await connect(options);
      // The first run prepares the statement, the second finds it prepared.
      for (let run = 0; run < 2; run++) {
        const order: number[] = [];
        await sql`select * from generate_series(1,20)`.cursor(rows, async x => {
          order.push(x.length);
        });
        expect(order.join(",")).toBe(sizes);
      }
    });

    test("Cursor cancel", async () => {
      await using sql = await connect(options);
      let result;
      await sql`select * from generate_series(1,10) as x`.cursor(async ([{ x }]) => {
        result = x;
        return sql.CLOSE;
      });
      expect(result).toBe(1);
    });

    test("Cursor throw", async () => {
      await using sql = await connect(options);
      const order: string[] = [];
      await sql`select 1 as x union select 2 as x`
        .cursor(async ([x]) => {
          order.push(x.x + "a");
          await tick();
          throw new Error("watty");
        })
        .catch(() => order.push("err"));
      expect(order.join("")).toBe("1aerr");
    });

    test("Cursor error", async () => {
      await using sql = await connect(options);
      expect(await outcome(sql`wat`.cursor(() => {}))).toMatchObject({ errno: "42601" });
    });

    test("Multiple Cursors", async () => {
      await using sql = await connect(options);
      const result: number[] = [];
      await sql.begin(async sql => [
        await sql`select 1 as cursor, x from generate_series(1,4) as x`.cursor(async ([row]) => {
          result.push(row.x);
          await tick();
        }),
        await sql`select 2 as cursor, x from generate_series(101,104) as x`.cursor(async ([row]) => {
          result.push(row.x);
          await tick();
        }),
      ]);
      expect(result.join(",")).toBe("1,2,3,4,101,102,103,104");
    });

    test("Cursor as async iterator", async () => {
      await using sql = await connect(options);
      const order: string[] = [];
      for await (const [x] of sql`select generate_series(1,2) as x`.cursor()) {
        order.push(x.x + "a");
        await tick();
        order.push(x.x + "b");
      }
      expect(order.join("")).toBe("1a1b2a2b");
    });

    test("Cursor as async iterator with break", async () => {
      await using sql = await connect(options);
      const order: string[] = [];
      for await (const xs of sql`select generate_series(1,2) as x`.cursor()) {
        order.push(xs[0].x + "a");
        await tick();
        order.push(xs[0].x + "b");
        break;
      }
      expect(order.join("")).toBe("1a1b");
    });

    test("Async Iterator Unsafe cursor", async () => {
      await using sql = await connect(options);
      const order: string[] = [];
      for await (const [x] of sql.unsafe("select 1 as x union select 2 as x").cursor()) {
        order.push(x.x + "a");
        await tick();
        order.push(x.x + "b");
      }
      expect(order.join("")).toBe("1a1b2a2b");
    });

    test.each([
      ["Async Iterator Cursor custom n", 10, "10,10"],
      ["Async Iterator Cursor custom with rest n", 11, "11,9"],
      ["Async Iterator Cursor custom with less results than batch size", 21, "20"],
    ])("%s", async (_, rows, sizes) => {
      await using sql = await connect(options);
      const order: number[] = [];
      for await (const x of sql`select * from generate_series(1,20)`.cursor(rows)) order.push(x.length);
      expect(order.join(",")).toBe(sizes);
    });

    test.each([
      ["concurrent cursors", 1],
      ["concurrent cursors multiple connections", 2],
    ])("%s", async (_, max) => {
      await using sql = await connect({ ...options, max });
      const xs: number[] = [];
      await Promise.all(
        Array.from({ length: 7 }, (_, i) =>
          sql`select ${i}::int as a, generate_series(1, 2) as x`.cursor(([x]) => void xs.push(x.a + x.x)),
        ),
      );
      // One connection runs them one after the other.
      expect((max === 1 ? xs : xs.sort()).join("")).toBe("12233445566778");
    });

    test("after a break at the first row of a large result, the same backend runs the next query", async () => {
      await using sql = await connect(options);
      const before = await pidOf(sql);
      const seen: number[] = [];
      for await (const [row] of sql`select generate_series(1, 100000000) as x`.cursor()) {
        seen.push(row.x);
        if (row.x === 3) break;
      }
      expect(seen).toEqual([1, 2, 3]);
      expect(await sql`select 42 as x, pg_backend_pid() as pid`).toEqual([{ x: 42, pid: before }]);
    });

    test("after the callback throws, the next query gets only its own rows", async () => {
      await using sql = await connect(options);
      const thrown = new Error("watty");
      const failed = sql`select x from generate_series(1, 10) as x`.cursor(2, () => {
        throw thrown;
      });
      expect(await Promise.all([outcome(failed), sql`select 42 as x`])).toEqual([thrown, [{ x: 42 }]]);
    });

    test("an error of the server in the middle of the result rejects the query, and the connection goes on", async () => {
      await using sql = await connect(options);
      const before = await pidOf(sql);
      const sizes: number[] = [];
      const failed = sql`select 1 / (25 - x) as y from generate_series(1, 100) as x`.cursor(10, rows => {
        sizes.push(rows.length);
      });
      expect(await outcome(failed)).toMatchObject({ errno: "22012" });
      expect(sizes).toEqual([10, 10]);
      expect(await sql`select 42 as x, pg_backend_pid() as pid`).toEqual([{ x: 42, pid: before }]);

      // Also in a transaction, which it aborts.
      const inside = sql.begin(async tx => {
        for await (const _ of tx`select 1 / (3 - x) as y from generate_series(1, 5) as x`.cursor());
      });
      expect(await outcome(inside)).toMatchObject({ errno: "22012" });
      expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
    });

    test("parameters, .values() and .raw()", async () => {
      await using sql = await connect(options);
      const batches: unknown[] = [];
      for await (const rows of sql`select x from generate_series(1, ${7}::int) as x where x = any(${[1, 3, 5]}::int[])`.cursor(
        2,
      )) {
        batches.push(rows.map(row => row.x));
      }
      for await (const rows of sql`select x, x * 2 from generate_series(1, 3) as x`.values().cursor(2)) {
        batches.push([...rows]);
      }
      for await (const rows of sql`select 'ab' as a`.raw().cursor()) batches.push([...rows]);
      expect(batches).toEqual([
        [1, 3],
        [5],
        [
          [1, 2],
          [2, 4],
        ],
        [[3, 6]],
        [[new Uint8Array([0x61, 0x62])]],
      ]);
    });

    test("a statement that returns no rows runs once, and the query has its count", async () => {
      await using sql = await connect(options);
      await sql`create temporary table cursor_written (x int)`;
      let calls = 0;
      const inserted = await sql`insert into cursor_written select generate_series(1, 5)`.cursor(() => void calls++);
      expect({ calls, count: inserted.count, command: inserted.command, rows: [...inserted] }).toEqual({
        calls: 0,
        count: 5,
        command: "INSERT",
        rows: [],
      });
      const returned: number[] = [];
      const updated = await sql`update cursor_written set x = x + 1 returning x`.cursor(2, rows => {
        returned.push(rows.length);
      });
      expect({
        returned,
        count: updated.count,
        affectedRows: updated.affectedRows,
        command: updated.command,
      }).toEqual({ returned: [2, 2, 1], count: 5, affectedRows: 5, command: "UPDATE" });
      expect(await sql`select sum(x)::int as sum from cursor_written`).toEqual([{ sum: 20 }]);
    });

    test("cancel() ends a cursor whose portal waits, and one whose batch is under way", async () => {
      await using sql = await connect(options);
      const before = await pidOf(sql);
      let calls = 0;
      const waiting = sql`select x from generate_series(1, 100000) as x`.cursor(100, () => {
        calls++;
        waiting.cancel();
      });
      expect(await outcome(waiting)).toMatchObject({ code: "ERR_POSTGRES_QUERY_CANCELLED", ...sent });
      expect(calls).toBe(1);
      expect(await sql`select 42 as x, pg_backend_pid() as pid`).toEqual([{ x: 42, pid: before }]);

      const running = sql`select pg_sleep(30), x from generate_series(1, 2) as x`.cursor(() => {});
      running.execute();
      await using monitor = await connect();
      while (
        (await monitor`select 1 from pg_stat_activity where pid = ${before} and wait_event = 'PgSleep'`).length === 0
      );
      running.cancel();
      expect(await outcome(running)).toMatchObject({ code: "ERR_POSTGRES_QUERY_CANCELLED", ...sent });
      expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
    });

    // Without a hint, the error says that the query never reached the server and is safe to run again.
    test("a statement that wrote before its cursor was cancelled or abandoned rejects with a hint", async () => {
      await using sql = await connect(options);
      await sql`create temporary table cursor_kept (x int)`;
      const insert = () => sql`insert into cursor_kept select generate_series(1, 5) returning x`;

      const cancelled = insert().cursor(() => void cancelled.cancel());
      expect(await outcome(cancelled)).toMatchObject({ message: "Query cancelled", ...sent });

      const reserved = await sql.reserve();
      const iterator = reserved`insert into cursor_kept select generate_series(1, 5) returning x`
        .cursor()
        [Symbol.asyncIterator]();
      await iterator.next();
      await reserved.release();
      expect(await next(iterator)).toMatchObject({ message: "the reservation ended before the cursor did", ...sent });

      expect(await sql`select count(*)::int as stored from cursor_kept`).toEqual([{ stored: 10 }]);
    });

    // A prepared statement gets some types in binary from its second run on, and sql.unsafe(text) never does.
    test("a cursor gives the values of sql.unsafe(text) and of .simple() as without a cursor", async () => {
      await using sql = await connect(options);
      const text = "select 0.1::real as r, array[1, 2]::int4[] as a, 'b'::bytea as b";
      const [expected] = await sql.unsafe(text);
      expect(expected.a).toBeInstanceOf(Array);
      for (let run = 0; run < 3; run++) {
        for (const query of [sql.unsafe(text), sql.unsafe(text).simple()]) {
          const rows: unknown[] = [];
          await query.cursor(batch => void rows.push(...batch));
          expect(rows).toEqual([expected]);
        }
      }
    });

    test("queries around a cursor on one connection are answered in their order", async () => {
      await using sql = await connect(options);
      await using reserved = await sql.reserve();
      await reserved`select 1`;
      const order: string[] = [];
      const note = (name: string) => () => void order.push(name);
      const before = reserved`select 1 as x`.then(note("before"));
      const cursor = reserved`select x from generate_series(1, 3) as x`.cursor(note("batch")).then(note("cursor"));
      const after = reserved`select 2 as x`.then(note("after"));
      await Promise.all([before, cursor, after]);
      expect(order).toEqual(["before", "batch", "batch", "batch", "cursor", "after"]);
    });
  });

  test("a backend that is terminated in the middle of the result rejects the iterator", async () => {
    await using sql = await connect({ max: 2 });
    await using reserved = await sql.reserve();
    const pid = await pidOf(reserved);
    const iterator = reserved`select generate_series(1, 100000000) as x`.cursor(10)[Symbol.asyncIterator]();
    expect((await iterator.next()).value.length).toBe(10);
    await sql`select pg_terminate_backend(${pid})`;
    expect(await next(iterator)).toMatchObject({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "57P01" });
  });

  test("a cursor uses the extended protocol: a text of several statements and a COPY are refused", async () => {
    await using sql = await connect();
    expect(await outcome(sql.unsafe("select 1; select 2").cursor(() => {}))).toMatchObject({ errno: "42601" });
    expect(
      await outcome(
        sql
          .unsafe("select 1; select 2")
          .cursor(() => {})
          .simple(),
      ),
    ).toMatchObject({ errno: "42601" });
    expect(await outcome(sql`copy (select 1) to stdout`.cursor(() => {}))).toMatchObject({
      code: "ERR_POSTGRES_COPY_NOT_SUPPORTED",
    });
    expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
  });
});

// What the client writes, by the type of each message, for a portal of `total` rows.
describe("on the wire", () => {
  const pgPortalSuspended = () => pgRaw("s", Buffer.alloc(0));
  const pgExecuteLimit = (body: Buffer) => body.readInt32BE(body.indexOf(0) + 1);

  /**
   * A server with one statement, whose portal has `total` rows. `failAt`: the row that is an error instead.
   * `staleBinds`: how many Bind messages it refuses as a server whose statement of that name is gone.
   */
  async function portalServer(
    total: number,
    failAt = -1,
    options: { prepare?: boolean; staleBinds?: number; failsSuspended?: boolean } = {},
  ) {
    const wire: string[] = [];
    let sent = 0;
    let staleBinds = options.staleBinds ?? 0;
    let skipping = false;
    let prepared = false;
    const sockets = new Set<Socket>();
    const { port, server } = await pgMockServer((type, body, socket) => {
      sockets.add(socket);
      wire.push(type === "E" ? `E${pgExecuteLimit(body)}` : type === "C" ? `C${String.fromCharCode(body[0])}` : type);
      // After an error, a server reads on at the next Sync.
      if (skipping && type !== "S") return;
      skipping = false;
      prepared ||= type === "S";
      if (type === "B" && staleBinds > 0 && prepared) {
        staleBinds--;
        skipping = true;
        return pgErrorResponse({ S: "ERROR", C: "26000", M: "prepared statement does not exist" });
      }
      switch (type) {
        case "P":
          return pgParseComplete();
        case "D":
          return [pgParameterDescription([]), pgRowDescription([{ name: "x", typeOid: 25 }])];
        case "B":
          sent = 0;
          return pgBindComplete();
        case "E": {
          const frames: Buffer[] = [];
          const limit = pgExecuteLimit(body);
          while ((limit === 0 || frames.length < limit) && sent < total) {
            if (sent === failAt) {
              sent = total;
              return [...frames, pgErrorResponse({ S: "ERROR", C: "22012", M: "division by zero" })];
            }
            frames.push(pgDataRow([Buffer.from(String(++sent))]));
          }
          // As the server does: a portal that gave as many rows as it was asked for is suspended, also at its end.
          frames.push(frames.length === limit ? pgPortalSuspended() : pgCommandComplete(`SELECT ${frames.length}`));
          if (options.failsSuspended && frames.length === limit + 1) {
            // Unasked, as a pooler or a timeout of the server can end a portal that waits.
            skipping = true;
            frames.push(pgErrorResponse({ S: "ERROR", C: "57014", M: "canceling statement due to statement timeout" }));
          }
          return frames;
        }
        case "C":
          return pgCloseComplete();
        case "S":
          return pgReadyForQuery();
      }
    });
    return {
      wire,
      server,
      port,
      sockets,
      sql: () => new SQL(`postgres://u@127.0.0.1:${port}/db`, { max: 1, prepare: options.prepare ?? false }),
    };
  }
  const sizes = async (batches: AsyncIterable<any[]>) => {
    const all: number[] = [];
    for await (const rows of batches) all.push(rows.length);
    return all;
  };

  test.each([
    [10, [10, 10], ["P", "D", "B", "E10", "H", "E10", "H", "E10", "H", "S"]],
    [11, [11, 9], ["P", "D", "B", "E11", "H", "E11", "H", "S"]],
    [21, [20], ["P", "D", "B", "E21", "H", "S"]],
  ])("cursor(%d) over 20 rows asks for the batches %j", async (rows, batches, messages) => {
    const { wire, server, sql: connect } = await portalServer(20);
    try {
      await using sql = connect();
      expect(await sizes(sql`select x`.cursor(rows))).toEqual(batches);
      expect(wire).toEqual(messages);
    } finally {
      server.close();
    }
  });

  // The server answers ReadyForQuery only to a Sync, and a second Sync would be answered twice.
  test.each([
    ["sql.CLOSE", ["P", "D", "B", "E2", "H", "CP", "S"], () => SQL.CLOSE],
    [
      "an error of the callback",
      ["P", "D", "B", "E2", "H", "CP", "S"],
      () => {
        throw new Error("watty");
      },
    ],
  ] as [string, string[], () => unknown][])("%s closes the portal with one Sync", async (_, messages, fn) => {
    const { wire, server, sql: connect } = await portalServer(20);
    try {
      await using sql = connect();
      await outcome(sql`select x`.cursor(2, fn));
      expect(wire).toEqual(messages);
      wire.length = 0;
      expect(await sql`select x`.values()).toHaveLength(20);
      expect(wire).toEqual(["P", "D", "B", "E0", "S"]);
    } finally {
      server.close();
    }
  });

  test("a break closes the portal with one Sync, and return() waits for the answer", async () => {
    const { wire, server, sql: connect } = await portalServer(20);
    try {
      await using sql = connect();
      for await (const rows of sql`select x`.cursor(3)) {
        expect(rows.map(row => row.x)).toEqual(["1", "2", "3"]);
        break;
      }
      expect(wire).toEqual(["P", "D", "B", "E3", "H", "CP", "S"]);
    } finally {
      server.close();
    }
  });

  test("an error of the server after some batches is followed by one Sync", async () => {
    const { wire, server, sql: connect } = await portalServer(20, 5);
    try {
      await using sql = connect();
      const seen: number[] = [];
      const failed = sql`select x`.cursor(2, rows => void seen.push(rows.length));
      expect(await outcome(failed)).toMatchObject({ errno: "22012" });
      expect(seen).toEqual([2, 2]);
      expect(wire).toEqual(["P", "D", "B", "E2", "H", "E2", "H", "E2", "H", "S"]);
    } finally {
      server.close();
    }
  });

  test("cancel() of a cursor whose portal waits closes the portal with one Sync", async () => {
    const { wire, server, sql: connect } = await portalServer(20);
    try {
      await using sql = connect();
      const cancelled = sql`select x`.cursor(2, () => void cancelled.cancel());
      expect(await outcome(cancelled)).toMatchObject({ code: "ERR_POSTGRES_QUERY_CANCELLED" });
      expect(await sql`select x`.values()).toHaveLength(20);
      expect(wire).toEqual(["P", "D", "B", "E2", "H", "CP", "S", "P", "D", "B", "E0", "S"]);
    } finally {
      server.close();
    }
  });

  // The consumer has a batch when the error arrives, and asks for the next one before the ReadyForQuery does.
  test("an error of the server while the portal waits is followed by one Sync, and by no Execute", async () => {
    const { wire, server, sql: connect } = await portalServer(20, -1, { failsSuspended: true });
    try {
      await using sql = connect();
      const seen: number[] = [];
      const failed = sql`select x`.cursor(2, rows => void seen.push(rows.length));
      expect(await outcome(failed)).toMatchObject({ errno: "57014" });
      expect(seen).toEqual([2]);
      expect(wire).toEqual(["P", "D", "B", "E2", "H", "S"]);
    } finally {
      server.close();
    }
  });

  // The retry would open the portal again, for a consumer that is not there to close it.
  test("a statement that the server has lost is not prepared again for a consumer that has left", async () => {
    const { wire, server, sql: connect } = await portalServer(20, -1, { prepare: true, staleBinds: 1 });
    try {
      await using sql = connect();
      expect(await sizes(sql`select x`.cursor(10))).toEqual([10, 10]);
      wire.length = 0;

      const iterator = sql`select x`.cursor(10)[Symbol.asyncIterator]();
      const first = iterator.next();
      expect(await iterator.return!()).toEqual({ value: undefined, done: true });
      expect(await first).toEqual({ value: undefined, done: true });
      expect(wire).toEqual(["B", "E10", "H", "S"]);

      // With a consumer, it is.
      wire.length = 0;
      expect(await sizes(sql`select x`.cursor(10))).toEqual([10, 10]);
      expect(wire.filter(type => type === "P")).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  // The cursor waits for the loop body, and the query in it waits for the cursor. Nothing ends that wait but the
  // loss of the connection, and the program waits for it.
  test.each([
    ["the reserved connection of the cursor", "await sql.reserve()", "behind ERR_POSTGRES_CONNECTION_CLOSED"],
    ["a pool of one connection, which then dials again", "sql", "behind 20"],
  ])("a program that awaits a query behind its cursor waits: on %s", async (_, client, behind) => {
    const { server, port, sockets } = await portalServer(20);
    try {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const sql = new Bun.SQL("postgres://u@127.0.0.1:${port}/db", { max: 1, prepare: false });
           // Not awaited: a module that waits is not what keeps the program here.
           (async () => {
             const client = ${client};
             try {
               for await (const rows of client\`select x\`.cursor(2)) {
                 console.log("waits");
                 await client\`select y\`.then(
                   rows => console.log("behind", rows.length),
                   e => console.log("behind", e.code),
                 );
               }
             } catch (e) {
               console.log("cursor", e.code);
             }
           })();`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        outputAround(proc.stdout, "waits", () => sockets.forEach(socket => socket.destroy())),
        proc.stderr.text(),
        proc.exited,
      ]);
      expect({ stdout, stderr }).toEqual({
        stdout: `waits\n${behind}\ncursor ERR_POSTGRES_CONNECTION_CLOSED\n`,
        stderr: "",
      });
      expect(exitCode).toBe(0);
    } finally {
      server.close();
    }
  });

  // The unnamed portal of the cursor would end with the Bind of the next query.
  test("nothing is written behind an open portal", async () => {
    const { wire, server, sql: connect } = await portalServer(4);
    try {
      await using sql = connect();
      await using reserved = await sql.reserve();
      const iterator = reserved`select x`.cursor(2)[Symbol.asyncIterator]();
      expect((await iterator.next()).value.length).toBe(2);
      const behind = reserved`select x`.values();
      behind.execute();
      reserved.flush();
      await tick();
      expect(wire).toEqual(["P", "D", "B", "E2", "H"]);

      expect((await iterator.next()).value.length).toBe(2);
      expect(await iterator.next()).toEqual({ value: undefined, done: true });
      expect(await behind).toHaveLength(4);
      expect(wire).toEqual(["P", "D", "B", "E2", "H", "E2", "H", "E2", "H", "S", "P", "D", "B", "E0", "S"]);
    } finally {
      server.close();
    }
  });
});
