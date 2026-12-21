// query.cursor() on MySQL. The server sends the whole result: Bun reads a row of it when the consumer has asked
// for one, and stops reading the socket in between. See sql-cursor.test.ts for what every adapter does.
import { SQL } from "bun";
import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, describeWithContainer } from "harness";
import type { Socket } from "node:net";
import path from "node:path";
import {
  listeningServer,
  loopbackFence,
  MYSQL_CLIENT_DEPRECATE_EOF,
  MYSQL_DEFAULT_CAPABILITIES,
  mysqlAckSessionSetup,
  mysqlBinaryLong,
  mysqlBinaryResultSetRow,
  mysqlColumnDefinition,
  mysqlEofPacket,
  mysqlHandshakeV10,
  mysqlLenencInt,
  mysqlLenencStr,
  mysqlOkPacket,
  mysqlRawPacket,
  mysqlReadPackets,
  mysqlStmtPrepareOk,
  outputAround,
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
/** `select n`, for n from 1 to 10 ** power, on MySQL and MariaDB. */
function series(power: number, more = "") {
  const tables = Array.from({ length: power }, (_, i) => `(${digits}) d${i}`).join(", ");
  const n = Array.from({ length: power }, (_, i) => `d${i}.d * ${10 ** i}`).join(" + ");
  return `select ${n} + 1 as n${more} from ${tables}`;
}
const upTo = (rows: number) => `select n from (${series(2)}) t where n <= ${rows} order by n`;
/** More than a read of the socket has of it. */
const tenMegabytes = series(5, ", repeat('x', 100) as pad");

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
    /** A table `(x int)` that is dropped when the block ends. */
    const table = async (sql: SQL) => {
      const name = "cursor_" + Bun.randomUUIDv7("hex").replaceAll("-", "");
      await sql.unsafe(`create table ${name} (x int) engine = InnoDB`);
      return { name, [Symbol.asyncDispose]: async () => void (await sql.unsafe(`drop table ${name}`)) };
    };

    describe.each([
      // A statement with a parameter is prepared, and its rows come in the binary protocol.
      ["the binary protocol", (sql: SQL, text: string) => sql.unsafe(`${text} limit ?`, [1_000_000_000])],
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
        // The server cannot be told to stop. Bun did not wait for ten megabytes: it has another connection.
        expect(await connectionOf(sql)).not.toBe(before);
      });

      test("sql.CLOSE and an error of the callback in a large result leave a pool of one usable", async () => {
        await using sql = await connect();
        const closed = await query(sql, tenMegabytes).cursor(3, () => sql.CLOSE);
        expect(closed.count).toBe(3);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);

        const thrown = new Error("watty");
        const threw = query(sql, tenMegabytes).cursor(() => {
          throw thrown;
        });
        expect(await outcome(threw)).toBe(thrown);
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

      // The callback runs inside the read of the socket that brought its batch.
      test("a callback that closes the client rejects the query", async () => {
        const sql = await connect();
        let calls = 0;
        const query_ = query(sql, upTo(20)).cursor(() => {
          calls++;
          sql.close({ timeout: 0 });
        });
        expect(await outcome(query_)).toMatchObject({ code: "ERR_MYSQL_CONNECTION_CLOSED" });
        expect(calls).toBe(1);
      });

      test("a callback that releases the reservation of its cursor ends the cursor", async () => {
        await using sql = await connect();
        const reserved = await sql.reserve();
        let calls = 0;
        const released = query(reserved, upTo(20)).cursor(() => {
          calls++;
          reserved.release();
        });
        expect(await outcome(released)).toMatchObject({
          code: "ERR_MYSQL_QUERY_CANCELLED",
          message: "the reservation ended before the cursor did",
        });
        expect(calls).toBe(1);
        expect(await sql`select 42 as x`).toEqual([{ x: 42 }]);
      });

      test("a second cursor on a connection starts when the first one has ended", async () => {
        await using sql = await connect();
        await using reserved = await sql.reserve();
        const order: string[] = [];
        const cursor = (name: string) =>
          query(reserved, upTo(3))
            .cursor(2, rows => void order.push(name + rows.map(row => Number(row.n)).join("")))
            .execute();
        await Promise.all([cursor("a"), cursor("b"), reserved`select 42 as x`.then(() => order.push("behind"))]);
        expect(order).toEqual(["a12", "a3", "b12", "b3", "behind"]);
      });
    });

    // A connection that closes ends the statement that it runs: the server does not start the ones behind it.
    test("the statements behind the first one run when its cursor stops early", async () => {
      await using sql = await connect();
      await using t = await table(sql);
      const before = await connectionOf(sql);
      for await (const rows of sql.unsafe(`${tenMegabytes}; insert into ${t.name} values (1)`).cursor()) {
        expect(rows).toHaveLength(1);
        break;
      }
      expect(await sql.unsafe(`select x, connection_id() = ${before} as same from ${t.name}`)).toEqual([
        { x: 1, same: 1 },
      ]);
    });

    // And the server rolls back what that statement has written. Only MariaDB has a statement that writes and returns rows.
    test.skipIf(image.image !== "mariadb_plain")(
      "a statement that writes has written every row when its cursor stops early",
      async () => {
        await using sql = await connect();
        await using t = await table(sql);
        const before = await connectionOf(sql);
        const insert = `insert into ${t.name} select n from (${series(5)}) s returning x, repeat('x', 100) as pad`;
        for await (const rows of sql.unsafe(insert).cursor()) {
          expect(rows).toHaveLength(1);
          break;
        }
        const closed = await sql.unsafe(insert).cursor(2, () => sql.CLOSE);
        expect(closed.count).toBe(2);
        expect(
          await sql.unsafe(`select count(*) = 200000 as stored, connection_id() = ${before} as same from ${t.name}`),
        ).toEqual([{ stored: 1, same: 1 }]);
      },
    );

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
  });
}

