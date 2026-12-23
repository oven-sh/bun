// Fault-injection test: requires a server that refuses / drops / sends malformed
// frames, which a healthy container will not do on demand. DO NOT COPY THIS
// PATTERN — anything a real server can produce belongs in describeWithContainer.
// All wire-protocol bytes come from test/js/sql/wire-frames.ts; do not inline
// Buffer.alloc frame construction here.
//
// During database-server startup (e.g. a postgres/mysql docker container that
// is still initializing), clients hit two socket-level failures that are not
// protocol errors: the connection is refused outright, or an intermediary
// (like the container port proxy) accepts the TCP connection and closes it
// with no data. Bun previously reported both as a generic
// ERR_POSTGRES_CONNECTION_CLOSED "Connection closed", which is misleading —
// the connection was never established. Refused connections are reported as
// ERR_*_CONNECTION_REFUSED and fail fast (nothing is listening; probes and
// healthchecks rely on the immediate error). Pre-handshake closes are
// reported as ERR_*_CONNECTION_FAILED and the pool retries them with backoff
// until connectionTimeout elapses while queries are waiting — so a server
// that becomes ready mid-startup is invisible to the application. Real
// server errors (e.g. 57P03 "the database system is starting up") and closes
// of established connections keep their existing reporting and are not
// retried. See https://github.com/oven-sh/bun/issues/16691.
//
// Uses plain TCP servers / closed ports so the tests run without Docker.

