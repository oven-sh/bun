// COPY ... FROM STDIN through query.writable() and COPY ... TO STDOUT through query.readable().
import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, describeWithContainer, tempDir, tls, withoutAsanQuarantine } from "harness";
import { existsSync, readFileSync } from "node:fs";
import net, { type Socket } from "node:net";
import path from "node:path";
import { Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import { TLSSocket } from "node:tls";
import {
  listeningServer,
  pgCommandComplete,
  pgCopyData,
  pgCopyDone,
  pgCopyInResponse,
  pgCopyOutResponse,
  pgErrorResponse,
  pgHold,
  pgMockServer,
  pgParameterDescription,
  pgParseComplete,
  pgReadyForQuery,
  pgRowDescription,
  pgSSLResponse,
} from "./wire-frames";

const MiB = 1024 * 1024;
/** One row of a one-column table in text format. */
const rowOfOneMiB = Buffer.alloc(MiB, "x");
rowOfOneMiB[MiB - 1] = 0x0a;

const outcome = (promise: PromiseLike<unknown>) =>
  promise.then(
    () => "fulfilled",
    e => e,
  );
const failure = (e: any) => ({ code: e.code, errno: e.errno, message: e.message });
const summary = (result: any) => ({ command: result.command, count: result.count, rows: [...result] });
const copied = (count: number) => ({ command: "COPY", count, rows: [] });
const withoutStream = {
  code: "ERR_POSTGRES_COPY_NOT_SUPPORTED",
  errno: undefined,
  message: "COPY ... FROM STDIN needs query.writable() and COPY ... TO STDOUT needs query.readable()",
};

async function byteLength(stream: ReadableStream<Uint8Array>) {
  let length = 0;
  for await (const chunk of stream) length += chunk.byteLength;
  return length;
}

const pidOf = async (sql: SQL) => (await sql`select pg_backend_pid() as pid`)[0].pid as number;
const rowsOf = async (sql: SQL) => [...(await sql`select a, b from copied order by a`.values())];

const copyOutOfMiB = (rows: number) =>
  `copy (select repeat('x', ${MiB - 1}) from generate_series(1, ${rows})) to stdout`;
const largestBuffer = (name: string) => Number(readFileSync(`/proc/sys/net/ipv4/${name}`, "utf8").split(/\s/)[2]) / MiB;
/** In MiB. The two sockets of a connection hold 10 MiB, or 36 since Linux 6.16, and a port proxy doubles that. */
const moreThanTheSocketsHold = existsSync("/proc/sys/net/ipv4/tcp_rmem")
  ? Math.ceil(2 * (largestBuffer("tcp_rmem") + largestBuffer("tcp_wmem"))) + 12
  : 32;

/** A COPY TO STDOUT whose consumer has taken one chunk and stopped. Returns once the server has stopped too. */
async function aConsumerThatStopped(sql: SQL, monitor: SQL) {
  const pid = await pidOf(sql);
  const query = sql.unsafe(copyOutOfMiB(moreThanTheSocketsHold));
  const stream = query.readable();
  const reader = stream.getReader();
  const received = (await reader.read()).value!.byteLength;

  // The backend says that it waits for room in its socket, at the same row, ten times in a row. Each question is a
  // round trip, so the event loop runs in between: a client that still read would let the backend go on, to the end
  // of the COPY, where the row of the progress view is gone.
  let rowsSent = -1;
  for (let times = 0; times < 10;) {
    const [backend] = await monitor`
      select tuples_processed::int as rows, wait_event
      from pg_stat_progress_copy join pg_stat_activity using (pid) where pid = ${pid}`;
    expect(backend).toBeDefined();
    times = backend.wait_event === "ClientWrite" && backend.rows === rowsSent ? times + 1 : 0;
    rowsSent = backend.rows;
  }
  expect(rowsSent).toBeLessThan(moreThanTheSocketsHold);

  reader.releaseLock();
  return { query, stream, received };
}

async function eightMiB(from: SQL, to: SQL) {
  await to`create temporary table big (a text)`;
  const target = to`copy big from stdin`;
  await from.unsafe(copyOutOfMiB(8)).readable().pipeTo(target.writable());
  expect(summary(await target)).toEqual(copied(8));
  expect(await to`select sum(length(a))::int as length from big`).toEqual([{ length: 8 * (MiB - 1) }]);
}

type Container = { host: string; port: number; ready: Promise<void> };
const urlOf = (container: Container) => `postgres://bun_sql_test@${container.host}:${container.port}/bun_sql_test`;
const connectTo = (container: Container) =>
  async function connect(options: SQL.Options = {}) {
    await container.ready;
    return new SQL(urlOf(container), { max: 1, ...options });
  };

describeWithContainer("postgres", { image: "postgres_plain", concurrent: true }, container => {
  const connect = connectTo(container);
  /** One session with the temporary table `copied (a int, b text)`. */
  const session = async (options?: SQL.Options) => {
    const sql = await connect(options);
    await sql`create temporary table copied (a int, b text)`;
    return sql;
  };

  describe.each<[string, SQL.Options, (sql: SQL) => [SQL.Query<any>, SQL.Query<any>]]>([
    ["a tagged template", {}, sql => [sql`copy copied from stdin`, sql`copy copied to stdout`]],
    ["prepare: false", { prepare: false }, sql => [sql`copy copied from stdin`, sql`copy copied to stdout`]],
    [".simple()", {}, sql => [sql`copy copied from stdin`.simple(), sql`copy copied to stdout`.simple()]],
    ["sql.unsafe()", {}, sql => [sql.unsafe("copy copied from stdin"), sql.unsafe("copy copied to stdout")]],
  ])("%s", (_, options, queries) => {
    test("a row goes in and comes out, twice", async () => {
      await using sql = await session(options);
      for (let run = 1; run <= 2; run++) {
        const [from, to] = queries(sql);
        const writer = from.writable().getWriter();
        await writer.write(`${run}\trow\n`);
        await writer.close();
        expect(summary(await from)).toEqual(copied(1));

        expect(await to.readable().text()).toBe("1\trow\n2\trow\n".slice(0, run * 6));
        expect(summary(await to)).toEqual(copied(run));
      }
    });
  });

  test.each(["text", "csv", "binary"])("format %s brings every value back", async format => {
    await using sql = await connect();
    await sql`create temporary table source (a int, b text, c bytea, d timestamptz)`;
    await sql`create temporary table target (like source)`;
    const rows = [
      { a: 1, b: "plain", c: Buffer.from([0, 255, 10, 13]), d: new Date("2024-01-02T03:04:05.678Z") },
      { a: 2, b: 'tab\t newline\n return\r quote" comma, backslash\\ \\N \\. é 😀', c: Buffer.alloc(0), d: null },
      { a: 3, b: "", c: null, d: null },
      { a: 4, b: null, c: null, d: null },
    ];
    await sql`insert into source ${sql(rows)}`;

    const bytes = await sql.unsafe(`copy source to stdout (format ${format})`).readable().bytes();
    if (format === "binary") {
      expect(Buffer.from(bytes.subarray(0, 11)).toString("latin1")).toBe("PGCOPY\n\xff\r\n\0");
    }
    // Where a chunk ends means nothing to the server.
    const writer = sql.unsafe(`copy target from stdin (format ${format})`).writable().getWriter();
    for (let i = 0; i < bytes.length; i += 7) writer.write(bytes.subarray(i, i + 7));
    await writer.close();

    expect([...(await sql`select * from target order by a`)]).toEqual(rows);
  });

  test("takes strings, views of every kind and buffers", async () => {
    await using sql = await session();
    const bytes = (text: string) => Uint8Array.from(Buffer.from(text));
    const writer = sql`copy copied from stdin`.writable().getWriter();
    for (const chunk of [
      "1\té 😀\n",
      bytes("2\ttwo\n"),
      Buffer.from("..3\tthree\n..").subarray(2, -2),
      bytes("4\tfour\n").buffer,
      new DataView(bytes(".5\tfive\n").buffer, 1),
      new Uint16Array(bytes("6\tsixes\n").buffer),
      "",
      new Uint8Array(0),
    ]) {
      await writer.write(chunk);
    }
    await writer.close();
    expect(await rowsOf(sql)).toEqual([
      [1, "é 😀"],
      [2, "two"],
      [3, "three"],
      [4, "four"],
      [5, "five"],
      [6, "sixes"],
    ]);
  });

  test.each([[1], [{}], [undefined]])("a chunk that is %p fails the write and the COPY", async chunk => {
    await using sql = await session();
    const pid = await pidOf(sql);
    const query = sql`copy copied from stdin`;
    const writer = query.writable().getWriter();
    await writer.write("1\tone\n");

    const err = await outcome(writer.write(chunk as any));
    expect(err).toBeInstanceOf(TypeError);
    expect(err.code).toBe("ERR_INVALID_ARG_TYPE");
    expect(await outcome(writer.closed)).toBe(err);
    expect(failure(await outcome(query))).toMatchObject({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "57014" });
    expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
  });

  test("from a file and to a file", async () => {
    const csv = '1,one\n2,"two, too"\n';
    using dir = tempDir("postgres-copy", { "in.csv": csv });
    await using sql = await session();
    await Bun.file(path.join(String(dir), "in.csv"))
      .stream()
      .pipeTo(sql`copy copied from stdin (format csv)`.writable());
    await Bun.write(
      path.join(String(dir), "out.csv"),
      new Response(sql`copy copied to stdout (format csv)`.readable()),
    );
    expect(await Bun.file(path.join(String(dir), "out.csv")).text()).toBe(csv);
  });

  test("stream.pipeline() takes both", async () => {
    await using from = await session();
    await using to = await session();
    await from`insert into copied values (1, 'one'), (2, 'two')`;
    // @types/node does not know that it takes a WritableStream.
    await pipeline(from`copy copied to stdout`.readable(), to`copy copied from stdin`.writable() as any);
    expect(await rowsOf(to)).toEqual([
      [1, "one"],
      [2, "two"],
    ]);
  });

  describe("a COPY FROM STDIN that fails", () => {
    const badInteger = {
      code: "ERR_POSTGRES_SERVER_ERROR",
      errno: "22P02",
      message: 'invalid input syntax for type integer: "x"',
    };

    test("bad data rejects pipeTo() and the query with the server's error", async () => {
      await using sql = await session();
      const pid = await pidOf(sql);
      const query = sql`copy copied from stdin`;
      const err = await outcome(new Response("1\tone\nx\ttwo\n3\tthree\n").body!.pipeTo(query.writable()));
      expect(err).toBeInstanceOf(SQL.PostgresError);
      expect(failure(err)).toEqual(badInteger);
      expect(await outcome(query)).toBe(err);
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    // bun:test reports an unhandled rejection as a failure.
    test("the query needs no handler of its own", async () => {
      await using sql = await session();
      const err = await outcome(new Response("x\n").body!.pipeTo(sql`copy copied from stdin`.writable()));
      expect(failure(err)).toEqual(badInteger);
      expect(await rowsOf(sql)).toEqual([]);
    });

    test.each([
      ["an Error", new Error("enough"), "Error: enough"],
      ["a string", "enough", "enough"],
      ["nothing", undefined, "aborted"],
      [
        "what cannot be made a string",
        {
          toString() {
            throw new Error("no");
          },
        },
        "aborted",
      ],
      // The server ends the session for a CopyFail of more than 10,000 bytes.
      ["20,000 bytes", Buffer.alloc(20_000, "é").toString(), Buffer.alloc(9_994, "é").toString()],
    ])("abort() with %s", async (_, reason, message) => {
      await using sql = await session();
      const pid = await pidOf(sql);
      const query = sql`copy copied from stdin`;
      const writer = query.writable().getWriter();
      await writer.write("1\tone\n");
      await writer.abort(reason);
      // abort() has waited for the server's answer.
      expect(Bun.peek.status(query)).toBe("rejected");
      expect(failure(await outcome(query))).toEqual({
        code: "ERR_POSTGRES_SERVER_ERROR",
        errno: "57014",
        message: "COPY from stdin failed: " + message,
      });
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    test("abort() before the server has asked for the data", async () => {
      await using sql = await session();
      const query = sql`copy copied from stdin`;
      await query.writable().abort("too early");
      expect(failure(await outcome(query))).toMatchObject({ errno: "57014" });
      expect(await rowsOf(sql)).toEqual([]);
    });

    // A backend that waits for CopyData does not look at a CancelRequest.
    test("query.cancel()", async () => {
      await using sql = await session();
      const pid = await pidOf(sql);
      const query = sql`copy copied from stdin`;
      const writer = query.writable().getWriter();
      await writer.write("1\tone\n");
      query.cancel();
      const err = await outcome(writer.closed);
      expect(failure(err)).toMatchObject({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "57014" });
      expect(await outcome(query)).toBe(err);
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    test("query.cancel() before the server has asked for the data", async () => {
      await using sql = await session();
      const pid = await pidOf(sql);
      const query = sql`copy copied from stdin`;
      const writer = query.writable().getWriter();
      query.cancel();
      const err = await outcome(writer.closed);
      expect(failure(err)).toMatchObject({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "57014" });
      expect(await outcome(query)).toBe(err);
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    test("a source that breaks", async () => {
      await using sql = await session();
      const broke = new Error("the source broke");
      let pulls = 0;
      const source = new ReadableStream<string>(
        {
          pull(controller) {
            if (pulls++ === 0) controller.enqueue("1\tone\n");
            else controller.error(broke);
          },
        },
        { highWaterMark: 0 },
      );
      const query = sql`copy copied from stdin`;
      expect(await outcome(source.pipeTo(query.writable()))).toBe(broke);
      expect(failure(await outcome(query))).toMatchObject({
        errno: "57014",
        message: "COPY from stdin failed: Error: the source broke",
      });
      expect(await rowsOf(sql)).toEqual([]);
    });

    // The first COPY example of docs/runtime/sql.mdx, with a file that does not exist.
    test("a source file that does not open", async () => {
      using dir = tempDir("postgres-copy", {});
      await using sql = await session();
      const pid = await pidOf(sql);
      const query = sql`copy copied from stdin (format csv)`;
      const writable = query.writable();
      const opened = await outcome(
        Bun.file(path.join(String(dir), "in.csv"))
          .stream()
          .pipeTo(writable),
      );
      // The pipe aborts the COPY with the open error. A COPY that nothing aborts waits for data and keeps the connection.
      const aborted = await writable.getWriter().ready.then(
        () => "still writable",
        e => e,
      );
      if (aborted === "still writable") query.cancel();
      expect(failure(opened)).toMatchObject({ code: "ENOENT" });
      expect(aborted).toBe(opened);
      expect(failure(await outcome(query))).toMatchObject({
        errno: "57014",
        message: expect.stringContaining("ENOENT: no such file or directory"),
      });
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    // The server sends CopyInResponse, then the error, without reading a byte.
    test("a trigger that raises before the first row", async () => {
      await using sql = await session();
      await sql`
        create function pg_temp.refuse() returns trigger language plpgsql as 'begin raise exception ''refused''; end';
        create trigger refuse before insert on copied for each statement execute function pg_temp.refuse();
      `.simple();
      const query = sql`copy copied from stdin`;
      const err = await outcome(new Response("1\tone\n").body!.pipeTo(query.writable()));
      expect(failure(err)).toMatchObject({ errno: "P0001", message: "refused" });
      expect(await outcome(query)).toBe(err);
      expect(await rowsOf(sql)).toEqual([]);
    });
  });

  test("cancel() in the middle leaves the session usable", async () => {
    await using sql = await connect();
    const pid = await pidOf(sql);
    const query = sql.unsafe(copyOutOfMiB(moreThanTheSocketsHold));
    const reader = query.readable().getReader();
    expect((await reader.read()).done).toBe(false);
    await reader.cancel();
    expect((await reader.read()).done).toBe(true);
    // With the rows it did not read, or with the server's word that it stopped.
    await outcome(query);
    expect(await pidOf(sql)).toBe(pid);
  });

  describe("with the rest of the client", () => {
    test("begin(): the transaction sees the rows, its rollback takes them", async () => {
      await using sql = await session();
      const rollback = new Error("rollback");
      const transaction = sql.begin(async tx => {
        const writer = tx`copy copied from stdin`.writable().getWriter();
        await writer.write("1\tone\n");
        await writer.close();
        expect(await tx`copy copied to stdout`.readable().text()).toBe("1\tone\n");
        throw rollback;
      });
      expect(await outcome(transaction)).toBe(rollback);
      expect(await rowsOf(sql)).toEqual([]);
    });

    test("begin(): a COPY that fails rolls the transaction back", async () => {
      await using sql = await session();
      const transaction = sql.begin(async tx => {
        await tx`insert into copied values (1, 'one')`;
        await new Response("x\n").body!.pipeTo(tx`copy copied from stdin`.writable());
      });
      expect(failure(await outcome(transaction))).toMatchObject({ errno: "22P02" });
      expect(await rowsOf(sql)).toEqual([]);
    });

    test("reserve()", async () => {
      await using sql = await connect({ max: 2 });
      using reserved = await sql.reserve();
      await reserved`create temporary table copied (a int, b text)`;
      await new Response("1\tone\n").body!.pipeTo(reserved`copy copied from stdin`.writable());
      expect(await reserved`copy copied to stdout`.readable().text()).toBe("1\tone\n");
    });

    test("a query queued on the connection runs after the COPY", async () => {
      await using sql = await session();
      await sql`select count(*)::int as rows from copied where a > ${0}`;
      const writer = sql`copy copied from stdin`.writable().getWriter();
      const behind = [
        sql`select count(*)::int as rows from copied where a > ${0}`,
        sql`select count(*)::int as rows from copied`.simple(),
      ].map(query => query.execute());
      await writer.write("1\tone\n");
      await writer.write("2\ttwo\n");
      await writer.close();
      expect(await Promise.all(behind)).toEqual([[{ rows: 2 }], [{ rows: 2 }]]);
    });

    test("between the statements of one query", async () => {
      await using sql = await session();
      const query = sql`insert into copied values (1, 'one'); copy copied to stdout; copy copied to stdout (format csv); select 7 as x`;
      expect(await query.readable().text()).toBe("1\tone\n1,one\n");
      expect((await query).map(summary)).toEqual([
        { command: "INSERT", count: 1, rows: [] },
        copied(1),
        copied(1),
        { command: "SELECT", count: 1, rows: [{ x: 7 }] },
      ]);
    });

    test("an error after the COPY of one query reaches the stream", async () => {
      await using sql = await session();
      const query = sql`copy (select 1) to stdout; select 1 / 0`;
      expect(failure(await outcome(query.readable().text()))).toMatchObject({ errno: "22012" });
    });

    test("the stream feeds the first COPY FROM STDIN of one query only", async () => {
      await using sql = await session();
      const query = sql`copy copied from stdin; copy copied from stdin`;
      const err = await outcome(new Response("1\tone\n").body!.pipeTo(query.writable()));
      expect(failure(err)).toEqual(withoutStream);
      expect(await rowsOf(sql)).toEqual([]);
    });

    test("sql.file()", async () => {
      using dir = tempDir("postgres-copy", { "export.sql": "copy (select 1, 'one') to stdout" });
      await using sql = await connect();
      expect(
        await sql
          .file(path.join(String(dir), "export.sql"))
          .readable()
          .text(),
      ).toBe("1\tone\n");
    });

    test("close() waits for the COPY", async () => {
      const sql = await session();
      const query = sql`copy copied from stdin`;
      const writer = query.writable().getWriter();
      await writer.write("1\tone\n");
      const closing = sql.close();
      await writer.write("2\ttwo\n");
      await writer.close();
      expect(summary(await query)).toEqual(copied(2));
      await closing;
    });

    test.each(["writable", "readable"] as const)("close({ timeout: 0 }) ends a %s stream", async direction => {
      const sql = await session();
      const closed = { code: "ERR_POSTGRES_CONNECTION_CLOSED" };
      if (direction === "writable") {
        const query = sql`copy copied from stdin`;
        const writer = query.writable().getWriter();
        await writer.write("1\tone\n");
        await sql.close({ timeout: 0 });
        expect(await outcome(writer.closed)).toMatchObject(closed);
        expect(await outcome(query)).toMatchObject(closed);
      } else {
        const query = sql.unsafe(copyOutOfMiB(moreThanTheSocketsHold));
        const reader = query.readable().getReader();
        await reader.read();
        await sql.close({ timeout: 0 });
        expect(await outcome(reader.closed)).toMatchObject(closed);
        expect(await outcome(query)).toMatchObject(closed);
      }
    });

    test("a session that the server ends in the middle of a COPY FROM STDIN", async () => {
      await using sql = await session();
      await using other = await connect();
      const pid = await pidOf(sql);
      const query = sql`copy copied from stdin`;
      const writer = query.writable().getWriter();
      await writer.write("1\tone\n");
      await other`select pg_terminate_backend(${pid})`;
      const err = await outcome(writer.closed);
      expect(failure(err)).toMatchObject({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "57P01" });
      expect(await outcome(query)).toBe(err);
      expect(await sql`select 1 as x`).toEqual([{ x: 1 }]);
    });
  });

  describe("a stream that is open when its scope ends", () => {
    const copyInFailed = (scope: string) => ({
      code: "ERR_POSTGRES_SERVER_ERROR",
      errno: "57014",
      message: `COPY from stdin failed: the ${scope} ended before the COPY stream did`,
    });
    const copyOutFailed = (scope: string) => ({
      code: "ERR_POSTGRES_QUERY_CANCELLED",
      errno: undefined,
      message: `COPY to stdout failed: the ${scope} ended before the COPY stream did`,
    });
    const write = async (sql: SQL) => {
      const writer = sql`copy copied from stdin`.writable().getWriter();
      await writer.write("1\tone\n");
      return writer;
    };

    test.each<[string, (tx: SQL) => unknown, (scope: string) => object]>([
      ["a writable() that was written to", write, copyInFailed],
      ["a writable() that the server has not answered", tx => void tx`copy copied from stdin`.writable(), copyInFailed],
      [
        "a pipeTo() that nobody awaits",
        tx => void new Response("1\tone\n").body!.pipeTo(tx`copy copied from stdin`.writable()).catch(() => {}),
        copyInFailed,
      ],
      [
        "a readable() that was read from",
        tx => tx.unsafe(copyOutOfMiB(moreThanTheSocketsHold)).readable().getReader().read(),
        copyOutFailed,
      ],
      ["a readable() that the server has not answered", tx => void tx`copy copied to stdout`.readable(), copyOutFailed],
    ])("begin() that leaves %s rejects with the error of the COPY and rolls back", async (_, leaveOpen, expected) => {
      await using sql = await session();
      const pid = await pidOf(sql);
      const transaction = sql.begin(async tx => {
        await tx`insert into copied values (0, 'zero')`;
        await leaveOpen(tx);
      });
      expect(failure(await outcome(transaction))).toEqual(expected("transaction"));
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    test("the stream fails with what begin() rejects with", async () => {
      await using sql = await session();
      let writer!: WritableStreamDefaultWriter;
      const err = await outcome(sql.begin(async tx => void (writer = await write(tx))));
      expect(failure(err)).toEqual(copyInFailed("transaction"));
      expect(await outcome(writer.closed)).toBe(err);
    });

    test("begin() whose callback throws rejects with what it threw", async () => {
      await using sql = await session();
      const thrown = new Error("thrown");
      const transaction = sql.begin(async tx => {
        await write(tx);
        throw thrown;
      });
      expect(await outcome(transaction)).toBe(thrown);
      expect(await rowsOf(sql)).toEqual([]);
    });

    test("a close() that nobody awaits, after a write() that was awaited, is left alone", async () => {
      await using sql = await session();
      await sql.begin(async tx => void (await write(tx)).close());
      expect(await rowsOf(sql)).toEqual([[1, "one"]]);
    });

    test("savepoint(): the transaction goes on", async () => {
      await using sql = await session();
      const err = await sql.begin(async tx => {
        const err = await outcome(tx.savepoint(write));
        await tx`insert into copied values (2, 'two')`;
        return err;
      });
      expect(failure(err)).toEqual(copyInFailed("savepoint"));
      expect(await rowsOf(sql)).toEqual([[2, "two"]]);
    });

    test("release(): the connection goes back to the pool", async () => {
      await using sql = await session();
      const reserved = await sql.reserve();
      const writer = await write(reserved);
      reserved.release();
      expect(failure(await outcome(writer.closed))).toEqual(copyInFailed("reservation"));
      expect(await rowsOf(sql)).toEqual([]);
    });
  });

  // The server would take what is written behind it for its data.
  test.each([
    "copy copied from stdin",
    " /* a /* nested */ comment */ -- and a line\r\tCoPy copied from stdin",
    " ;; copy copied from stdin",
  ])("nothing is written behind %j that nobody feeds", async text => {
    await using sql = await session();
    const pid = await pidOf(sql);
    const count = () => sql`select count(*)::int as rows from copied where a > ${0}`;
    await count();
    // On the second run a statement is prepared, and what is prepared is pipelined.
    for (let run = 0; run < 2; run++) {
      // With values a text is a prepared statement, but not this one.
      for (const copy of [() => sql`${sql.unsafe(text)}`, () => sql.unsafe(text, [1])]) {
        const all = [copy(), count(), count()].map(query => query.then(rows => [...rows], failure));
        expect(await Promise.all(all)).toEqual([withoutStream, [{ rows: 0 }], [{ rows: 0 }]]);
      }
    }
    expect(await pidOf(sql)).toBe(pid);
  });

  describe("a stream that does not fit the statement", () => {
    test.each([
      ["readable", "copy copied from stdin", withoutStream],
      ["writable", "copy copied to stdout", withoutStream],
      ["readable", "select 1", { ...withoutStream, message: "readable() needs a COPY ... TO STDOUT statement" }],
      ["writable", "select 1", { ...withoutStream, message: "writable() needs a COPY ... FROM STDIN statement" }],
      ["readable", "copy nowhere to stdout", { code: "ERR_POSTGRES_SERVER_ERROR", errno: "42P01" }],
      ["writable", "copy nowhere from stdin", { code: "ERR_POSTGRES_SERVER_ERROR", errno: "42P01" }],
    ] as const)("%s() of `%s`", async (direction, text, expected) => {
      await using sql = await session();
      const pid = await pidOf(sql);
      const query = sql.unsafe(text);
      const err = await outcome(
        direction === "readable" ? query.readable().text() : query.writable().getWriter().write("1\tone\n"),
      );
      expect(err).toBeInstanceOf(SQL.PostgresError);
      expect(failure(err)).toMatchObject(expected);
      expect([await pidOf(sql), await rowsOf(sql)]).toEqual([pid, []]);
    });

    test("a parameter", async () => {
      await using sql = await connect();
      const err = await outcome(sql`copy (select ${1}::int) to stdout`.readable().text());
      expect(err.message).toBe("simple query cannot have parameters");
      expect(await sql`select 1 as x`).toEqual([{ x: 1 }]);
    });

    test("a query that has started", async () => {
      await using sql = await connect();
      const started = { code: "ERR_INVALID_STATE" };
      const awaited = sql`select 1 as x`;
      await awaited;
      expect(() => awaited.readable()).toThrow(expect.objectContaining(started));
      expect(() => awaited.writable()).toThrow(expect.objectContaining(started));

      const streamed = sql`copy (select 1) to stdout`;
      const stream = streamed.readable();
      expect(() => streamed.readable()).toThrow(expect.objectContaining(started));
      expect(await stream.text()).toBe("1\n");
    });

    test("a cancelled query", async () => {
      await using sql = await connect();
      const err = await outcome(sql`copy (select 1) to stdout`.cancel().readable().text());
      expect(err.code).toBe("ERR_POSTGRES_QUERY_CANCELLED");
    });

    test("a call that is not tagged", async () => {
      await using sql = await connect();
      expect(() => sql("copied").readable()).toThrow(expect.objectContaining({ code: "ERR_POSTGRES_NOT_TAGGED_CALL" }));
    });
  });
});

// One at a time: each keeps the thread busy, and a slow build has five seconds for a test.
describeWithContainer("postgres, megabytes", { image: "postgres_plain" }, container => {
  const connect = connectTo(container);

  test("20,000 rows from one server session to another", async () => {
    await using from = await connect();
    await using to = await connect();
    await to`create temporary table copied (a int, b text)`;
    const source = from`copy (select i, 'row ' || i from generate_series(1, 20000) i) to stdout`;
    const target = to`copy copied from stdin`;
    await source.readable().pipeTo(target.writable());
    expect([summary(await source), summary(await target)]).toEqual([copied(20000), copied(20000)]);
    expect(await to`select count(*)::int as rows, sum(a)::float8 as sum, max(b) as last from copied`).toEqual([
      { rows: 20000, sum: 200010000, last: "row 9999" },
    ]);
  });

  test("8 MiB from one server session to another", async () => {
    await using from = await connect();
    await using to = await connect();
    await eightMiB(from, to);
  });

  test("a consumer that stops reading stops the server", async () => {
    await using sql = await connect();
    await using monitor = await connect();
    const { stream, received } = await aConsumerThatStopped(sql, monitor);
    expect(received + (await byteLength(stream))).toBe(moreThanTheSocketsHold * MiB);
  });

  // The trigger holds the server at the first row for as long as another session has the lock.
  test.each([
    ["goes on when the server does", "return new"],
    ["rejects with the error of the server", "raise exception ''refused''"],
  ])("a write() that waits for a server that stopped reading %s", async (_, afterwards) => {
    await using sql = await connect();
    await using other = await connect();
    const pid = await pidOf(sql);
    const key = Math.floor(Math.random() * 2 ** 31);
    await sql.unsafe(`
      create temporary table slow (a text);
      create function pg_temp.wait() returns trigger language plpgsql as
        'begin perform pg_advisory_xact_lock(${key}); ${afterwards}; end';
      create trigger wait before insert on slow for each row execute function pg_temp.wait();
    `);
    await other`select pg_advisory_lock(${key})`;

    const query = sql`copy slow from stdin`;
    const writer = query.writable().getWriter();
    let accepted = 0;
    const writing = outcome(
      (async () => {
        for (; accepted < moreThanTheSocketsHold; accepted++) await writer.write(rowOfOneMiB);
        await writer.close();
      })(),
    );
    // The backend has the whole first row, so its write() was accepted. From here to the unlock it reads nothing:
    // what is accepted fills the sockets. Writes that did not wait for room would all be accepted by now.
    while ((await other`select wait_event from pg_stat_activity where pid = ${pid}`)[0].wait_event !== "advisory");
    expect(accepted).toBeGreaterThan(0);
    expect(accepted).toBeLessThan(moreThanTheSocketsHold);

    await other`select pg_advisory_unlock(${key})`;
    if (afterwards === "return new") {
      expect(await writing).toBe("fulfilled");
      expect(summary(await query)).toEqual(copied(moreThanTheSocketsHold));
    } else {
      const err = await writing;
      expect(failure(err)).toEqual({ code: "ERR_POSTGRES_SERVER_ERROR", errno: "P0001", message: "refused" });
      expect(await outcome(writer.closed)).toBe(err);
      expect(await outcome(query)).toBe(err);
      expect(await sql`select count(*)::int as rows from slow`).toEqual([{ rows: 0 }]);
    }
  });

  // A backend that waits for room in the socket does not look at a CancelRequest.
  test("query.cancel() ends a COPY TO STDOUT whose consumer has stopped", async () => {
    await using sql = await connect();
    await using monitor = await connect();
    const pid = await pidOf(sql);
    const { query, stream } = await aConsumerThatStopped(sql, monitor);
    query.cancel();
    const err = await outcome(stream.getReader().closed);
    expect(failure(err)).toEqual({
      code: "ERR_POSTGRES_QUERY_CANCELLED",
      errno: undefined,
      message: "COPY to stdout failed: Query cancelled",
    });
    expect(await outcome(query)).toBe(err);
    expect(await pidOf(sql)).toBe(pid);
  });

  test("a session that the server ends in the middle of a COPY TO STDOUT", async () => {
    await using sql = await connect();
    await using other = await connect();
    const pid = await pidOf(sql);
    const query = sql.unsafe(copyOutOfMiB(moreThanTheSocketsHold));
    const reader = query.readable().getReader();
    await reader.read();
    await other`select pg_terminate_backend(${pid})`;
    let err: any;
    try {
      while (!(await reader.read()).done);
    } catch (e) {
      err = e;
    }
    // A backend that is blocked on the socket hangs up without a word.
    expect(err).toBeInstanceOf(SQL.PostgresError);
    expect(["ERR_POSTGRES_CONNECTION_CLOSED", "ERR_POSTGRES_SERVER_ERROR"]).toContain(err.code);
    expect(await outcome(query)).toBe(err);
    expect(await sql`select 1 as x`).toEqual([{ x: 1 }]);
  });

  const run = async (script: string, rows: number) => {
    await container.ready;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: {
        ...withoutAsanQuarantine(bunEnv),
        COPY_URL: urlOf(container),
        COPY_TEXT: copyOutOfMiB(rows),
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { stdout, exitCode };
  };

  // Rows of 1 MiB: every read of the socket ends inside a message.
  test.concurrent("a long COPY TO STDOUT is not kept in memory", async () => {
    const { stdout, exitCode } = await run(
      `
        const sql = new Bun.SQL(process.env.COPY_URL, { max: 1 });
        await sql\`select 1\`;
        const before = process.memoryUsage.rss();
        let bytes = 0;
        for await (const chunk of sql.unsafe(process.env.COPY_TEXT).readable()) bytes += chunk.byteLength;
        // The chunks that no collection has freed yet are not what is measured.
        Bun.gc(true);
        console.log(JSON.stringify({ bytes, grew: process.memoryUsage.rss() - before }));
        await sql.close();
      `,
      64,
    );
    const { bytes, grew } = JSON.parse(stdout);
    expect(bytes).toBe(64 * MiB);
    expect(grew).toBeLessThan(48 * MiB);
    expect(exitCode).toBe(0);
  });

  test.concurrent("a script that stops reading and ends is not kept alive", async () => {
    const script = `
      const sql = new Bun.SQL(process.env.COPY_URL, { max: 1 });
      const reader = sql.unsafe(process.env.COPY_TEXT).readable().getReader();
      console.log((await reader.read()).done);
    `;
    expect(await run(script, moreThanTheSocketsHold)).toEqual({ stdout: "false\n", exitCode: 0 });
  });
});

describeWithContainer("postgres over TLS", { image: "postgres_tls" }, container => {
  const connect = async () => {
    await container.ready;
    return new SQL(`postgres://postgres@${container.host}:${container.port}/bun_sql_test`, {
      max: 1,
      tls: { ca: Bun.file(path.join(import.meta.dir, "docker-tls", "server.crt")), serverName: "localhost" },
    });
  };

  test("8 MiB from one server session to another", async () => {
    await using from = await connect();
    await using to = await connect();
    await eightMiB(from, to);
  });

  test("a consumer that stops reading stops the server", async () => {
    await using sql = await connect();
    await using monitor = await connect();
    const { stream, received } = await aConsumerThatStopped(sql, monitor);
    expect(received + (await byteLength(stream))).toBe(moreThanTheSocketsHold * MiB);
  });
});

describe("the other adapters", () => {
  test.each(["sqlite://:memory:", "mysql://user@127.0.0.1:1/db"])("%s", async url => {
    await using sql = new SQL(url);
    const message = "readable() and writable() are not supported by this adapter (PostgreSQL only)";
    expect(() => sql`select 1`.readable()).toThrow(message);
    expect(() => sql`select 1`.writable()).toThrow(message);
  });
});

describe.concurrent("frames that a server cannot be made to send", () => {
  const text = (chunk: Uint8Array | undefined) => Buffer.from(chunk!).toString();

  // One read that decrypts to more than 512 KiB is delivered in two pieces, even if the first one pauses the socket.
  test.serial("over TLS, a COPY that ends in the read that paused the socket leaves it reading", async () => {
    const copy = Buffer.concat([
      pgCopyOutResponse([0]),
      ...Array(512).fill(pgCopyData(Buffer.alloc(1024, "x"))),
      pgCopyDone(),
      pgCommandComplete("COPY 1"),
      pgReadyForQuery(),
    ]);
    let asked: PromiseWithResolvers<void>;
    const backend = await pgMockServer((type, body) => {
      if (type !== "Q") return;
      if (body.includes("select")) return [pgCommandComplete("SELECT 0"), pgReadyForQuery()];
      asked.resolve();
    });
    let raw!: Socket, secure!: TLSSocket, held: Buffer[] | undefined;
    const { port, server } = await listeningServer(socket => {
      raw = socket.setNoDelay().on("error", () => {});
      raw.once("data", () => {
        raw.write(pgSSLResponse("S"));
        const wire = new Duplex({
          read() {},
          write: (chunk, _, done) => (held ? held.push(chunk) : raw.write(chunk), done()),
        });
        secure = new TLSSocket(wire, { isServer: true, ...tls }).on("error", () => {});
        const plain = net.connect(backend.port, "127.0.0.1").on("error", () => {});
        secure.pipe(plain).pipe(secure);
        raw.on("data", chunk => wire.push(chunk)).on("close", () => (plain.destroy(), secure.destroy()));
      });
    });
    // The client shares this event loop, which polls its socket between two immediates.
    const deliver = (bytes: Buffer) => {
      raw.write(bytes);
      return new Promise(resolve => setImmediate(() => setImmediate(resolve)));
    };
    try {
      const sql = new SQL(`postgres://u@127.0.0.1:${port}/db`, { max: 1, tls: { ca: tls.cert } });
      await using _ = { [Symbol.asyncDispose]: () => sql.close({ timeout: 0 }) };
      // It takes a few rounds until the kernel's buffers have grown enough for such a read.
      for (let i = 0; i < 6; i++) {
        asked = Promise.withResolvers();
        const stream = sql`copy t to stdout`.readable();
        await asked.promise;
        held = [];
        await new Promise(resolve => secure.write(copy, resolve));
        const records = Buffer.concat(held);
        held = undefined;
        // Less than the first record: nothing can be decrypted before the rest is there.
        await deliver(records.subarray(0, 16_000));
        await deliver(records.subarray(16_000));
        expect(await byteLength(stream)).toBe(MiB / 2);
        expect((await sql.unsafe("select")).command).toBe("SELECT");
      }
    } finally {
      server.close();
      backend.server.close();
    }
  });

  test("a CopyData that arrives in two reads", async () => {
    const second = pgCopyData(Buffer.from("22\n"));
    const { port, server, release } = await pgMockServer(type =>
      type !== "Q"
        ? undefined
        : [
            pgCopyOutResponse([0]),
            pgCopyData(Buffer.from("1\n")),
            second.subarray(0, 6),
            pgHold,
            second.subarray(6),
            pgCopyData(Buffer.from("333\n")),
            pgCopyDone(),
            pgCommandComplete("COPY 3"),
            pgReadyForQuery(),
          ],
    );
    try {
      await using sql = new SQL(`postgres://u@127.0.0.1:${port}/db`, { max: 1 });
      const query = sql`copy t to stdout`;
      const reader = query.readable().getReader();
      // One chunk for each read of the socket, whatever the number of rows.
      expect(text((await reader.read()).value)).toBe("1\n");
      release();
      expect(text((await reader.read()).value)).toBe("22\n333\n");
      expect(await reader.read()).toEqual({ done: true, value: undefined });
      expect(summary(await query)).toEqual(copied(3));
    } finally {
      server.close();
    }
  });

  test("a query on the pool waits for another connection, not for the open stream", async () => {
    const busy = Promise.withResolvers<() => void>();
    const answer = [pgCommandComplete("SELECT 0"), pgReadyForQuery()];
    const { port, server } = await pgMockServer((type, body, socket) => {
      if (type === "c") return [pgCommandComplete("COPY 1"), pgReadyForQuery()];
      if (type !== "Q") return;
      if (body.includes("copy")) return pgCopyInResponse([0]);
      if (!body.includes("busy")) return answer;
      busy.resolve(() => void socket.write(Buffer.concat(answer)));
    });
    try {
      let open = 0;
      const full = Promise.withResolvers<void>();
      const sql = new SQL(`postgres://u@127.0.0.1:${port}/db`, {
        max: 2,
        onconnect: () => void (++open === 2 && full.resolve()),
      });
      await using _ = { [Symbol.asyncDispose]: () => sql.close({ timeout: 0 }) };
      await sql.connect();
      await full.promise;
      const writer = sql`copy t from stdin`.writable().getWriter();
      const first = sql.unsafe("select 'busy'").execute();
      const finish = await busy.promise;
      // One of the two would have gone behind the stream.
      const later = [sql.unsafe("select 1").execute(), sql.unsafe("select 2").execute()];
      finish();
      await Promise.all([first, ...later]);
      await writer.write("1\n");
      await writer.close();
    } finally {
      server.close();
    }
  });

  test("an ErrorResponse between two CopyData: nothing of the failed COPY reaches the next one", async () => {
    let queries = 0;
    const { port, server } = await pgMockServer(type =>
      type !== "Q"
        ? undefined
        : queries++ === 0
          ? [
              pgCopyOutResponse([0]),
              pgCopyData(Buffer.from("lost\n")),
              pgErrorResponse({ S: "ERROR", C: "22012", M: "division by zero" }),
              pgCopyData(Buffer.from("stray\n")),
              pgReadyForQuery(),
            ]
          : [
              pgCopyOutResponse([0]),
              pgCopyData(Buffer.from("kept\n")),
              pgCopyDone(),
              pgCommandComplete("COPY 1"),
              pgReadyForQuery(),
            ],
    );
    try {
      await using sql = new SQL(`postgres://u@127.0.0.1:${port}/db`, { max: 1 });
      const streams = [sql`copy a to stdout`.readable(), sql`copy b to stdout`.readable()];
      expect(failure(await outcome(streams[0].text()))).toMatchObject({ errno: "22012" });
      expect(await streams[1].text()).toBe("kept\n");
    } finally {
      server.close();
    }
  });

  describe("a COPY FROM STDIN that is refused while the client still holds data", () => {
    /** Reads nothing behind the first row until `drain()`. */
    async function refusingServer() {
      const paused = Promise.withResolvers<Socket>();
      const { port, server } = await pgMockServer((type, _, socket) => {
        if (type === "P") return pgParseComplete();
        if (type === "D") return [pgParameterDescription([25]), pgRowDescription([{ name: "v", typeOid: 25 }])];
        if (type === "S") return pgReadyForQuery();
        if (type === "Q") return pgCopyInResponse([0]);
        if (type === "d") paused.resolve(socket.pause().removeAllListeners("data"));
      });
      const refusal = Buffer.concat([pgErrorResponse({ S: "ERROR", C: "22P02", M: "bad row" }), pgReadyForQuery()]);
      return {
        url: `postgres://u@127.0.0.1:${port}/db`,
        refuse: async () => void (await paused.promise).write(refusal),
        drain: async () => void (await paused.promise).resume(),
        [Symbol.dispose]: () => void server.close(),
      };
    }

    /** Until a write() waits for room. Windows takes the first ones whole, whatever their size. */
    async function fillTheSocket(writer: WritableStreamDefaultWriter, bytes: number) {
      await writer.write("first\n");
      const chunk = Buffer.alloc(bytes);
      const taken = () =>
        Promise.race([writer.write(chunk).then(() => true), new Promise(r => setImmediate(r, false))]);
      for (let i = 0; i < 4 && (await taken()); i++);
    }

    test("does not keep the script alive once the data has gone out", async () => {
      using server = await refusingServer();
      const script = `
        const sql = new Bun.SQL(process.env.COPY_URL, { max: 1 });
        const query = sql\`copy t from stdin\`;
        await (${fillTheSocket})(query.writable().getWriter(), ${moreThanTheSocketsHold * MiB});
        console.log("full");
        console.log(await query.catch(e => e.errno));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, COPY_URL: server.url },
        stdout: "pipe",
        stderr: "inherit",
      });
      const stdout = proc.stdout.getReader();
      expect(text((await stdout.read()).value)).toBe("full\n");
      await server.refuse();
      expect(text((await stdout.read()).value)).toBe("22P02\n");
      await server.drain();
      expect(await proc.exited).toBe(0);
    });

    test("leaves idleTimeout counting when the query that waited for the socket throws", async () => {
      using server = await refusingServer();
      const closed = Promise.withResolvers<any>();
      await using sql = new SQL(server.url, { max: 1, idleTimeout: 1, onclose: closed.resolve });
      const thrown = new Error("refused");
      const throwing = () =>
        outcome(
          sql`select ${{
            toString() {
              throw thrown;
            },
          }} as v`.execute(),
        );
      // It leaves the statement prepared.
      expect(await throwing()).toBe(thrown);

      const query = sql`copy t from stdin`;
      await fillTheSocket(query.writable().getWriter(), moreThanTheSocketsHold * MiB);
      await server.refuse();
      expect(await outcome(query)).toMatchObject({ errno: "22P02" });
      const waited = throwing();
      await server.drain();
      expect(await waited).toBe(thrown);
      expect((await closed.promise).code).toBe("ERR_POSTGRES_IDLE_TIMEOUT");
    });
  });

  test("what writable() puts on the wire", async () => {
    const wire: string[] = [];
    const { port, server } = await pgMockServer((type, body) => {
      wire.push(type + " " + body.toString().replaceAll("\0", ""));
      if (type === "Q") return pgCopyInResponse([0]);
      if (type === "c") return [pgCommandComplete("COPY 2"), pgReadyForQuery()];
      if (type === "f") return [pgErrorResponse({ S: "ERROR", C: "57014", M: "failed" }), pgReadyForQuery()];
    });
    try {
      await using sql = new SQL(`postgres://u@127.0.0.1:${port}/db`, { max: 1 });
      const done = sql`copy t from stdin`.writable().getWriter();
      await done.write("1\n");
      await done.write(Buffer.from("2\n"));
      await done.close();
      const failed = sql`copy t from stdin`.writable().getWriter();
      await failed.abort("why");
      expect(wire).toEqual(["Q copy t from stdin", "d 1\n", "d 2\n", "c ", "Q copy t from stdin", "f why"]);
    } finally {
      server.close();
    }
  });
});
