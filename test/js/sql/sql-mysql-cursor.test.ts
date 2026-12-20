// query.cursor() on MySQL. The server sends the whole result: Bun reads a row of it when the consumer has asked
// for one, and stops reading the socket in between. See sql-cursor.test.ts for what every adapter does.
import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, describeWithContainer } from "harness";
import { existsSync, readFileSync } from "node:fs";
import type { Socket } from "node:net";
import path from "node:path";
import {
  listeningServer,
  loopbackFence,
  mysqlAckSessionSetup,
  mysqlColumnDefinition,
  mysqlHandshakeV10,
  mysqlLenencInt,
  mysqlLenencStr,
  mysqlOkPacket,
  mysqlRawPacket,
  mysqlReadPackets,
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

async function batchesOf(batches: AsyncIterable<any[]>, pick: (row: any) => unknown = row => Number(row.n)) {
  const all: unknown[][] = [];
  for await (const rows of batches) all.push(rows.map(pick));
  return all;
}

const digits = Array.from({ length: 10 }, (_, d) => `select ${d} d`).join(" union all ");
/** `select n`, for n from 1 to 10 ** power, on MySQL and MariaDB. In that order if `ordered`. */
function series(power: number, ordered = false, more = "") {
  const tables = Array.from({ length: power }, (_, i) => `(${digits}) d${i}`).join(", ");
  const n = Array.from({ length: power }, (_, i) => `d${i}.d * ${10 ** i}`).join(" + ");
  return `select ${n} + 1 as n${more} from ${tables}${ordered ? " order by n" : ""}`;
}
const upTo = (rows: number) => `select n from (${series(2)}) t where n <= ${rows} order by n`;
/** More than Bun reads and drops before it closes a connection that it has for itself. */
const tenMegabytes = series(5, false, ", repeat('x', 100) as pad");

const images = [
  { name: "MySQL", image: "mysql_plain" },
  // This image only works on x64.
  process.arch === "x64" && { name: "MySQL 9", image: "mysql:9", env: { MYSQL_ROOT_PASSWORD: "bun" } },
  { name: "MariaDB", image: "mariadb_plain" },
  { name: "MySQL with TLS", image: "mysql_tls" },
].filter(Boolean) as { name: string; image: string; env?: Record<string, string> }[];

for (const image of images) {
  describeWithContainer(image.name, { image: image.image, env: image.env, concurrent: true }, container => {
    const password = image.image === "mysql_plain" || image.image === "mariadb_plain" ? "" : "bun";
    const connect = async (options: Bun.SQL.Options = {}) => {
      await container.ready;
      return new SQL({
        url: `mysql://root:${password}@${container.host}:${container.port}/bun_sql_test`,
        max: 1,
        allowPublicKeyRetrieval: true,
        tls:
          image.image === "mysql_tls" ? Bun.file(path.join(import.meta.dir, "mysql-tls", "ssl", "ca.pem")) : undefined,
        ...options,
      });
    };
    const connectionOf = async (sql: SQL) => (await sql`select connection_id() as id`)[0].id as number;

    describe.each([
      ["the binary protocol", (sql: SQL, text: string) => sql.unsafe(text, [])],
      ["the text protocol", (sql: SQL, text: string) => sql.unsafe(text)],
    ])("%s", (_, query) => {
      test.each([
        [10, [10, 10]],
        [11, [11, 9]],
        [21, [20]],
      ])("cursor(%d) gives 20 rows in batches of %j", async (rows, sizes) => {
        await using sql = await connect();
        // The first run prepares the statement, the second finds it prepared.
        for (let run = 0; run < 2; run++) {
          const batches = await batchesOf(query(sql, upTo(20)).cursor(rows));
          expect(batches.map(batch => batch.length)).toEqual(sizes);
          expect(batches.flat()).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
        }
      });

      test("the callback gets the batches, and is awaited between two of them", async () => {
        await using sql = await connect();
        const order: string[] = [];
        const result = await query(sql, upTo(3)).cursor(async ([row]) => {
          order.push(row.n + "a");
          await Promise.resolve();
          order.push(row.n + "b");
        });
        expect(order.join("")).toBe("1a1b2a2b3a3b");
        expect({ rows: [...result], count: result.count }).toEqual({ rows: [], count: 3 });

        let calls = 0;
        const empty = await query(sql, upTo(0)).cursor(() => void calls++);
        expect({ calls, count: empty.count }).toEqual({ calls: 0, count: 0 });
      });

      // oven-sh/bun#51421
      test("after a break at the first row of a large result, the next query of a pool of one gets only its own row", async () => {
        await using sql = await connect();
        const before = await connectionOf(sql);
        const seen: number[] = [];
        for await (const rows of query(sql, tenMegabytes).cursor()) {
          seen.push(rows.length);
          break;
        }
        expect(seen).toEqual([1]);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
        // The server cannot be told to stop. Bun did not read ten megabytes for one row: it has another connection.
        expect(await connectionOf(sql)).not.toBe(before);
      });

      test("after a break in a small result, the connection runs the next query", async () => {
        await using sql = await connect();
        const before = await connectionOf(sql);
        for await (const rows of query(sql, upTo(20)).cursor(2)) {
          expect(rows.map(row => Number(row.n))).toEqual([1, 2]);
          break;
        }
        expect(await sql`select 42 as x, connection_id() as id`).toEqual([{ x: 42, id: before }]);
      });

      test("sql.CLOSE and an error of the callback leave the connection usable", async () => {
        await using sql = await connect();
        const closed = await query(sql, upTo(20)).cursor(3, () => sql.CLOSE);
        expect(closed.count).toBe(3);
        const thrown = new Error("watty");
        expect(
          await outcome(
            query(sql, upTo(20)).cursor(() => {
              throw thrown;
            }),
          ),
        ).toBe(thrown);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
      });

      test("a break inside a transaction keeps the transaction and its connection", async () => {
        await using sql = await connect();
        const table = "cursor_" + Bun.randomUUIDv7("hex").replaceAll("-", "");
        await sql`create table ${sql(table)} (x int) engine = InnoDB`;
        try {
          await sql.begin(async tx => {
            const before = await connectionOf(tx);
            await tx`insert into ${tx(table)} values (1)`;
            for await (const rows of query(tx, tenMegabytes).cursor(5)) {
              expect(rows.length).toBe(5);
              break;
            }
            expect(await tx`select x, connection_id() = ${before} as same from ${tx(table)}`).toEqual([
              { x: 1, same: 1 },
            ]);
          });
          expect(await sql`select x from ${sql(table)}`).toEqual([{ x: 1 }]);
        } finally {
          await sql`drop table ${sql(table)}`;
        }
      });

      test("a break on a reserved connection keeps the connection", async () => {
        await using sql = await connect();
        await using reserved = await sql.reserve();
        const before = await connectionOf(reserved);
        for await (const _ of query(reserved, tenMegabytes).cursor()) break;
        expect(await connectionOf(reserved)).toBe(before);
      });

      test("a query behind a cursor on the same connection waits for the cursor to end", async () => {
        await using sql = await connect();
        await using reserved = await sql.reserve();
        const order: string[] = [];
        const iterator = query(reserved, upTo(3)).cursor()[Symbol.asyncIterator]();
        expect((await iterator.next()).value.map((row: any) => Number(row.n))).toEqual([1]);
        const behind = reserved`select 42 as x`.then(rows => (order.push("behind"), rows));
        for (let batch = await iterator.next(); !batch.done; batch = await iterator.next()) {
          order.push("batch");
        }
        expect(await behind).toEqual([{ x: 42 }]);
        expect(order).toEqual(["batch", "batch", "behind"]);
      });

      test("an error of the server in the middle of the result rejects the query", async () => {
        await using sql = await connect();
        const sizes: number[] = [];
        // The subquery has two rows at n = 55.
        const failing = `select n, if(n = 55, (select 1 union select 2), 0) as v from (${series(2)}) t order by n`;
        const error = await outcome(query(sql, failing).cursor(10, rows => void sizes.push(rows.length)));
        expect(error).toMatchObject({ code: "ERR_MYSQL_SERVER_ERROR", errno: 1242 });
        // A query that sorts fails before its first row. One that does not has sent the rows before the error.
        expect(sizes.length).toBeLessThanOrEqual(5);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
      });

      test("a connection that the server closes in the middle of the result rejects the iterator", async () => {
        await using sql = await connect({ max: 2 });
        await using reserved = await sql.reserve();
        const id = await connectionOf(reserved);
        const iterator = query(reserved, tenMegabytes).cursor(10)[Symbol.asyncIterator]();
        expect((await iterator.next()).value.length).toBe(10);
        await sql.unsafe(`kill ${id}`);

        let batch = await next(iterator);
        while (batch.done === false) batch = await next(iterator);
        expect(batch).toMatchObject({ code: "ERR_MYSQL_CONNECTION_CLOSED" });
      });

      test(".values() and .raw() give the rows of a batch as arrays", async () => {
        await using sql = await connect();
        const values = await batchesOf(
          query(sql, "select 1 as a, 'b' as a union all select 2, 'c'").values().cursor(2),
          r => r,
        );
        expect(values.map(batch => batch.map((row: any) => [Number(row[0]), row[1]]))).toEqual([
          [
            [1, "b"],
            [2, "c"],
          ],
        ]);
        const [[raw]] = await batchesOf(query(sql, "select 'ab' as a").raw().cursor(), r => r);
        expect(raw).toEqual([new Uint8Array([0x61, 0x62])]);
      });

      test("next() rejects while the batch of the call before it has not arrived", async () => {
        await using sql = await connect();
        const iterator = query(sql, upTo(3)).cursor()[Symbol.asyncIterator]();
        const first = iterator.next();
        expect(await outcome(iterator.next())).toMatchObject({ code: "ERR_INVALID_STATE" });
        expect((await first).value.map((row: any) => Number(row.n))).toEqual([1]);
        expect(await iterator.return!()).toEqual({ value: undefined, done: true });
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
      });

      test("cancel() ends a cursor whose consumer waits, and the connection runs the next query", async () => {
        await using sql = await connect();
        let calls = 0;
        const cancelled = query(sql, upTo(20)).cursor(() => {
          calls++;
          cancelled.cancel();
        });
        expect(await outcome(cancelled)).toMatchObject({ code: "ERR_MYSQL_QUERY_CANCELLED" });
        expect(calls).toBe(1);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
      });

      test("a cursor that is open when its transaction ends is closed, and the transaction rolls back", async () => {
        await using sql = await connect();
        let iterator!: AsyncIterator<any[]>;
        const transaction = sql.begin(async tx => {
          iterator = query(tx, upTo(20)).cursor()[Symbol.asyncIterator]();
          await iterator.next();
        });
        const expected = { code: "ERR_MYSQL_QUERY_CANCELLED", message: "the transaction ended before the cursor did" };
        expect(await outcome(transaction)).toMatchObject(expected);
        expect(await outcome(iterator.next())).toMatchObject(expected);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
      });
    });

    test("each result of a text of several statements has its own batches", async () => {
      await using sql = await connect();
      const text = `${upTo(5)}; select 1 as n from dual where false; ${upTo(3)}; select 7 as n`;
      const batches: number[][] = [];
      const result = await sql
        .unsafe(text)
        .cursor(2, rows => void batches.push(rows.map((row: { n: number }) => Number(row.n))));
      expect(batches).toEqual([[1, 2], [3, 4], [5], [1, 2], [3], [7]]);
      expect(result.count).toBe(9);
      expect(await batchesOf(sql.unsafe(text).cursor(4))).toEqual([[1, 2, 3, 4], [5], [1, 2, 3], [7]]);
    });

    test("two pooled cursors have a connection each, and a third query waits for one of them", async () => {
      await using sql = await connect({ max: 2 });
      const first = sql.unsafe(upTo(4)).cursor(2)[Symbol.asyncIterator]();
      const second = sql.unsafe(upTo(4)).cursor(2)[Symbol.asyncIterator]();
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

    test("an iterator that is dropped gives its connection back when it is collected", async () => {
      await using sql = await connect();
      await (async () => {
        const iterator = sql.unsafe(tenMegabytes).cursor()[Symbol.asyncIterator]();
        await iterator.next();
      })();
      let settled = false;
      const query = sql`select 42 as x`.then(rows => ((settled = true), rows));
      while (!settled) {
        Bun.gc(true);
        await new Promise(resolve => setImmediate(resolve));
      }
      expect(await query).toEqual([{ x: 42 }]);
    });
  });
}

const COM_QUERY = 0x03;
const MYSQL_TYPE_VAR_STRING = 0xfd;
const KiB = 1024;
const MiB = KiB * KiB;

/**
 * A server that speaks the text protocol. `onQuery` gets each COM_QUERY after the one of the session setup.
 * `header` is what a result of one column `s` starts with, and the first row has the sequence id 3.
 */
async function mysqlMock(onQuery: (socket: Socket, text: string) => void) {
  const { server, port } = await listeningServer(socket => {
    let buffered = Buffer.alloc(0);
    let authed = false;
    socket.write(mysqlHandshakeV10());
    socket.on("data", (chunk: Buffer) => {
      buffered = mysqlReadPackets(Buffer.concat([buffered, chunk]), (seq, payload) => {
        if (!authed) {
          authed = true;
          socket.write(mysqlOkPacket(seq + 1));
        } else if (!mysqlAckSessionSetup(socket, payload) && payload[0] === COM_QUERY) {
          onQuery(socket, payload.subarray(1).toString());
        }
      });
    });
    socket.on("error", () => {});
  });
  return {
    server,
    port,
    sql: () => new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 }),
  };
}
const header = Buffer.concat([
  mysqlRawPacket(1, mysqlLenencInt(1)),
  mysqlColumnDefinition(2, { name: "s", type: MYSQL_TYPE_VAR_STRING }),
]);
const row = (seq: number, value: string | Buffer) => mysqlRawPacket(seq, mysqlLenencStr(value));

describe("with a server that the test scripts", () => {
  test("a connection that ends in the middle of a result never ends the iteration", async () => {
    const { server, sql: connect } = await mysqlMock(socket => {
      socket.end(Buffer.concat([header, row(3, "a"), row(4, "b")]));
    });
    try {
      await using sql = connect();
      const iterator = sql.unsafe("select s").cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual([{ s: "a" }]);
      // Every row that arrived is a batch, or the close comes first. The end of the iteration is neither.
      let batch = await next(iterator);
      while (batch.done === false) batch = await next(iterator);
      expect(batch).toMatchObject({ code: "ERR_MYSQL_CONNECTION_CLOSED" });
    } finally {
      server.close();
    }
  });

  test("nothing is written behind a cursor until the server has ended its result", async () => {
    const queries: string[] = [];
    const { promise: firstQuery, resolve: gotSocket } = Promise.withResolvers<Socket>();
    const { server, sql: connect } = await mysqlMock((socket, text) => {
      queries.push(text);
      if (text === "select s") {
        socket.write(Buffer.concat([header, row(3, "a"), row(4, "b")]));
        gotSocket(socket);
      } else {
        socket.write(Buffer.concat([header, row(3, "behind"), mysqlOkPacket(4, 0xfe)]));
      }
    });
    try {
      await using sql = connect();
      await using reserved = await sql.reserve();
      const iterator = reserved.unsafe("select s").cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toEqual([{ s: "a" }]);
      const behind = reserved.unsafe("select behind");
      behind.execute();
      reserved.flush();
      await loopbackFence();
      expect(queries).toEqual(["select s"]);

      expect((await iterator.next()).value).toEqual([{ s: "b" }]);
      const last = iterator.next();
      await loopbackFence();
      expect(queries).toEqual(["select s"]);

      (await firstQuery).write(mysqlOkPacket(5, 0xfe));
      expect(await last).toEqual({ value: undefined, done: true });
      expect(await behind).toEqual([{ s: "behind" }]);
      expect(queries).toEqual(["select s", "select behind"]);
    } finally {
      server.close();
    }
  });

  const largestBuffer = (name: string) =>
    Number(readFileSync(`/proc/sys/net/ipv4/${name}`, "utf8").split(/\s/)[2]) / MiB;
  /** In MiB. The two sockets of a connection hold 10 MiB, or 36 since Linux 6.16. */
  const moreThanTheSocketsHold = existsSync("/proc/sys/net/ipv4/tcp_rmem")
    ? Math.ceil(largestBuffer("tcp_rmem") + largestBuffer("tcp_wmem")) + 12
    : 32;

  test("a consumer that waits stops the server, and gets every row when it goes on", async () => {
    const megabyte = Buffer.alloc(MiB, "x");
    const { promise: serverSocket, resolve: gotSocket } = Promise.withResolvers<Socket>();
    const { server, sql: connect } = await mysqlMock(socket => {
      socket.write(header);
      for (let i = 0; i < moreThanTheSocketsHold; i++) socket.write(row((3 + i) & 0xff, megabyte));
      socket.write(mysqlOkPacket((3 + moreThanTheSocketsHold) & 0xff, 0xfe));
      gotSocket(socket);
    });
    try {
      await using sql = connect();
      const iterator = sql.unsafe("select s").cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value[0].s.length).toBe(MiB);

      // The server cannot write what is left, at the same byte, ten times in a row. A client that read on would
      // take all of it.
      const socket = await serverSocket;
      let unwritten = -1;
      for (let times = 0; times < 10;) {
        await loopbackFence();
        times = socket.writableLength === unwritten ? times + 1 : 0;
        unwritten = socket.writableLength;
      }
      expect(unwritten).toBeGreaterThan(0);

      let rows = 1;
      for (let batch = await iterator.next(); !batch.done; batch = await iterator.next()) {
        rows += batch.value.length;
      }
      expect(rows).toBe(moreThanTheSocketsHold);
    } finally {
      server.close();
    }
  });

  test("a cursor that waits for its consumer does not keep the process alive", async () => {
    const { server, port } = await mysqlMock(socket => {
      socket.write(Buffer.concat([header, row(3, "a"), row(4, "b")]));
    });
    try {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const sql = new Bun.SQL({ url: "mysql://root@127.0.0.1:${port}/db", max: 1 });
           const iterator = sql.unsafe("select s").cursor()[Symbol.asyncIterator]();
           console.log(JSON.stringify((await iterator.next()).value));`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: '[{"s":"a"}]\n', stderr: "" });
      expect(exitCode).toBe(0);
    } finally {
      server.close();
    }
  });
});