const COM_QUERY = 0x03;
const COM_STMT_PREPARE = 0x16;
const COM_STMT_EXECUTE = 0x17;
const MYSQL_TYPE_LONG = 0x03;
const MYSQL_TYPE_VAR_STRING = 0xfd;
const MiB = 1024 * 1024;

/** A server for the text protocol. `onQuery` gets each COM_QUERY after the one of the session setup. */
async function mysqlMock(
  onQuery: (socket: Socket, text: string) => void,
  handshake: Parameters<typeof mysqlHandshakeV10>[0] = {},
) {
  let connections = 0;
  const { server, port } = await listeningServer(socket => {
    connections++;
    let buffered = Buffer.alloc(0);
    let authed = false;
    socket.write(mysqlHandshakeV10(handshake));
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
    connections: () => connections,
    sql: () => new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 }),
  };
}
/** What a result of one column `s` starts with. Its first row has the sequence id 3. */
const header = Buffer.concat([
  mysqlRawPacket(1, mysqlLenencInt(1)),
  mysqlColumnDefinition(2, { name: "s", type: MYSQL_TYPE_VAR_STRING }),
]);
const row = (seq: number, value: string | Buffer) => mysqlRawPacket(seq, mysqlLenencStr(value));
const end = (seq: number) => mysqlOkPacket(seq, 0xfe);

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
        socket.write(Buffer.concat([header, row(3, "behind"), end(4)]));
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

      (await firstQuery).write(end(5));
      expect(await last).toEqual({ value: undefined, done: true });
      expect(await behind).toEqual([{ s: "behind" }]);
      expect(queries).toEqual(["select s", "select behind"]);
    } finally {
      server.close();
    }
  });

  test("a consumer that leaves a result that has all arrived keeps its connection", async () => {
    const mock = await mysqlMock(socket => {
      socket.write(Buffer.concat([header, row(3, "a"), row(4, "b"), row(5, "c"), end(6)]));
    });
    try {
      await using sql = mock.sql();
      for (const leave of [
        async () => {
          for await (const rows of sql.unsafe("select s").cursor()) {
            expect(rows).toEqual([{ s: "a" }]);
            break;
          }
        },
        async () => void expect((await sql.unsafe("select s").cursor(2, () => sql.CLOSE)).count).toBe(2),
      ]) {
        await leave();
        expect(await sql.unsafe("select s")).toEqual([{ s: "a" }, { s: "b" }, { s: "c" }]);
      }
      expect(mock.connections()).toBe(1);
    } finally {
      mock.server.close();
    }
  });

  // The rest of the result can be far away, in bytes or in time, and the server cannot be told to stop.
  test("a consumer that leaves a result that has not all arrived gets another connection at once", async () => {
    const closed = Promise.withResolvers<void>();
    let queries = 0;
    const mock = await mysqlMock(socket => {
      if (queries++ > 0) return void socket.write(Buffer.concat([header, row(3, "next"), end(4)]));
      // The third row is a megabyte, and only its start comes.
      socket.write(Buffer.concat([header, row(3, "a"), row(4, "b"), row(5, Buffer.alloc(MiB, "x")).subarray(0, 64)]));
      socket.on("close", closed.resolve);
    });
    try {
      await using sql = mock.sql();
      for await (const rows of sql.unsafe("select s").cursor()) {
        expect(rows).toEqual([{ s: "a" }]);
        break;
      }
      await closed.promise;
      expect(await sql.unsafe("select s")).toEqual([{ s: "next" }]);
      expect(mock.connections()).toBe(2);
    } finally {
      mock.server.close();
    }
  });

  test("a row that nobody has asked for is not made", async () => {
    const rows = 20_000;
    const { server, sql: connect } = await mysqlMock(socket => {
      const packets = [header];
      for (let i = 0; i < rows; i++) packets.push(row((3 + i) & 0xff, "row"));
      socket.write(Buffer.concat(packets));
    });
    try {
      await using sql = connect();
      expect(await sql.unsafe("select s").cursor(() => sql.CLOSE)).toHaveLength(0);
      Bun.gc(true);
      const before = heapStats().objectCount;
      const iterator = sql.unsafe("select s").cursor(10)[Symbol.asyncIterator]();
      expect((await iterator.next()).value).toHaveLength(10);
      // What the client has read of the result is bytes in its buffer.
      await loopbackFence();
      Bun.gc(true);
      expect(heapStats().objectCount - before).toBeLessThan(rows / 4);
    } finally {
      server.close();
    }
  });

  // A server without CLIENT_DEPRECATE_EOF ends the columns and the rows with an EOF packet. StarRocks is one.
  test("the rows of a server with EOF packets come in batches, and a break keeps the connection", async () => {
    const mock = await mysqlMock(
      socket => {
        socket.write(
          Buffer.concat([header, mysqlEofPacket(3), row(4, "a"), row(5, "b"), row(6, "c"), mysqlEofPacket(7)]),
        );
      },
      { capabilities: MYSQL_DEFAULT_CAPABILITIES & ~MYSQL_CLIENT_DEPRECATE_EOF },
    );
    try {
      await using sql = mock.sql();
      expect(await batchesOf(sql.unsafe("select s").cursor(2), r => r.s)).toEqual([["a", "b"], ["c"]]);
      for await (const rows of sql.unsafe("select s").cursor()) {
        expect(rows).toEqual([{ s: "a" }]);
        break;
      }
      expect(await sql.unsafe("select s")).toEqual([{ s: "a" }, { s: "b" }, { s: "c" }]);
      expect(mock.connections()).toBe(1);
    } finally {
      mock.server.close();
    }
  });

  test("the rows of a prepared statement come in batches", async () => {
    const commands: number[] = [];
    const column = { name: "n", type: MYSQL_TYPE_LONG };
    const { server, port } = await listeningServer(socket => {
      let buffered = Buffer.alloc(0);
      let authed = false;
      socket.write(mysqlHandshakeV10());
      socket.on("data", (chunk: Buffer) => {
        buffered = mysqlReadPackets(Buffer.concat([buffered, chunk]), (seq, payload) => {
          if (!authed) {
            authed = true;
            return void socket.write(mysqlOkPacket(seq + 1));
          }
          if (mysqlAckSessionSetup(socket, payload)) return;
          commands.push(payload[0]);
          if (payload[0] === COM_STMT_PREPARE) {
            // One parameter and one column, each with its definition.
            socket.write(
              Buffer.concat([
                mysqlStmtPrepareOk(1, 1, 1, 1),
                mysqlColumnDefinition(2, { name: "?", type: MYSQL_TYPE_LONG }),
                mysqlColumnDefinition(3, column),
              ]),
            );
          } else if (payload[0] === COM_STMT_EXECUTE) {
            const packets = [mysqlRawPacket(1, mysqlLenencInt(1)), mysqlColumnDefinition(2, column)];
            for (let n = 1; n <= 5; n++)
              packets.push(mysqlBinaryResultSetRow(2 + n, [n === 4 ? null : mysqlBinaryLong(n)]));
            socket.write(Buffer.concat([...packets, end(8)]));
          }
        });
      });
      socket.on("error", () => {});
    });
    try {
      await using sql = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 });
      for (let run = 0; run < 2; run++) {
        expect(await batchesOf(sql`select n from t where ${1} = 1`.cursor(2), r => r.n)).toEqual([
          [1, 2],
          [3, null],
          [5],
        ]);
      }
      expect(commands).toEqual([COM_STMT_PREPARE, COM_STMT_EXECUTE, COM_STMT_EXECUTE]);
    } finally {
      server.close();
    }
  });

  test("a consumer that waits stops the server, and gets every row when it goes on", async () => {
    const megabyte = Buffer.alloc(MiB, "x");
    const limit = 256;
    const { promise: serverStopped, resolve: stopped } = Promise.withResolvers<number>();
    const { server, sql: connect } = await mysqlMock(async socket => {
      socket.write(header);
      let rows = 0;
      // How much the two sockets of a connection hold differs by system. The server writes megabytes for as long
      // as the system takes them, until what it has queued stays the same ten times in a row: a client that read
      // on would take all of it.
      for (let times = 0; times < 10 && rows < limit;) {
        const unwritten = socket.writableLength;
        if (unwritten === 0) {
          socket.write(row((3 + rows++) & 0xff, megabyte));
          times = 0;
        } else {
          await loopbackFence();
          times = socket.writableLength === unwritten ? times + 1 : 0;
        }
      }
      socket.write(end((3 + rows) & 0xff));
      stopped(rows);
    });
    try {
      await using sql = connect();
      const iterator = sql.unsafe("select s").cursor()[Symbol.asyncIterator]();
      expect((await iterator.next()).value[0].s.length).toBe(MiB);

      const sent = await serverStopped;
      expect(sent).toBeLessThan(limit);

      let rows = 1;
      for (let batch = await iterator.next(); !batch.done; batch = await iterator.next()) {
        rows += batch.value.length;
      }
      expect(rows).toBe(sent);
    } finally {
      server.close();
    }
  });

  // The cursor waits for the loop body, and the query in it waits for the cursor. Nothing ends that wait but the
  // loss of the connection, and the program waits for it. A socket that is not read sees a reset, and not that
  // the server has closed.
  test.each([
    ["the reserved connection of the cursor", "await sql.reserve()", "behind ERR_MYSQL_CONNECTION_CLOSED"],
    ["a pool of one connection, which then dials again", "sql", "behind next"],
  ])("a program that awaits a query behind its cursor waits: on %s", async (_, client, behind) => {
    const { promise: serverSocket, resolve: gotSocket } = Promise.withResolvers<Socket>();
    const { server, port } = await mysqlMock((socket, text) => {
      if (text === "select behind") return void socket.write(Buffer.concat([header, row(3, "next"), end(4)]));
      socket.write(Buffer.concat([header, row(3, "a"), row(4, "b")]));
      gotSocket(socket);
    });
    try {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const sql = new Bun.SQL({ url: "mysql://root@127.0.0.1:${port}/db", max: 1 });
           // Not awaited: a module that waits is not what keeps the program here.
           (async () => {
             const client = ${client};
             try {
               for await (const rows of client.unsafe("select s").cursor()) {
                 console.log("waits");
                 await client.unsafe("select behind").then(
                   rows => console.log("behind", rows[0].s),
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
        outputAround(proc.stdout, "waits", async () => (await serverSocket).resetAndDestroy()),
        proc.stderr.text(),
        proc.exited,
      ]);
      expect({ stdout, stderr }).toEqual({
        stdout: `waits\n${behind}\ncursor ERR_MYSQL_CONNECTION_CLOSED\n`,
        stderr: "",
      });
      expect(exitCode).toBe(0);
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