import { SQL } from "bun";
import { describe, expect, mock, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import type net from "node:net";
import path from "node:path";
import { getSystemErrorMap } from "node:util";
import {
  closedPort,
  listeningServer,
  mysqlErrPacket,
  mysqlHandshakeV10,
  mysqlOkPacket,
  mysqlReadPackets,
  pgAuthenticationOk,
  pgErrorResponse,
  pgReadyForQuery,
} from "./wire-frames";

// connectionTimeout limits all attempts together and also each one, so a short one runs out wherever a busy machine
// happens to be. The pool reads it before each retry: it starts long, and the test says when it is used up.
const long = 600;
function useUpRetryBudget(db: SQL) {
  // Milliseconds, once parsed.
  db.options.connectionTimeout = 1;
}

async function errorOfConnect(db: SQL): Promise<any> {
  try {
    await db.connect();
    throw new Error("expected connect() to reject");
  } catch (err) {
    return err;
  } finally {
    await db.close({ timeout: 0 });
  }
}

function connectError(url: string, connectionTimeout = long) {
  return errorOfConnect(new SQL({ url, max: 1, connectionTimeout }));
}

const errnoOf = (code: string) => [...getSystemErrorMap()].find(([, [name]]) => name === code)![0];

function postgresAuthOkAndReady(socket: net.Socket) {
  socket.write(Buffer.concat([pgAuthenticationOk(), pgReadyForQuery()]));
}

test("postgres: connection refused is reported distinctly and fails fast", async () => {
  const port = await closedPort();
  // Refused is not retried: with a retry budget this long, a retry would run into the test's timeout.
  const err = await connectError(`postgres://postgres@127.0.0.1:${port}/postgres`);
  expect(err.message).toBe(`Failed to connect to 127.0.0.1:${port}: ECONNREFUSED`);
  expect(err.code).toBe("ERR_POSTGRES_CONNECTION_REFUSED");
});

describe.concurrent.each([
  ["postgres", "PostgresError", "ERR_POSTGRES_CONNECTION_REFUSED"],
  ["mysql", "MySQLError", "ERR_MYSQL_CONNECTION_REFUSED"],
] as const)("%s: a refused connection names its cause", (adapter, name, code) => {
  const ErrorClass = SQL[name];
  const client = (options: SQL.Options) =>
    new SQL({ ...options, adapter, max: 1, connectionTimeout: long } as SQL.Options);

  type Cause = { code: string; errno: number; syscall: string; message: string };
  async function expectFailure(options: SQL.Options, message: string, cause: Cause) {
    const onclose = mock();
    const err = await errorOfConnect(client({ ...options, onclose }));
    expect(onclose.mock.calls[0][0]).toBe(err);
    expect(err).toBeInstanceOf(ErrorClass);
    expect(err.cause).toBeInstanceOf(Error);
    const header = cause.message.startsWith(cause.code) ? cause.message : `error: ${cause.message}`;
    // Native code makes both with no stack frames, so the print has no source of Bun's own modules.
    expect(Bun.inspect(err, { colors: false })).toBe(
      `${name}: ${message}\n code: "${code}"\n\n\n` +
        `${header}\n syscall: "${cause.syscall}",\n   errno: ${cause.errno},\n    code: "${cause.code}"\n\n`,
    );
    const fields = (it: Error) => ({ ...it, message: it.message, stack: it.stack });
    expect(fields(err)).toStrictEqual({ name, code, message, stack: `${name}: ${message}` });
    expect(fields(err.cause)).toStrictEqual({ ...cause, stack: `Error: ${cause.message}` });
  }

  test("a closed port", async () => {
    const port = await closedPort();
    const url = `${adapter}://user@127.0.0.1:${port}/database`;
    await expectFailure({ url }, `Failed to connect to 127.0.0.1:${port}: ECONNREFUSED`, {
      code: "ECONNREFUSED",
      errno: errnoOf("ECONNREFUSED"),
      syscall: "connect",
      message: "ECONNREFUSED: connection refused, connect",
    });
  });

  test.each([false, true])("a name that does not resolve, tls: %p", async tls => {
    // A label over 63 bytes is refused without asking the network.
    const hostname = Buffer.alloc(64, "a").toString() + ".com";
    await expectFailure({ hostname, port: 1, tls }, `Failed to connect to ${hostname}:1: getaddrinfo ENOTFOUND`, {
      code: "ENOTFOUND",
      errno: errnoOf("EAI_NONAME"),
      syscall: "getaddrinfo",
      message: "getaddrinfo ENOTFOUND",
    });
  });

  // Winsock has other codes for these.
  test.skipIf(isWindows).each([
    ["missing", "ENOENT", "no such file or directory"],
    ["sök", "ENOENT", "no such file or directory"],
    ["日本", "ENOENT", "no such file or directory"],
    ["file/socket", "ENOTDIR", "not a directory"],
  ])("the unix socket %s", async (name, cause, words) => {
    using dir = tempDir("sql-cause", { file: "" });
    const socket = path.join(String(dir), name);
    await expectFailure({ path: socket }, `Failed to connect to ${socket}: ${cause}`, {
      code: cause,
      errno: errnoOf(cause),
      syscall: "connect",
      message: `${cause}: ${words}, connect`,
    });
  });

  test("an error of the application with this code is passed on as it is", async () => {
    const thrown = Object.freeze(new ErrorClass("from the application", { code } as any));
    const db = client({ hostname: "127.0.0.1" });
    db.options.port = {
      valueOf() {
        throw thrown;
      },
    } as any;
    expect(await errorOfConnect(db)).toBe(thrown);
  });

  // Windows has no such limit.
  test.skipIf(isWindows)("no file descriptor is left", async () => {
    const port = await closedPort();
    const program = `
      const fs = require("fs");
      const connect = () => new Bun.SQL("${adapter}://user@127.0.0.1:${port}/db", { max: 1 }).connect();
      // A debug build reads its internal modules from files, so they are loaded first.
      console.log(await connect().catch(err => err.message));
      const held = [];
      try {
        while (true) held.push(fs.openSync("/dev/null"));
      } catch {}
      console.log(await connect().catch(err => err.message + " " + JSON.stringify(err.cause)));
      for (const fd of held) fs.closeSync(fd);`;
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", 'ulimit -n 200 && exec "$0" "$@"', bunExe(), "-e", program],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout:
        `Failed to connect to 127.0.0.1:${port}: ECONNREFUSED\n` +
        `Failed to connect to 127.0.0.1:${port}: EMFILE {"code":"EMFILE","syscall":"connect","errno":${errnoOf("EMFILE")}}\n`,
      stderr: "",
      exitCode: 0,
    });
  });
});

test("postgres: connection closed before handshake completes is a connect failure", async () => {
  // What a docker port proxy does while the database inside is still
  // initializing: accept, then close with no data.
  const { port, server } = await listeningServer(socket => {
    useUpRetryBudget(db);
    socket.destroy();
  });
  const db = new SQL({ url: `postgres://postgres@127.0.0.1:${port}/postgres`, max: 1, connectionTimeout: long });
  try {
    const err = await errorOfConnect(db);
    expect(err.message).toBe("Connection closed before the connection was established");
    expect(err.code).toBe("ERR_POSTGRES_CONNECTION_FAILED");
  } finally {
    server.close();
  }
});

test("postgres: connect failures are retried while queries wait", async () => {
  let connections = 0;
  const { port, server } = await listeningServer(socket => {
    if (++connections === 2) useUpRetryBudget(db);
    socket.destroy();
  });
  const db = new SQL({ url: `postgres://postgres@127.0.0.1:${port}/postgres`, max: 1, connectionTimeout: long });
  try {
    const err = await errorOfConnect(db);
    expect(err.code).toBe("ERR_POSTGRES_CONNECTION_FAILED");
    expect(connections).toBe(2);
  } finally {
    server.close();
  }
});

test("postgres: a server that becomes ready during the retry window is invisible to the application", async () => {
  let connections = 0;
  const { port, server } = await listeningServer(socket => {
    connections++;
    if (connections <= 2) {
      // still starting up: accept and close with no data
      socket.destroy();
      return;
    }
    socket.on("data", () => postgresAuthOkAndReady(socket));
  });
  const db = new SQL({ url: `postgres://postgres@127.0.0.1:${port}/postgres`, max: 1 });
  try {
    await db.connect();
    expect(connections).toBeGreaterThanOrEqual(3);
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});

test("postgres: server ErrorResponse during startup is still surfaced (57P03)", async () => {
  // A real postgres that is up but still starting replies to the startup
  // message with FATAL 57P03 and closes. That error must win over the
  // socket close that follows it, and being a real server answer it must
  // not be retried.
  let connections = 0;
  const { port, server } = await listeningServer(socket => {
    connections++;
    socket.on("data", () => {
      socket.end(
        pgErrorResponse({
          S: "FATAL",
          V: "FATAL",
          C: "57P03",
          M: "the database system is starting up",
        }),
      );
    });
  });
  try {
    const err = await connectError(`postgres://postgres@127.0.0.1:${port}/postgres`);
    expect(err.message).toBe("the database system is starting up");
    expect(err.code).toBe("ERR_POSTGRES_SERVER_ERROR");
    expect(err.errno).toBe("57P03");
    expect(connections).toBe(1);
  } finally {
    server.close();
  }
});

test("postgres: established connection that closes keeps the plain message", async () => {
  // Minimal handshake: AuthenticationOk + ReadyForQuery, then close on the
  // first query so the failure happens on an established connection.
  const { port, server } = await listeningServer(socket => {
    let handshakeDone = false;
    socket.on("data", () => {
      if (handshakeDone) {
        socket.destroy();
        return;
      }
      handshakeDone = true;
      postgresAuthOkAndReady(socket);
    });
  });
  const db = new SQL({ url: `postgres://postgres@127.0.0.1:${port}/postgres`, max: 1 });
  try {
    await db.connect();
    await db`SELECT 1`;
    throw new Error("expected the query to reject");
  } catch (err: any) {
    expect(err.message).toBe("Connection closed");
    expect(err.code).toBe("ERR_POSTGRES_CONNECTION_CLOSED");
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});

test("mysql: connection refused is reported distinctly and fails fast", async () => {
  const port = await closedPort();
  const err = await connectError(`mysql://root@127.0.0.1:${port}/mysql`);
  expect(err.message).toBe(`Failed to connect to 127.0.0.1:${port}: ECONNREFUSED`);
  expect(err.code).toBe("ERR_MYSQL_CONNECTION_REFUSED");
});

test("mysql: connection closed before handshake completes is a connect failure", async () => {
  const { port, server } = await listeningServer(socket => {
    useUpRetryBudget(db);
    socket.destroy();
  });
  const db = new SQL({ url: `mysql://root@127.0.0.1:${port}/mysql`, max: 1, connectionTimeout: long });
  try {
    const err = await errorOfConnect(db);
    expect(err.message).toBe("Connection closed before the connection was established");
    expect(err.code).toBe("ERR_MYSQL_CONNECTION_FAILED");
  } finally {
    server.close();
  }
});

test("mysql: connect failures are retried while queries wait", async () => {
  let connections = 0;
  const { port, server } = await listeningServer(socket => {
    if (++connections === 2) useUpRetryBudget(db);
    socket.destroy();
  });
  const db = new SQL({ url: `mysql://root@127.0.0.1:${port}/mysql`, max: 1, connectionTimeout: long });
  try {
    const err = await errorOfConnect(db);
    expect(err.code).toBe("ERR_MYSQL_CONNECTION_FAILED");
    expect(connections).toBe(2);
  } finally {
    server.close();
  }
});

test("postgres: graceful close() resolves while a connect retry is pending", async () => {
  // close() with no timeout waits for pending queries; a query stuck behind
  // a retrying connection must not deadlock it.
  const firstConnection = Promise.withResolvers<void>();
  const { port, server } = await listeningServer(socket => {
    firstConnection.resolve();
    socket.destroy();
  });
  const db = new SQL({ url: `postgres://postgres@127.0.0.1:${port}/postgres`, max: 1 });
  try {
    const query = db`SELECT 1`.catch(err => err);
    await firstConnection.promise;
    await db.close();
    const err = await query;
    expect(["ERR_POSTGRES_CONNECTION_FAILED", "ERR_POSTGRES_CONNECTION_CLOSED"]).toContain(err.code);
  } finally {
    server.close();
  }
});

test("postgres: onclose fires once per closed connection, not per retry attempt", async () => {
  let connections = 0;
  let oncloseCalls = 0;
  const { port, server } = await listeningServer(socket => {
    // Once the client has closed too, it waits for its next attempt.
    if (++connections === 2) socket.on("close", () => useUpRetryBudget(db));
    socket.on("error", () => {});
    socket.resume().end();
  });
  const db = new SQL({
    url: `postgres://postgres@127.0.0.1:${port}/postgres`,
    max: 1,
    connectionTimeout: long,
    onclose: () => {
      oncloseCalls++;
    },
  });
  try {
    const err = await db.connect().catch(e => e);
    expect(err.code).toBe("ERR_POSTGRES_CONNECTION_FAILED");
    expect(connections).toBeGreaterThanOrEqual(2);
    expect(oncloseCalls).toBe(1);
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});

test("postgres: connectionTimeout: 0 disables connect retries", async () => {
  let connections = 0;
  const { port, server } = await listeningServer(socket => {
    connections++;
    socket.destroy();
  });
  const db = new SQL({ url: `postgres://postgres@127.0.0.1:${port}/postgres`, max: 1, connectionTimeout: 0 });
  try {
    const err = await db.connect().catch(e => e);
    expect(err.code).toBe("ERR_POSTGRES_CONNECTION_FAILED");
    expect(connections).toBe(1);
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});

test("mysql: graceful close() resolves while a connect retry is pending", async () => {
  const firstConnection = Promise.withResolvers<void>();
  const { port, server } = await listeningServer(socket => {
    firstConnection.resolve();
    socket.destroy();
  });
  const db = new SQL({ url: `mysql://root@127.0.0.1:${port}/mysql`, max: 1 });
  try {
    const query = db`SELECT 1`.catch(err => err);
    await firstConnection.promise;
    await db.close();
    const err = await query;
    expect(["ERR_MYSQL_CONNECTION_FAILED", "ERR_MYSQL_CONNECTION_CLOSED"]).toContain(err.code);
  } finally {
    server.close();
  }
});

test("mysql: onclose fires once per closed connection, not per retry attempt", async () => {
  let connections = 0;
  let oncloseCalls = 0;
  const { port, server } = await listeningServer(socket => {
    // Once the client has closed too, it waits for its next attempt.
    if (++connections === 2) socket.on("close", () => useUpRetryBudget(db));
    socket.on("error", () => {});
    socket.resume().end();
  });
  const db = new SQL({
    url: `mysql://root@127.0.0.1:${port}/mysql`,
    max: 1,
    connectionTimeout: long,
    onclose: () => {
      oncloseCalls++;
    },
  });
  try {
    const err = await db.connect().catch(e => e);
    expect(err.code).toBe("ERR_MYSQL_CONNECTION_FAILED");
    expect(connections).toBeGreaterThanOrEqual(2);
    expect(oncloseCalls).toBe(1);
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});

// Session setup: after the auth OK the driver sends `SET time_zone = '+00:00'`
// and holds the connection out of the pool until the OK arrives. These three
// tests fault-inject that window: the server errors the statement, closes the
// socket, or never answers.
function mysqlServerUpToAuthOk(onPostAuth: (socket: net.Socket, payload: Buffer) => void) {
  return listeningServer(socket => {
    let buffered = Buffer.alloc(0);
    let authed = false;
    socket.write(mysqlHandshakeV10());
    socket.on("data", (chunk: Buffer) => {
      buffered = mysqlReadPackets(Buffer.concat([buffered, chunk]), (seq, payload) => {
        if (!authed) {
          authed = true;
          socket.write(mysqlOkPacket(seq + 1));
          return;
        }
        onPostAuth(socket, payload);
      });
    });
    socket.on("error", () => {});
  });
}

test("mysql: a server error during session setup surfaces the server message", async () => {
  const { port, server } = await mysqlServerUpToAuthOk(socket => {
    socket.write(mysqlErrPacket(1, 1298, "HY000", "Unknown or incorrect time zone: '+00:00'"));
  });
  try {
    const err = await connectError(`mysql://root@127.0.0.1:${port}/db`);
    expect(err.message).toBe("Unknown or incorrect time zone: '+00:00'");
    expect(err.code).toBe("ERR_MYSQL_SERVER_ERROR");
    expect(err.errno).toBe(1298);
    expect(err.sqlState).toBe("HY000");
  } finally {
    server.close();
  }
});

test("mysql: a socket close during session setup is a connect failure", async () => {
  const onconnect = mock();
  const { port, server } = await mysqlServerUpToAuthOk(socket => {
    useUpRetryBudget(db);
    socket.destroy();
  });
  const db = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1, connectionTimeout: long, onconnect });
  try {
    const err = await db.connect().catch(e => e);
    // onconnect only fires once the session setup OK arrives, so the close is
    // classified like any other pre-established close and retried.
    expect(err.message).toBe("Connection closed before the connection was established");
    expect(err.code).toBe("ERR_MYSQL_CONNECTION_FAILED");
    expect(onconnect).not.toHaveBeenCalled();
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});

test("mysql: a server that never answers the session setup hits connectionTimeout", async () => {
  // swallow the SET time_zone query; the connection stays in session setup
  let inSetup = false;
  const { port, server } = await mysqlServerUpToAuthOk(() => void (inSetup = true));
  try {
    // A busy machine may not get that far in time.
    let err: any;
    for (let timeout = 0.25; !inSetup && timeout <= 4; timeout *= 4)
      err = await connectError(`mysql://root@127.0.0.1:${port}/db`, timeout);
    expect(err.code).toBe("ERR_MYSQL_CONNECTION_TIMEOUT");
    expect(err.message).toContain("during session setup");
  } finally {
    server.close();
  }
});

test("mysql: connectionTimeout: 0 disables connect retries", async () => {
  let connections = 0;
  const { port, server } = await listeningServer(socket => {
    connections++;
    socket.destroy();
  });
  const db = new SQL({ url: `mysql://root@127.0.0.1:${port}/mysql`, max: 1, connectionTimeout: 0 });
  try {
    const err = await db.connect().catch(e => e);
    expect(err.code).toBe("ERR_MYSQL_CONNECTION_FAILED");
    expect(connections).toBe(1);
  } finally {
    await db.close({ timeout: 0 });
    server.close();
  }
});
