import type { Socket, TCPSocketListener } from "bun";
import { connect, fileURLToPath, SocketHandler, spawn } from "bun";
import {
  createSocketPair,
  putBoringSSLErrorForTesting,
  setSocketOptions,
  socketFaultInjection,
  sweepSocketTimers,
} from "bun:internal-for-testing";
import { estimateShallowMemoryUsageOf } from "bun:jsc";
import { afterAll, afterEach, describe, expect, it, jest } from "bun:test";
import { generateKeyPairSync, randomFillSync } from "crypto";
import { closeSync, existsSync, fstatSync, readFileSync, readSync, writeFileSync, writeSync } from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  expectMaxObjectTypeCount,
  getMaxFD,
  isASAN,
  isDebug,
  isFreeBSD,
  isLinux,
  isMacOS,
  isWindows,
  libcPathForDlopen,
  tempDir,
  tls,
} from "harness";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { createSecureContext, connect as tlsConnect, createServer as tlsCreateServer, type TlsOptions } from "node:tls";
import { untilRefused } from "../../../_util/until-refused";

type ErrorShape = { name: string; code: string | undefined; message: string };
const errorShape = (error: unknown): ErrorShape => {
  const e = error as Error & { code?: string };
  return { name: e.name, code: e.code, message: e.message };
};
const refusedShape: ErrorShape = { name: "Error", code: "ECONNREFUSED", message: "Failed to connect" };

// Returns a port that refuses connections. An established connection owns it as its local port,
// so a concurrent `port: 0` listener can't be assigned the same port. `localAddress` makes the
// holder bind() first. Linux can reuse a port that connect() picked as the local port of a later
// connect(), and a connect to its own port succeeds.
// It is held on both addresses of "localhost". The listeners at the other end share a number, so
// that neither answers for a server that has it on the other address.
async function refusedPort() {
  for (;;) {
    using stack = new DisposableStack();
    try {
      const sinks: TCPSocketListener[] = [];
      for (const hostname of ["127.0.0.1", "::1"]) {
        try {
          sinks.push(stack.use(Bun.listen({ hostname, port: sinks[0]?.port ?? 0, socket: { data() {} } })));
        } catch (error: any) {
          // Anything else: there is no ::1.
          if (error.code === "EADDRINUSE" || !sinks.length) throw error;
        }
      }
      let localPort = 0;
      for (const { hostname, port } of sinks) {
        const holder = await Bun.connect({
          hostname,
          port,
          localAddress: hostname,
          localPort,
          socket: { data() {} },
        } as any);
        stack.defer(() => holder.terminate());
        localPort = holder.localPort;
      }
      const held = stack.move();
      return { port: localPort, [Symbol.dispose]: () => held.dispose() };
    } catch (error: any) {
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
}

describe.concurrent("socket", () => {
  it("should throw when a socket from a file descriptor has a bad file descriptor", async () => {
    const open = jest.fn();
    const close = jest.fn();
    const data = jest.fn();
    const connectErrorCalled = Promise.withResolvers<ErrorShape>();
    const connectError = jest.fn((_socket: Socket, error: Error) => connectErrorCalled.resolve(errorShape(error)));
    const rejection = await Bun.connect({
      fd: getMaxFD() + 1024,
      socket: {
        open,
        close,
        data,
        connectError,
      },
    } as any).then(
      () => null,
      error => errorShape(error),
    );
    // Don't pin the code. Platforms map a bad descriptor to different errnos.
    const failedToConnect = { name: "Error", message: "Failed to connect" };
    expect({ rejection, connectError: await connectErrorCalled.promise }).toMatchObject({
      rejection: failedToConnect,
      connectError: failedToConnect,
    });
    Bun.gc(true);
    expect(open).toHaveBeenCalledTimes(0);
    expect(close).toHaveBeenCalledTimes(0);
    expect(data).toHaveBeenCalledTimes(0);
    expect(connectError).toHaveBeenCalledTimes(1);
  });

  it.skipIf(isWindows)(
    "should not crash when a socket from a file descriptor is already closed after opening",
    async () => {
      const [server, client] = createSocketPair();
      const closed = Promise.withResolvers<void>();
      const open = jest.fn();
      const close = jest.fn(() => closed.resolve());
      const data = jest.fn();
      closeSync(client);
      {
        await Bun.connect({
          fd: server,
          socket: {
            open,
            close,
            data,
          },
        } as any);
        Bun.gc(true);
        // The peer end is already closed, so the adopted fd reads EOF and closes.
        await closed.promise;
        Bun.gc(true);
      }

      expect(open).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(data).toHaveBeenCalledTimes(0);
    },
  );

  it.skipIf(isWindows)("adopts a file descriptor given as a BigInt", async () => {
    const [server, client] = createSocketPair();
    const closed = Promise.withResolvers<void>();
    await Bun.connect({ fd: BigInt(server), socket: { data() {}, close: () => closed.resolve() } } as any);
    closeSync(client);
    await closed.promise;
  });

  it("should coerce '0' to 0", async () => {
    const listener = Bun.listen({
      // @ts-expect-error
      port: "0",
      hostname: "localhost",
      socket: {
        open() {},
        close() {},
        data() {},
      },
    });
    listener.stop(true);
  });

  it("should NOT coerce '-1234' to 1234", async () => {
    expect(() =>
      Bun.listen({
        // @ts-expect-error
        port: "-1234",
        hostname: "localhost",
        socket: {
          open() {},
          close() {},
          data() {},
        },
      }),
    ).toThrow("port must be in the range [0, 65535]");
  });

  it("should keep process alive only when active", async () => {
    await using proc = spawn({
      cmd: [bunExe(), "echo.js"],
      cwd: import.meta.dir,
      stdout: "pipe",
      stdin: null,
      stderr: "pipe",
      env: bunEnv,
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The server and client lines interleave, but each side's own order is fixed.
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    expect({
      stderr,
      server: lines.filter(line => line.startsWith("[Server]")),
      client: lines.filter(line => line.startsWith("[Client]")),
      other: lines.filter(line => !line.startsWith("[Server]") && !line.startsWith("[Client]")),
    }).toEqual({
      stderr: "",
      server: ["[Server] OPENED", "[Server] GOT request", "[Server] CLOSED"],
      client: ["[Client] OPENED", "[Client] GOT response", "[Client] CLOSED"],
      other: [],
    });
    expect(exitCode).toBe(0);
  });

  it("connect without top level await should keep process alive", async () => {
    using server = Bun.listen({
      socket: {
        open(socket) {},
        data(socket, data) {},
      },
      hostname: "localhost",
      port: 0,
    });
    using refused = await refusedPort();
    await using proc = Bun.spawn({
      cmd: [bunExe(), "keep-event-loop-alive.js", String(server.port), server.hostname, String(refused.port)],
      cwd: import.meta.dir,
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({
      stdout:
        "test 1: failed connection ECONNREFUSED\n" +
        "test 2: failed connection [tls] ECONNREFUSED\n" +
        "test 3: successful connection\n" +
        "test 4: successful connection [tls]\n" +
        "success: event loop was not killed\n",
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  it("connect() should return the socket object", async () => {
    await using proc = spawn({
      cmd: [bunExe(), "connect-returns-socket.js"],
      cwd: import.meta.dir,
      stdout: "pipe",
      stdin: null,
      stderr: "pipe",
      env: bunEnv,
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The two echoed writes can arrive in one or two data events, so compare their concatenation.
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    const RECEIVED = "CLIENT RECEIVED ";
    expect({
      stderr,
      opened: lines.filter(line => line.endsWith(" OPENED")).toSorted(),
      localPort: lines.filter(line => /^\d+$/.test(line)).length,
      received: lines
        .filter(line => line.startsWith(RECEIVED))
        .map(line => line.slice(RECEIVED.length))
        .join(""),
    }).toEqual({
      stderr: "",
      opened: ["CLIENT OPENED", "SERVER OPENED"],
      localPort: 1,
      received: "Hello, world!From returned socket",
    });
    expect(exitCode).toBe(0);
  });

  it("listen() should throw connection error for invalid host", () => {
    expect(() => {
      const handlers: SocketHandler = {
        open(socket) {
          socket.end();
        },
        close() {},
        data() {},
      };

      Bun.listen({
        port: 4423,
        hostname: "whatishtis.com",
        socket: handlers,
      });
    }).toThrow();
  });

  it("should reject on connection error, calling both connectError() and rejecting the promise", async () => {
    using refused = await refusedPort();
    const data = {};
    const events: string[] = [];
    const unexpected = (name: string) => () => void events.push(name);
    let connectErrorArgs: { sameData: boolean; error: ErrorShape } | undefined;
    const rejection = await connect({
      data,
      hostname: "localhost",
      port: refused.port,
      socket: {
        connectError(socket, error) {
          events.push("connectError");
          connectErrorArgs = { sameData: socket.data === data, error: errorShape(error) };
        },
        data: unexpected("data"),
        drain: unexpected("drain"),
        close: unexpected("close"),
        end: unexpected("end"),
        error: unexpected("error"),
        open: unexpected("open"),
      },
    }).then(
      () => null,
      error => errorShape(error),
    );
    expect({ events, connectErrorArgs, rejection }).toEqual({
      events: ["connectError"],
      connectErrorArgs: { sameData: true, error: refusedShape },
      rejection: refusedShape,
    });
  });

  it("should not leak memory when connect() fails", async () => {
    using refused = await refusedPort();
    await (async () => {
      // windows can take more than a second per connection
      const quantity = isWindows ? 10 : 50;
      var promises = new Array(quantity);
      for (let i = 0; i < quantity; i++) {
        promises[i] = connect({
          hostname: "localhost",
          port: refused.port,
          socket: {
            connectError(socket, error) {},
            data() {},
            drain() {},
            close() {},
            end() {},
            error() {},
            open() {},
          },
        });
      }
      const settled = await Promise.allSettled(promises);
      expect(settled.map(result => result.status)).toEqual(new Array(quantity).fill("rejected"));
      promises.length = 0;
    })();

    await expectMaxObjectTypeCount(expect, "TCPSocket", 50, 50);
  }, 60_000);

  // this also tests we mark the promise as handled if connectError() is called
  it("should handle connection error", async () => {
    using refused = await refusedPort();
    const data = {};
    const events: string[] = [];
    const unexpected = (name: string) => () => void events.push(name);
    const connectErrorCalled = Promise.withResolvers<{ sameData: boolean; error: ErrorShape }>();
    connect({
      data,
      hostname: "localhost",
      port: refused.port,
      socket: {
        connectError(socket, error) {
          events.push("connectError");
          connectErrorCalled.resolve({ sameData: socket.data === data, error: errorShape(error) });
        },
        data: unexpected("data"),
        drain: unexpected("drain"),
        close: unexpected("close"),
        end: unexpected("end"),
        error: unexpected("error"),
        open: unexpected("open"),
      },
    });
    expect(await connectErrorCalled.promise).toEqual({ sameData: true, error: refusedShape });
    expect(events).toEqual(["connectError"]);
  });

  it("socket.timeout works", async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    let timeouts = 0;
    let received = "";
    using server = Bun.listen({
      socket: {
        binaryType: "buffer",
        open(socket) {
          socket.write("hello");
        },
        data(socket, data) {
          received += data.toString("utf-8");
          if (received === "I have timed out!") {
            client.end();
            resolve(received);
          }
        },
      },
      hostname: "localhost",
      port: 0,
    });
    const client = await connect({
      hostname: server.hostname,
      port: server.port,
      socket: {
        timeout(socket) {
          timeouts++;
          socket.write("I have timed out!");
        },
        data() {},
        drain() {},
        close() {},
        end() {},
        error() {},
        open() {},
      },
    });
    client.timeout(1);
    // A sweep runs every 4 seconds, and the first one after the call may come too early.
    sweepSocketTimers(2);
    expect(await promise).toBe("I have timed out!");
    expect(timeouts).toBe(1);
  });

  it("a timeout set from the timeout handler is due after as many sweeps as it has periods", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const accepted = Promise.withResolvers();
        let seconds, sweeps, firedAt;
        const timeout = socket => void (firedAt.push(sweeps), socket.timeout(seconds));
        using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: accepted.resolve, timeout, data() {} } });
        using client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
        const socket = await accepted.promise;
        for (seconds of [1, 4, 5, 8]) {
          socket.timeout(0);
          sweepSocketTimers(1);
          firedAt = [];
          socket.timeout(1);
          for (sweeps = 1; sweeps <= 5; sweeps++) sweepSocketTimers(1);
          console.log(seconds + ":", ...firedAt);
        }
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual(["1: 1 2 3 4 5", "4: 1 2 3 4 5", "5: 1 3 5", "8: 1 3 5"]);
    expect(exitCode).toBe(0);
  });

  // The one test that waits for the loop's own sweep, 4 seconds.
  it.concurrent(
    "the event loop fires a timeout on the clock, and not early",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          import { sweepSocketTimers } from "bun:internal-for-testing";
          const accepted = Promise.withResolvers(), fired = Promise.withResolvers();
          // The event loop's clock. On macOS the system adjusts its rate, and not that of performance.now().
          const now = () => setTimeout(() => {}, 0)._idleStart;
          let setAt;
          function timeout(socket) {
            if (setAt) return fired.resolve(now() - setAt);
            // The sweep began a while before this call, which the 4 seconds count from.
            Bun.sleepSync(100);
            setAt = now();
            socket.timeout(4);
          }
          using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: accepted.resolve, timeout, data() {} } });
          using client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
          (await accepted.promise).timeout(1);
          while (!setAt) sweepSocketTimers(1);
          console.log(await fired.promise);
          `,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(Number(stdout)).toBeWithin(4000, 7500);
      expect(exitCode).toBe(0);
    },
    20_000,
  );

  // Runs in a child because the sweeps also advance every other socket's timeout on the thread.
  it("socket.timeout() fires once and never early, for any number of seconds", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const accepted = Promise.withResolvers();
        let timeouts = 0;
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: { open: accepted.resolve, timeout: () => void timeouts++, data() {} },
        });
        // A sweep runs every 4 seconds. Each timeout below is set a moment after one.
        sweepSocketTimers(1);
        using client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
        const socket = await accepted.promise;
        for (const seconds of ["accepted", 1, 3, 4, 5, 240, 241, 300, 960, 964, 86400]) {
          timeouts = 0;
          if (seconds !== "accepted") socket.timeout(seconds);
          sweepSocketTimers(Math.floor((seconds === "accepted" ? 120 : seconds) / 4));
          const early = timeouts;
          sweepSocketTimers(1);
          const due = timeouts;
          sweepSocketTimers(500);
          console.log(seconds, early, due, timeouts);
        }
        // More than a second into the 4, the next sweep comes too early for 3 seconds.
        await Bun.sleep(1100);
        timeouts = 0;
        socket.timeout(3);
        sweepSocketTimers(1);
        const early = timeouts;
        sweepSocketTimers(1);
        console.log("3 late in the period", early, timeouts);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual([
      "accepted 0 1 1",
      "1 0 1 1",
      "3 0 1 1",
      "4 0 1 1",
      "5 0 1 1",
      "240 0 1 1",
      "241 0 1 1",
      "300 0 1 1",
      "960 0 1 1",
      "964 0 1 1",
      "86400 0 1 1",
      "3 late in the period 0 1",
    ]);
    expect(exitCode).toBe(0);
  });

  // In a child, for the same reason.
  it("a timeout handler that reload() adds runs for the sockets accepted before it", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        import { once } from "node:events";
        import net from "node:net";
        const timedOut = [];
        let accepted;
        const open = socket => accepted.resolve(socket);
        const timeout = socket => void timedOut.push(socket.data);
        async function connect(server, name) {
          accepted = Promise.withResolvers();
          const client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
          (await accepted.promise).data = name;
          return client;
        }
        using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open, data() {} } });
        // node:net listens without the timeout, in a way that a program can't.
        using timed = Bun.listen({ hostname: "127.0.0.1", port: 0, defaultTimeout: false, socket: { open, timeout, data() {} } });
        const untimed = net.createServer().listen(0, "127.0.0.1");
        await once(untimed, "listening");
        // A sweep runs every 4 seconds. Every socket below is accepted a moment after this one, with 120 seconds.
        sweepSocketTimers(1);
        using before = await connect(server, "before reload()");
        server.reload({ socket: { open, timeout, data() {} } });
        using after = await connect(server, "after reload()");
        using ignored = await connect(timed, "defaultTimeout: false");
        const connection = once(untimed, "connection");
        using never = await Bun.connect({ hostname: "127.0.0.1", port: untimed.address().port, socket: { data() {} } });
        await connection;
        untimed._handle.reload({ socket: { timeout: () => void timedOut.push("node:net"), data() {} } });
        sweepSocketTimers(30);
        console.log(JSON.stringify(timedOut));
        sweepSocketTimers(1);
        console.log(JSON.stringify(timedOut.sort()));
        untimed.close();
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual([
      "[]",
      JSON.stringify(["after reload()", "before reload()", "defaultTimeout: false"]),
    ]);
    expect(exitCode).toBe(0);
  });

  // The sweep's deadline bounds the wait of the event loop, so a loop with a deadline wakes up for it.
  it("an idle connection with no timeout gives the event loop no sweep deadline", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { getEventLoopStats } from "bun:internal-for-testing";
        import { once } from "node:events";
        import net from "node:net";
        using server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: () => new Response("ok") });
        const client = net.connect(server.port, "127.0.0.1");
        await once(client, "connect");
        client.write("GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n");
        const [response] = await once(client, "data");
        const { sweepTimerCount, sweepDeadline } = getEventLoopStats();
        console.log(JSON.stringify({ status: String(response).split("\\r\\n")[0], sweepTimerCount, sweepDeadline }));
        client.destroy();
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual({ status: "HTTP/1.1 200 OK", sweepTimerCount: 2, sweepDeadline: -1 });
    expect(exitCode).toBe(0);
  });

  it("the sweep deadline is the soonest timeout of the loop's sockets", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { getEventLoopStats, sweepSocketTimers } from "bun:internal-for-testing";
        const timedOut = [];
        let accepted;
        const socket = { open: s => accepted.resolve(s), timeout: s => void timedOut.push(s.data), data() {} };
        using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
        async function connect(name) {
          accepted = Promise.withResolvers();
          const client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
          const server_side = await accepted.promise;
          server_side.data = name;
          // Both ends have a timeout of 120 seconds by default.
          client.timeout(0);
          server_side.timeout(0);
          return [server_side, client];
        }
        const secondsUntil = deadline => Math.round((deadline - getEventLoopStats().sweepDeadline) / 1e9);
        const [far, farClient] = await connect("far");
        const [near, nearClient] = await connect("near");
        // The deadline that is left from the default timeouts is for a sweep that finds nothing due.
        sweepSocketTimers(1);
        console.log("no timeout:", getEventLoopStats().sweepDeadline);

        far.timeout(120);
        const farDeadline = getEventLoopStats().sweepDeadline;
        console.log("120 seconds:", farDeadline > 0);
        near.timeout(1);
        console.log("1 second is sooner by:", secondsUntil(farDeadline));
        const nearDeadline = getEventLoopStats().sweepDeadline;
        near.timeout(300);
        console.log("a later timeout leaves the deadline:", secondsUntil(nearDeadline));
        near.timeout(1);

        sweepSocketTimers(1);
        console.log("fired:", ...timedOut);
        console.log("120 seconds are left with:", -secondsUntil(nearDeadline));
        sweepSocketTimers(29);
        console.log("fired:", ...timedOut);
        sweepSocketTimers(1);
        console.log("fired:", ...timedOut);
        console.log("no timeout:", getEventLoopStats().sweepDeadline);
        farClient.end();
        nearClient.end();
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual([
      "no timeout: -1",
      "120 seconds: true",
      "1 second is sooner by: 120",
      "a later timeout leaves the deadline: 0",
      "fired: near",
      "120 seconds are left with: 116",
      "fired: near",
      "fired: near far",
      "no timeout: -1",
    ]);
    expect(exitCode).toBe(0);
  });

  // advanceSocketSweepClock() stands in for the time that passes, and the loop runs its own sweeps.
  const sweepClockFixture = `
    import { advanceSocketSweepClock, getEventLoopStats, sweepSocketTimers } from "bun:internal-for-testing";
    const accepted = Promise.withResolvers();
    let timeouts = 0, fired = Promise.withResolvers();
    const timeout = () => void (timeouts++, fired.resolve());
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: accepted.resolve, timeout, data() {} } });
    using client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
    client.timeout(0);
    const socket = await accepted.promise;
    socket.timeout(0);
    const deadline = () => getEventLoopStats().sweepDeadline;
    const seconds = ns => Math.round(ns / 1e8) / 10;
    async function loopTurns(n) {
      for (const target = getEventLoopStats().iteration + n; getEventLoopStats().iteration < target; ) {
        await new Promise(resolve => setImmediate(resolve));
      }
    }
    // A period begins, and the deadline of a timeout of one second is its end.
    function endOfThisPeriod() {
      sweepSocketTimers(1);
      socket.timeout(1);
      const end = deadline();
      sweepSocketTimers(1);
      timeouts = 0;
      fired = Promise.withResolvers();
      return end;
    }
  `;

  it("a timeout that is set after periods without a sweep counts from now, and is never early", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        sweepClockFixture +
          `
          let end = endOfThisPeriod();
          // Three periods and a half, in which the loop had no timeout to wake up for.
          advanceSocketSweepClock(13500, false);
          socket.timeout(1);
          console.log("1 second, 1.5 seconds into a period:", seconds(deadline() - end));

          end = endOfThisPeriod();
          advanceSocketSweepClock(3200, false);
          socket.timeout(1);
          console.log("1 second, 3.2 seconds into a period:", seconds(deadline() - end));

          end = endOfThisPeriod();
          socket.timeout(5);
          console.log("5 seconds:", seconds(deadline() - end));
          advanceSocketSweepClock(4500, false);
          await loopTurns(2);
          console.log("fired after 4.5 seconds:", timeouts, seconds(deadline() - end));
          advanceSocketSweepClock(8000, false);
          await fired.promise;
          console.log("fired after 12.5 seconds:", timeouts, deadline());
          `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual([
      // The clock is 1.5 seconds into the fourth period, so the fifth begins 2.5 seconds from now.
      "1 second, 1.5 seconds into a period: -1.5",
      // The period ends in 0.8 seconds, which is too early, and the next one 4 seconds after that.
      "1 second, 3.2 seconds into a period: 0.8",
      "5 seconds: 4",
      // The loop runs no sweep for the period in which nothing is due. The clock moved, and not the deadline.
      "fired after 4.5 seconds: 0 -0.5",
      "fired after 12.5 seconds: 1 -1",
    ]);
    expect(exitCode).toBe(0);
  });

  it("of the time in which the loop did not poll, a timeout counts one period", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        sweepClockFixture +
          `
          const end = endOfThisPeriod();
          socket.timeout(5);
          // A handler that blocks for 12 seconds, say. The timeout passed, and so did what the peer sent meanwhile.
          advanceSocketSweepClock(12000, true);
          await loopTurns(2);
          // The real time since the period began counts too, so this is to the second.
          console.log("held for 12 seconds:", timeouts, Math.round(seconds(deadline() - end)));
          // The same time asleep in the poll, with nothing to read.
          advanceSocketSweepClock(12000, false);
          await fired.promise;
          console.log("asleep for 12 seconds:", timeouts, deadline());
          `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    // Due at the end of the second period, 8 seconds from its start. One period of the 12 seconds counts, so 4 are left.
    expect(stdout.trim().split("\n")).toEqual(["held for 12 seconds: 0 0", "asleep for 12 seconds: 1 -1"]);
    expect(exitCode).toBe(0);
  });

  it("the time that the loop sleeps in its poll counts in full, however late the poll returns", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        sweepClockFixture +
          `
          endOfThisPeriod();
          client.timeout(60);
          const far = deadline();
          socket.timeout(1);
          // The poll returns 30 seconds later: a process that was stopped, say.
          advanceSocketSweepClock(30_000, false);
          await fired.promise;
          await loopTurns(2);
          console.log("fired:", timeouts, "and the other timeout is sooner by:", seconds(far - deadline()));
          `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("fired: 1 and the other timeout is sooner by: 30");
    expect(exitCode).toBe(0);
  });

  // The sweep that is due when the poll returns runs after the handlers of that turn. One of them holds the loop past
  // the next timeout. That timeout is for the sweep of the next turn, after a poll that reports what its socket was
  // sent meanwhile. The held time is not real here, so the test counts turns of the loop and sends that socket nothing:
  // a byte from the handler may not be readable a moment later.
  it("a timeout that passes while a handler holds the loop fires after the loop has polled again", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { advanceSocketSweepClock, getEventLoopStats, sweepSocketTimers } from "bun:internal-for-testing";
        const turn = () => getEventLoopStats().iteration;
        const timeouts = { first: 0, second: 0 };
        const fired = Promise.withResolvers();
        let accepted, heldInTurn, turnsFromHoldToSecondTimeout;
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open: socket => accepted.resolve(socket),
            data(socket) {
              if (socket.data !== "busy") return;
              heldInTurn = turn();
              // As if this handler had blocked for 10 seconds.
              advanceSocketSweepClock(10_000, true);
            },
            timeout(socket) {
              timeouts[socket.data]++;
              if (socket.data !== "second") return;
              turnsFromHoldToSecondTimeout = turn() - heldInTurn;
              fired.resolve();
            },
          },
        });
        async function connect(name) {
          accepted = Promise.withResolvers();
          const client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
          const socket = await accepted.promise;
          socket.data = name;
          client.timeout(0);
          socket.timeout(0);
          return [socket, client];
        }
        const [first] = await connect("first");
        const [second] = await connect("second");
        const [, busyClient] = await connect("busy");
        // A period begins. The two timeouts are due at its end, and a period after that.
        sweepSocketTimers(1);
        first.timeout(1);
        second.timeout(5);
        // The first timeout is due when the poll returns that reports this byte, or a poll before it.
        busyClient.write("x");
        advanceSocketSweepClock(4100, false);
        await fired.promise;
        console.log(JSON.stringify({ timeouts, turnsFromHoldToSecondTimeout }));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual({ timeouts: { first: 1, second: 1 }, turnsFromHoldToSecondTimeout: 1 });
    expect(exitCode).toBe(0);
  });

  // Every turn of the loop has a handler that holds it for more than a period, and then sets a timeout. That call
  // counts the periods up to now, so the current period begins after the poll of the turn. The sweep of the turn is
  // still for the period that the poll was in: a loop that is always this busy fires its timeouts too. It is not for
  // the period that the handler began, in which the loop has not polled: the second timeout is due a period after
  // the first, and fires in a later turn.
  it("a loop whose handlers hold it in every turn and set timeouts still fires the timeouts that are due", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { advanceSocketSweepClock, getEventLoopStats, sweepSocketTimers } from "bun:internal-for-testing";
        const HELD_TURNS = 6;
        const done = Promise.withResolvers();
        const firedInTurn = { first: [], second: [] };
        let accepted, busyClient, heldTurns = 0;
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open: socket => accepted.resolve(socket),
            data(socket) {
              if (socket.data !== "busy") return;
              // As if this handler had blocked for 5 seconds, and then answered: a response sets the timeout again.
              advanceSocketSweepClock(5000, true);
              socket.timeout(60);
              if (++heldTurns === HELD_TURNS) return done.resolve();
              // The next turn of the loop has the same handler.
              busyClient.write("x");
            },
            timeout(socket) {
              firedInTurn[socket.data]?.push(getEventLoopStats().iteration);
            },
          },
        });
        async function connect(name) {
          accepted = Promise.withResolvers();
          const client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
          const socket = await accepted.promise;
          socket.data = name;
          client.timeout(0);
          socket.timeout(0);
          return [socket, client];
        }
        const [first] = await connect("first");
        const [second] = await connect("second");
        [, busyClient] = await connect("busy");
        // A period begins. The two timeouts are due at its end, and a period after that.
        sweepSocketTimers(1);
        first.timeout(1);
        second.timeout(5);
        busyClient.write("x");
        await done.promise;
        console.log(JSON.stringify({
          timeouts: { first: firedInTurn.first.length, second: firedInTurn.second.length },
          secondInALaterTurn: firedInTurn.second[0] > firedInTurn.first[0],
        }));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual({ timeouts: { first: 1, second: 1 }, secondInALaterTurn: true });
    expect(exitCode).toBe(0);
  });

  // A sweep follows a poll that did not wait. The poll that waits for the sweep's deadline may return with nothing, or
  // with what was ready long before: a process that was stopped in it and continues gets EINTR from epoll_wait(), or a
  // wait that ran out. The child's timeout is due `untilDue` ms after it is set. The parent stops the child before
  // that, writes to it, and lets it continue after that. The two waits are for real time, which is what the deadline
  // is in: one lets the child reach its poll, the other lets the deadline pass.
  it.skipIf(isWindows)(
    "a process that continues after its poll's deadline reads a socket before that socket's timeout fires",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          import { advanceSocketSweepClock, sweepSocketTimers } from "bun:internal-for-testing";
          let events = [];
          using server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, chunk) {
                const untilDue = Number(chunk);
                if (untilDue) {
                  events = [];
                  // A period begins, and a timeout of a second is due at its end, 4 seconds from now.
                  sweepSocketTimers(1);
                  socket.timeout(1);
                  // No more than the 4 seconds: the clock doesn't go back.
                  advanceSocketSweepClock(4000 - untilDue, false);
                  socket.write("armed");
                } else {
                  events.push("data");
                  socket.timeout(0);
                  socket.write(JSON.stringify(events));
                }
              },
              timeout: () => void events.push("timeout"),
              // A handler that throws ends the child, which the parent sees as a closed socket.
              error(socket, error) {
                console.error(error);
                process.exit(1);
              },
            },
          });
          console.log(server.port);
          await new Promise(() => {});
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const reader = proc.stdout.getReader();
      const port = Number(new TextDecoder().decode((await reader.read()).value));
      reader.releaseLock();

      let reply = Promise.withResolvers<string>();
      // A child that is gone fails the test at once.
      const childIsGone = (reason: string) => reply.reject(new Error(`the child's socket ${reason}`));
      using client = await connect({
        hostname: "127.0.0.1",
        port,
        socket: {
          data: (_, chunk) => reply.resolve(String(chunk)),
          close: () => childIsGone("closed"),
          error: (_, error) => childIsGone(`failed: ${error}`),
        },
      });
      function send(message: string) {
        reply = Promise.withResolvers<string>();
        client.write(message);
        return reply.promise;
      }

      let events: string | undefined;
      // A round counts if the child was stopped before its timeout was due. A slow machine gets a later timeout.
      for (const untilDue of [500, 1500]) {
        const armedAfter = performance.now();
        expect(await send(String(untilDue))).toBe("armed");
        const dueBefore = performance.now() + untilDue;
        await Bun.sleep(150);
        process.kill(proc.pid, "SIGSTOP");
        const stoppedInTime = performance.now() - armedAfter < untilDue - 100;
        let received: Promise<string>;
        try {
          received = send("request");
          await Bun.sleep(Math.max(0, dueBefore - performance.now()) + 100);
        } finally {
          process.kill(proc.pid, "SIGCONT");
        }
        if (stoppedInTime) {
          events = await received;
          break;
        }
        await received;
      }
      expect(events).toBe(JSON.stringify(["data"]));
    },
  );

  it("Bun.serve answers on connections whose idleTimeout passed while a handler held the loop", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { advanceSocketSweepClock } from "bun:internal-for-testing";
        import { once } from "node:events";
        import net from "node:net";
        using server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          idleTimeout: 10,
          async fetch(request) {
            if (!request.url.endsWith("/held")) return new Response("ok");
            // As if this handler had blocked for 15 seconds.
            advanceSocketSweepClock(15000, true);
            await new Promise(resolve => setImmediate(resolve));
            await new Promise(resolve => setImmediate(resolve));
            return new Response("held");
          },
        });
        async function request(socket, path) {
          socket.write("GET " + path + " HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n");
          const [response] = await once(socket, "data");
          return String(response).split("\\r\\n\\r\\n")[1];
        }
        const idle = net.connect(server.port, "127.0.0.1");
        const busy = net.connect(server.port, "127.0.0.1");
        await Promise.all([once(idle, "connect"), once(busy, "connect")]);
        const closed = [];
        idle.on("close", () => closed.push("idle"));
        busy.on("close", () => closed.push("busy"));
        console.log(await request(idle, "/"));
        console.log(await request(busy, "/held"));
        console.log(await request(idle, "/"));
        console.log(JSON.stringify(closed));
        idle.destroy();
        busy.destroy();
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual(["ok", "held", "ok", "[]"]);
    expect(exitCode).toBe(0);
  });

  it.skipIf(isWindows).each([
    [
      "Bun.connect()",
      (fd: number, onData: (chunk: Buffer) => void) =>
        Bun.connect({ fd, fdIsWriteOnly: true, socket: { data: (_, chunk) => onData(chunk) } } as any).then(
          socket => () => socket.end(),
        ),
    ],
    [
      "net.Socket#connect()",
      (fd: number, onData: (chunk: Buffer) => void) => {
        const socket = new net.Socket().on("data", onData).connect({ fd, fdIsWriteOnly: true } as any);
        return () => socket.destroy();
      },
    ],
  ] as const)("%s ignores node:net's own fdIsWriteOnly", async (_, adopt) => {
    const [fd, peer] = createSocketPair();
    const read = Promise.withResolvers<string>();
    const close = await adopt(fd, chunk => read.resolve(String(chunk)));
    try {
      writeSync(peer, "read");
      expect(await read.promise).toBe("read");
    } finally {
      close();
      closeSync(peer);
    }
  });

  it("should allow large amounts of data to be sent and received", async () => {
    // Hashing and copying 1 GiB takes several seconds on debug and ASAN builds.
    const size = isDebug || isASAN ? 256 * 1024 * 1024 : 1024 * 1024 * 1024;
    const fixture = fileURLToPath(new URL("./socket-huge-fixture.js", import.meta.url));
    expect(await bunRun([fixture, String(size)])).toSpawn(`sent ${size} bytes, received ${size} bytes, digest matches`);
  }, 60_000);

  it.skipIf(isWindows)("kqueue should not dispatch spurious drain events on readable", async () => {
    expect(await bunRun(fileURLToPath(new URL("./kqueue-filter-coalesce-fixture.ts", import.meta.url)))).toSpawn();
  });

  it("reads the whole body when the peer's FIN arrives with the final data on a busy loop", async () => {
    expect(await bunRun(fileURLToPath(new URL("./fin-with-final-data-fixture.ts", import.meta.url)))).toSpawn();
  });

  // ssl_update_handshake set last_write_failed on SSL_ERROR_WANT_READ, so a
  // paused (writable-armed) socket with a stalled handshake re-fired writable
  // every tick at 100% CPU until the peer's handshake bytes arrived.
  it("paused TLS socket with a stalled handshake must not spin the event loop", async () => {
    expect(await bunRun(fileURLToPath(new URL("./tls-handshake-pause-spin-fixture.ts", import.meta.url)))).toSpawn();
  });

  it("reload() should preserve active_connections (no UAF / counter underflow)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), fileURLToPath(new URL("./socket-reload-fixture.ts", import.meta.url))],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "OK\n", stderr: "" });
    expect(exitCode).toBe(0);
  }, 30_000);

  it("it should not crash when getting a ReferenceError on client socket open", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "localhost",
      fetch() {
        return new Response("Hello World");
      },
    });
    {
      const { resolve, promise } = Promise.withResolvers<{ handler: string; name?: string; message?: string }>();
      const client = await Bun.connect({
        port: server.port!,
        hostname: server.hostname!,
        socket: {
          open(socket) {
            // ReferenceError: bytes is not defined
            // @ts-expect-error
            socket.write(bytes);
          },
          error(socket, error) {
            resolve({ handler: "error", name: error.name, message: error.message });
          },
          close(socket) {
            // we need the close handler
            resolve({ handler: "close" });
          },
          data(socket, data) {},
        },
      });

      expect(await promise).toEqual({ handler: "error", name: "ReferenceError", message: "bytes is not defined" });
      client.end();
    }
  });

  it("it should not crash when returning a Error on client socket open", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "localhost",
      fetch() {
        return new Response("Hello World");
      },
    });
    {
      const { resolve, promise } = Promise.withResolvers<{ handler: string; name?: string; message?: string }>();
      const client = await Bun.connect({
        port: server.port,
        hostname: server.hostname,
        socket: {
          //@ts-ignore
          open(socket) {
            return new Error("CustomError");
          },
          error(socket, error) {
            resolve({ handler: "error", name: error.name, message: error.message });
          },
          close(socket) {
            // we need the close handler
            resolve({ handler: "close" });
          },
          data(socket, data) {},
        },
      });

      expect(await promise).toEqual({ handler: "error", name: "Error", message: "CustomError" });
      client.end();
    }
  });

  it("it should only call open once", async () => {
    using server = Bun.listen({
      port: 0,
      hostname: "localhost",
      socket: {
        open(socket) {
          socket.end("Hello");
        },
        data(socket, data) {},
      },
    });

    const { resolve, promise } = Promise.withResolvers<void>();

    let opens = 0;
    let connectErrors = 0;
    let received = "";
    await Bun.connect({
      port: server.port,
      hostname: "localhost",
      socket: {
        open(socket) {
          opens++;
        },
        connectError(socket, error) {
          connectErrors++;
        },
        close(socket) {
          resolve();
        },
        data(socket, data) {
          received += data.toString();
        },
      },
    });

    await promise;
    expect({ opens, connectErrors, received }).toEqual({ opens: 1, connectErrors: 0, received: "Hello" });
  });

  it("should not leak file descriptors when connecting", async () => {
    expect(await bunRun(fileURLToPath(new URL("./socket-leak-fixture.js", import.meta.url)))).toSpawn();
  });

  it("should not call open if the connection had an error", async () => {
    // The accepted end of a connection keeps the port from other servers.
    const accepted = Promise.withResolvers<Socket>();
    using server = Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { open: accepted.resolve, data() {} } });
    const { port } = server;
    using holder = await Bun.connect({ port, hostname: "127.0.0.1", socket: { data() {} } });
    using peer = await accepted.promise;
    server.stop();
    await untilRefused(port);

    const events: string[] = [];
    const rejection = await Bun.connect({
      port,
      hostname: "127.0.0.1",
      socket: {
        open(socket) {
          events.push("open");
        },
        connectError(socket, error) {
          events.push("connectError");
        },
        close(socket) {
          events.push("close");
        },
        data(socket, data) {},
      },
    }).then(
      () => null,
      error => errorShape(error),
    );

    expect({ events, rejection }).toEqual({ events: ["connectError"], rejection: refusedShape });
  });

  it("should connect directly when using an ip address", async () => {
    using server = Bun.listen({
      port: 0,
      hostname: "127.0.0.1",
      socket: {
        open(socket) {
          socket.end("Hello");
        },
        data(socket, data) {},
      },
    });

    const { resolve, promise } = Promise.withResolvers<void>();

    let opens = 0;
    let connectErrors = 0;
    let received = "";
    await Bun.connect({
      port: server.port,
      hostname: "127.0.0.1",
      socket: {
        open(socket) {
          opens++;
        },
        connectError(socket, error) {
          connectErrors++;
        },
        close(socket) {
          resolve();
        },
        data(socket, data) {
          received += data.toString();
        },
      },
    });

    await promise;
    expect({ opens, connectErrors, received }).toEqual({ opens: 1, connectErrors: 0, received: "Hello" });
  });

  it("should not call drain before handshake", async () => {
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        data() {},
        error() {},
      },
    });
    const { promise, resolve } = Promise.withResolvers<{ success: boolean; authorized: boolean }>();
    let handshook = false;
    let drainsBeforeHandshake = 0;
    using socket = await Bun.connect({
      hostname: "127.0.0.1",
      tls: { ca: tls.cert },
      port: server.port,
      socket: {
        drain() {
          if (!handshook) drainsBeforeHandshake++;
        },
        handshake(socket, success) {
          handshook = true;
          resolve({ success, authorized: socket.authorized });
        },
        data() {},
      },
    });
    expect(await promise).toEqual({ success: true, authorized: true });
    expect(drainsBeforeHandshake).toBe(0);
    expect(socket.authorized).toBe(true);
  });
  // A server-side upgradeTLS handed only a SecureContext has no parsed tls
  // options to take requestCert/rejectUnauthorized from, so the per-socket
  // verify mode has to come from the context. Clearing it there would silently
  // stop the server from sending a CertificateRequest.
  it("upgradeTLS with only a secureContext keeps the context's verify mode", async () => {
    const secureContext = createSecureContext({
      cert: tls.cert,
      key: tls.key,
      ca: tls.cert,
      requestCert: true,
      rejectUnauthorized: true,
    } as TlsOptions);
    const { promise, resolve, reject } = Promise.withResolvers<string | null>();
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          socket.upgradeTLS({
            tls: true,
            secureContext: (secureContext as any).context,
            isServer: true,
            data: {},
            socket: {
              handshake(tlsSocket) {
                // An empty object means the client sent no certificate.
                resolve(tlsSocket.getPeerCertificate()?.subject?.CN ?? null);
              },
              data() {},
              close() {},
              error(_s, err) {
                reject(err);
              },
            },
          } as Bun.TLSUpgradeOptions<{}>);
        },
        data() {},
        close() {},
        error() {},
      },
    });
    try {
      // The client only sends its certificate if the server asked for one.
      const client = tlsConnect({
        port: server.port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
        cert: tls.cert,
        key: tls.key,
      });
      client.on("error", () => {});
      expect(await promise).toBe("server-bun");
      client.destroy();
    } finally {
      server.stop(true);
    }
  });

  it("upgradeTLS handles errors", async () => {
    using server = Bun.serve({
      port: 0,
      tls,
      async fetch(req) {
        return new Response("Hello World");
      },
    });
    let body = "";
    let rawBody = Buffer.alloc(0);

    for (let i = 0; i < 100; i++) {
      const socket = await Bun.connect({
        hostname: "localhost",
        port: server.port!,
        socket: {
          data(socket, data) {
            rawBody = Buffer.concat([rawBody, data]);
          },
          close() {},
          error(err) {},
        },
      });

      const handlers = {
        data: Buffer.from("GET / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n"),
        socket: {
          data: jest.fn(),
          close: jest.fn(),
          drain: jest.fn(),
          error: jest.fn(),
          open: jest.fn(),
        },
      };
      expect(() =>
        socket.upgradeTLS({
          ...handlers,
          tls: {
            ca: "invalid certificate!",
          },
        }),
      ).toThrow(
        expect.objectContaining({
          code: "ERR_BORINGSSL",
        }),
      );

      expect(() =>
        socket.upgradeTLS({
          ...handlers,
          tls: {
            cert: "invalid certificate!",
          },
        }),
      ).toThrow(
        expect.objectContaining({
          code: "ERR_OSSL_PEM_NO_START_LINE",
        }),
      );

      expect(() =>
        socket.upgradeTLS({
          ...handlers,
          tls: {
            ...tls,
            key: "invalid key!",
          },
        }),
      ).toThrow(
        expect.objectContaining({
          code: "ERR_OSSL_PEM_NO_START_LINE",
        }),
      );

      expect(() =>
        socket.upgradeTLS({
          ...handlers,
          tls: {
            ...tls,
            key: "invalid key!",
            cert: "invalid cert!",
          },
        }),
      ).toThrow(
        expect.objectContaining({
          code: "ERR_OSSL_PEM_NO_START_LINE",
        }),
      );

      expect(handlers.socket.close).not.toHaveBeenCalled();
      expect(handlers.socket.error).not.toHaveBeenCalled();
      expect(handlers.socket.data).not.toHaveBeenCalled();
      expect(handlers.socket.drain).not.toHaveBeenCalled();
      expect(handlers.socket.open).not.toHaveBeenCalled();
      socket.end();
    }
    Bun.gc(true);
  }, 20_000); // only needed in debug mode
  it("should be able to upgrade to TLS", async () => {
    using server = Bun.serve({
      port: 0,
      tls,
      async fetch(req) {
        return new Response("Hello World");
      },
    });
    for (let i = 0; i < 50; i++) {
      const { promise: tlsSocketPromise, resolve, reject } = Promise.withResolvers();
      const { promise: rawSocketPromise, resolve: rawSocketResolve, reject: rawSocketReject } = Promise.withResolvers();
      {
        let body = "";
        let rawBody = Buffer.alloc(0);
        const socket = await Bun.connect({
          hostname: "localhost",
          port: server.port!,
          socket: {
            data(socket, data) {
              rawBody = Buffer.concat([rawBody, data]);
            },
            close() {
              rawSocketResolve(rawBody);
            },
            error(err) {
              rawSocketReject(err);
            },
          },
        });
        const result = socket.upgradeTLS({
          data: Buffer.from("GET / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n"),
          tls: { ...tls, ca: tls.cert },
          socket: {
            data(socket, data) {
              body += data.toString("utf8");
              if (body.includes("\r\n\r\n")) {
                socket.end();
              }
            },
            close() {
              resolve(body);
            },
            drain(socket) {
              while (socket.data.byteLength > 0) {
                const written = socket.write(socket.data);
                if (written === 0) {
                  break;
                }
                socket.data = socket.data.slice(written);
              }
              socket.flush();
            },
            error(err) {
              reject(err);
            },
          },
        });

        const [raw, tls_socket] = result;
        expect(raw).toBeDefined();
        expect(tls_socket).toBeDefined();
      }
      const [tlsData, rawData] = await Promise.all([tlsSocketPromise, rawSocketPromise]);
      const [head, responseBody] = (tlsData as string).split("\r\n\r\n");
      const [statusLine, ...headerLines] = head.split("\r\n");
      const headers = Object.fromEntries(
        headerLines.map(line => {
          const colon = line.indexOf(":");
          return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
        }),
      );
      expect({ statusLine, contentLength: headers["content-length"], responseBody }).toEqual({
        statusLine: "HTTP/1.1 200 OK",
        contentLength: "11",
        responseBody: "Hello World",
      });
      // The raw socket only sees ciphertext.
      expect((rawData as Buffer).byteLength).toBeGreaterThanOrEqual(1980);
    }
  });
  it("upgradeTLS feeds the initialData bytes captured at call time", async () => {
    const handshake = Promise.withResolvers<void>();
    const echoed = Promise.withResolvers<string>();
    const serverTls = { key: tls.key, cert: tls.cert };
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open() {},
        data(raw, chunk) {
          raw.upgradeTLS({
            isServer: true,
            initialData: chunk,
            get tls() {
              chunk.fill(0);
              return serverTls;
            },
            socket: {
              open() {},
              data(secure: Socket, payload: Buffer) {
                secure.write(payload);
              },
              error(_secure: Socket, err: Error) {
                handshake.reject(err);
                echoed.reject(err);
              },
              close() {
                handshake.reject(new Error("server socket closed before the echo completed"));
                echoed.reject(new Error("server socket closed before the echo completed"));
              },
            },
          } as any);
        },
        error(_raw, err) {
          handshake.reject(err);
          echoed.reject(err);
        },
        close() {},
      },
    });
    const client = await Bun.connect({
      hostname: "127.0.0.1",
      port: listener.port,
      tls: { rejectUnauthorized: false },
      socket: {
        open() {},
        handshake(socket, success, authorizationError) {
          if (!success) {
            handshake.reject(authorizationError);
            return;
          }
          handshake.resolve();
          socket.write("ping");
        },
        data(_socket, payload) {
          echoed.resolve(payload.toString());
        },
        error(_socket, err) {
          handshake.reject(err);
          echoed.reject(err);
        },
        connectError(_socket, err) {
          handshake.reject(err);
          echoed.reject(err);
        },
        close() {
          handshake.reject(new Error("client socket closed before the echo completed"));
          echoed.reject(new Error("client socket closed before the echo completed"));
        },
      },
    });
    try {
      await handshake.promise;
      expect(await echoed.promise).toBe("ping");
    } finally {
      client.end();
    }
  });
  it("does not use-after-free when upgradeTLS is called synchronously inside the open handler", async () => {
    // https://github.com/oven-sh/bun/issues/33387
    // Calling upgradeTLS from inside the socket's own open callback transfers
    // the per-connection Handlers (and its OWNS_HANDLERS free) to the raw TLS
    // twin while the in-flight open scope still holds that same pointer. The
    // scope used to free it on exit, then the twin double-freed it at GC.
    using dir = tempDir("upgrade-tls-in-open", {
      "fixture.mjs": `
import net from "node:net";

const server = net.createServer(sock => { sock.on("error", () => {}); sock.on("data", () => {}); });
await new Promise(res => server.listen(0, "127.0.0.1", res));
const port = server.address().port;

const TLS = {
  socket: { open() {}, data() {}, error() {}, close() {}, handshake() {}, end() {}, timeout() {}, drain() {} },
  tls: { rejectUnauthorized: false, servername: "localhost" },
};

let done = 0;
// The UAF fires at the first Bun.gc(true) that finalizes a raw twin whose
// handlers the open scope freed; a small workload triggers it deterministically
// (the unfixed binary segfaults well before completing).
const TOTAL = 64, CONCURRENCY = 16;

function oneCycle() {
  return new Promise(resolve => {
    let settled = false;
    const fin = () => { if (settled) return; settled = true; resolve(); };
    Bun.connect({
      hostname: "127.0.0.1", port,
      socket: {
        open(sock) {
          try {
            const result = sock.upgradeTLS(TLS);
            if (result) { const [raw, tls] = result; try { tls.end(); } catch {} try { raw.end(); } catch {} }
          } catch {}
          try { sock.end(); } catch {}
          fin();
        },
        connectError() { fin(); }, error() { fin(); }, close() { fin(); }, data() {},
      },
    });
  });
}
async function worker() { while (done < TOTAL) { done++; await oneCycle(); if (done % 8 === 0) Bun.gc(true); } }
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
Bun.gc(true); server.close();
console.log("completed", done, "cycles without crashing");
`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout, stderr }).toEqual({ stdout: "completed 64 cycles without crashing\n", stderr: "" });
    expect(exitCode).toBe(0);
  }, 30_000); // subprocess + debug/ASAN startup is slow
});

it.concurrent.skipIf(isWindows)(
  "should not crash when a socket from a file descriptor is closed after opening",
  async () => {
    const [server, client] = createSocketPair();
    const opened = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const open = jest.fn(() => opened.resolve());
    const close = jest.fn(() => closed.resolve());
    const data = jest.fn();
    {
      await Bun.connect({
        fd: server,
        socket: {
          open,
          close,
          data,
        },
      } as any);
      Bun.gc(true);
      await opened.promise;
      closeSync(client);
      Bun.gc(true);
    }

    // Closing the peer end makes the adopted fd read EOF and close.
    await closed.promise;
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(data).toHaveBeenCalledTimes(0);
  },
);

it.skipIf(isWindows).each(["close", "end"] as const)(
  "upgradeTLS() closes both halves when open() throws while %s() waits for the peer",
  async method => {
    const [fd, peer] = createSocketPair();
    const closed = Promise.withResolvers<void>();
    const tcp = await Bun.connect({ fd, socket: { data() {}, close: () => closed.resolve() } } as any);
    // Fill the send buffer, so that the TLS close has to wait.
    for (const chunk of [Buffer.alloc(65536), Buffer.alloc(1)]) while (tcp.write(chunk) > 0);
    const [raw, secure] = tcp.upgradeTLS({
      tls: { rejectUnauthorized: false },
      socket: {
        open(socket) {
          socket.write("hello");
          socket[method]();
          throw new Error("open");
        },
        handshake() {},
        data() {},
        error() {},
      },
    });
    closeSync(peer);
    await closed.promise;
    expect([raw.readyState, secure.readyState, raw.getCipher()]).toEqual([-1, -1, undefined]);
  },
);

// Keep the two object-count checks serial. They count live sockets, so no other test can run alongside them.
it("should not leak memory", async () => {
  // assert we don't leak the sockets
  // we expect 1 or 2 because that's the prototype / structure.
  // FIXME(module-loader): the C++ module map keeps the test file's module
  // record (and thus its environment / closures) alive for the lifetime of
  // the process; on Windows this pins one extra TCPSocket past GC. Widen the
  // Windows threshold by one until we can reproduce locally.
  await expectMaxObjectTypeCount(expect, "Listener", 2);
  await expectMaxObjectTypeCount(expect, "TCPSocket", isWindows ? 4 : 2);
  await expectMaxObjectTypeCount(expect, "TLSSocket", isWindows ? 4 : 2);
});

it("should not leak memory when connect() fails again", async () => {
  await expectMaxObjectTypeCount(expect, "TCPSocket", 5, 50);
});

it.concurrent("should throw on empty hostname from truthy non-string value", () => {
  const socket = { data() {}, open() {}, close() {} };
  // A truthy value whose toString() returns "" should throw, not crash
  for (const hostname of [[], new String("")]) {
    expect(() => Bun.listen({ hostname: hostname as any, port: 0, socket })).toThrow('Expected a non-empty "hostname"');
    expect(() => Bun.connect({ hostname: hostname as any, port: 0, socket })).toThrow(
      'Expected a non-empty "hostname"',
    );
  }
});

it.concurrent("should throw on empty unix path from truthy non-string value", () => {
  const socket = { data() {}, open() {}, close() {} };
  // unix uses a strict string type in bindgen, so non-string values are rejected before
  // reaching the empty-string check — the error message differs from hostname
  expect(() => Bun.listen({ unix: [] as any, socket })).toThrow("SocketOptions.unix must be a string");
  expect(() => Bun.connect({ unix: [] as any, socket })).toThrow("SocketOptions.unix must be a string");
});

it.skipIf(isWindows)("listen() reports the errno of a socket() that fails", async () => {
  using dir = tempDir("listen-socket-errno", {
    "listen.js": /* js */ `
      const fs = require("fs");
      // Hold every descriptor, so that socket() fails with EMFILE.
      const held = [];
      try {
        for (;;) held.push(fs.openSync(process.execPath, "r"));
      } catch (e) {
        if (e.code !== "EMFILE") throw e;
      }
      const out = {};
      for (const options of [{ hostname: "127.0.0.1", port: 0 }, { unix: "listen.sock" }]) {
        try {
          Bun.listen({ ...options, socket: { data() {} } }).stop(true);
          out[options.unix ?? options.hostname] = "listening";
        } catch (e) {
          out[options.unix ?? options.hostname] = { code: e.code, syscall: e.syscall, address: e.address };
        }
      }
      for (const fd of held) fs.closeSync(fd);
      console.log(JSON.stringify(out));
    `,
  });
  await using proc = spawn({
    cmd: ["/bin/sh", "-c", 'ulimit -n 128 && exec "$@"', "sh", bunExe(), "listen.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout && JSON.parse(stdout), stderr, exitCode }).toEqual({
    stdout: {
      "127.0.0.1": { code: "EMFILE", syscall: "listen", address: "127.0.0.1" },
      "listen.sock": { code: "EMFILE", syscall: "listen", address: "listen.sock" },
    },
    stderr: "",
    exitCode: 0,
  });
});

describe.each([
  ["entries", () => [tls, { serverName: "a.test", ...tls }]],
  ["empty", () => []],
  ["Proxy around an array", () => new Proxy([tls], {})],
])("tls option is an array (%s)", (_label, makeTls) => {
  const socket = { data() {}, open() {}, close() {} };
  const message = "TLSOptions must be an object";

  it("Bun.listen throws instead of starting a plaintext listener", () => {
    expect(() => Bun.listen({ hostname: "127.0.0.1", port: 0, tls: makeTls() as any, socket })).toThrow(message);
  });

  it("Bun.connect throws instead of opening a plaintext connection", () => {
    expect(() => Bun.connect({ hostname: "127.0.0.1", port: 1, tls: makeTls() as any, socket })).toThrow(message);
  });

  it("upgradeTLS throws", async () => {
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
    const raw = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket });
    try {
      expect(() => raw.upgradeTLS({ tls: makeTls() as any, socket })).toThrow(message);
    } finally {
      raw.terminate();
    }
  });

  it("fetch rejects", async () => {
    await expect(fetch("https://127.0.0.1:1/", { tls: makeTls() as any })).rejects.toThrow(message);
  });
});

it.concurrent("reading .listener on a closed client socket does not use-after-free handlers", async () => {
  // Client-mode Handlers is heap-allocated per-connect and freed in
  // markInactive once the socket closes. `socket.listener` read
  // `handlers.mode` through the dangling pointer before the isDetached()
  // check. Run in a subprocess so the ASAN abort is observable as a
  // non-zero exit instead of killing the test runner.
  await using proc = spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { promise: closed, resolve: onClosed } = Promise.withResolvers();
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open(s) { s.end(); },
            data() {},
          },
        });
        const client = await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          socket: {
            data() {},
            close() { onClosed(); },
          },
        });
        await closed;
        server.stop(true);
        // The close callback resolves while native onClose is still on the
        // stack; markInactive (which frees the client Handlers) runs in the
        // deferred unwind after scope.exit() drains this microtask. Hop one
        // event-loop turn so the free has actually happened.
        await new Promise(r => setImmediate(r));
        console.log("listener:" + client.listener);
      `,
    ],
    env: {
      ...bunEnv,
      // llvm-symbolizer on the debug binary takes several seconds; the raw
      // ASAN report line + exit code are enough to flag the regression.
      ASAN_OPTIONS: "allow_user_segv_handler=1:disable_coredump=0:symbolize=0",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("listener:undefined\n");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

it.concurrent("reading fd of a TLS listener should not crash", () => {
  using listener = Bun.listen({
    hostname: "localhost",
    port: 0,
    socket: { data() {}, open() {}, close() {} },
    tls: { passphrase: "abc" },
  });
  expect(typeof (listener as any).fd).toBe("number");
  expect((listener as any).fd).toBeGreaterThanOrEqual(0);
});

it.concurrent("getServername on a closed TLS socket should not crash", async () => {
  using listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    socket: {
      data() {},
      open() {},
      close() {},
    },
  });

  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  const client = await Bun.connect({
    hostname: "127.0.0.1",
    port: listener.port,
    tls: { ...tls, rejectUnauthorized: false },
    socket: {
      data() {},
      open() {},
      handshake(socket) {
        socket.end();
      },
      close(socket) {
        // The underlying SSL* is already gone by the time close fires;
        // getServername must return undefined rather than deref a null SSL*.
        try {
          resolve(socket.getServername());
        } catch (e) {
          reject(e);
        }
      },
      error(_socket, err) {
        reject(err);
      },
    },
  });

  expect(await promise).toBeUndefined();
  expect(client.getServername()).toBeUndefined();
});

it("reload() of a stopped listener says that the listener is closed", () => {
  const socket = { data() {} };
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
  listener.stop();
  expect(() => listener.reload({ socket })).toThrow("Listener is closed");
});

it("getPeerCertificate and exportKeyingMaterial accept undefined for optional arguments", async () => {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket: { data() {} } });
  const socket = await connect({
    hostname: "127.0.0.1",
    port: listener.port,
    tls: { rejectUnauthorized: false },
    socket: {
      data() {},
      handshake: () => resolve(),
      error: (_, error) => reject(error),
      close: () => reject(new Error("closed before the handshake")),
    },
  });
  try {
    await promise;
    expect(socket.getPeerCertificate(undefined)).toEqual(socket.getPeerCertificate());
    expect(socket.exportKeyingMaterial(8, "label", undefined)).toEqual(socket.exportKeyingMaterial(8, "label"));
  } finally {
    socket.end();
  }
});

it("exportKeyingMaterial does not report an earlier BoringSSL failure", async () => {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket: { data() {} } });
  const socket = await connect({
    hostname: "127.0.0.1",
    port: listener.port,
    tls: { rejectUnauthorized: false },
    socket: {
      data() {},
      handshake: () => resolve(),
      error: (_, error) => reject(error),
      close: () => reject(new Error("closed before the handshake")),
    },
  });
  try {
    await promise;
    putBoringSSLErrorForTesting();
    expect(() => socket.exportKeyingMaterial(1_000_000, "label")).toThrow(
      expect.objectContaining({ message: "OpenSSL OUTPUT_TOO_LARGE via OPENSSL_internal HKDF functions" }),
    );
  } finally {
    socket.end();
  }
});

it.concurrent(
  "exportKeyingMaterial with a context whose toPrimitive terminates the socket does not use-after-free",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
      const tls = ${JSON.stringify(tls)};
      const listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls,
        socket: { data() {}, open() {}, close() {} },
      });
      const { promise, resolve } = Promise.withResolvers();
      await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: { ...tls, rejectUnauthorized: false },
        socket: {
          data() {},
          open() {},
          handshake(s) {
            const ctx = Object.assign(new String("ctx"), {
              [Symbol.toPrimitive]() { s.terminate(); Bun.gc(true); return "ctx"; },
            });
            let result;
            try {
              result = String(s.exportKeyingMaterial(32, "EXPORTER-test", ctx));
            } catch (e) {
              result = "threw: " + e.message;
            }
            resolve(result);
          },
          close() {},
          error() {},
        },
      });
      console.log(await promise);
      listener.stop(true);
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "undefined\n", stderr: "" });
    expect(exitCode).toBe(0);
  },
);

it.concurrent(
  "TLS client: flush() after end() does not double-teardown before deferred onClose",
  async () => {
    // `end()` on a TLS client sends close_notify and defers the raw close until the
    // peer replies, leaving `is_active` set so the eventual onClose can release the
    // Handlers. A `flush()` in that window must not re-enter markInactive and free
    // the Handlers early — when the peer's close_notify then arrives, onClose would
    // deref freed memory (ASAN heap-use-after-free). Run in a subprocess so an ASAN
    // abort surfaces as a clean test failure rather than taking down the runner.
    using dir = tempDir("tls-flush-after-end", {
      "run.ts": `
      const tls = JSON.parse(process.env.TLS_JSON!);

      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls,
        socket: {
          open() {},
          data() {},
          // reply to the client's close_notify so its deferred onClose fires
          end(s) { s.end(); },
          close() {},
          error() {},
        },
      });

      const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
      const { promise: handshook, resolve: onHandshook } = Promise.withResolvers<void>();

      const client = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ...tls, ca: tls.cert },
        socket: {
          handshake() { onHandshook(); },
          data() {},
          close() { onClosed(); },
          error() { onClosed(); },
        },
      });

      await handshook;
      client.end("x");
      // Previously this re-entered markInactive while the TLS raw close was
      // still deferred, freeing *Handlers before onClose ran.
      client.flush();
      client.flush();
      await closed;
      console.log("OK");
    `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.ts"],
      env: { ...bunEnv, TLS_JSON: JSON.stringify(tls) },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("OK");
    expect(exitCode).toBe(0);
  },
  30_000,
); // debug subprocess startup + ASAN symbolication on failure is slow

it.concurrent(
  "writing to an established TLS socket from another TLS client's open() does not divert either connection",
  async () => {
    // Proxy-style flow: an inbound TLS connection is already established, then an
    // outbound TLS client is opened and its open() callback synchronously writes a
    // status frame back to the inbound socket. The outbound socket's handshake must
    // still be sent to *its own* upstream server (so it completes and the proxy can
    // report "upstream-ready"), and the inbound client's TLS stream must only ever
    // carry the proxy's application data — never bytes belonging to the outbound
    // connection. Previously the per-loop SSL output target was not re-pointed after
    // the open() dispatch, so the outbound handshake bytes landed in the inbound
    // client's stream, corrupting its session and stalling the outbound connection.
    const { promise: clientResult, resolve: resolveClientResult } = Promise.withResolvers<{
      outcome: string;
      received: string;
    }>();

    let clientReceived = "";

    // Upstream TLS server the proxy connects out to.
    const upstream = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        open() {},
        data() {},
        close() {},
        error() {},
      },
    });

    let outbound: Socket | undefined;
    let inboundRequest = "";

    // Proxy: TLS server that, when the inbound client asks, opens an outbound TLS
    // connection and writes to the inbound socket from the outbound open() callback.
    const proxy = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        open() {},
        async data(inbound, chunk) {
          inboundRequest += chunk.toString();
          if (!inboundRequest.includes("CONNECT\n") || outbound) return;
          outbound = await Bun.connect({
            hostname: "127.0.0.1",
            port: upstream.port,
            tls: { ...tls, rejectUnauthorized: false },
            socket: {
              open() {
                // Writes to the already-established inbound TLS socket while the
                // outbound socket's own handshake has not been flushed to the wire yet.
                inbound.write("hello-from-proxy\n");
              },
              handshake(_socket, success) {
                inbound.write(success ? "upstream-ready\n" : "upstream-handshake-failed\n");
              },
              data() {},
              close() {},
              error() {},
            },
          });
        },
        close() {},
        error() {},
      },
    });

    let client: Socket | undefined;
    try {
      // Inbound client talking TLS to the proxy.
      client = await Bun.connect({
        hostname: "127.0.0.1",
        port: proxy.port,
        tls: { ...tls, rejectUnauthorized: false },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("CONNECT\n");
          },
          data(_socket, chunk) {
            clientReceived += chunk.toString();
            if (clientReceived.includes("upstream-ready\n") || clientReceived.includes("upstream-handshake-failed\n")) {
              resolveClientResult({ outcome: "ok", received: clientReceived });
            }
          },
          close() {
            resolveClientResult({ outcome: "closed", received: clientReceived });
          },
          error(_socket, err) {
            resolveClientResult({ outcome: `error: ${err}`, received: clientReceived });
          },
        },
      });

      // The inbound client's TLS session stays intact (no error/close) and sees
      // exactly the proxy's two status frames, and the outbound handshake reached
      // its own upstream server — otherwise "upstream-ready" is never produced.
      expect(await clientResult).toEqual({
        outcome: "ok",
        received: "hello-from-proxy\nupstream-ready\n",
      });
    } finally {
      client?.end();
      outbound?.end();
      proxy.stop(true);
      upstream.stop(true);
    }
  },
  30_000,
);

it.concurrent(
  "TLS mid-read boundary dispatch: writing to another TLS socket from data() does not corrupt the rest of the stream",
  async () => {
    // When SSL_read fills the per-loop 512KiB output buffer exactly, uSockets
    // dispatches that chunk to the data() callback mid-read and then continues
    // decrypting the rest of the same TCP read. If the callback does TLS work on
    // another socket on the same loop (here: write() to a second TLS client),
    // the per-loop ssl_read_input/offset/length and ssl_socket must be restored
    // afterwards — otherwise the remaining ciphertext is dropped and the stream
    // desyncs (bad record MAC / truncated payload).
    const BOUNDARY_CHUNK = 512 * 1024;
    const PAYLOAD_SIZE = 12 * 1024 * 1024;
    const block = Buffer.alloc(64 * 1024);
    for (let i = 0; i < block.length; i++) block[i] = i & 0xff;
    const payload = Buffer.concat(Array(PAYLOAD_SIZE / block.length).fill(block));
    const expectedHash = new Bun.CryptoHasher("sha256").update(payload).digest("hex");

    const downloadDone = Promise.withResolvers<string>();
    const sideReceived = Promise.withResolvers<void>();

    // Server that streams the 12MiB payload once the client asks for it.
    let sent = 0;
    const pump = (socket: Socket) => {
      while (sent < payload.length) {
        const written = socket.write(payload.subarray(sent, Math.min(sent + 1024 * 1024, payload.length)));
        if (written <= 0) break;
        sent += written;
      }
      socket.flush();
    };
    const payloadServer = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        open() {},
        data(socket) {
          pump(socket);
        },
        drain(socket) {
          pump(socket);
        },
        close() {},
        error() {},
      },
    });

    // Second TLS server + client on the same loop; the download's data() handler
    // writes to this client from inside the boundary dispatch.
    const sideServer = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        open() {},
        data() {
          sideReceived.resolve();
        },
        close() {},
        error() {},
      },
    });

    let sideSocket: Socket | undefined;
    let downloadSocket: Socket | undefined;
    const hasher = new Bun.CryptoHasher("sha256");
    let receivedBytes = 0;
    let boundaryChunks = 0;
    const sideWrites: number[] = [];
    const sideHandshake = Promise.withResolvers<void>();

    try {
      sideSocket = await Bun.connect({
        hostname: "127.0.0.1",
        port: sideServer.port,
        tls: { ...tls, rejectUnauthorized: false },
        socket: {
          open() {},
          handshake(_socket, success, authorizationError) {
            if (success) sideHandshake.resolve();
            else sideHandshake.reject(authorizationError ?? new Error("side handshake failed"));
          },
          data() {},
          close() {},
          error(_socket, err) {
            sideHandshake.reject(err);
          },
        },
      });
      // connect() resolves when the TCP connection opens. write() returns 0 until the handshake completes.
      await sideHandshake.promise;

      downloadSocket = await Bun.connect({
        hostname: "127.0.0.1",
        port: payloadServer.port,
        tls: { ...tls, rejectUnauthorized: false },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("GO\n");
          },
          data(_socket, chunk) {
            hasher.update(chunk);
            receivedBytes += chunk.byteLength;

            const isBoundary = chunk.byteLength === BOUNDARY_CHUNK;
            if (isBoundary) boundaryChunks += 1;
            // Write to the second TLS socket from the boundary dispatch; if this
            // run never produces an exact 512KiB chunk, fall back to writing on
            // every data event so the re-entrancy is still exercised.
            if (isBoundary || boundaryChunks === 0) {
              sideWrites.push(sideSocket!.write("ping\n"));
            }

            if (receivedBytes >= PAYLOAD_SIZE) {
              downloadDone.resolve("done");
            }
          },
          close() {
            downloadDone.resolve(`closed after ${receivedBytes} bytes`);
          },
          error(_socket, err) {
            downloadDone.resolve(`error: ${err} after ${receivedBytes} bytes`);
          },
        },
      });

      expect(await downloadDone.promise).toBe("done");
      expect(receivedBytes).toBe(PAYLOAD_SIZE);
      expect(hasher.digest("hex")).toBe(expectedHash);
      // write() returns 0 when it buffers the bytes instead of sending them.
      expect(sideWrites.length).toBeGreaterThan(0);
      expect(sideWrites.filter(written => written !== "ping\n".length)).toEqual([]);
      await sideReceived.promise;
    } finally {
      downloadSocket?.end();
      sideSocket?.end();
      payloadServer.stop(true);
      sideServer.stop(true);
    }
  },
  60_000,
);

// write() reports how many bytes it took, and the caller may send anything next: the peer must get
// exactly the reported bytes, then the next write. While one TLS socket holds the unsent rest of a
// batch, the other TLS sockets of the loop send record by record, which is the path under test.
describe("TLS write() that ends short while another TLS socket is stalled", () => {
  const STEP = 1024 * 1024;
  const FIRST = 0x61;
  const OTHER = 0x62;
  type Next = "end" | "shutdown" | { bytes: Buffer; fragment?: "while unsent" | "once sent" };
  type Pair = { stalled: boolean };

  // Writes `step` until a write is short. Returns the sum write() reported.
  function fill(socket: Socket<Pair>, step: Buffer) {
    let total = 0;
    for (let wrote = step.length; wrote === step.length && total < 64 * STEP;) {
      wrote = socket.write(step);
      total += Math.max(wrote, 0);
    }
    return total;
  }

  async function shortWriteThen(next: Next, { accepted = false, maxVersion = 0 } = {}) {
    const step = Buffer.alloc(STEP, FIRST);
    const stalledStep = Buffer.alloc(STEP, 0x7a);
    const stalledFilled = Promise.withResolvers<void>();
    const written = Promise.withResolvers<Socket<Pair>>();
    const reportedArrived = Promise.withResolvers<void>();
    const peerClosed = Promise.withResolvers<void>();
    const received = { length: 0, otherStartsAt: -1, firstEndsAt: -1 };
    const sockets: Socket<Pair>[] = [];
    let reported = -1;
    let sent = -1;

    const sendRest = (socket: Socket<Pair>, bytes: Buffer) => {
      while (sent < bytes.length) {
        const wrote = socket.write(bytes.subarray(sent));
        if (wrote <= 0) return;
        sent += wrote;
      }
      socket.end();
    };
    const writer = {
      handshake(socket: Socket<Pair>) {
        if (socket.data.stalled) {
          fill(socket, stalledStep);
          return stalledFilled.resolve();
        }
        reported = fill(socket, step);
        if (next === "end") socket.end();
        else if (next === "shutdown") socket.shutdown();
        else if (next.fragment === "while unsent") socket.setMaxSendFragment(512);
        written.resolve(socket);
      },
      drain(socket: Socket<Pair>) {
        if (socket.data.stalled) fill(socket, stalledStep);
        else if (typeof next === "object" && sent !== -1) sendRest(socket, next.bytes);
      },
    };
    const reader = {
      data(socket: Socket<Pair>, chunk: Buffer) {
        if (socket.data.stalled) return socket.pause();
        const otherStart = chunk.indexOf(OTHER);
        if (otherStart !== -1 && received.otherStartsAt === -1) received.otherStartsAt = received.length + otherStart;
        const firstEnd = chunk.lastIndexOf(FIRST);
        if (firstEnd !== -1) received.firstEndsAt = received.length + firstEnd;
        received.length += chunk.length;
        if (received.length >= reported) reportedArrived.resolve();
      },
      close(socket: Socket<Pair>) {
        if (!socket.data.stalled) peerClosed.resolve();
      },
    };
    const opened = new Set<object>();
    const side = (handlers: typeof writer | typeof reader) => ({
      data() {},
      error() {},
      ...handlers,
      open(socket: Socket<Pair>) {
        // The first connection is the stalled pair. Its reader opens after the handshake, maybe after the next writer.
        socket.data ??= { stalled: !opened.has(handlers) };
        opened.add(handlers);
        sockets.push(socket);
      },
    });
    using server = Bun.listen<Pair>({
      hostname: "127.0.0.1",
      port: 0,
      tls: { ...tls, maxVersion } as Bun.TLSOptions,
      socket: side(accepted ? writer : reader),
    });
    const connect = () =>
      Bun.connect<Pair>({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: tls.cert },
        socket: side(accepted ? reader : writer),
      });
    try {
      await connect();
      await stalledFilled.promise;
      await connect();
      const socket = await written.promise;
      if (typeof next === "object") {
        // Every reported byte has arrived, so the socket is idle again and takes a write.
        await reportedArrived.promise;
        if (next.fragment === "once sent") socket.setMaxSendFragment(512);
        sent = socket.write(next.bytes);
        expect(sent).toBeGreaterThan(0);
        sendRest(socket, next.bytes);
      }
      await peerClosed.promise;
      return { reported, received };
    } finally {
      for (const socket of sockets) socket.terminate();
    }
  }

  it.each([
    ["other data arrives byte for byte", 256 * 1024, {}],
    ["other data arrives byte for byte (accepted socket, TLS 1.2)", 256 * 1024, { accepted: true, maxVersion: 0x0303 }],
    ["less than one TLS record is sent", 100, {}],
  ])("a later write of %s", async (_, length, options) => {
    const { reported, received } = await shortWriteThen({ bytes: Buffer.alloc(length, OTHER) }, options);
    expect(received).toEqual({ length: reported + length, otherStartsAt: reported, firstEndsAt: reported - 1 });
  });

  it.each(["while unsent", "once sent"] as const)(
    "the stream continues after setMaxSendFragment() %s",
    async fragment => {
      const length = 64 * 1024;
      const { reported, received } = await shortWriteThen({ bytes: Buffer.alloc(length, FIRST), fragment });
      expect(received).toEqual({ length: reported + length, otherStartsAt: -1, firstEndsAt: reported + length - 1 });
    },
  );

  it.each(["end", "shutdown"] as const)("%s() in the same tick sends every reported byte first", async next => {
    const { reported, received } = await shortWriteThen(next);
    expect(received).toEqual({ length: reported, otherStartsAt: -1, firstEndsAt: reported - 1 });
  });
});

// After its close_notify a socket reads on until the peer's. A close ahead of that, over unread input, is a reset,
// and the kernel drops what it had not sent yet.
describe("TLS end() while the peer is still sending", () => {
  const upload = 8 * 1024 * 1024;
  const payload = Buffer.alloc(upload, "a");
  type Side = { total: number; reported: number; received: number; events: string[] };
  // Resolves with the side that ended and the side that was still sending. The kernel puts the close_notify off `refusals` times.
  // With `lastPartWaits`, write() reports all of it, and the kernel hasn't taken the last part when the socket ends.
  async function endWhilePeerSends(
    size: number,
    ender: "accepted" | "client",
    { refusals = 0, endsAgain = false, lastPartWaits = false } = {},
  ) {
    const lastPart = 128 * 1024;
    const done = Promise.withResolvers<void>();
    const sides: Side[] = [];
    const handlers = (total: number, finished: (socket: Socket, side: Side) => void) => {
      const side: Side = { total, reported: 0, received: 0, events: [] };
      sides.push(side);
      const pump = (socket: Socket) => {
        if (side.reported === total) return;
        while (side.reported < total) {
          const first = lastPartWaits && total === size ? total - lastPart : total;
          const wrote = socket.write(payload.subarray(side.reported, side.reported < first ? first : total));
          if (wrote <= 0) return;
          side.reported += wrote;
          if (side.reported === first && first < total) setSocketOptions(socket, 1, 4096);
        }
        finished(socket, side);
      };
      return {
        open: pump,
        drain: pump,
        data(socket: Socket, chunk: Buffer) {
          side.received += chunk.length;
          if (endsAgain && total === size && side.reported === total) socket.end();
        },
        end(socket: Socket) {
          side.events.push("end");
          if (side.reported === total) socket.end();
        },
        close(_socket: Socket, error?: Error) {
          side.events.push(error ? `close: ${(error as NodeJS.ErrnoException).code}` : "close");
          if (sides.every(({ events }) => events.at(-1)?.startsWith("close"))) done.resolve();
        },
      };
    };
    const ends = handlers(size, socket => {
      const fd: number = (socket as any).fd;
      if (refusals)
        socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", fd, repeat: refusals });
      socket.end();
    });
    const sends = handlers(upload, (socket, side) => void (side.events.includes("end") && socket.end()));
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      allowHalfOpen: ender === "client",
      socket: ender === "accepted" ? ends : sends,
    });
    try {
      await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: tls.cert },
        allowHalfOpen: ender === "accepted",
        socket: ender === "accepted" ? sends : ends,
      });
      await done.promise;
    } finally {
      if (refusals) socketFaultInjection.clear();
    }
    return sides;
  }

  it.each([
    ["that the kernel took at once", 1024 * 1024],
    ["that waited for the kernel", 4 * 1024 * 1024],
  ])("delivers a write %s", async (_name, size) => {
    const [accepted, client] = await endWhilePeerSends(size, "accepted");
    // The server has ended: whether it hears of the client's end ahead of the close is a matter of timing.
    expect({
      client: { received: client.received, events: client.events },
      server: { received: accepted.received, closed: accepted.events.at(-1) },
    }).toEqual({
      client: { received: size, events: ["end", "close"] },
      server: { received: upload, closed: "close" },
    });
  });

  describe.each(["accepted", "client"] as const)("from the %s socket that ends again in data()", ender => {
    it.each([
      ["that the kernel took", false],
      ["whose last part waits for the kernel", true],
    ])("delivers a write %s", async (_name, lastPartWaits) => {
      const size = 1024 * 1024;
      const [ended, sent] = await endWhilePeerSends(size, ender, { endsAgain: true, lastPartWaits });
      expect({
        ended: { received: ended.received, closes: ended.events.filter(event => event !== "end") },
        sent: { received: sent.received, events: sent.events },
      }).toEqual({
        ended: { received: upload, closes: ["close"] },
        sent: { received: size, events: ["end", "close"] },
      });
    });
  });

  // The close_notify waits for the kernel like the data ahead of it.
  describe.skipIf(!socketFaultInjection.available()).each(["accepted", "client"] as const)(
    "from the %s socket",
    ender => {
      it.each([
        { megabytes: 1, refusals: 1, again: "" },
        { megabytes: 4, refusals: 1, again: "" },
        { megabytes: 1, refusals: 3, again: "" },
        { megabytes: 4, refusals: 3, again: "" },
        { megabytes: 1, refusals: 100, again: ", and ends again in data()" },
        { megabytes: 4, refusals: 100, again: ", and ends again in data()" },
      ])("delivers $megabytes MiB and a close_notify that the kernel puts off $refusals time(s)$again", async row => {
        const size = row.megabytes * 1024 * 1024;
        const [ended, sent] = await endWhilePeerSends(size, ender, {
          refusals: row.refusals,
          endsAgain: row.again !== "",
        });
        expect({
          ended: { received: ended.received, closes: ended.events.filter(event => event !== "end") },
          sent: { received: sent.received, events: sent.events },
        }).toEqual({
          ended: { received: upload, closes: ["close"] },
          sent: { received: size, events: ["end", "close"] },
        });
      });
    },
  );
});

// A close must not cut off ciphertext that write() already reported, so it waits for the kernel to take
// it. The owner has let go by then: only the deadline (10 s, so the third sweep) ends the wait for such a peer.
it("a TLS close that waits for unsent ciphertext ends at a fixed deadline", async () => {
  const step = Buffer.alloc(1024 * 1024, "a");
  const probeStep = Buffer.alloc(64 * 1024, "p");
  // Tells whether the loop batches: the kernel refuses one send(), of a whole batch or of one record.
  const probeBatching = (socket: Socket) => {
    if (!socketFaultInjection.available()) return undefined;
    socketFaultInjection.set({ syscall: "send", action: "zero" });
    const wrote = socket.write(probeStep);
    refuseSilent();
    return wrote;
  };
  // Whether the kernel takes the rest after a while is the kernel's call, unless it's made to refuse. There is one rule at a time.
  let silentFd = -1;
  const refuseSilent = () => {
    if (!socketFaultInjection.available()) return;
    socketFaultInjection.clear();
    if (silentFd >= 0)
      socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", fd: silentFd, repeat: -1 });
  };
  const fdIsOpen = (fd: number) => {
    try {
      fstatSync(fd);
      return true;
    } catch {
      return false;
    }
  };

  // In the order they connect. Half-open: a peer that reads the close_notify does not answer it.
  const [PROBE, SILENT, DRIPPING, UNANSWERING, LATE, DESTROYED] = [0, 1, 2, 3, 4, 5];
  const peers: Socket<{ received: number }>[] = [];
  const lastPeerPaused = Promise.withResolvers<void>();
  const keepsReading = (peer: Socket<{ received: number }>) => peer === peers[PROBE] || peer === peers[UNANSWERING];
  using server = Bun.listen<{ received: number }>({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    allowHalfOpen: true,
    socket: {
      open(peer) {
        peer.data = { received: 0 };
        peers.push(peer);
        if (!keepsReading(peer)) peer.pause();
        if (peer === peers[DESTROYED]) lastPeerPaused.resolve();
      },
      data(peer, chunk) {
        peer.data.received += chunk.length;
        if (!keepsReading(peer)) peer.pause();
      },
    },
  });
  const connected = (handshake: (socket: Socket) => void, close = () => {}) =>
    Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: { ca: tls.cert },
      socket: { handshake, close, data() {}, timeout: () => void timeouts++ },
    });
  let timeouts = 0;
  const reported: number[] = [0];
  let sweeps = 0;
  const fill = (socket: Socket) => {
    let total = 0;
    for (let wrote = step.length; wrote === step.length; total += Math.max(wrote, 0)) wrote = socket.write(step);
    reported.push(total);
  };
  const missing = (peer: number) => reported[peer] - peers[peer].data.received;
  const end = (socket: Socket) => {
    // The owner's own timeout is over with its close.
    socket.timeout(1);
    socket.end();
  };
  const probeReady = Promise.withResolvers<Socket>();
  await connected(probeReady.resolve);
  const probe = await probeReady.promise;
  // The next sweep that isn't run from here is 4 s away now, and every wait below starts early in those 4 s.
  sweepSocketTimers(1);
  const closed: Promise<number>[] = [];
  for (const peer of [SILENT, DRIPPING, UNANSWERING]) {
    const { promise, resolve } = Promise.withResolvers<number>();
    closed.push(promise);
    await connected(
      socket => {
        fill(socket);
        if (peer === SILENT && socketFaultInjection.available()) silentFd = (socket as any).fd;
        refuseSilent();
        // A write that ends short leaves ciphertext unsent, and end() in the same tick finds it there.
        end(socket);
      },
      () => resolve(sweeps),
    );
  }
  const lateClosed = Promise.withResolvers<number>();
  closed.push(lateClosed.promise);
  const lateFilled = Promise.withResolvers<Socket>();
  await connected(
    socket => {
      fill(socket);
      lateFilled.resolve(socket);
    },
    () => lateClosed.resolve(sweeps),
  );
  const late = await lateFilled.promise;
  const destroyed = tlsConnect({ port: server.port, host: "127.0.0.1", ca: tls.cert });
  await Promise.all([once(destroyed, "secureConnect"), lastPeerPaused.promise]);
  const destroyedFd: number = (destroyed as any)._handle.fd;
  destroyed.write(Buffer.alloc(12 * step.length, "a"));
  // The close tries the unsent rest of the last record once more, and whether the kernel takes it by now is the kernel's call.
  const refuses = socketFaultInjection.available();
  if (refuses) socketFaultInjection.set({ syscall: "send", action: "zero", fd: destroyedFd, repeat: -1 });
  destroyed.destroy();
  const openAfterDestroy = fdIsOpen(destroyedFd);
  if (refuses) refuseSilent();
  await once(destroyed, "close");
  // With nothing ahead of it the close_notify goes out at once, and all that this close waits for is the reply of a
  // peer that doesn't read it.
  while (missing(LATE) > 0) {
    peers[LATE].resume();
    await Bun.sleep(1);
  }
  // With no timeout of the owner's that could end the wait by chance.
  late.end();

  try {
    const before = { fdIsOpen: openAfterDestroy, wrote: probeBatching(probe) };
    // Its peer reads everything, so this close needs no deadline.
    await closed[UNANSWERING - 1];
    while (sweeps < 6) {
      // A read of at most 512 KiB ahead of each of the first three sweeps, well short of what is left. Once they let the
      // unsent ciphertext out, the wait for that peer's close_notify is a second one. What a peer sends in place of its
      // close_notify puts nothing off.
      if (sweeps < 3) {
        const left = missing(DRIPPING);
        peers[DRIPPING].resume();
        peers[LATE].write("still here");
        for (let tries = 0; tries < 1000 && left > 0 && missing(DRIPPING) === left; tries++) await Bun.sleep(1);
      }
      sweeps++;
      sweepSocketTimers(1);
    }
    const closedAtSweep = await Promise.all(closed);
    const after = { fdIsOpen: fdIsOpen(destroyedFd), wrote: probeBatching(probe) };
    const batches = socketFaultInjection.available();
    // Whether the peers stalled their writers at all is up to the kernel's buffers.
    const measured = {
      reported,
      received: peers.map(peer => peer.data.received),
      closedAtSweep,
    };
    expect(
      {
        before,
        after,
        timeouts,
        cutShort: [missing(SILENT) > 0, missing(DRIPPING) > 0],
        atTheDeadline: [
          // Once the kernel has taken the rest, the wait for the peer's close_notify is a second one.
          closedAtSweep[SILENT - 1] >= 3 && closedAtSweep[SILENT - 1] <= (silentFd >= 0 ? 3 : 5),
          closedAtSweep[DRIPPING - 1] >= 3 && closedAtSweep[DRIPPING - 1] <= 6,
          closedAtSweep[LATE - 1] === 3,
        ],
        missing: missing(UNANSWERING),
      },
      JSON.stringify(measured),
    ).toEqual({
      // fstat() does not take a Windows socket handle.
      before: { fdIsOpen: isWindows ? false : refuses || expect.any(Boolean), wrote: batches ? 16 * 1024 : undefined },
      after: { fdIsOpen: false, wrote: batches ? 64 * 1024 : undefined },
      timeouts: 0,
      // Outside Linux the loopback buffers can take all that a writer has left, and then its peer stalls nothing.
      cutShort: isLinux ? [true, true] : [expect.any(Boolean), expect.any(Boolean)],
      atTheDeadline: isLinux ? [true, true, true] : [expect.any(Boolean), expect.any(Boolean), true],
      missing: 0,
    });
  } finally {
    silentFd = -1;
    refuseSilent();
    probe.terminate();
    for (const peer of peers) peer.terminate();
  }
}, 30_000);

it.each([
  ["the peer's close_notify", false],
  ["the kernel to take what was written", true],
])("a TLS close that waits for %s ends at the fixed deadline when its owner ends it again", async (_name, unsent) => {
  const heard: string[] = [];
  const accepted = Promise.withResolvers<Socket>();
  const ready = Promise.withResolvers<Socket>();
  let read = 0;
  // Half-open, with a handler for the end: a peer that reads the close_notify and does not answer it, or that reads nothing.
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    allowHalfOpen: true,
    socket: {
      handshake(socket) {
        if (unsent) socket.pause();
        accepted.resolve(socket);
      },
      data() {},
      end() {},
    },
  });
  await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    tls: { ca: tls.cert },
    socket: {
      handshake: ready.resolve,
      data(socket) {
        read++;
        socket.end();
      },
      close: (_socket, error) => void heard.push(error ? `close: ${(error as any).code}` : "close"),
    },
  });
  const [peer, client] = await Promise.all([accepted.promise, ready.promise]);
  const refuses = unsent && socketFaultInjection.available();
  const fd: number = (client as any).fd;
  try {
    // A write that ends short leaves ciphertext unsent.
    const step = Buffer.alloc(1024 * 1024, "a");
    while (unsent && client.write(step) === step.length);
    // Whether the kernel takes the rest after a while is the kernel's call, unless it's made to refuse.
    if (refuses) socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", fd, repeat: -1 });
    // The next sweep that isn't run from here is 4 s away now.
    sweepSocketTimers(1);
    client.end();
    let sweeps = 0;
    while (sweeps < 8 && !heard.length) {
      const before = read;
      peer.write("still here");
      while (read === before && !heard.length) await new Promise(resolve => setImmediate(resolve));
      sweeps++;
      sweepSocketTimers(1);
    }
    // Once the kernel has taken the rest, the wait for the peer's close_notify is a second one, with a deadline of its own.
    const latest = unsent && !refuses ? 5 : 3;
    expect(
      { atTheDeadline: sweeps >= 3 && sweeps <= latest, endedAgain: read === sweeps, heard },
      `${sweeps} sweeps`,
    ).toEqual({
      atTheDeadline: true,
      endedAgain: true,
      heard: ["close"],
    });
  } finally {
    if (refuses) socketFaultInjection.clear();
    peer.terminate();
    client.terminate();
  }
});

// The socket has ended, and the kernel has all of it: stopping the listener ends the wait for the peer, not the delivery.
it.each(["in the same turn of the loop", "some turns later"])(
  "a TLS end() delivers what the kernel took when the listener's stop(true) follows %s",
  async when => {
    const reply = Buffer.alloc(64 * 1024, "r");
    const ended = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const heard: string[] = [];
    let received = 0;
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        data(socket) {
          socket.end(reply);
          if (when === "in the same turn of the loop") listener.stop(true);
          ended.resolve();
        },
      },
    });
    try {
      // It reads nothing until the listener has stopped, and its kernel has room for little: the rest stays with the sender's.
      const client = await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: { ca: tls.cert },
        socket: {
          open: socket => setSocketOptions(socket, 2, 4096),
          handshake(socket) {
            socket.write("request");
            socket.pause();
          },
          data: (_socket, chunk) => void (received += chunk.length),
          end: () => void heard.push("end"),
          error: (_socket, error) => void heard.push(`error: ${(error as any).code}`),
          close(_socket, error) {
            heard.push(error ? `close: ${(error as any).code}` : "close");
            closed.resolve();
          },
        },
      });
      await ended.promise;
      for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
      listener.stop(true);
      client.resume();
      await closed.promise;
      expect({ received, heard }).toEqual({ received: reply.length, heard: ["end", "close"] });
    } finally {
      listener.stop(true);
    }
  },
);

// A write falls short, and the kernel takes the rest later in the same turn of the loop, with the end of the stream
// behind it. The reader is another process, because this one's loop stands still meanwhile.
it.each(["shutdown", "end"] as const)(
  "a TLS %s() behind a write that fell short delivers what the kernel took when the listener's stop(true) follows",
  async how => {
    const room = 256 * 1024;
    const reader = /* js */ `
      const { setSocketOptions } = require("bun:internal-for-testing");
      const { existsSync, writeFileSync } = require("node:fs");
      let received = 0, held = false;
      const heard = [];
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: Number(process.argv[1]),
        tls: { rejectUnauthorized: false },
        socket: {
          // Its kernel has room for little, so most of what the sender's kernel took stays there.
          open: socket => setSocketOptions(socket, 2, 64 * 1024),
          // It reads nothing until the sender's write has fallen short.
          handshake(socket) {
            socket.write("request");
            socket.pause();
            const timer = setInterval(() => {
              if (!existsSync(process.argv[2])) return;
              clearInterval(timer);
              socket.resume();
            }, 1);
          },
          data(socket, chunk) {
            received += chunk.length;
            // Room for what the sender still holds, and no more until the listener has stopped.
            if (held || received < ${room}) return;
            held = true;
            socket.pause();
            writeFileSync(process.argv[3], "");
          },
          end: () => void heard.push("end"),
          error: (_socket, error) => void heard.push("error: " + error.code),
          close(_socket, error) {
            heard.push(error ? "close: " + error.code : "close");
            console.log(JSON.stringify({ received, heard }));
            process.exit(0);
          },
        },
      });
      process.stdin.once("data", () => socket.resume());
    `;
    using dir = tempDir("tls-stop-behind-short-write", {});
    const fellShort = join(String(dir), "fell-short");
    const madeRoom = join(String(dir), "made-room");
    const stopped = Promise.withResolvers<number>();
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        data(socket) {
          let sent = socket.write(Buffer.alloc(8 * 1024 * 1024, "r"));
          writeFileSync(fellShort, "");
          // write() takes nothing more until the kernel has taken all of the first one.
          const deadline = Date.now() + 20_000;
          while (socket.write("r") <= 0 && Date.now() < deadline);
          sent++;
          // The end of the stream fits into the kernel once the reader has made room, and the reader holds still from then on.
          while (sent >= room && !existsSync(madeRoom) && Date.now() < deadline);
          socket[how]();
          listener.stop(true);
          stopped.resolve(sent);
        },
      },
    });
    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", reader, String(listener.port), fellShort, madeRoom],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      const sent = await stopped.promise;
      proc.stdin.write("go");
      proc.stdin.end();
      expect(JSON.parse(await proc.stdout.text())).toEqual({ received: sent, heard: ["end", "close"] });
    } finally {
      listener.stop(true);
    }
  },
);

// The wait for the kernel to take the close_notify and the wait for the peer's are one wait, with one deadline.
describe.skipIf(!socketFaultInjection.available())("a TLS close whose close_notify waits for the kernel", () => {
  const turns = async (count: number) => {
    for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve));
  };
  const fdIsOpen = (fd: number) => {
    try {
      fstatSync(fd);
      return true;
    } catch {
      return false;
    }
  };
  // A connected pair, both half-open: neither answers a close_notify by itself. `events` has what each side heard.
  async function connectedPair() {
    const events = { accepted: [] as string[], client: [] as string[] };
    const handlers = (heard: string[], ready: (socket: Socket) => void) => ({
      handshake: ready,
      data() {},
      end: () => void heard.push("end"),
      close: (_socket: Socket, error?: Error) => void heard.push(error ? `close: ${(error as any).code}` : "close"),
    });
    const acceptedReady = Promise.withResolvers<Socket>();
    const clientReady = Promise.withResolvers<Socket>();
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      allowHalfOpen: true,
      socket: handlers(events.accepted, acceptedReady.resolve),
    });
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: { ca: tls.cert },
      allowHalfOpen: true,
      socket: handlers(events.client, clientReady.resolve),
    });
    const [accepted, client] = await Promise.all([acceptedReady.promise, clientReady.promise]);
    return {
      events,
      accepted,
      client,
      server,
      fd: (client as any).fd as number,
      [Symbol.dispose]() {
        socketFaultInjection.clear();
        accepted.terminate();
        client.terminate();
        server.stop(true);
      },
    };
  }
  // Runs sweeps until the client has closed, with time for the loop in between. Returns how many it took.
  async function sweepsUntilClosed(heard: string[]) {
    for (let sweeps = 1; sweeps <= 8; sweeps++) {
      await turns(20);
      sweepSocketTimers(1);
      if (heard.includes("close")) return sweeps;
    }
    return -1;
  }
  const putOff = (fd: number, repeat: number) =>
    socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", fd, repeat });

  it.each([
    ["the kernel never takes it", -1],
    ["the kernel takes it and the peer doesn't answer", 1],
  ])("ends at the fixed deadline when %s", async (_name, repeat) => {
    using pair = await connectedPair();
    // The next sweep that isn't run from here is 4 s away now.
    sweepSocketTimers(1);
    putOff(pair.fd, repeat);
    pair.client.end();
    const openAfterEnd = fdIsOpen(pair.fd);
    const sweeps = await sweepsUntilClosed(pair.events.client);
    const openAfterClose = fdIsOpen(pair.fd);
    await turns(20);
    pair.accepted.end();
    await turns(20);
    expect({ openAfterEnd, sweeps, openAfterClose, events: pair.events }).toEqual({
      openAfterEnd: true,
      sweeps: 3,
      openAfterClose: false,
      events: { client: ["close"], accepted: ["end", "close"] },
    });
  });

  it("ends with the peer's close_notify once the kernel takes it", async () => {
    using pair = await connectedPair();
    putOff(pair.fd, -1);
    pair.client.end();
    pair.accepted.end();
    // The peer's close_notify is read while the client's own still waits.
    await turns(20);
    const before = { open: fdIsOpen(pair.fd), client: [...pair.events.client] };
    socketFaultInjection.clear();
    await turns(20);
    expect({ before, open: fdIsOpen(pair.fd), events: pair.events }).toEqual({
      before: { open: true, client: [] },
      open: false,
      events: { client: ["close"], accepted: ["close"] },
    });
  });

  it("ends at the deadline after the peer's close_notify when the kernel never takes it", async () => {
    using pair = await connectedPair();
    sweepSocketTimers(1);
    putOff(pair.fd, -1);
    pair.client.end();
    pair.accepted.end();
    const sweeps = await sweepsUntilClosed(pair.events.client);
    await turns(20);
    expect({ sweeps, open: fdIsOpen(pair.fd), events: pair.events }).toEqual({
      sweeps: 3,
      open: false,
      events: { client: ["close"], accepted: ["close"] },
    });
  });

  // A TLS 1.2 record shows its type to the relay: 23 is data, 21 is an alert.
  it.each([
    ["Bun.listen()", "end"],
    ["Bun.listen()", "shutdown"],
    ["tls.createServer()", "end"],
  ] as const)("%s: %s() sends it behind the data and ahead of the FIN", async (kind, leave) => {
    const leaves = (socket: { write(data: string): unknown; end(): unknown; shutdown?(): unknown }, fd: number) => {
      socket.write("data");
      putOff(fd, 3);
      socket[leave]!();
    };
    await using server =
      kind === "Bun.listen()"
        ? Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            tls,
            allowHalfOpen: true,
            socket: { data: socket => leaves(socket, (socket as any).fd), end: socket => void socket.end() },
          })
        : tlsCreateServer({ ...tls, allowHalfOpen: true }, socket => {
            socket.on("error", () => {}).once("data", () => leaves(socket, (socket as any)._handle.fd));
          }).listen(0, "127.0.0.1");
    if ("listening" in server && !server.listening) await once(server, "listening");
    const port = "port" in server ? server.port : (server.address() as net.AddressInfo).port;
    const records: number[] = [];
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    await using relay = net.createServer({ allowHalfOpen: true }, client => {
      const upstream = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
      let unparsed = Buffer.alloc(0);
      client.on("data", chunk => upstream.write(chunk));
      client.on("end", () => upstream.end());
      client.on("error", () => {});
      upstream.on("data", chunk => {
        unparsed = Buffer.concat([unparsed, chunk]);
        for (let length; unparsed.length >= 5 && unparsed.length >= (length = 5 + unparsed.readUInt16BE(3));) {
          records.push(unparsed[0]);
          unparsed = unparsed.subarray(length);
        }
        client.write(chunk);
      });
      upstream.on("end", () => (events.push("end"), client.end()));
      upstream.on("error", (error: NodeJS.ErrnoException) => events.push(`error ${error.code}`));
      upstream.on("close", hadError => (events.push(`close ${hadError}`), closed.resolve()));
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");
    const client = tlsConnect({
      port: (relay.address() as net.AddressInfo).port,
      host: "127.0.0.1",
      ca: tls.cert,
      maxVersion: "TLSv1.2",
    });
    try {
      client.on("error", () => {}).resume();
      client.write("go");
      await closed.promise;
    } finally {
      socketFaultInjection.clear();
      client.destroy();
    }
    expect({ lastRecords: records.slice(-2), events }).toEqual({
      lastRecords: [23, 21],
      events: ["end", "close false"],
    });
  });

  it.each(["end", "shutdown"] as const)(
    "%s(): ends with a FIN behind all the data when the listener's stop(true) finds it waiting",
    async how => {
      using pair = await connectedPair();
      const reply = Buffer.alloc(64 * 1024, "r");
      const over = Promise.withResolvers<void>();
      let received = 0;
      const heard = (event: string) => {
        pair.events.client.push(event);
        over.resolve();
      };
      pair.client.reload({
        socket: {
          data: (_socket, chunk) => void (received += chunk.length),
          end: () => heard("end"),
          close: (_socket, error) => heard(error ? `close: ${(error as any).code}` : "close"),
        },
      });
      // It reads nothing until the listener has stopped, and its kernel has room for little: the rest stays with the sender's.
      setSocketOptions(pair.client, 2, 4096);
      pair.client.pause();
      const wrote = pair.accepted.write(reply);
      putOff((pair.accepted as any).fd, -1);
      pair.accepted[how]();
      pair.server.stop(true);
      pair.client.resume();
      await over.promise;
      expect({ wrote, received, events: pair.events }).toEqual({
        wrote: reply.length,
        received: reply.length,
        events: { accepted: ["close"], client: ["end"] },
      });
    },
  );

  // Part of what was written can't be delivered any more, so the stream must not look whole.
  it.each(["end", "shutdown"] as const)(
    "%s() behind data that still waits for the kernel gives the peer no end of the stream when the listener's stop(true) follows",
    async how => {
      using pair = await connectedPair();
      const over = Promise.withResolvers<void>();
      let received = 0;
      const heard = (event: string) => {
        pair.events.client.push(event);
        over.resolve();
      };
      pair.client.reload({
        socket: {
          data: (_socket, chunk) => void (received += chunk.length),
          end: () => heard("end"),
          close: (_socket, error) => heard(error ? `close: ${(error as any).code}` : "close"),
        },
      });
      putOff((pair.accepted as any).fd, -1);
      const wrote = pair.accepted.write(Buffer.alloc(64 * 1024, "r"));
      pair.accepted[how]();
      pair.server.stop(true);
      await over.promise;
      expect({ wrote, received, events: pair.events }).toEqual({
        wrote: 64 * 1024,
        received: 0,
        events: { accepted: ["close"], client: ["close: ECONNRESET"] },
      });
    },
  );

  it("is cut short by terminate()", async () => {
    using pair = await connectedPair();
    putOff(pair.fd, -1);
    pair.client.end();
    const openAfterEnd = fdIsOpen(pair.fd);
    pair.client.terminate();
    const openAfterTerminate = fdIsOpen(pair.fd);
    await turns(20);
    expect({ openAfterEnd, openAfterTerminate, client: pair.events.client }).toEqual({
      openAfterEnd: true,
      openAfterTerminate: false,
      client: ["close"],
    });
  });

  it("survives the deadline running from another socket's handler in the same turn of the loop", async () => {
    using pair = await connectedPair();
    using other = await connectedPair();
    putOff(pair.fd, -1);
    pair.client.end();
    const openAfterEnd = fdIsOpen(pair.fd);
    const swept = Promise.withResolvers<void>();
    other.accepted.reload({
      socket: {
        data() {
          sweepSocketTimers(4);
          swept.resolve();
        },
      },
    });
    other.client.write("sweep");
    await swept.promise;
    await turns(20);
    expect({ openAfterEnd, open: fdIsOpen(pair.fd), client: pair.events.client }).toEqual({
      openAfterEnd: true,
      open: false,
      client: ["close"],
    });
  });
});

describe.concurrent("TLS server: write() to the accepted socket from inside its own selection callback", () => {
  // alpnCallback / serverName are the listener hooks node:tls's ALPNCallback /
  // SNICallback go through. Both run from inside the read that is processing
  // the ClientHello and hand the accepted socket to JS, so a write() there
  // lands on a TLS engine that is mid-handshake on this very socket. It gets
  // the same treatment as any other write issued before the handshake is done:
  // nothing is consumed (write() reports 0) and drain() fires once the
  // handshake completes. Encrypting it on the spot instead re-entered the
  // engine and failed the handshake (client: TLSV1_ALERT_INTERNAL_ERROR).
  const MESSAGE = "written-from-drain;";
  const cases: Array<[string, (attempt: (socket: Socket) => void) => object, string | false]> = [
    [
      "alpnCallback",
      attempt => ({
        alpnCallback(socket: Socket) {
          attempt(socket);
          return "x/1";
        },
      }),
      "x/1",
    ],
    [
      "serverName",
      attempt => ({
        serverName(_listenerData: unknown, _servername: string, socket: Socket) {
          attempt(socket);
        },
      }),
      false,
    ],
  ];
  for (const [hook, selection, expectedAlpn] of cases) {
    it(`${hook}: the write is parked and the handshake still completes`, async () => {
      const events: string[] = [];
      const serverSideClosed = Promise.withResolvers<void>();
      let pending = "";
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls,
        socket: {
          ...selection(socket => {
            const written = socket.write(MESSAGE);
            events.push(`write:${written}`);
            pending = MESSAGE.slice(written);
          }),
          handshake(socket, success) {
            events.push(`handshake:${success}`);
            if (!pending) socket.end();
          },
          drain(socket) {
            events.push("drain");
            pending = pending.slice(socket.write(pending));
            if (!pending) socket.end();
          },
          data() {},
          error(_socket, err) {
            events.push(`error:${err.message}`);
          },
          close() {
            events.push("close");
            serverSideClosed.resolve();
          },
        },
      });

      const client = tlsConnect({
        port: server.port,
        host: "127.0.0.1",
        ca: tls.cert,
        servername: "localhost",
        ALPNProtocols: ["x/1"],
      });
      const received = await new Promise<string>(resolve => {
        let data = "";
        client.setEncoding("utf8");
        client.on("data", chunk => (data += chunk));
        client.on("end", () => resolve(data));
        client.on("error", err => resolve(`client error: ${err.message}`));
      });
      client.end();
      await serverSideClosed.promise;

      expect({ received, alpn: client.alpnProtocol, events }).toEqual({
        received: MESSAGE,
        alpn: expectedAlpn,
        events: ["write:0", "handshake:true", "drain", "close"],
      });
    });
  }
});

// serverName is the listener hook behind node:tls's SNICallback: `true` suspends the handshake until resumeSNI().
it.concurrent("TLS server: closes a socket whose handshake fails right after resumeSNI()", async () => {
  const events: string[] = [];
  const asked = Promise.withResolvers<Socket & { resumeSNI(context: unknown, isError: boolean): void }>();
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    socket: {
      serverName(_data: unknown, _servername: string, socket: Socket) {
        asked.resolve(socket as never);
        return true;
      },
      handshake: (_, success, error) => void events.push(`handshake(${success}, ${(error as any)?.code})`),
      data() {},
      close: () => void events.push("close"),
    } as SocketHandler,
  });
  // The listener's key is RSA, so BoringSSL finds no shared cipher once the server name is settled.
  const client = tlsConnect({
    port: server.port,
    host: "127.0.0.1",
    servername: "pending.test",
    ca: tls.cert,
    maxVersion: "TLSv1.2",
    ciphers: "ECDHE-ECDSA-AES128-GCM-SHA256",
  });
  client.on("error", () => {});
  try {
    (await asked.promise).resumeSNI(undefined, false);
    expect(events).toEqual(["handshake(false, EPROTO)", "close"]);
  } finally {
    client.destroy();
  }
});

it.concurrent(
  "alpnCallback: a selection whose ToString throws surfaces the thrown Error, not an engine-internal cell",
  async () => {
    // The thrown value must reach the `error` handler as a plain Error, not the
    // JSC::Exception wrapper cell: `Object.prototype.toString.call` on the cell
    // aborts the process and `instanceof Error` on it is false. The crash fires
    // on the first property load of the value, so probe it in a subprocess.
    using dir = tempDir("alpn-tostring-throw", {
      "fixture.cjs": `
      const tlsMod = require("node:tls");
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ${JSON.stringify(tls.key)}, cert: ${JSON.stringify(tls.cert)} },
        socket: {
          alpnCallback() {
            // Not a boolean, and ToString on it throws a TypeError.
            return Symbol("alpn-choice");
          },
          data() {},
          error(_socket, v) {
            const tag = Object.prototype.toString.call(v);
            console.log("error:" + (v instanceof Error) + ":" + tag + ":" + (v && v.name));
          },
          close() {},
        },
      });
      const client = tlsMod.connect({
        port: server.port,
        host: "127.0.0.1",
        ca: ${JSON.stringify(tls.cert)},
        servername: "localhost",
        ALPNProtocols: ["x/1"],
      });
      // The server refuses the connection with a fatal no_application_protocol
      // alert after its error handler ran; either client event ends the test.
      client.on("error", () => server.stop(true));
      client.on("secureConnect", () => {
        client.end();
        server.stop(true);
      });
    `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.cjs"],
      env: { ...bunEnv, ASAN_OPTIONS: "symbolize=0:abort_on_error=1:allow_user_segv_handler=1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ lines: stdout.trim().split(/\r?\n/), stderr, exitCode }).toEqual({
      lines: ["error:true:[object Error]:TypeError"],
      stderr: "",
      exitCode: 0,
    });
  },
);

// Bun.connect() on a Windows named pipe takes a dedicated early branch in
// Listener.connectInner that heap-allocates a standalone Handlers block. That
// block's `.mode` must be `.client` so Handlers.markInactive() destroys it on
// close; the `.server` path does `@fieldParentPtr("handlers", ...)` expecting
// a surrounding Listener struct and would read past the standalone
// allocation (heap-buffer-overflow under ASAN) and leak the block.
describe.concurrent.skipIf(!isWindows)("Bun.connect named-pipe client Handlers lifecycle", () => {
  it("open → close cleans up without reading past the Handlers allocation", async () => {
    const src = /* js */ `
      const pipe = "\\\\\\\\.\\\\pipe\\\\bun-test-connect-" + Math.random().toString(36).slice(2);

      const closed = Promise.withResolvers();
      const opened = Promise.withResolvers();

      using server = Bun.listen({
        unix: pipe,
        socket: {
          data() {},
          open(s) { s.end(); },
          close() {},
          error() {},
        },
      });

      const client = await Bun.connect({
        unix: pipe,
        socket: {
          data() {},
          open() { opened.resolve(); },
          close() { closed.resolve(); },
          error() {},
        },
      });

      await opened.promise;
      client.end();
      await closed.promise;
      server.stop(true);

      Bun.gc(true);
      console.log("OK");
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 15_000,
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      exitCode,
      signalCode: proc.signalCode ?? null,
    }).toMatchObject({
      stdout: "OK",
      exitCode: 0,
      signalCode: null,
    });
  });

  it("failed connect to a non-existent pipe rejects and cleans up", async () => {
    const src = /* js */ `
      const pipe = "\\\\\\\\.\\\\pipe\\\\bun-test-missing-" + Math.random().toString(36).slice(2);

      let rejected = false;
      await Bun.connect({
        unix: pipe,
        socket: {
          data() {},
          open() {},
          close() {},
          connectError() {},
          error() {},
        },
      }).catch(() => { rejected = true; });

      if (!rejected) {
        console.error("expected Bun.connect to reject for a non-existent pipe");
        process.exit(1);
      }

      Bun.gc(true);
      console.log("OK");
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 15_000,
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      exitCode,
      signalCode: proc.signalCode ?? null,
    }).toMatchObject({
      stdout: "OK",
      exitCode: 0,
      signalCode: null,
    });
  });

  // A missing pipe is reported from the connect callback. The writer has no pipe yet and
  // reports no close, but the native context (which holds a ref on the TCPSocket/TLSSocket,
  // and for TLS the SSL_CTX) must still be released.
  // Each attempt has a tls config of its own, and there are more of them than the 16 contexts the cache keeps by itself.
  // So a context that an attempt still held would show in the count.
  it.concurrent.each([
    ["plain", "", 0, 0],
    ["tls", "tls: { passphrase: String(i) },", 1, 16],
  ])(
    "a connect that fails asynchronously (%s) releases the native context",
    async (_name, tlsOption, sslCtxPerAttempt, sslCtxKeptByTheCache) => {
      const attempts = 20;
      const pipePrefix = "\\\\.\\pipe\\bun-test-missing-" + Math.random().toString(36).slice(2) + "-";
      const src = /* js */ `
        const { namedPipeInternals, sslCtxLiveCount } = require("bun:internal-for-testing");
        const contextsBefore = namedPipeInternals.liveCount();
        const sslCtxBefore = sslCtxLiveCount();

        let connectErrors = 0;
        let closes = 0;
        let firstAttempt = null;
        const outcomes = new Set();

        for (let i = 0; i < ${attempts}; i++) {
          try {
            await Bun.connect({
              unix: ${JSON.stringify(pipePrefix)} + i,
              ${tlsOption}
              socket: {
                data() {},
                open() {},
                close() { closes++; },
                error() {},
                connectError(_socket, err) {
                  connectErrors++;
                  outcomes.add("connectError:" + err.code);
                  // This attempt's context is still alive while it reports the failure.
                  firstAttempt ??= {
                    contexts: namedPipeInternals.liveCount() - contextsBefore,
                    sslCtx: sslCtxLiveCount() - sslCtxBefore,
                  };
                },
              },
            });
            outcomes.add("resolved");
          } catch (err) {
            outcomes.add("rejected:" + err.code);
          }
        }

        // Finalizing the wrappers must not touch a socket its context already released.
        Bun.gc(true);
        // A context frees itself from a task it queues when its last ref drops.
        for (let i = 0; i < 100 && namedPipeInternals.liveCount() > contextsBefore; i++) {
          await new Promise(resolve => setImmediate(resolve));
        }

        console.log(JSON.stringify({
          connectErrors,
          closes,
          outcomes: [...outcomes].sort(),
          firstAttempt,
          leaked: {
            contexts: namedPipeInternals.liveCount() - contextsBefore,
            sslCtx: sslCtxLiveCount() - sslCtxBefore,
          },
        }));
      `;

      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", src],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      // If the child died before reporting, the diff shows its raw output.
      const result = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
      expect({ result, stderr, exitCode }).toEqual({
        result: {
          connectErrors: attempts,
          closes: 0,
          outcomes: ["connectError:ENOENT", "rejected:ENOENT"],
          firstAttempt: { contexts: 1, sslCtx: sslCtxPerAttempt },
          leaked: { contexts: 0, sslCtx: sslCtxKeptByTheCache },
        },
        stderr: "",
        exitCode: 0,
      });
    },
  );
});

// A client socket holds no SSL_CTX of its own: the connection attempt and then the SSL do.
// The program keeps every socket here, so no collection can be what lets the SSL_CTX go.
// The cache keeps the 16 contexts asked for last by itself. Every connection here has a config of its own,
// and there are 20 of them, so a context that a done socket still held would show in the count.
it("a Bun.connect TLS socket that is done lets go of its SSL_CTX", async () => {
  const src = /* js */ `
    const { sslCtxLiveCount } = require("bun:internal-for-testing");
    const tls = ${JSON.stringify(tls)};
    const before = sslCtxLiveCount();
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: { data() {}, open() {}, close() {}, error() {} },
    });
    const port = listener.port;

    const kept = [];
    let config = 0;
    // Resolves with the events of 20 connections, once each has finished its handshake or failed.
    async function connect20() {
      const seen = new Set();
      const closed = [];
      for (let i = 0; i < 20; i++) {
        const settled = Promise.withResolvers();
        const close = Promise.withResolvers();
        closed.push(close.promise);
        const note = (event, socket) => {
          seen.add(event);
          kept.push(socket);
        };
        await Bun.connect({
          hostname: "127.0.0.1",
          port,
          tls: { ca: tls.cert, serverName: "localhost", passphrase: String(config++) },
          socket: {
            data() {},
            error() {},
            open(socket) { note("open", socket); },
            handshake(socket) { note("handshake", socket); settled.resolve(); },
            close(socket) { note("close", socket); close.resolve(); },
            connectError(socket) { note("connectError", socket); settled.resolve(); close.resolve(); },
          },
        }).catch(() => seen.add("rejected"));
        await settled.promise;
      }
      return { seen, closed };
    }
    // uSockets frees a closed socket, and with it the SSL, at the end of the loop iteration.
    async function live(expected) {
      for (let i = 0; i < 100 && sslCtxLiveCount() - before > expected; i++) {
        await new Promise(resolve => setImmediate(resolve));
      }
      return sslCtxLiveCount() - before;
    }

    const result = {};
    const { seen, closed } = await connect20();
    result.open = await live(21);
    for (const socket of new Set(kept)) socket.end();
    await Promise.all(closed);
    result.closed = await live(17);
    result.events = [...seen];
    listener.stop(true);
    if (${!isWindows}) {
      result.refusedEvents = [...(await connect20()).seen];
      result.refused = await live(16);
    }
    console.log(JSON.stringify(result));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const result = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
  expect({ result, stderr, exitCode }).toEqual({
    result: {
      // The control: an open connection does hold its context. The listener holds one more.
      open: 21,
      closed: 17,
      events: ["open", "handshake", "close"],
      // Windows retries a refused connect for seconds. The named-pipe rows above cover a failed connect there.
      ...(isWindows ? {} : { refusedEvents: ["connectError", "rejected"], refused: 16 }),
    },
    stderr: "",
    exitCode: 0,
  });
});

it.concurrent("reload() backs out cleanly when a handler getter closes the socket mid-reload", async () => {
  // socket.reload() reads the new callbacks off the user object property by
  // property, so a getter can run arbitrary JS — including terminating the
  // very socket being reloaded, which releases its current handlers. The
  // reload must then back out instead of writing through the released
  // handlers, and reload() on a live socket must keep working.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open() {},
            data(s, buf) { s.write("polo"); },
            close() {},
            error() {},
          },
        });

        // 1) reload() whose "data" getter terminates the socket mid-reload.
        {
          const closed = Promise.withResolvers();
          const sock = await Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            socket: {
              open() {},
              data() {},
              close() { closed.resolve(); },
              error() {},
            },
          });
          sock.reload({
            socket: {
              get data() {
                sock.terminate();
                return () => {};
              },
              open() {},
              drain() {},
              close() {},
              error() {},
            },
          });
          await closed.promise;
          console.log("reload-with-terminate-ok");
        }

        // 2) A normal reload() on a live socket still swaps the handlers.
        {
          const got = Promise.withResolvers();
          const closed = Promise.withResolvers();
          const sock = await Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            socket: {
              open() {},
              data() { got.resolve("old-handler"); },
              close() { closed.resolve(); },
              error() {},
            },
          });
          sock.reload({
            socket: {
              data(_s, buf) { got.resolve(buf.toString()); },
              drain() {},
              close() { closed.resolve(); },
              error() {},
            },
          });
          sock.write("marco");
          console.log("second-reload:" + (await got.promise));
          sock.end();
          await closed.promise;
        }

        Bun.gc(true);
        console.log("DONE");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 15_000,
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "reload-with-terminate-ok\nsecond-reload:polo\nDONE\n", stderr: "" });
  expect(exitCode).toBe(0);
});

it.concurrent("reload() does nothing when the top-level socket getter closes the socket", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const h = { data() {}, open() {}, close() {}, error() {} };
        const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { ...h } });
        for (const verb of ["end", "terminate"]) {
          const sock = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { ...h } });
          // The handlers are kept alive while a socket callback is dispatched, so wait until it returns.
          await new Promise(resolve => setImmediate(resolve));
          console.log(verb, "reload returned", sock.reload({
            get socket() {
              sock[verb]();
              return h;
            },
          }));
        }
        listener.stop(true);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("end reload returned undefined\nterminate reload returned undefined\n");
  if (exitCode !== 0) expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

it.concurrent("upgradeTLS() throws when an option getter re-enters upgradeTLS on the same socket", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const h = { data() {}, open() {}, close() {}, error() {}, handshake() {}, drain() {} };
        const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { ...h } });
        const sock = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { ...h } });
        await new Promise(resolve => setImmediate(resolve));
        let inner;
        const opts = {
          data: {},
          socket: { ...h },
          get tls() {
            inner ??= sock.upgradeTLS({ data: {}, socket: { ...h }, tls: true });
            return true;
          },
        };
        let outer;
        try {
          outer = sock.upgradeTLS(opts);
        } catch (e) {
          console.log("outer upgradeTLS threw:", e.message);
        }
        console.log("inner upgradeTLS returned", inner.length, "sockets");
        for (const s of [...(outer ?? []), ...inner, sock]) s.write("x");
        for (const s of [...(outer ?? []), ...inner, sock]) s.terminate();
        listener.stop(true);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe(
    "outer upgradeTLS threw: upgradeTLS requires an established socket\n" + "inner upgradeTLS returned 2 sockets\n",
  );
  if (exitCode !== 0) expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

describe.concurrent("upgradeTLS() pair", () => {
  async function run(script: string) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { once } = require("node:events");
          const { TLSSocket } = require("node:tls");

          const hostname = "127.0.0.1";
          const quiet = { data() {}, error() {}, close() {}, connectError() {} };
          const echo = Bun.listen({
            hostname,
            port: 0,
            tls: ${JSON.stringify(tls)},
            socket: { ...quiet, data: (socket, data) => void socket.write(data) },
          });
          const upgrade = (socket, handlers) =>
            socket.upgradeTLS({ tls: { rejectUnauthorized: false }, socket: { ...quiet, ...handlers } });

          async function establishedPair(handlers) {
            const handshake = Promise.withResolvers();
            const plain = await Bun.connect({ hostname, port: echo.port, socket: quiet });
            const pair = upgrade(plain, { ...handlers, handshake: handshake.resolve });
            await handshake.promise;
            return pair;
          }
          async function connectWithHandle(handle) {
            const socket = new TLSSocket();
            socket._handle = handle;
            socket.connect({ host: hostname, port: echo.port, rejectUnauthorized: false });
            await once(socket, "secureConnect");
          }
          const print = socket => console.log(socket.readyState, socket.remotePort === echo.port, socket.write("x"));

          ${script}
          process.exit(0);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  it("node:tls connect() with the TLS half as its handle detaches the raw half", async () => {
    expect(
      await run(`
        const [raw, secure] = await establishedPair();
        await connectWithHandle(secure);
        print(raw);
      `),
    ).toEqual({ stdout: "-1 false -1\n", stderr: "", exitCode: 0 });
  });

  it("node:tls connect() with the raw half as its handle leaves the TLS half connected", async () => {
    expect(
      await run(`
        const echoed = Promise.withResolvers();
        const [raw, secure] = await establishedPair({ data: (_, data) => echoed.resolve(String(data)) });
        await connectWithHandle(raw);
        print(secure);
        if (secure.readyState === 1) console.log(await echoed.promise);
      `),
    ).toEqual({ stdout: "1 true 1\nx\n", stderr: "", exitCode: 0 });
  });
});

it.concurrent("node:net connect() reusing a server-accepted handle keeps the listener's handlers working", async () => {
  // A Bun.listen()-accepted socket wrapper does not own its handlers — they
  // live inside the listener. Reusing such a wrapper as the handle for an
  // outbound node:net connect must not release the listener's handlers: the
  // outbound connect gets its own handlers and works, and the listener keeps
  // accepting and dispatching new connections afterwards.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const net = require("node:net");

        // Target server for the outbound connect.
        using target = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open(s) { s.write("target-hello"); },
            data() {},
            close() {},
            error() {},
          },
        });

        // Listener whose accepted-socket wrapper is captured and reused.
        let accepted;
        let openCount = 0;
        const acceptedOpen = Promise.withResolvers();
        const acceptedClosed = Promise.withResolvers();
        const secondAccepted = Promise.withResolvers();
        using listener = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open(s) {
              openCount += 1;
              if (openCount === 1) {
                accepted = s;
                acceptedOpen.resolve();
              } else {
                s.write("second-accept");
                secondAccepted.resolve();
              }
            },
            data() {},
            close() {
              if (openCount === 1) acceptedClosed.resolve();
            },
            error() {},
          },
        });

        // First inbound connection, then the peer disconnects so the accepted
        // wrapper is left closed with no active connections on the listener.
        const firstClosed = Promise.withResolvers();
        const first = await Bun.connect({
          hostname: "127.0.0.1",
          port: listener.port,
          socket: {
            open() {},
            data() {},
            close() { firstClosed.resolve(); },
            error() {},
          },
        });
        await acceptedOpen.promise;
        first.end();
        await acceptedClosed.promise;
        await firstClosed.promise;
        await new Promise((r) => setImmediate(r));
        console.log("STEP1");

        // Reuse the closed server-accepted wrapper as the handle for an
        // outbound node:net connect.
        const outboundResult = Promise.withResolvers();
        let outboundData = "";
        const outbound = new net.Socket();
        outbound._handle = accepted;
        outbound.on("data", (d) => {
          outboundData += d.toString();
          if (outboundData.includes("target-hello")) outboundResult.resolve("connected+data");
        });
        outbound.on("error", (e) => outboundResult.resolve("error:" + (e && e.code)));
        outbound.on("close", () => outboundResult.resolve("closed:" + outboundData));
        outbound.connect(target.port, "127.0.0.1");
        console.log("STEP2:" + (await outboundResult.promise));

        // The original listener still dispatches to its own handlers.
        const verify = Promise.withResolvers();
        const verifyClient = await Bun.connect({
          hostname: "127.0.0.1",
          port: listener.port,
          socket: {
            open() {},
            data(_s, buf) { verify.resolve(buf.toString()); },
            close() {},
            error() {},
          },
        });
        await secondAccepted.promise;
        console.log("STEP3:" + (await verify.promise));

        outbound.destroy();
        verifyClient.end();
        console.log("DONE");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({
    stdout: "STEP1\nSTEP2:connected+data\nSTEP3:second-accept\nDONE\n",
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

it.concurrent("write() and end() with a byteOffset and no byteLength send the rest of the buffer", async () => {
  const received: Buffer[] = [];
  const { promise: closed, resolve, reject } = Promise.withResolvers<void>();
  using listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(_socket, chunk) {
        received.push(chunk);
      },
      close() {
        resolve();
      },
      error(_socket, err) {
        reject(err);
      },
    },
  });
  const client = await Bun.connect({
    hostname: "127.0.0.1",
    port: listener.port,
    socket: { data() {} },
  });

  const buf = Buffer.from("0123456789");
  expect(() => client.write(buf, 11)).toThrow(
    expect.objectContaining({ code: "ERR_OUT_OF_RANGE", message: expect.stringContaining('"byteOffset"') }),
  );
  const wrote = {
    fromOffset: client.write(buf, 4),
    // The offset counts from the start of the view, not of its ArrayBuffer.
    fromOffsetInView: client.write(buf.subarray(2, 8), 3),
    fromEnd: client.write(buf, 10),
    end: client.end(buf, 7),
  };
  await closed;

  expect({ wrote, received: Buffer.concat(received).toString() }).toEqual({
    wrote: { fromOffset: 6, fromOffsetInView: 3, fromEnd: 0, end: 3 },
    received: "456789" + "567" + "789",
  });
});

it.concurrent("setTypeOfService validates its argument instead of asserting", async () => {
  // The unfixed native binding called JSValue::asInt32() on the raw argument,
  // which asserts isInt32() on assert builds and silently feeds garbage to
  // setsockopt on release builds. It must throw a TypeError/RangeError.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        using listener = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: { open() {}, data() {}, close() {}, error() {} },
        });
        const done = Promise.withResolvers();
        const client = await Bun.connect({
          hostname: "127.0.0.1",
          port: listener.port,
          socket: {
            open(s) {
              const results = [];
              const check = (label, fn) => {
                try {
                  fn();
                  results.push(label + "=no-throw");
                } catch (e) {
                  results.push(label + "=" + (e?.code ?? e?.constructor?.name));
                }
              };
              check("object", () => s.setTypeOfService({}));
              check("string", () => s.setTypeOfService("x"));
              check("nan", () => s.setTypeOfService(NaN));
              check("neg", () => s.setTypeOfService(-1));
              check("big", () => s.setTypeOfService(256));
              check("float", () => s.setTypeOfService(1.5));
              check("ok", () => s.setTypeOfService(0x10));
              check("get", () => {
                const v = s.getTypeOfService();
                if (!Number.isInteger(v)) throw new TypeError("not an int");
              });
              console.log(results.join("\\n"));
              done.resolve();
            },
            data() {},
            close() {},
            error(_s, e) { done.reject(e); },
            connectError(_s, e) { done.reject(e); },
          },
        });
        await done.promise;
        client.end();
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({
    stdout: [
      "object=ERR_INVALID_ARG_TYPE",
      "string=ERR_INVALID_ARG_TYPE",
      "nan=ERR_INVALID_ARG_TYPE",
      "neg=ERR_OUT_OF_RANGE",
      "big=ERR_OUT_OF_RANGE",
      "float=ERR_INVALID_ARG_TYPE",
      "ok=no-throw",
      "get=no-throw",
    ],
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

// initialDelay is ms; TCP_KEEPIDLE is seconds. 0 = enable SO_KEEPALIVE and
// leave the kernel-default idle. Verified via getsockopt(2) on the live fd.
it.concurrent.skipIf(isWindows)("setKeepAlive converts ms to seconds and treats 0 as success", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { dlopen, FFIType, ptr } = require("bun:ffi");
        const isDarwin = process.platform === "darwin";
        const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, {
          getsockopt: {
            args: [FFIType.int, FFIType.int, FFIType.int, FFIType.ptr, FFIType.ptr],
            returns: FFIType.int,
          },
        });
        const SOL_SOCKET = isDarwin ? 0xffff : 1;
        const SO_KEEPALIVE = isDarwin ? 0x0008 : 9;
        const IPPROTO_TCP = 6;
        // Linux TCP_KEEPIDLE = 4; Darwin names it TCP_KEEPALIVE = 0x10.
        const TCP_KEEPIDLE = isDarwin ? 0x10 : 4;
        function readIntOpt(fd, level, opt) {
          const val = new Int32Array(1);
          const len = new Uint32Array([4]);
          const rc = libc.symbols.getsockopt(fd, level, opt, ptr(val), ptr(len));
          if (rc !== 0) throw new Error("getsockopt(" + level + "," + opt + ") failed");
          return val[0];
        }
        // Darwin returns SO_KEEPALIVE as so_options & 0x0008 (= 8), Linux as 0/1.
        const readBoolOpt = (fd, level, opt) => (readIntOpt(fd, level, opt) ? 1 : 0);

        const open = Promise.withResolvers();
        using listener = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: { data() {}, open() {}, close() {}, error() {} },
        });
        await using client = await Bun.connect({
          hostname: "127.0.0.1",
          port: listener.port,
          socket: {
            data() {}, close() {},
            open: () => open.resolve(),
            error: (_s, e) => open.reject(e),
            connectError: (_s, e) => open.reject(e),
          },
        });
        await open.promise;
        const fd = client.fd;

        const out = {};
        // (a) ms -> seconds: 4000ms must land as TCP_KEEPIDLE=4.
        out.a_ret = client.setKeepAlive(true, 4000);
        out.a_keepalive = readBoolOpt(fd, SOL_SOCKET, SO_KEEPALIVE);
        out.a_keepidle = readIntOpt(fd, IPPROTO_TCP, TCP_KEEPIDLE);

        // (b) default shape: setKeepAlive(true) must report success, leave
        // SO_KEEPALIVE on, and not touch the previously-set TCP_KEEPIDLE.
        out.off_ret = client.setKeepAlive(false);
        out.off_keepalive = readBoolOpt(fd, SOL_SOCKET, SO_KEEPALIVE);
        out.b_ret = client.setKeepAlive(true);
        out.b_keepalive = readBoolOpt(fd, SOL_SOCKET, SO_KEEPALIVE);
        out.b_keepidle = readIntOpt(fd, IPPROTO_TCP, TCP_KEEPIDLE);

        // node:net on the same runtime must still write the right idle.
        const net = require("node:net");
        const srv = net.createServer(() => {});
        await new Promise(r => srv.listen(0, "127.0.0.1", r));
        const nc = net.connect(srv.address().port, "127.0.0.1");
        await new Promise((res, rej) => { nc.on("connect", res); nc.on("error", rej); });
        nc.setKeepAlive(true, 4000);
        out.net_keepidle = readIntOpt(nc._handle.fd, IPPROTO_TCP, TCP_KEEPIDLE);
        nc.destroy();
        srv.close();

        console.log(JSON.stringify(out));
        client.end();
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim() || "null"), stderr }).toEqual({
    out: {
      a_ret: true,
      a_keepalive: 1,
      a_keepidle: 4,
      off_ret: true,
      off_keepalive: 0,
      b_ret: true,
      b_keepalive: 1,
      b_keepidle: 4,
      net_keepidle: 4,
    },
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

it.concurrent("socket handler validation errors throw instead of crashing", async () => {
  // Handlers protects its callbacks only after validation succeeds, so the
  // validation error paths must throw without tearing down a never-protected
  // Handlers (debug builds assert on the protect/unprotect balance). Run in
  // a subprocess so a panic is observable as a non-zero exit instead of
  // killing the test runner.
  await using proc = spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        for (const socket of [{}, { data() {}, end: 123 }]) {
          for (const api of ["connect", "listen"]) {
            try {
              Bun[api]({ hostname: "localhost", port: 0, socket });
            } catch (e) {
              console.log(api + ":" + e.message);
            }
          }
        }
        Bun.gc(true);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({
    stdout:
      'connect:Expected at least "data" or "drain" callback\n' +
      'listen:Expected at least "data" or "drain" callback\n' +
      'connect:Expected "onEnd" callback to be a function\n' +
      'listen:Expected "onEnd" callback to be a function\n',
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

// https://bun-p9.sentry.io/issues/7573683042/ (BUN-3PK7)
it.concurrent(
  "socket handler validation errors don't steal GC protection from live sockets sharing the same callbacks",
  async () => {
    // node:net passes one module-level handler table to every connection, so
    // every live socket protects the same JSFunction identities. A Handlers
    // dropped on a validation error before protect() ran must not gcUnprotect
    // those shared functions, or GC collects them while a live socket's
    // Handlers still points at the freed cells and the socket's finalizer
    // later dereferences cell->vm() inside Bun__JSValue__unprotect.
    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let listener;
        let errors = 0;
        (function setup() {
          // Function expressions (not declarations) so this IIFE is their
          // only JS root; once setup() returns, the listener's Handlers'
          // gcProtect is the sole thing keeping them alive.
          const open = function (s) { s.write("hello"); };
          const close = function () {};
          const data = function (s) { s.end(); };
          const drain = function () {};
          const error = function () {};
          const handshake = function () {};

          listener = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: { open, close, data, drain, error, handshake },
          });

          // Each validation error drops a Handlers whose open/close/data/
          // drain/error/handshake slots were assigned from the shared
          // functions but never protect()ed. On an unguarded build each
          // such drop issues one gcUnprotect per shared callback and the
          // first one zeroes the listener's protection.
          for (let i = 0; i < 4; i++) {
            for (const api of ["connect", "listen"]) {
              try {
                Bun[api]({
                  hostname: "127.0.0.1",
                  port: api === "connect" ? listener.port : 0,
                  socket: { open, close, data, drain, error, handshake, session: 1 },
                });
              } catch { errors++; }
            }
          }
        })();
        console.log("errors=" + errors);

        // No JS roots remain for the shared callbacks; if protection was
        // stolen they are now collectible.
        for (let i = 0; i < 20; i++) Bun.gc(true);

        // The listener's Handlers still holds the shared callbacks; they
        // must be live for open -> data -> end to round-trip.
        const { promise, resolve, reject } = Promise.withResolvers();
        Bun.connect({
          hostname: "127.0.0.1",
          port: listener.port,
          socket: {
            open() {},
            data(s, b) { resolve(b.toString()); s.end(); },
            close() {},
            error(_s, e) { reject(e); },
            connectError(_s, e) { reject(e); },
          },
        }).then(s => { s; }, reject);
        console.log("received=" + (await promise));

        // And they must survive the listener's own teardown.
        listener.stop(true);
        listener = null;
        for (let i = 0; i < 20; i++) Bun.gc(true);
        console.log("done");
      `,
      ],
      env: { ...bunEnv, ...(isWindows ? {} : { Malloc: "1" }) },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "errors=8\nreceived=hello\ndone\n", stderr: "" });
    expect(exitCode).toBe(0);
  },
);

describe.concurrent("TLS rejectUnauthorized", () => {
  // Regenerate with: openssl req -x509 -newkey rsa:2048 -nodes -days 3650 for
  // each CA, then sign two "localhost" leaves (SAN localhost,127.0.0.1,::1):
  // one by CA_CRT (SERVER_*) and one by a second, untrusted CA (ROGUE_*).
  const CA_CRT = `-----BEGIN CERTIFICATE-----
MIIDHTCCAgWgAwIBAgIUdYbBJxXcjPYUU84754Rvyby/Wl8wDQYJKoZIhvcNAQEL
BQAwHjEcMBoGA1UEAwwTQnVuLVRlc3QtVHJ1c3RlZC1DQTAeFw0yNjA3MDkxMzA5
NTFaFw0zNjA3MDYxMzA5NTFaMB4xHDAaBgNVBAMME0J1bi1UZXN0LVRydXN0ZWQt
Q0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQCTEqxdtRmWWEJejm0F
ZpClpYe2/xnRA1YV/aH/mEeDF47MjYHYwN3htbjd6B0JFk9UhWKoiKuHyLlr6Pu9
H1f2H4gAaqdkjbRJApXTk1AkDrJE2jZ+0CkMeycplpyjiQRqn0iUrUlbfNm97Wj/
rx98s0VIS62YYx7z5svBkrxdCmTo8eVZHBgGRcMy9npqJC2t9DdYBWbqjeZCyQsb
DRrJ46EF5anE1VkNtF6lX13rkjHY7syB+fVKfLFWcGgQCDyd14Ltb3myrfYdKsnZ
z1wtUDgw1AE80MmatcH3N6ev7bOu68OAsZb3D9i5Ngfs0hUdqhTtUQztkfK3J63m
5fVZAgMBAAGjUzBRMB0GA1UdDgQWBBQ+Ub20vshUFo+vQrymr9MLIh2NQDAfBgNV
HSMEGDAWgBQ+Ub20vshUFo+vQrymr9MLIh2NQDAPBgNVHRMBAf8EBTADAQH/MA0G
CSqGSIb3DQEBCwUAA4IBAQBzuL3k1AeP6WIsZp1ZsYWeC0VItwJXDKWItV5QlsX+
JysjqMmEmJk55f54gpDdwdovgtqHNSZ6tXMBCLEqm7EQAT17IeUP5jhMy2vhePbp
WU6KmAGYdack4r9oBk0bEUty/MfeH+poXDCBbZ6i010SEczDZt3X4NnmHHc50dMu
wNApO7EeiZVjHOzVLpUqM7YMtRiz4QdI5dydNZeB7R6oIM2o0Hx43tE9mZzFOuKb
KsbVnnD+mVj0e399Y+XxJ58eEvj/QVpYciLKBEvS9fREGbJ9EV7Pf3hy32WY26An
X9IuLMOkTY4boCoNf5Azw3IPnOCAt1tavdI2ChtYc4fF
-----END CERTIFICATE-----`;

  const SERVER_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCf80SxHGevvLZP
ft7aHBHugflXvvX8ieCaVUtn/f8vhDuhs5UyZDrI64xW4ij5eBSteK7JbPY3BGgU
tzjzsZVR8v0W7Fsqbkd0NL08HKp7jaHcVhgMjNKWHIqzgr/f9lRnLdXfzrr2JG//
WApHevnNF1TpJJJ604uKkk5HmZcpqdwXgdJeBG1ZEc1pEe6EDUmQQXh4f4J8rmsu
8CvTVQXeKunZnawhVsY7dKkvH27wBKfOwuafM3q2SnrVqVJfaWN0sdRi7H75PrMl
Y358AGuxs/AeZ1IUV2XxpYjNI7gEtlK7Dv0kOxSTpJuVLd1J4Z9Sn6pr3MAUEHUz
nMCtYNP1AgMBAAECggEABNH49PltKn+eYuDo6FvGMpDaKcnIcfbZvOzrG9Qst4rd
nS7jRSR+HQX0Mb4ZDAORY/TqF4ngFaJdXJp07eshG9odxG4VBT9Tie348fHPNW/8
O76gdOhdhEaR63z6OU6cFovsERWSzs4kTeaiUKslEggs9+WxQGBVqTRlhYTcaFX4
39ad0B0MF1bWDFyHhhzzDRMlIEAiIDNs00sTPEPcCFlWBSsuF2MdzO+bWtS76mhI
JXJJlZe5SeteiudJXjDkpGzpDF32MHRj1Io591o7eYM97NuibxubKngnVArrOb2U
pBbrFptvhZOdpQ+4vUVnzM3EBjOND05h0wmP9b8xdQKBgQDaOHESKhT9CssLMCEp
kOehOLS8ZhsJdTH4GK8iQYAbshZ7T1d0AP+rkN2vs9f0eHqWngFCvDtatixfYFJj
DVW9EgHUVGhvg09PtUJPa3e8lgnx8kr5+4/Pgh3Rs3qBQZFFJf7Z4RKyDjUz9j8O
mL5YihOP5xVp4goCMYH/U5LrjwKBgQC7pEipjejuYE2UDVAvSOT0r2gn3VgcLYXo
jzPgkMhNkFus0nJi09Zd7reZ5Qmur4J6N9RNL6ob5hu21nKCP4HZSPN4kU0orsNp
BVCwWb5ehG8WqFgPrCcVEJtQamHjVLvAgEBVW3Vc0PxnJOml/fvc20TVsc/bl9l0
QANLWzXWOwKBgQCJ96Ntg5OvhJJpKW3eFNKNuQd0Ee5IJYOJQzn/I4B2gjr6jWhS
XItJEpdGjiMcWsvOzGkpo063hHQ7fO+51mV925OyhgddcZzEXWpmQiD657Wz9ad3
s5fx72cg/SOX8zeAi4w8frPORXNXvfmSJfo6ilnh4o1EW3hOeLSjFFjQewKBgQCM
qFbLuxQb9NbSn7Q27darUP2rvHG7Fajmrso9kWqFMix2fX6/dHqiCTtaQmWiq/AL
++PKRGuo5DJsOY628jI9FkFkZM9JKtBS3mgg+fUJVw8LFgCFJxBY6wzyF/zu82qW
n80Z7ygn/oTmMLZw9tYhNcEAy3y76LVaPk355BKUVwKBgAdhDA9DIFzpvIygaZId
5vbz7dRYQ5MnLT48DxUko33q7+qPQagZltFl+ICBPhVQ10FP1wpNJwPs0ap/XVlB
+wDT5l7WNe2r/XqkI9cwQtZHy+TLwFRygb9ko44wLoNKdYgPEHordKeyGXQQlt3Y
q7gf9VyYyWX6rkRsx/MV6hLf
-----END PRIVATE KEY-----`;

  const SERVER_CRT = `-----BEGIN CERTIFICATE-----
MIIDMDCCAhigAwIBAgIULV6Pt6CN+GC7Hhr9gkO1wFmEeIAwDQYJKoZIhvcNAQEL
BQAwHjEcMBoGA1UEAwwTQnVuLVRlc3QtVHJ1c3RlZC1DQTAeFw0yNjA3MDkxMzA5
NTFaFw0zNjA3MDYxMzA5NTFaMBQxEjAQBgNVBAMMCWxvY2FsaG9zdDCCASIwDQYJ
KoZIhvcNAQEBBQADggEPADCCAQoCggEBAJ/zRLEcZ6+8tk9+3tocEe6B+Ve+9fyJ
4JpVS2f9/y+EO6GzlTJkOsjrjFbiKPl4FK14rsls9jcEaBS3OPOxlVHy/RbsWypu
R3Q0vTwcqnuNodxWGAyM0pYcirOCv9/2VGct1d/OuvYkb/9YCkd6+c0XVOkkknrT
i4qSTkeZlymp3BeB0l4EbVkRzWkR7oQNSZBBeHh/gnyuay7wK9NVBd4q6dmdrCFW
xjt0qS8fbvAEp87C5p8zerZKetWpUl9pY3Sx1GLsfvk+syVjfnwAa7Gz8B5nUhRX
ZfGliM0juAS2UrsO/SQ7FJOkm5Ut3Unhn1KfqmvcwBQQdTOcwK1g0/UCAwEAAaNw
MG4wLAYDVR0RBCUwI4IJbG9jYWxob3N0hwR/AAABhxAAAAAAAAAAAAAAAAAAAAAB
MB0GA1UdDgQWBBTfIEZmI/+0PcpH+jHkfBQc9jNOVzAfBgNVHSMEGDAWgBQ+Ub20
vshUFo+vQrymr9MLIh2NQDANBgkqhkiG9w0BAQsFAAOCAQEADLkbKVP3W+RYFYIg
A0bfgJrQ1MhebrYk4W95BktNKRHuYE+22Nao8ZJcWXASNAoj++8Z03Be3fY0jHVn
rY7Fd4p0u0J/IpNfOBbzeT17HvrXQ9cUi7CtaStBKmDpkl1NVmoJNBzwpUISDH/T
mlWKKg3D5qG0H+RTOAgxDKmc6+fZWt5v/TgQq5hc1NB2WoZAk52uhRD0V7hhfmPy
ZMdsndROjusArt/+ACRYcGN8g+aoON1RUq1lYeefb2uGtWk3AKd9+nsqTUQsPB/V
aJSYfdU6MExCjVaib8zV8hjA0hCU0kQ0PlVvPrQkMn3RPhPwRzixLWrIuI4hz9sB
sm8N1g==
-----END CERTIFICATE-----`;

  const ROGUE_KEY = `-----BEGIN PRIVATE KEY-----
MIIEugIBADANBgkqhkiG9w0BAQEFAASCBKQwggSgAgEAAoIBAQCN6OeCnDUVF9dC
ouDNaM8hhpuK4NBm51XN+nm79zEAKTYjoW1j8zFZYfb03dCuYqVQ0rxlvHUFrEm1
/oOmcDbKHm0VjGN9xkhvfcTRvMcoKW52r3WwRCSLFkYFw+SvFFrtvC9zxpojtFLx
YY1rfBrnOeCsC34B9Jjb50ioyQcP+aMAy8AUFbBd2+gpslkDuMzFigLkWxXV/6dP
ta1ZjUOsAjbebGlZ78tSfhVEWpXudnH73y1Wj6hCIg9gdggfDwLqOu0mZa8/+3M7
TvR5hDstzUOx7I+Q48I7g/du/BIn8CNDRWqWbtz1jPNIJc8g7OnuMsvvZqWgQG7a
5bxBWUHtAgMBAAECggEAEo+wGElOOCASK8kaFkPrM7tjhNq653rColpsqcU/R4Ic
brSiljws7EAACS8qKGUGsned5MCtnbxXN9K+bXqn7+/i3LqsGLtiphKRN821Tu98
X1G71v5SuU6EgiSJOM00x3uhyUbkyl6/qorT8IcfDbdoR5iJNsBDbh/mRQ1mOxR9
9hoIv5UGsKTYqzm2v4y/W0MITpfp9NyrmExrvg52q20fAQJsGzLhY6mv/HpAbiWx
dhXuKKDK2kYiv4/5CRgZxDsVbBODTDlwlRTQibZuzFGUxbOjdXJiFS/CxuiggL5L
x6OgQxLCmlx3gJSWyd1y2YQUfqwio2IvROkMJgYngQKBgQDFE6af59JwfKAZfQjj
1/CWmg/nvbJId+kCBeRReDPEG4PZVn/iMYQ9U8HMtIGJmR1qPkS479zIhmt3loM8
LEqLmAB+MUhLBr9w0Ww6E1NOvZYl188DKCHlkyWIgZxLulqcOgpaetZZ1LJGADDJ
MOtHMih0f14M2lcIPcvvDClPCQKBgQC4Vr8kbNY8PwXF1RZYV/8x/Q4/avuwrJ0k
e6Gxk9/eHolIcU276QSQTut66KiFVUjLqNXwFX+FsHRh3L3bzfCzKP1XNdVgaKMy
mYIJpPAK0XF/1F5/1WjhFyvnQws3Ro6VUDT5Nefm9lrM6AdwTUvq6yObU9KP8pCQ
VPAyxn/wxQKBgG3K39ZQEWYHmC37AZvlrqxIUjoZ7Zv/6bjtzWAx5i0H4zGOxhoe
2fxMkDhaC5y7x65r2F9rigXRFUf/e0dnqXQRj5y+GfdqX/cbRP8pywygBGk6zKKG
ljPPAWcGRivOOzK0BxaXPpm3LEZhTsyXS0xTvkQAvUXN0hTOULHxhYX5An8qe9OR
kYPOXrf14CZGNgGag7fE5eMb1KxivBuH0YzGpEL/bx17MTjcCVQ7/2LXV9BvH3ou
2sWJCiHIbBdVkSDoKYo5jy6eCX+TKc3OazTnSV3fGBKvY3/IYI69vbXYB2rU/qc2
yDWqBRzoHJGaUDYu7gJGygq9IiovGWRCT30tAoGAZQsZvzJnXtHwuSOqvAdKbddX
2skPfTcFExiX1IB5mGO3hflMWIOSN3hHyR59QxKWKbDqecfa3MJBkUGhrmNZD2Sj
/5X6E7YRbJWdP9yYSc39/2KOQMM1vKYuS6ggQcgdKWcLlrRP1VXI7xX/BEZ/K2hw
TEdUSMbWShRVjPciMwU=
-----END PRIVATE KEY-----`;

  const ROGUE_CRT = `-----BEGIN CERTIFICATE-----
MIIDLjCCAhagAwIBAgIUCD6d9Di7zLh2+19ZFKkuuU/oxMgwDQYJKoZIhvcNAQEL
BQAwHDEaMBgGA1UEAwwRQnVuLVRlc3QtUm9ndWUtQ0EwHhcNMjYwNzA5MTMwOTUx
WhcNMzYwNzA2MTMwOTUxWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqG
SIb3DQEBAQUAA4IBDwAwggEKAoIBAQCN6OeCnDUVF9dCouDNaM8hhpuK4NBm51XN
+nm79zEAKTYjoW1j8zFZYfb03dCuYqVQ0rxlvHUFrEm1/oOmcDbKHm0VjGN9xkhv
fcTRvMcoKW52r3WwRCSLFkYFw+SvFFrtvC9zxpojtFLxYY1rfBrnOeCsC34B9Jjb
50ioyQcP+aMAy8AUFbBd2+gpslkDuMzFigLkWxXV/6dPta1ZjUOsAjbebGlZ78tS
fhVEWpXudnH73y1Wj6hCIg9gdggfDwLqOu0mZa8/+3M7TvR5hDstzUOx7I+Q48I7
g/du/BIn8CNDRWqWbtz1jPNIJc8g7OnuMsvvZqWgQG7a5bxBWUHtAgMBAAGjcDBu
MCwGA1UdEQQlMCOCCWxvY2FsaG9zdIcEfwAAAYcQAAAAAAAAAAAAAAAAAAAAATAd
BgNVHQ4EFgQUl5rCgVO/Wjb8QhyZnBLOwGvPZwYwHwYDVR0jBBgwFoAUimhDnL/h
FghNe5jeHKjRB6WbMF0wDQYJKoZIhvcNAQELBQADggEBAAVb8clHFZpkZF72j2u0
ulIQksCH4gSa5zamjsisnSlEh8j6jG4h8C5hGmGEh/zzHYKirR+Hqs8aiLA4BHlJ
mq2rP5gsSMPO1wkeu6ZOFIXsPKA7Tb2ZhNzL0W+xz4e9bbAXE9vSZQggQ2KstokV
uNg9oyZD5BBxvUGt3ZHSUu2k14HDhSyMnAEADTOAk4u28QxLaPcI7tyZ56Qy1Byf
UqDL36Xlwc8WG6xdgc3sU3oxGpqNx5Gb/nK2Oql+P8QDXBj2Ak2r5FtyuvzD0JZ4
ijlBfSKvj17k9aaZj8NI7cU/f1DhdxDutQgxZyikanCO3hOzoaNc6CiSQacYgEOm
Reo=
-----END CERTIFICATE-----`;

  const UNTRUSTED_MESSAGE = "unable to verify the first certificate";

  // https://github.com/oven-sh/bun/issues/33846
  describe.concurrent("Bun.connect (server certificate)", () => {
    async function connectTo(serverTls: { key: string; cert: string }, clientTls: Record<string, unknown> | boolean) {
      const received: string[] = [];
      const handshake = Promise.withResolvers<{
        authorizedArg: boolean;
        authorizedGetter: boolean;
        callbackError: string | null;
        getterError: string | null;
      }>();
      const closed = Promise.withResolvers<void>();
      const echoed = Promise.withResolvers<void>();

      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: serverTls,
        socket: {
          open() {},
          handshake(socket) {
            socket.write("hello-from-server\n");
          },
          data(socket, data) {
            socket.write(data);
          },
          close() {},
          error() {},
        },
      });

      let client: Bun.Socket;
      try {
        client = await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          tls: clientTls as Bun.TLSOptions,
          socket: {
            open() {},
            handshake(socket, authorized, authorizationError) {
              handshake.resolve({
                authorizedArg: authorized,
                authorizedGetter: socket.authorized,
                callbackError: authorizationError?.message ?? null,
                getterError: socket.getAuthorizationError()?.message ?? null,
              });
            },
            data(_socket, data) {
              received.push(data.toString());
              if (received.join("").includes("ping")) echoed.resolve();
            },
            close() {
              closed.resolve();
            },
            error(_socket, err) {
              handshake.reject(err);
              echoed.reject(err);
            },
            connectError(_socket, err) {
              handshake.reject(err);
              closed.reject(err);
              echoed.reject(err);
            },
          },
        });
      } catch (e) {
        server.stop(true);
        throw e;
      }

      return {
        server,
        client,
        received,
        handshake,
        closed,
        echoed,
        [Symbol.dispose]() {
          client.end();
          server.stop(true);
        },
      };
    }

    // A rejecting client reports the failed verdict at the callback, like
    // node v26.3.0 (secureConnect never fires; socket.authorized is false).
    it.each([
      ["closes a connection whose server certificate is not trusted", { ca: CA_CRT }],
      ["closes an untrusted connection with tls: true", true],
    ] as const)("%s", async (_name, clientTls) => {
      using t = await connectTo({ key: ROGUE_KEY, cert: ROGUE_CRT }, clientTls);
      expect(await t.handshake.promise).toEqual({
        authorizedArg: false,
        authorizedGetter: false,
        callbackError: UNTRUSTED_MESSAGE,
        getterError: UNTRUSTED_MESSAGE,
      });
      await t.closed.promise;
      expect(t.received).toEqual([]);
      // The verdict must stay readable after the forced close.
      expect(t.client.getAuthorizationError()?.message).toBe(UNTRUSTED_MESSAGE);
    });

    it("reports authorized=false but keeps the connection with rejectUnauthorized: false", async () => {
      using t = await connectTo({ key: ROGUE_KEY, cert: ROGUE_CRT }, { ca: CA_CRT, rejectUnauthorized: false });
      expect(await t.handshake.promise).toEqual({
        authorizedArg: true,
        authorizedGetter: false,
        callbackError: UNTRUSTED_MESSAGE,
        getterError: UNTRUSTED_MESSAGE,
      });
      t.client.write("ping");
      await t.echoed.promise;
      expect(t.received.join("")).toBe("hello-from-server\nping");
    });

    it.each([
      [
        "closes an untrusted connection upgraded with only a secureContext",
        () => ({ secureContext: (createSecureContext({ ca: CA_CRT }) as any).context }),
      ],
      ["closes an untrusted connection upgraded with tls: true", () => ({ tls: true })],
    ] as const)("%s", async (_name, upgradeOptions) => {
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("hello-from-server\n");
          },
          data(socket, data) {
            socket.write(data);
          },
          close() {},
          error() {},
        },
      });

      const received: string[] = [];
      const handshake = Promise.withResolvers<{ authorized: boolean; error: string | null; rawWrite: number }>();
      const closed = Promise.withResolvers<void>();

      using tcp = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: { data() {}, close() {}, error() {} },
      });
      const [raw, secure] = tcp.upgradeTLS({
        ...upgradeOptions(),
        socket: {
          handshake(socket: Socket, _success: boolean, authorizationError: Error | null) {
            handshake.resolve({
              authorized: socket.authorized,
              error: authorizationError?.message ?? null,
              // The raw twin shares the fd: its writes must refuse too. A
              // rejecting client's REJECTED flag propagates to the twin so a
              // MITM that failed verification can never receive plaintext.
              rawWrite: raw.write("must-not-reach-the-peer"),
            });
          },
          data(_socket: Socket, data: Buffer) {
            received.push(data.toString());
          },
          close() {
            closed.resolve();
          },
          error() {},
        },
      } as any);
      using _raw = raw;
      using _secure = secure;

      expect(await handshake.promise).toEqual({ authorized: false, error: UNTRUSTED_MESSAGE, rawWrite: -1 });
      await closed.promise;
      expect(received).toEqual([]);
    });

    it("refuses raw-twin writes after a failed (non-policy) handshake", async () => {
      // rejectUnauthorized: false so the policy-reject path stays out of the
      // picture: the transport must fail closed purely because the handshake
      // itself failed (the peer is not speaking TLS), the way node destroys
      // the underlying socket on a TLS failure.
      const serverReceived: string[] = [];
      const failure = Promise.withResolvers<number>();
      const closed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open(socket) {
            socket.write("this-is-not-a-tls-server\n");
          },
          data(_socket, data) {
            serverReceived.push(data.toString("latin1"));
          },
          close() {},
          error() {},
        },
      });
      using tcp = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: { data() {}, close() {}, error() {} },
      });
      const [raw, secure] = tcp.upgradeTLS({
        tls: { rejectUnauthorized: false },
        socket: {
          handshake(_socket: Socket, success: boolean) {
            if (!success) failure.resolve(raw.write("plaintext-after-failed-handshake"));
          },
          error() {
            // Protocol failures surface here; the raw twin must already be
            // fail-closed by the time JS observes the failure.
            failure.resolve(raw.write("plaintext-after-failed-handshake"));
          },
          data() {},
          close() {
            closed.resolve();
          },
        },
      } as any);
      using _raw = raw;
      using _secure = secure;

      expect(await failure.promise).toBe(-1);
      await closed.promise;
      expect(serverReceived.join("")).not.toContain("plaintext-after-failed-handshake");
    });

    it("keeps a connection whose server certificate is trusted", async () => {
      using t = await connectTo({ key: SERVER_KEY, cert: SERVER_CRT }, { ca: CA_CRT });
      expect(await t.handshake.promise).toEqual({
        authorizedArg: true,
        authorizedGetter: true,
        callbackError: null,
        getterError: null,
      });
      t.client.write("ping");
      await t.echoed.promise;
      expect(t.received.join("")).toBe("hello-from-server\nping");
    });

    it("closes an untrusted connection when no handshake callback is provided", async () => {
      const opened = Promise.withResolvers<{ authorized: boolean; error: string | null }>();
      const closed = Promise.withResolvers<void>();
      const received: string[] = [];
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("hello-from-server\n");
          },
          data() {},
          close() {},
          error() {},
        },
      });
      using client = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: CA_CRT },
        socket: {
          open(socket) {
            opened.resolve({
              authorized: socket.authorized,
              error: socket.getAuthorizationError()?.message ?? null,
            });
          },
          data(_socket, data) {
            received.push(data.toString());
          },
          close() {
            closed.resolve();
          },
          error(_socket, err) {
            opened.reject(err);
            closed.reject(err);
          },
          connectError(_socket, err) {
            opened.reject(err);
            closed.reject(err);
          },
        },
      });
      expect(await opened.promise).toEqual({ authorized: false, error: UNTRUSTED_MESSAGE });
      await closed.promise;
      expect(received).toEqual([]);
    });

    it("refuses writes issued from the handshake callback of a rejected connection", async () => {
      const serverReceived: string[] = [];
      const handshake = Promise.withResolvers<number>();
      const closed = Promise.withResolvers<void>();
      const serverClosed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: {
          open() {},
          data(_socket, data) {
            serverReceived.push(data.toString());
          },
          close() {
            serverClosed.resolve();
          },
          error() {},
        },
      });
      using client = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: CA_CRT },
        socket: {
          open() {},
          handshake(socket) {
            // Fail closed: the rejected peer failed chain verification, so the
            // write is refused outright (-1) rather than sealed with keys a
            // malicious server can derive from the ECDHE exchange.
            handshake.resolve(socket.write("token-that-must-never-reach-a-mitm"));
          },
          data() {},
          close() {
            closed.resolve();
          },
          error(_socket, err) {
            handshake.reject(err);
            closed.reject(err);
          },
          connectError(_socket, err) {
            handshake.reject(err);
            closed.reject(err);
            serverClosed.reject(err);
          },
        },
      });
      expect(await handshake.promise).toBe(-1);
      await closed.promise;
      await serverClosed.promise;
      expect(serverReceived).toEqual([]);
    });

    it("closes a connection whose certificate does not match the hostname", async () => {
      using t = await connectTo({ key: SERVER_KEY, cert: SERVER_CRT }, { ca: CA_CRT, serverName: "wrong.example.com" });
      expect(await t.handshake.promise).toEqual({
        authorizedArg: false,
        authorizedGetter: false,
        callbackError:
          "Hostname/IP does not match certificate's altnames: Host: wrong.example.com. is not in the cert's altnames: DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1",
        getterError:
          "Hostname/IP does not match certificate's altnames: Host: wrong.example.com. is not in the cert's altnames: DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1",
      });
      await t.closed.promise;
      expect(t.received).toEqual([]);
      // The verdict must stay readable after the forced close.
      expect(t.client.getAuthorizationError()?.message).toBe(
        "Hostname/IP does not match certificate's altnames: Host: wrong.example.com. is not in the cert's altnames: DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1",
      );
      expect((t.client.getAuthorizationError() as any)?.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    });

    // node:tls sockets own server-identity policy in JS: an accepting
    // checkServerIdentity override must keep a mismatched-hostname connection.
    it("does not enforce a hostname mismatch on node:tls sockets", async () => {
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: SERVER_KEY, cert: SERVER_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("hello-from-server\n");
          },
          data(socket, data) {
            socket.write(data);
          },
          close() {},
          error() {},
        },
      });
      const received: string[] = [];
      const echoed = Promise.withResolvers<void>();
      const client = tlsConnect({
        host: "127.0.0.1",
        port: server.port,
        ca: CA_CRT,
        servername: "wrong.example.com",
        checkServerIdentity: () => undefined,
      });
      client.on("secureConnect", () => client.write("ping"));
      client.on("data", d => {
        received.push(d.toString());
        if (received.join("").includes("ping")) echoed.resolve();
      });
      client.on("error", err => echoed.reject(err));
      client.on("close", () => echoed.reject(new Error("client closed before the echo completed")));
      try {
        await echoed.promise;
        expect(received.join("")).toBe("hello-from-server\nping");
      } finally {
        client.removeAllListeners("close");
        client.destroy();
      }
    });

    // Reverse tunnel: the peer dials in over TCP and the accepting side
    // becomes the TLS client over the accepted socket. Identity stays owned
    // by node:tls's JS layer on this path too.
    it("honors an accepting checkServerIdentity on a listener-accepted net.Socket", async () => {
      const done = Promise.withResolvers<string>();
      const srv = net.createServer(accepted => {
        const c = tlsConnect({
          socket: accepted,
          ca: CA_CRT,
          servername: "wrong.example.com",
          checkServerIdentity: () => undefined,
        });
        c.on("secureConnect", () => c.write("ping"));
        c.on("data", d => done.resolve(d.toString()));
        c.on("error", err => done.reject(err));
        c.on("close", () => done.reject(new Error("closed before the echo completed")));
      });
      await new Promise<void>(resolve => srv.listen(0, "127.0.0.1", () => resolve()));
      const raw = await Bun.connect({
        hostname: "127.0.0.1",
        port: (srv.address() as import("node:net").AddressInfo).port,
        socket: { data() {}, close() {}, error() {} },
      });
      raw.upgradeTLS({
        isServer: true,
        tls: { key: SERVER_KEY, cert: SERVER_CRT },
        socket: {
          handshake() {},
          data(s: Socket, d: Buffer) {
            s.write(d);
          },
          close() {},
          error() {},
        },
      } as any);
      try {
        expect(await done.promise).toBe("ping");
      } finally {
        raw.end();
        srv.close();
      }
    });

    it("rejects a hostname mismatch on a listener-accepted net.Socket with Node's error", async () => {
      const done = Promise.withResolvers<string>();
      const srv = net.createServer(accepted => {
        const c = tlsConnect({
          socket: accepted,
          ca: CA_CRT,
          servername: "wrong.example.com",
        });
        c.on("data", () => done.reject(new Error("data flowed to a mis-identified peer")));
        c.on("error", err => done.resolve((err as any).code ?? err.message));
        c.on("close", () => done.resolve("closed with no error"));
      });
      await new Promise<void>(resolve => srv.listen(0, "127.0.0.1", () => resolve()));
      const raw = await Bun.connect({
        hostname: "127.0.0.1",
        port: (srv.address() as import("node:net").AddressInfo).port,
        socket: { data() {}, close() {}, error() {} },
      });
      raw.upgradeTLS({
        isServer: true,
        tls: { key: SERVER_KEY, cert: SERVER_CRT },
        socket: {
          handshake() {},
          data() {},
          close() {},
          error() {},
        },
      } as any);
      try {
        expect(await done.promise).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
      } finally {
        raw.end();
        srv.close();
      }
    });

    it("does not enforce a hostname mismatch on a node:tls socket wrapping an existing net.Socket", async () => {
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: SERVER_KEY, cert: SERVER_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("hello-from-server\n");
          },
          data(socket, data) {
            socket.write(data);
          },
          close() {},
          error() {},
        },
      });
      const received: string[] = [];
      const echoed = Promise.withResolvers<void>();
      const raw = net.connect(server.port, "127.0.0.1");
      await new Promise<void>(resolve => raw.once("connect", resolve));
      const client = tlsConnect({
        socket: raw,
        ca: CA_CRT,
        servername: "wrong.example.com",
        checkServerIdentity: () => undefined,
      });
      client.on("secureConnect", () => client.write("ping"));
      client.on("data", d => {
        received.push(d.toString());
        if (received.join("").includes("ping")) echoed.resolve();
      });
      client.on("error", err => echoed.reject(err));
      client.on("close", () => echoed.reject(new Error("client closed before the echo completed")));
      try {
        await echoed.promise;
        expect(received.join("")).toBe("hello-from-server\nping");
      } finally {
        client.removeAllListeners("close");
        client.destroy();
        raw.destroy();
      }
    });

    it("keeps a hostname mismatch with rejectUnauthorized: false", async () => {
      using t = await connectTo(
        { key: SERVER_KEY, cert: SERVER_CRT },
        { ca: CA_CRT, serverName: "wrong.example.com", rejectUnauthorized: false },
      );
      expect(await t.handshake.promise).toEqual({
        authorizedArg: false,
        authorizedGetter: false,
        callbackError:
          "Hostname/IP does not match certificate's altnames: Host: wrong.example.com. is not in the cert's altnames: DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1",
        getterError:
          "Hostname/IP does not match certificate's altnames: Host: wrong.example.com. is not in the cert's altnames: DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1",
      });
      t.client.write("ping");
      await t.echoed.promise;
      expect(t.received.join("")).toBe("hello-from-server\nping");
    });

    const NODE_TLS_FIXTURES = join(import.meta.dir, "..", "..", "node", "tls", "fixtures");
    const AGENT1_KEY = readFileSync(join(NODE_TLS_FIXTURES, "agent1-key.pem"), "utf8");
    const AGENT1_CRT = readFileSync(join(NODE_TLS_FIXTURES, "agent1-cert.pem"), "utf8");
    const CA1_CRT = readFileSync(join(NODE_TLS_FIXTURES, "ca1-cert.pem"), "utf8");
    const AGENT1_LOCALHOST_MISMATCH =
      "Hostname/IP does not match certificate's altnames: Host: localhost. is not cert's CN: agent1";

    async function connectOverUnix(prefix: string, clientTls: Record<string, unknown>) {
      const dir = tempDir(prefix, {});
      const sock = join(String(dir), "s.sock");
      const received: string[] = [];
      const handshake = Promise.withResolvers<{
        authorizedArg: boolean;
        authorizedGetter: boolean;
        callbackError: string | null;
        callbackCode: string | null;
        getterError: string | null;
        getterCode: string | null;
      }>();
      const closed = Promise.withResolvers<void>();
      const echoed = Promise.withResolvers<void>();

      const server = Bun.listen({
        unix: sock,
        tls: { key: AGENT1_KEY, cert: AGENT1_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("hello-from-server\n");
          },
          data(socket, data) {
            socket.write(data);
          },
          close() {},
          error() {},
        },
      });

      let client: Bun.Socket;
      try {
        client = await Bun.connect({
          unix: sock,
          tls: clientTls as Bun.TLSOptions,
          socket: {
            open() {},
            handshake(socket, authorized, authorizationError) {
              handshake.resolve({
                authorizedArg: authorized,
                authorizedGetter: socket.authorized,
                callbackError: authorizationError?.message ?? null,
                callbackCode: (authorizationError as any)?.code ?? null,
                getterError: socket.getAuthorizationError()?.message ?? null,
                getterCode: (socket.getAuthorizationError() as any)?.code ?? null,
              });
            },
            data(_socket, data) {
              received.push(data.toString());
              if (received.join("").includes("ping")) echoed.resolve();
            },
            close() {
              closed.resolve();
            },
            error(_socket, err) {
              handshake.reject(err);
              echoed.reject(err);
            },
            connectError(_socket, err) {
              handshake.reject(err);
              closed.reject(err);
              echoed.reject(err);
            },
          },
        });
      } catch (e) {
        server.stop(true);
        dir[Symbol.dispose]();
        throw e;
      }

      return {
        server,
        client,
        received,
        handshake,
        closed,
        echoed,
        [Symbol.dispose]() {
          client.end();
          server.stop(true);
          dir[Symbol.dispose]();
        },
      };
    }

    it("verifies the server certificate against localhost over a unix socket when no serverName is given", async () => {
      using t = await connectOverUnix("uds-tls-identity-reject", { ca: CA1_CRT });
      expect(await t.handshake.promise).toEqual({
        authorizedArg: false,
        authorizedGetter: false,
        callbackError: AGENT1_LOCALHOST_MISMATCH,
        callbackCode: "ERR_TLS_CERT_ALTNAME_INVALID",
        getterError: AGENT1_LOCALHOST_MISMATCH,
        getterCode: "ERR_TLS_CERT_ALTNAME_INVALID",
      });
      await t.closed.promise;
      expect(t.received).toEqual([]);
      expect((t.client.getAuthorizationError() as any)?.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");

      using ok = await connectOverUnix("uds-tls-identity-match", { ca: CA1_CRT, serverName: "agent1" });
      expect(await ok.handshake.promise).toEqual({
        authorizedArg: true,
        authorizedGetter: true,
        callbackError: null,
        callbackCode: null,
        getterError: null,
        getterCode: null,
      });
      ok.client.write("ping");
      await ok.echoed.promise;
      expect(ok.received.join("")).toBe("hello-from-server\nping");
    });

    it("reports authorized=false over a unix socket with rejectUnauthorized: false when the certificate does not name localhost", async () => {
      using t = await connectOverUnix("uds-tls-identity-keep", { ca: CA1_CRT, rejectUnauthorized: false });
      expect(await t.handshake.promise).toEqual({
        authorizedArg: false,
        authorizedGetter: false,
        callbackError: AGENT1_LOCALHOST_MISMATCH,
        callbackCode: "ERR_TLS_CERT_ALTNAME_INVALID",
        getterError: AGENT1_LOCALHOST_MISMATCH,
        getterCode: "ERR_TLS_CERT_ALTNAME_INVALID",
      });
      t.client.write("ping");
      await t.echoed.promise;
      expect(t.received.join("")).toBe("hello-from-server\nping");
    });
  });

  // https://github.com/oven-sh/bun/issues/33754
  describe.concurrent("Bun.listen (client certificate)", () => {
    async function acceptFrom(serverTlsExtra: Record<string, unknown>, clientCert?: { key: string; cert: string }) {
      const serverReceived: string[] = [];
      const clientReceived: string[] = [];
      const handshake = Promise.withResolvers<{
        successArg: boolean;
        authorizedGetter: boolean;
        callbackError: string | null;
        getterError: string | null;
        writeResult: number;
      }>();
      const serverClosed = Promise.withResolvers<void>();
      const clientClosed = Promise.withResolvers<void>();
      const echoed = Promise.withResolvers<void>();

      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: SERVER_KEY, cert: SERVER_CRT, ...serverTlsExtra },
        socket: {
          open() {},
          handshake(socket, success, authorizationError) {
            handshake.resolve({
              successArg: success,
              authorizedGetter: socket.authorized,
              callbackError: authorizationError?.message ?? null,
              getterError: socket.getAuthorizationError()?.message ?? null,
              writeResult: socket.write("hello-from-server\n"),
            });
          },
          data(socket, data) {
            serverReceived.push(data.toString());
            socket.write(data);
          },
          close() {
            serverClosed.resolve();
          },
          error() {},
        },
      });

      let client: Bun.Socket;
      try {
        client = await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          tls: { ca: CA_CRT, serverName: "localhost", ...(clientCert ?? {}) },
          socket: {
            open() {},
            handshake(socket) {
              socket.write("client-app-data\n");
            },
            data(_socket, data) {
              clientReceived.push(data.toString());
              if (clientReceived.join("").includes("client-app-data\n")) echoed.resolve();
            },
            close() {
              clientClosed.resolve();
            },
            error(_socket, err) {
              handshake.reject(err);
              echoed.reject(err);
            },
            connectError(_socket, err) {
              handshake.reject(err);
              serverClosed.reject(err);
              clientClosed.reject(err);
              echoed.reject(err);
            },
          },
        });
      } catch (e) {
        server.stop(true);
        throw e;
      }

      return {
        server,
        client,
        serverReceived,
        clientReceived,
        handshake,
        serverClosed,
        clientClosed,
        echoed,
        [Symbol.dispose]() {
          client.end();
          server.stop(true);
        },
      };
    }

    it("closes a connection whose client certificate is not trusted", async () => {
      using t = await acceptFrom({ ca: CA_CRT, requestCert: true }, { key: ROGUE_KEY, cert: ROGUE_CRT });
      expect(await t.handshake.promise).toEqual({
        successArg: true,
        authorizedGetter: false,
        callbackError: UNTRUSTED_MESSAGE,
        getterError: UNTRUSTED_MESSAGE,
        writeResult: -1,
      });
      await t.serverClosed.promise;
      await t.clientClosed.promise;
      expect(t.serverReceived).toEqual([]);
      expect(t.clientReceived).toEqual([]);
    });

    it("keeps a connection whose client certificate is trusted", async () => {
      using t = await acceptFrom({ ca: CA_CRT, requestCert: true }, { key: SERVER_KEY, cert: SERVER_CRT });
      expect(await t.handshake.promise).toEqual({
        successArg: true,
        authorizedGetter: true,
        callbackError: null,
        getterError: null,
        writeResult: "hello-from-server\n".length,
      });
      await t.echoed.promise;
      expect(t.serverReceived.join("")).toBe("client-app-data\n");
    });

    it("keeps an untrusted client certificate with rejectUnauthorized: false but reports authorized=false", async () => {
      using t = await acceptFrom(
        { ca: CA_CRT, requestCert: true, rejectUnauthorized: false },
        { key: ROGUE_KEY, cert: ROGUE_CRT },
      );
      expect(await t.handshake.promise).toEqual({
        successArg: true,
        authorizedGetter: false,
        callbackError: UNTRUSTED_MESSAGE,
        getterError: UNTRUSTED_MESSAGE,
        writeResult: "hello-from-server\n".length,
      });
      await t.echoed.promise;
      expect(t.serverReceived.join("")).toBe("client-app-data\n");
    });

    // A bare `secureContext` carries no parsed config; the policy comes from
    // the context's own verify mode.
    it.each([
      [
        "closes an untrusted client certificate on an isServer upgrade with only a secureContext",
        () => ({
          secureContext: (
            createSecureContext({
              key: SERVER_KEY,
              cert: SERVER_CRT,
              ca: CA_CRT,
              requestCert: true,
              rejectUnauthorized: true,
            } as any) as any
          ).context,
        }),
      ],
      [
        "closes an untrusted client certificate on a socket upgraded with isServer: true",
        () => ({ tls: { key: SERVER_KEY, cert: SERVER_CRT, ca: CA_CRT, requestCert: true } }),
      ],
    ] as const)("%s", async (_name, upgradeOptions) => {
      const serverReceived: string[] = [];
      const handshake = Promise.withResolvers<{ authorized: boolean; error: string | null; writeResult: number }>();
      const serverClosed = Promise.withResolvers<void>();
      const clientClosed = Promise.withResolvers<void>();
      using listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open() {},
          data(raw, chunk) {
            raw.upgradeTLS({
              isServer: true,
              initialData: chunk,
              ...upgradeOptions(),
              socket: {
                open() {},
                handshake(secure: Socket, _success: boolean, authorizationError: Error | null) {
                  handshake.resolve({
                    authorized: secure.authorized,
                    error: authorizationError?.message ?? null,
                    writeResult: secure.write("hello-from-server\n"),
                  });
                },
                data(_secure: Socket, payload: Buffer) {
                  serverReceived.push(payload.toString());
                },
                close() {
                  serverClosed.resolve();
                },
                error() {},
              },
            } as any);
          },
          error(_raw, err) {
            handshake.reject(err);
            serverClosed.reject(err);
          },
          close() {},
        },
      });
      using client = await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: { ca: CA_CRT, serverName: "localhost", key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("client-app-data\n");
          },
          data() {},
          close() {
            clientClosed.resolve();
          },
          error() {},
          connectError(_socket, err) {
            handshake.reject(err);
            clientClosed.reject(err);
            serverClosed.reject(err);
          },
        },
      });
      void client;
      expect(await handshake.promise).toEqual({ authorized: false, error: UNTRUSTED_MESSAGE, writeResult: -1 });
      await serverClosed.promise;
      expect(serverReceived).toEqual([]);
      await clientClosed.promise;
    });

    // upgradeTLS({ isServer: true }) sockets act as the TLS server: the
    // client-only server-identity check must not run against the peer's
    // client certificate.
    it("keeps a valid client certificate on an isServer upgrade with an unrelated serverName", async () => {
      const handshake = Promise.withResolvers<{ authorized: boolean; error: string | null }>();
      const echoed = Promise.withResolvers<void>();
      const serverReceived: string[] = [];
      using listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open() {},
          data(raw, chunk) {
            raw.upgradeTLS({
              isServer: true,
              initialData: chunk,
              tls: {
                key: SERVER_KEY,
                cert: SERVER_CRT,
                ca: CA_CRT,
                requestCert: true,
                serverName: "wrong.example.com",
              },
              socket: {
                handshake(secure: Socket, _success: boolean, authorizationError: Error | null) {
                  handshake.resolve({
                    authorized: secure.authorized,
                    error: authorizationError?.message ?? null,
                  });
                },
                data(secure: Socket, payload: Buffer) {
                  serverReceived.push(payload.toString());
                  secure.write(payload);
                },
                close() {},
                error() {},
              },
            } as any);
          },
          error(_raw, err) {
            handshake.reject(err);
            echoed.reject(err);
          },
          close() {},
        },
      });
      using client = await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: { ca: CA_CRT, serverName: "localhost", key: SERVER_KEY, cert: SERVER_CRT },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("valid-mtls-data");
          },
          data() {
            echoed.resolve();
          },
          close() {},
          error() {},
          connectError(_socket, err) {
            handshake.reject(err);
            echoed.reject(err);
          },
        },
      });
      void client;
      expect(await handshake.promise).toEqual({ authorized: true, error: null });
      await echoed.promise;
      expect(serverReceived.join("")).toBe("valid-mtls-data");
    });

    it("rejects a client that presents no certificate when one is required", async () => {
      const serverReceived: string[] = [];
      const clientClosed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: SERVER_KEY, cert: SERVER_CRT, ca: CA_CRT, requestCert: true },
        socket: {
          open() {},
          handshake() {},
          data(_socket, data) {
            serverReceived.push(data.toString());
          },
          close() {},
          error() {},
        },
      });
      using client = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: CA_CRT, serverName: "localhost" },
        socket: {
          open() {},
          handshake(socket) {
            socket.write("client-app-data\n");
          },
          data() {},
          close() {
            clientClosed.resolve();
          },
          error() {},
          connectError(_socket, err) {
            clientClosed.reject(err);
          },
        },
      });
      await clientClosed.promise;
      expect(serverReceived).toEqual([]);
    });

    it("reports authorized=false on a server that never requested a client certificate", async () => {
      using t = await acceptFrom({});
      expect(await t.handshake.promise).toEqual({
        successArg: true,
        authorizedGetter: false,
        callbackError: "unable to get issuer certificate",
        getterError: "unable to get issuer certificate",
        writeResult: "hello-from-server\n".length,
      });
      await t.echoed.promise;
      expect(t.serverReceived.join("")).toBe("client-app-data\n");
    });
  });

  // A test that times out runs no `finally`. What it left open would hold the
  // spill slot of the loop for the tests that follow.
  const leftOpen = new Set<() => void>();
  afterAll(() => {
    for (const close of leftOpen) close();
  });

  // A connection that the peer answers: what was written before it has been
  // read by the time it resolves.
  async function pendingReadsDone() {
    const server = net.createServer(socket => socket.end("x"));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
    await once(socket, "data");
    socket.destroy();
    server.close();
  }

  // Starts a relay in front of `port` that holds the server's flight until
  // the client's FIN arrived, and never closes a connection by itself.
  async function relayHoldingServerFlight(port: number, onFlightForwarded = () => {}) {
    const relayed: net.Socket[] = [];
    const relay = net.createServer({ allowHalfOpen: true }, downstream => {
      const upstream = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
      relayed.push(downstream, upstream);
      const held: Buffer[] = [];
      let sawClientFin = false;
      downstream.on("data", data => upstream.write(data));
      downstream.on("end", () => {
        sawClientFin = true;
        for (const data of held.splice(0)) downstream.write(data, onFlightForwarded);
      });
      upstream.on("data", (data: Buffer) =>
        sawClientFin ? downstream.write(data, onFlightForwarded) : held.push(data),
      );
      downstream.on("error", () => {});
      upstream.on("error", () => {});
      downstream.on("close", () => upstream.destroy());
      upstream.on("close", () => downstream.destroy());
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");
    const close = () => {
      leftOpen.delete(close);
      for (const socket of relayed) socket.destroy();
      relay.close();
    };
    leftOpen.add(close);
    return { port: (relay.address() as net.AddressInfo).port, close };
  }

  // A rejecting TLS 1.2 server calls shutdown() while the handshake runs. It
  // still owes the client a flight when its handshake completes, and that
  // flight can no longer leave. The trusted client is the control.
  async function rejectingTls12Server(trusted: boolean) {
    const events: string[] = [];
    const handshake = Promise.withResolvers<{
      successArg: boolean;
      authorizedGetter: boolean;
      error: string | null;
    }>();
    const serverClosed = Promise.withResolvers<void>();
    const rawClosed = Promise.withResolvers<void>();
    let serverSocket: Socket | undefined;
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: SERVER_KEY, cert: SERVER_CRT, ca: CA_CRT, requestCert: true },
      socket: {
        open(socket) {
          serverSocket = socket;
        },
        handshake(socket, success, authorizationError) {
          events.push("handshake");
          handshake.resolve({
            successArg: success,
            authorizedGetter: socket.authorized,
            error: authorizationError?.message ?? null,
          });
        },
        data() {},
        close() {
          events.push("close");
          serverClosed.resolve();
        },
        error() {},
      },
    });
    const raw = net.connect({ port: server.port, host: "127.0.0.1", allowHalfOpen: true });
    const closeRaw = () => {
      leftOpen.delete(closeRaw);
      raw.destroy();
    };
    leftOpen.add(closeRaw);
    raw.on("error", err => {
      handshake.reject(err);
      serverClosed.reject(err);
    });
    raw.on("close", () => rawClosed.resolve());
    const held: Buffer[] = [];
    let sawServerFin = false;
    let sentClientHello = false;
    const transport = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        if (!sentClientHello || sawServerFin) raw.write(chunk);
        else held.push(chunk);
        sentClientHello = true;
        callback();
      },
    });
    raw.once("data", () => serverSocket!.shutdown());
    raw.on("data", data => transport.push(data));
    raw.on("end", () => {
      sawServerFin = true;
      raw.write(Buffer.concat(held.splice(0)));
    });
    const client = tlsConnect({
      socket: transport,
      servername: "localhost",
      rejectUnauthorized: false,
      ...(trusted ? { key: SERVER_KEY, cert: SERVER_CRT } : { key: ROGUE_KEY, cert: ROGUE_CRT }),
      maxVersion: "TLSv1.2",
    });
    client.on("error", () => {});
    try {
      expect(await handshake.promise).toEqual(
        trusted
          ? { successArg: true, authorizedGetter: true, error: null }
          : { successArg: true, authorizedGetter: false, error: UNTRUSTED_MESSAGE },
      );
      if (trusted) {
        // The server keeps this client: it does not close by itself.
        await pendingReadsDone();
        expect(events).toEqual(["handshake"]);
      } else {
        // The client did nothing to close the connection so far.
        await serverClosed.promise;
      }
      raw.end();
      await Promise.all([rawClosed.promise, serverClosed.promise]);
      expect(events).toEqual(["handshake", "close"]);
    } finally {
      client.destroy();
      closeRaw();
    }
  }

  // Runs `body` while the ciphertext of one socket waits for a slow reader. No
  // other socket on the loop batches its records in that time.
  async function whileAnotherSocketWaitsForASlowReader(body: () => Promise<void>) {
    let writer: Socket | undefined;
    const writerReady = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
      socket: {
        open() {},
        handshake(socket) {
          writer = socket;
          writerReady.resolve();
        },
        data() {},
        close() {},
        error() {},
      },
    });
    // The slow reader stops reading when its handshake is done.
    const slowReader = net.connect({ port: server.port, host: "127.0.0.1" });
    slowReader.on("error", () => {});
    const reader = tlsConnect({ socket: slowReader, servername: "localhost", rejectUnauthorized: false });
    reader.on("error", () => {});
    let writing = true;
    const stop = () => {
      leftOpen.delete(stop);
      writing = false;
      reader.destroy();
      slowReader.destroy();
      writer?.terminate();
    };
    leftOpen.add(stop);
    try {
      await Promise.all([once(reader, "secureConnect"), writerReady.promise]);
      reader.pause();
      slowReader.pause();
      // Write on each turn of the loop, so that a new short write follows each
      // drain. The first short write leaves ciphertext that waits for the reader.
      const chunk = Buffer.alloc(1024 * 1024, "x");
      const firstShortWrite = Promise.withResolvers<void>();
      const keepWriting = () => {
        if (!writing) return;
        if (writer!.write(chunk) < chunk.length) firstShortWrite.resolve();
        setImmediate(keepWriting);
      };
      keepWriting();
      await firstShortWrite.promise;
      await body();
    } finally {
      stop();
    }
  }

  // A sent FIN says nothing about the peer's certificate, and the socket keeps
  // reading, so the handshake still completes and still has to check it. The
  // tests hold the peer's flight until the FIN arrived, so the order does not
  // depend on timing.
  describe.concurrent("shutdown() while the handshake runs", () => {
    for (const trusted of [false, true]) {
      it(`a client reads the check of ${trusted ? "a trusted" : "an untrusted"} server certificate`, async () => {
        const handshake = Promise.withResolvers<{
          successArg: boolean;
          authorizedGetter: boolean;
          callbackCode: string | null;
          getterCode: string | null;
        }>();
        const closed = Promise.withResolvers<void>();
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          tls: trusted ? { key: SERVER_KEY, cert: SERVER_CRT } : { key: ROGUE_KEY, cert: ROGUE_CRT },
          socket: { open() {}, handshake() {}, data() {}, close() {}, error() {} },
        });
        const relay = await relayHoldingServerFlight(server.port);
        try {
          using _client = await Bun.connect({
            hostname: "127.0.0.1",
            port: relay.port,
            tls: { ca: CA_CRT, serverName: "localhost", rejectUnauthorized: false },
            socket: {
              // The ClientHello leaves when `open` returns.
              open(socket) {
                setImmediate(() => socket.shutdown());
              },
              handshake(socket, success, authorizationError) {
                handshake.resolve({
                  successArg: success,
                  authorizedGetter: socket.authorized,
                  callbackCode: (authorizationError as NodeJS.ErrnoException | null)?.code ?? null,
                  getterCode: (socket.getAuthorizationError() as NodeJS.ErrnoException | null)?.code ?? null,
                });
              },
              data() {},
              close() {
                closed.resolve();
              },
              error(_socket, err) {
                handshake.reject(err);
              },
              connectError(_socket, err) {
                handshake.reject(err);
                closed.reject(err);
              },
            },
          });
          expect(await handshake.promise).toEqual(
            trusted
              ? { successArg: true, authorizedGetter: true, callbackCode: null, getterCode: null }
              : {
                  successArg: true,
                  authorizedGetter: false,
                  callbackCode: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
                  getterCode: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
                },
          );
        } finally {
          relay.close();
        }
        await closed.promise;
      });

      for (const pieces of [1, 2]) {
        const certificate = trusted ? "a trusted" : "an untrusted";
        it(`a rejecting server reads the check of ${certificate} client certificate that arrives in ${pieces} read(s)`, async () => {
          const handshake = Promise.withResolvers<{
            successArg: boolean;
            authorizedGetter: boolean;
            error: string | null;
          }>();
          const serverClosed = Promise.withResolvers<void>();
          const serverData = Promise.withResolvers<string>();
          const serverReceived: string[] = [];
          let serverSocket: Socket | undefined;
          using server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            tls: { key: SERVER_KEY, cert: SERVER_CRT, ca: CA_CRT, requestCert: true },
            socket: {
              open(socket) {
                serverSocket = socket;
              },
              handshake(socket, success, authorizationError) {
                handshake.resolve({
                  successArg: success,
                  authorizedGetter: socket.authorized,
                  error: authorizationError?.message ?? null,
                });
              },
              data(_socket, data) {
                serverReceived.push(data.toString());
                serverData.resolve(data.toString());
              },
              close() {
                serverClosed.resolve();
              },
              error() {},
            },
          });

          // The client sends its ClientHello, then holds its certificate until
          // the server's FIN arrived. The server half-closes as soon as its own
          // flight is out, like a server that ends its idle connections.
          const raw = net.connect({ port: server.port, host: "127.0.0.1", allowHalfOpen: true });
          raw.on("error", handshake.reject);
          const held: Buffer[] = [];
          let sawServerFin = false;
          let sentClientHello = false;
          const transport = new Duplex({
            read() {},
            write(chunk, _encoding, callback) {
              if (!sentClientHello || sawServerFin) raw.write(chunk);
              else held.push(chunk);
              sentClientHello = true;
              callback();
            },
          });
          raw.once("data", () => serverSocket!.shutdown());
          raw.on("data", data => transport.push(data));
          raw.on("end", async () => {
            const flight = Buffer.concat(held.splice(0));
            const size = Math.ceil(flight.length / pieces);
            for (let offset = 0; offset < flight.length; offset += size) {
              if (offset > 0) await pendingReadsDone();
              raw.write(flight.subarray(offset, offset + size));
            }
            sawServerFin = true;
            for (const chunk of held.splice(0)) raw.write(chunk);
          });
          const client = tlsConnect({
            socket: transport,
            servername: "localhost",
            rejectUnauthorized: false,
            ...(trusted ? { key: SERVER_KEY, cert: SERVER_CRT } : { key: ROGUE_KEY, cert: ROGUE_CRT }),
            minVersion: "TLSv1.3",
          });
          client.on("error", () => {});
          client.on("secureConnect", () => client.write("client-app-data\n"));

          try {
            if (trusted) {
              expect(await handshake.promise).toEqual({ successArg: true, authorizedGetter: true, error: null });
              expect(await serverData.promise).toBe("client-app-data\n");
            } else {
              expect(await handshake.promise).toEqual({
                successArg: true,
                authorizedGetter: false,
                error: UNTRUSTED_MESSAGE,
              });
              await serverClosed.promise;
              expect(serverReceived).toEqual([]);
            }
          } finally {
            client.destroy();
            raw.destroy();
          }
        });
      }
    }

    // The client's last flight is sealed after its FIN, so it can never leave.
    // It must not keep the socket open, and it must not hold up the handshake
    // of another half-closed socket on the same loop.
    it("two clients finish their handshakes and close while the peers stay open", async () => {
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: { open() {}, handshake() {}, data() {}, close() {}, error() {} },
      });
      const relay = await relayHoldingServerFlight(server.port);
      const connectAndShutDown = async () => {
        const events: string[] = [];
        const closed = Promise.withResolvers<void>();
        await Bun.connect({
          hostname: "127.0.0.1",
          port: relay.port,
          tls: { ca: CA_CRT, serverName: "localhost", rejectUnauthorized: false },
          socket: {
            open(socket) {
              setImmediate(() => socket.shutdown());
            },
            handshake(socket, success) {
              events.push(`handshake success=${success} authorized=${socket.authorized}`);
              socket.end();
            },
            data() {},
            close() {
              events.push("close");
              closed.resolve();
            },
            error(_socket, err) {
              closed.reject(err);
            },
            connectError(_socket, err) {
              closed.reject(err);
            },
          },
        });
        await closed.promise;
        return events;
      };
      try {
        expect(await Promise.all([connectAndShutDown(), connectAndShutDown()])).toEqual([
          ["handshake success=true authorized=false", "close"],
          ["handshake success=true authorized=false", "close"],
        ]);
      } finally {
        relay.close();
      }
    });

    for (const trusted of [false, true]) {
      it(`a rejecting TLS 1.2 server ${trusted ? "keeps a trusted client" : "closes on an untrusted client"}`, () =>
        rejectingTls12Server(trusted));
    }

    // A record that the socket seals before its handshake completes is dropped
    // as well: a TLS 1.2 client seals ClientKeyExchange to Finished after its FIN.
    it("a TLS 1.2 client that shut down after its ClientHello closes when it is ended", async () => {
      const server = tlsCreateServer({ key: ROGUE_KEY, cert: ROGUE_CRT, maxVersion: "TLSv1.2" }, socket =>
        socket.on("error", () => {}),
      );
      server.on("tlsClientError", () => {});
      await once(server.listen(0, "127.0.0.1"), "listening");
      const flightForwarded = Promise.withResolvers<void>();
      const relay = await relayHoldingServerFlight((server.address() as net.AddressInfo).port, flightForwarded.resolve);
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      const client = await Bun.connect({
        hostname: "127.0.0.1",
        port: relay.port,
        tls: { rejectUnauthorized: false },
        socket: {
          open(socket) {
            setImmediate(() => socket.shutdown());
          },
          handshake(_socket, success, authorizationError) {
            const code = (authorizationError as NodeJS.ErrnoException | null)?.code ?? null;
            events.push(`handshake success=${success} code=${code}`);
          },
          data() {},
          close() {
            events.push("close");
            closed.resolve();
          },
          error() {},
          connectError(_socket, err) {
            closed.reject(err);
          },
        },
      });
      const chainCheck = () => (client.getAuthorizationError() as NodeJS.ErrnoException | null)?.code ?? null;
      try {
        await flightForwarded.promise;
        // The client has read the server's flight once it has a chain verification result.
        const deadline = Date.now() + 3000;
        do {
          await pendingReadsDone();
        } while (chainCheck() !== "UNABLE_TO_VERIFY_LEAF_SIGNATURE" && events.length === 0 && Date.now() < deadline);
        // The server waits for the client's flight, so the handshake is still pending.
        expect({ chainCheck: chainCheck(), events }).toEqual({
          chainCheck: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
          events: [],
        });
        client.end();
        await closed.promise;
        // The failed handshake reports the chain verification error.
        expect(events).toEqual(["handshake success=false code=UNABLE_TO_VERIFY_LEAF_SIGNATURE", "close"]);
      } finally {
        client.terminate();
        relay.close();
        server.close();
      }
    });

    // The flush for another socket: the handshake callback writes to a second
    // TLS socket while the flight of its own socket is still held.
    it("a client that shut down writes to a second TLS socket from its handshake callback", async () => {
      const received = Promise.withResolvers<string>();
      using secondServer = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: {
          open() {},
          handshake() {},
          data: (_socket, data) => received.resolve(data.toString()),
          close() {},
          error() {},
        },
      });
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
        socket: { open() {}, handshake() {}, data() {}, close() {}, error() {} },
      });
      const established = Promise.withResolvers<void>();
      using second = await Bun.connect({
        hostname: "127.0.0.1",
        port: secondServer.port,
        tls: { rejectUnauthorized: false },
        socket: { open() {}, handshake: () => established.resolve(), data() {}, close() {}, error() {} },
      });
      await established.promise;
      const relay = await relayHoldingServerFlight(server.port);
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      try {
        await Bun.connect({
          hostname: "127.0.0.1",
          port: relay.port,
          tls: { rejectUnauthorized: false },
          socket: {
            open(socket) {
              setImmediate(() => socket.shutdown());
            },
            handshake(socket) {
              events.push("handshake", `wrote ${second.write("to the second socket")}`);
              socket.end();
            },
            data() {},
            close() {
              events.push("close");
              closed.resolve();
            },
            error(_socket, err) {
              closed.reject(err);
            },
            connectError(_socket, err) {
              closed.reject(err);
            },
          },
        });
        expect(await received.promise).toBe("to the second socket");
        await closed.promise;
        expect(events).toEqual(["handshake", "wrote 20", "close"]);
      } finally {
        relay.close();
      }
    });

    it("a rejecting client closes when its handshake fails with no error", async () => {
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      // Never answers, and keeps the connection open after the client's FIN.
      const peer = net.createServer({ allowHalfOpen: true }, socket => socket.on("error", () => {}));
      await once(peer.listen(0, "127.0.0.1"), "listening");
      try {
        using _client = await Bun.connect({
          hostname: "127.0.0.1",
          port: (peer.address() as net.AddressInfo).port,
          tls: true,
          socket: {
            // Before the ClientHello, so the handshake never starts.
            open(socket) {
              socket.shutdown();
            },
            handshake(_socket, success, authorizationError) {
              events.push(`handshake success=${success} error=${authorizationError?.message ?? null}`);
            },
            data() {},
            close() {
              events.push("close");
              closed.resolve();
            },
            error() {},
            connectError(_socket, err) {
              closed.reject(err);
            },
          },
        });
        await closed.promise;
        expect(events).toEqual(["handshake success=false error=null", "close"]);
      } finally {
        peer.close();
      }
    });

    // The SSL has no certificate to judge when the peer never sent one. That
    // must not replace the reason the handshake reported.
    it("getAuthorizationError() keeps the reason a handshake failed", async () => {
      const handshake = Promise.withResolvers<{
        successArg: boolean;
        callbackCode: string | null;
        getterCode: string | null;
      }>();
      // Answers the ClientHello with bytes that are not TLS.
      const plain = net.createServer(socket => {
        socket.on("error", () => {});
        socket.once("data", () => socket.write("HTTP/1.1 400 Bad Request\r\n\r\n"));
      });
      await once(plain.listen(0, "127.0.0.1"), "listening");
      try {
        using _client = await Bun.connect({
          hostname: "127.0.0.1",
          port: (plain.address() as net.AddressInfo).port,
          tls: { rejectUnauthorized: false },
          socket: {
            open() {},
            handshake(socket, success, authorizationError) {
              handshake.resolve({
                successArg: success,
                callbackCode: (authorizationError as NodeJS.ErrnoException | null)?.code ?? null,
                getterCode: (socket.getAuthorizationError() as NodeJS.ErrnoException | null)?.code ?? null,
              });
            },
            data() {},
            close() {},
            error() {},
            connectError(_socket, err) {
              handshake.reject(err);
            },
          },
        });
        expect(await handshake.promise).toEqual({ successArg: false, callbackCode: "EPROTO", getterCode: "EPROTO" });
      } finally {
        plain.close();
      }
    });

    it("getAuthorizationError() agrees with a handshake that failed with no error", async () => {
      const handshake = Promise.withResolvers<{
        successArg: boolean;
        callbackCode: string | null;
        getterCode: string | null;
      }>();
      // Never answers, and keeps the connection open after the client's FIN.
      const peer = net.createServer({ allowHalfOpen: true }, socket => socket.on("error", () => {}));
      await once(peer.listen(0, "127.0.0.1"), "listening");
      try {
        using client = await Bun.connect({
          hostname: "127.0.0.1",
          port: (peer.address() as net.AddressInfo).port,
          tls: { rejectUnauthorized: false },
          socket: {
            // Before the ClientHello, so the handshake never starts.
            open(socket) {
              socket.shutdown();
            },
            handshake(socket, success, authorizationError) {
              handshake.resolve({
                successArg: success,
                callbackCode: (authorizationError as NodeJS.ErrnoException | null)?.code ?? null,
                getterCode: (socket.getAuthorizationError() as NodeJS.ErrnoException | null)?.code ?? null,
              });
            },
            data() {},
            close() {},
            error() {},
            connectError(_socket, err) {
              handshake.reject(err);
            },
          },
        });
        expect(await handshake.promise).toEqual({ successArg: false, callbackCode: null, getterCode: null });
        // This client does not reject, and its peer did not close: the socket is still open.
        expect(client.getAuthorizationError()).toBeNull();
      } finally {
        peer.close();
      }
    });
  });

  // The slow reader takes the spill slot of the loop.
  describe.serial("shutdown() while the handshake runs and another socket waits for a slow reader", () => {
    // One test at a time here, so what a test left open is released before the next one.
    afterEach(() => {
      for (const close of [...leftOpen]) close();
    });

    it("a client finishes its handshake", () =>
      whileAnotherSocketWaitsForASlowReader(async () => {
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          tls: { key: ROGUE_KEY, cert: ROGUE_CRT },
          socket: { open() {}, handshake() {}, data() {}, close() {}, error() {} },
        });
        const relay = await relayHoldingServerFlight(server.port);
        const handshake = Promise.withResolvers<string>();
        try {
          using _client = await Bun.connect({
            hostname: "127.0.0.1",
            port: relay.port,
            tls: { ca: CA_CRT, serverName: "localhost", rejectUnauthorized: false },
            socket: {
              open(socket) {
                setImmediate(() => socket.shutdown());
              },
              handshake(socket, success) {
                handshake.resolve(`handshake success=${success} authorized=${socket.authorized}`);
              },
              data() {},
              close() {
                handshake.reject(new Error("closed with no handshake report"));
              },
              error() {},
              connectError(_socket, err) {
                handshake.reject(err);
              },
            },
          });
          expect(await handshake.promise).toBe("handshake success=true authorized=false");
        } finally {
          relay.close();
        }
      }));

    for (const trusted of [false, true]) {
      it(`a rejecting TLS 1.2 server ${trusted ? "keeps a trusted client" : "closes on an untrusted client"}`, () =>
        whileAnotherSocketWaitsForASlowReader(() => rejectingTls12Server(trusted)));
    }
  });
});

// A connection that the peer answers: the events that were due before it
// have run by the time it resolves.
async function pendingEventsDone() {
  const server = net.createServer(socket => socket.end("x"));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
  await once(socket, "data");
  socket.destroy();
  server.close();
}

// What a TLS socket does on Windows is not measured.
describe("shutdown(true)", () => {
  type Role = "connected" | "accepted";
  type Subject = { role: Role; allowHalfOpen: boolean; secure: boolean; handshakeDone: boolean };

  // The subject calls shutdown(true), then writes "W1" and later "W2".
  async function callsAfterShutdown({ role, allowHalfOpen, secure, handshakeDone }: Subject) {
    const calls: string[] = [];
    const closed = Promise.withResolvers<void>();
    const shutDown = Promise.withResolvers<Socket>();
    let peerGot = "";
    const peerGotAll = { W1: Promise.withResolvers<void>(), W1W2: Promise.withResolvers<void>() };
    const fail = (error: unknown) => {
      shutDown.reject(error);
      closed.reject(error);
      peerGotAll.W1.reject(error);
      peerGotAll.W1W2.reject(error);
    };
    const shutdownAndWrite = (socket: Socket) => {
      socket.shutdown(true);
      calls.push(`write ${socket.write("W1")}`);
      shutDown.resolve(socket);
    };
    const subject = {
      open(socket: Socket) {
        if (!secure || !handshakeDone) shutdownAndWrite(socket);
      },
      handshake(socket: Socket, success: boolean, error: NodeJS.ErrnoException | null) {
        if (!handshakeDone) calls.push(`handshake ${success} ${error?.code}`);
        else if (success) shutdownAndWrite(socket);
        else fail(error ?? new Error("the handshake failed"));
      },
      data() {
        calls.push("data");
      },
      end() {
        calls.push("end");
      },
      close() {
        calls.push("close");
        closed.resolve();
      },
      error(_socket: Socket, error: Error) {
        fail(error);
      },
    };
    const peer = {
      data(_socket: Socket, data: Buffer) {
        peerGot += data;
        if (peerGot === "W1") peerGotAll.W1.resolve();
        if (peerGot === "W1W2") peerGotAll.W1W2.resolve();
      },
      error(_socket: Socket, error: Error) {
        fail(error);
      },
    };
    const accepts = role === "accepted";
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      allowHalfOpen: accepts ? allowHalfOpen : true,
      ...(secure ? { tls } : {}),
      socket: accepts ? subject : peer,
    });
    using _client = await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      allowHalfOpen: accepts ? true : allowHalfOpen,
      ...(secure ? { tls: { rejectUnauthorized: false } } : {}),
      socket: { ...(accepts ? peer : subject), connectError: (_socket, error) => fail(error) },
    });
    const socket = await shutDown.promise;
    if (!handshakeDone) {
      await closed.promise;
      return { calls, peerGot };
    }
    await peerGotAll.W1.promise;
    await pendingEventsDone();
    const stayedOpen = !calls.includes("close");
    calls.push(`write ${socket.write("W2")}`);
    if (stayedOpen) {
      await peerGotAll.W1W2.promise;
      socket.end();
      await closed.promise;
    }
    return { calls, peerGot };
  }

  for (const secure of [false, true]) {
    for (const role of ["connected", "accepted"] as const) {
      for (const allowHalfOpen of [false, true]) {
        const socket = `${role === "accepted" ? "an accepted" : "a connected"}${secure ? " TLS" : ""} socket`;

        it(`${socket} with allowHalfOpen: ${allowHalfOpen}`, async () => {
          expect(await callsAfterShutdown({ role, allowHalfOpen, secure, handshakeDone: true })).toEqual(
            isWindows
              ? { calls: ["write 2", "write 2", "close"], peerGot: "W1W2" }
              : allowHalfOpen
                ? { calls: ["write 2", "end", "write 2", "close"], peerGot: "W1W2" }
                : { calls: ["write 2", "end", "close", "write -1"], peerGot: "W1" },
          );
        });

        if (!secure) continue;
        it.skipIf(isWindows)(
          `${socket} with allowHalfOpen: ${allowHalfOpen}, before its handshake completes`,
          async () => {
            expect(await callsAfterShutdown({ role, allowHalfOpen, secure, handshakeDone: false })).toEqual({
              calls: ["write 0", "handshake false ECONNRESET", "close"],
              peerGot: "",
            });
          },
        );
      }
    }
  }
});

// Linux-only: uses /proc/self/fd to find and close the connected socket's fd
// so getsockname()/getpeername() fail with EBADF.
it.concurrent.skipIf(!isLinux)(
  "socket.localPort / socket.remotePort return undefined when the underlying fd is gone",
  async () => {
    const script = /* js */ `
    import { readdirSync, readlinkSync, closeSync } from "node:fs";

    function socketFds() {
      const out = new Set();
      for (const e of readdirSync("/proc/self/fd")) {
        let link = "";
        try { link = readlinkSync("/proc/self/fd/" + e); } catch {}
        if (link.startsWith("socket:")) out.add(Number(e));
      }
      return out;
    }

    const opened = Promise.withResolvers();
    const server = Bun.listen({
      port: 0,
      hostname: "127.0.0.1",
      socket: { open() {}, data() {}, close() {} },
    });

    const before = socketFds();
    const client = await Bun.connect({
      port: server.port,
      hostname: "127.0.0.1",
      socket: { open: opened.resolve, data() {}, close() {} },
    });
    await opened.promise;

    const after = socketFds();
    const newFds = [...after].filter(fd => !before.has(fd));
    if (newFds.length === 0) {
      console.log(JSON.stringify({ skipped: true }));
      server.stop(true);
      process.exit(0);
    }
    for (const fd of newFds) closeSync(fd);

    console.log(JSON.stringify({
      localPort: client.localPort ?? null,
      remotePort: client.remotePort ?? null,
    }));
    server.stop(true);
    process.exit(0);
  `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // If the child died before reporting, the diff shows its raw output.
    const out = stdout.startsWith("{") ? JSON.parse(stdout) : stdout;
    if (out?.skipped) return;
    expect({ out, stderr }).toEqual({ out: { localPort: null, remotePort: null }, stderr: "" });
    expect(exitCode).toBe(0);
  },
);

describe.concurrent("TLS handshake callback throw", () => {
  // A throw from a Bun-native handshake callback must reach the socket's own
  // error handler (the documented contract), not crash the process — node:tls
  // gets its uncaughtException semantics in net.ts, not in the shared native
  // dispatch.
  it("is delivered to the socket's own error handler", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<Error>();
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        data() {},
        error() {},
      },
    });
    try {
      const boom = new Error("boom-native-handshake");
      await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { rejectUnauthorized: false },
        socket: {
          handshake() {
            throw boom;
          },
          error(_socket, err) {
            resolve(err as Error);
          },
          data() {},
          close() {
            reject(new Error("socket closed before the error handler ran"));
          },
        },
      });
      expect(await promise).toBe(boom);
    } finally {
      server.stop(true);
    }
  });
});

it.concurrent(
  "an unref'd Bun.listen() with no other references keeps accepting across GC",
  async () => {
    // Listener.unref() used to downgrade the wrapper's GC ref to weak while the
    // socket was still listening. GC then collected the wrapper (and the
    // handlers cell it roots), so the next accepted connection either dispatched
    // on_open into a swept cell (SIGABRT / type confusion) or, once the
    // finalizer had closed the socket, got ECONNREFUSED. unref() must only
    // release the event-loop hold; the wrapper stays reachable until stop().
    // Raw TCP instead of fetch: the server replies and ends without reading the
    // request, and on Windows closing with the request unread RSTs the exchange.
    const src = `
    const churnSink = [];
    function churn() {
      let a = [];
      for (let j = 0; j < 30000; j++) a.push(j & 1 ? { j } : "s" + j);
      churnSink[0] = a;
      for (let j = 0; j < 30000; j++) churnSink[1] = function () { return j; };
    }
    function makeUnreffedListener() {
      const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: {
        open(s) {
          s.write("ok");
          s.end();
        },
        data() {},
        error() {},
      }});
      const port = l.port;
      l.unref();
      return port;
    }
    async function roundTrip(port) {
      const { promise, resolve, reject } = Promise.withResolvers();
      let received = "";
      await Bun.connect({ hostname: "127.0.0.1", port, socket: {
        data(s, d) { received += d; },
        close() { resolve(received); },
        error(s, e) { reject(e); },
      }});
      return promise;
    }
    const ports = [];
    for (let round = 0; round < 4; round++) {
      ports.push(makeUnreffedListener());
      churn();
      Bun.gc(true);
      churn();
      // Run one event-loop turn so work the collection deferred to the loop finishes before the next GC.
      await new Promise(resolve => setImmediate(resolve));
      Bun.gc(true);
      for (const port of ports) {
        const got = await roundTrip(port);
        if (got !== "ok") throw new Error("listener " + port + " replied " + JSON.stringify(got));
      }
    }
    console.log("served " + ports.length + " listeners");
  `;
    // The subprocess must also exit on its own: unref() still has to release
    // the listeners' event-loop refs even though their wrappers stay reachable.
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: "served 4 listeners",
      stderr: "",
      exitCode: 0,
    });
  },
  30_000,
); // eight full GCs over 60k live objects take several seconds on a debug build

describe.concurrent("TLS session/keylog handlers", () => {
  // `session`/`keylog` dispatch from the event loop after the SSL stack
  // unwinds. These pin the delivery contract for those native dispatch paths:
  // Buffer payloads, and a throw from the handler is delivered to the
  // socket's own error handler instead of being left pending on the VM.
  function listenTls() {
    return Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        open(s) {
          // The client only processes the server's NewSessionTicket during a
          // read, so give it something to read.
          s.write("x");
        },
        data() {},
        error() {},
      },
    });
  }

  it("session and keylog deliver Buffers to the client handlers", async () => {
    const server = listenTls();
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const keylogLines: Buffer[] = [];
    try {
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: tls.cert, serverName: "localhost" },
        socket: {
          data() {},
          error(_socket, err) {
            reject(err);
          },
          session(_socket, sessionBuffer) {
            resolve(sessionBuffer);
          },
          keylog(_socket, line) {
            keylogLines.push(line);
          },
        } as SocketHandler,
      });
      const session = await promise;
      expect(session).toBeInstanceOf(Buffer);
      expect(session.length).toBeGreaterThan(0);
      // One NSS key log line per TLS 1.3 secret, in the order the handshake derives them,
      // all logged before the session ticket.
      expect(keylogLines.every(line => line instanceof Buffer)).toBe(true);
      expect(keylogLines.map(line => line.toString().replace(/^(\S+) [0-9a-f]{64} [0-9a-f]{64}\n$/, "$1"))).toEqual([
        "CLIENT_HANDSHAKE_TRAFFIC_SECRET",
        "SERVER_HANDSHAKE_TRAFFIC_SECRET",
        "CLIENT_TRAFFIC_SECRET_0",
        "SERVER_TRAFFIC_SECRET_0",
        "EXPORTER_SECRET",
      ]);
      socket.end();
    } finally {
      server.stop(true);
    }
  });

  it("a throw from session() is delivered to the socket's error handler", async () => {
    const server = listenTls();
    const { promise, resolve } = Promise.withResolvers<Error>();
    const boom = new Error("boom-session");
    try {
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: tls.cert, serverName: "localhost" },
        socket: {
          data() {},
          error(_socket, err) {
            resolve(err as Error);
          },
          session() {
            throw boom;
          },
        } as SocketHandler,
      });
      expect(await promise).toBe(boom);
      socket.end();
    } finally {
      server.stop(true);
    }
  });

  it("a throw from keylog() is delivered to the socket's error handler", async () => {
    const server = listenTls();
    const { promise, resolve } = Promise.withResolvers<Error>();
    const boom = new Error("boom-keylog");
    let thrown = false;
    try {
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: tls.cert, serverName: "localhost" },
        socket: {
          data() {},
          error(_socket, err) {
            resolve(err as Error);
          },
          keylog() {
            if (!thrown) {
              thrown = true;
              throw boom;
            }
          },
        } as SocketHandler,
      });
      expect(await promise).toBe(boom);
      socket.end();
    } finally {
      server.stop(true);
    }
  });

  // The session Buffer allocation can only fail on JSC heap OOM; the fault
  // injector simulates exactly that throw. The fixture asserts the failure
  // surfaces as an unhandled error (not a stale pending exception on the VM)
  // and that the event loop survives it.
  it.skipIf(!socketFaultInjection.available())(
    "an injected session-buffer allocation failure is reported as an unhandled error",
    async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), join(import.meta.dir, "socket-session-oom-fixture.ts")],
        env: { ...bunEnv, BUN_CRASH_REPORT_URL: "", BUN_ENABLE_CRASH_REPORTING: "0" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const lines = stdout
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean);
      expect({
        armed: lines.includes("ARMED"),
        // Exactly one: the injected failure, and nothing else leaking later.
        uncaught: lines.filter(line => line.startsWith("UNCAUGHT:")),
        roundTrip: lines.includes("ROUNDTRIP: ok"),
        exitCode,
        // Only populated when the assertion is about to fail, so the diff shows why.
        stderrTail: exitCode === 0 ? "" : stderr.slice(-2000),
      }).toEqual({
        armed: true,
        uncaught: [expect.stringMatching(/out of memory/i)],
        roundTrip: true,
        exitCode: 0,
        stderrTail: "",
      });
    },
    // Symbolizing the crash backtrace of a debug/ASAN binary (the failure
    // mode this test exists to catch) takes several seconds on its own.
    30_000,
  );
});

describe.concurrent("socket open() callback throw", () => {
  // open() dispatch settles the connect promise before the callback runs, so
  // a throw from open() must not reject the promise; it is delivered to the
  // socket's own error handler.
  it("client: connect() still resolves and the error handler receives the thrown error", async () => {
    const boom = new Error("boom-client-open");
    const { promise, resolve } = Promise.withResolvers<Error>();
    const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: {
          open() {
            throw boom;
          },
          error(_socket, err) {
            resolve(err as Error);
          },
          data() {},
        },
      });
      expect(socket).toBeDefined();
      expect(await promise).toBe(boom);
      socket.end();
    } finally {
      server.stop(true);
    }
  });

  it("server: the listener's error handler receives the thrown error", async () => {
    const boom = new Error("boom-server-open");
    const { promise, resolve } = Promise.withResolvers<Error>();
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open() {
          throw boom;
        },
        error(_socket, err) {
          resolve(err as Error);
        },
        data() {},
      },
    });
    try {
      const client = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
      expect(await promise).toBe(boom);
      client.end();
    } finally {
      server.stop(true);
    }
  });
});

describe.concurrent("connect() failure promise settlement", () => {
  it("a synchronous unix connect failure rejects the promise and fires connectError", async () => {
    // Runs in a child with a relative unix path: an absolute tempdir path can
    // exceed sun_path (104 bytes on macOS), where the usockets long-path
    // fallback reports ENAMETOOLONG/EINVAL instead of the ENOENT this pins.
    using dir = tempDir("socket-sync-connect-fail", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `let cbCode = null;
        try {
          await Bun.connect({
            unix: "does-not-exist/sock.sock",
            socket: { connectError(_s, e) { cbCode = e.code; }, data() {} },
          });
          console.log("RESOLVED");
        } catch (e) {
          console.log("rejected:" + e.code + " connectError:" + cbCode);
        }`,
      ],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("rejected:ENOENT connectError:ENOENT");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it("an error thrown by connectError() becomes the connect() rejection", async () => {
    using refused = await refusedPort();

    const boom = new Error("boom-connect-error");
    await expect(
      Bun.connect({
        hostname: "127.0.0.1",
        port: refused.port,
        socket: {
          connectError() {
            throw boom;
          },
          data() {},
        },
      }),
    ).rejects.toBe(boom);
  });
});

// The peer runs on a Worker, so it can accept, answer and close while the connecting thread is blocked and can't poll.
it.skipIf(isWindows).concurrent.each(["Bun.connect", "net.connect"])(
  "%s reads the answer from a unix socket peer that closed before the first poll",
  async api => {
    using dir = tempDir("unix-peer-closes-first", {
      "peer.mjs": `
        import { parentPort, workerData as closed } from "node:worker_threads";
        Bun.listen({
          unix: "s.sock",
          socket: {
            open(socket) {
              socket.write("hello");
              socket.terminate();
              Atomics.store(closed, 0, 1);
              Atomics.notify(closed, 0);
            },
            data() {},
          },
        });
        parentPort.postMessage("listening");
      `,
      "client.mjs": `
        import { once } from "node:events";
        import net from "node:net";
        import { Worker } from "node:worker_threads";
        const closed = new Int32Array(new SharedArrayBuffer(4));
        const worker = new Worker(new URL("./peer.mjs", import.meta.url), { workerData: closed });
        await once(worker, "message");
        const events = [];
        const done = Promise.withResolvers();
        if (process.argv[2] === "Bun.connect") {
          Bun.connect({
            unix: "s.sock",
            socket: {
              open: () => void events.push("open"),
              data: (_socket, chunk) => void events.push("data " + chunk),
              end: () => void events.push("end"),
              close: () => done.resolve(events.push("close")),
              connectError: (_socket, error) => done.resolve(events.push("connectError " + error.code)),
            },
          }).catch(() => {});
        } else {
          net
            .connect("s.sock")
            .on("connect", () => events.push("open"))
            .on("data", chunk => events.push("data " + chunk))
            .on("end", () => events.push("end"))
            .on("error", error => events.push("error " + error.syscall + " " + error.code))
            .on("close", () => done.resolve(events.push("close")));
        }
        if (Atomics.wait(closed, 0, 0, 30_000) === "timed-out") events.push("the peer never closed");
        await done.promise;
        console.log(events.join(", "));
        await worker.terminate();
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "client.mjs", api],
      env: bunEnv,
      cwd: String(dir),
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("open, data hello, end, close");
    expect(exitCode).toBe(0);
  },
);

describe.concurrent("allowHalfOpen socket whose peer resets behind pending writes", () => {
  // The full victim matrix (Bun.listen/Bun.serve/node:http(s)/fetch, plain and
  // TLS) runs as test/js/bun/test/parallel/test-net-half-open-peer-reset-*.mjs;
  // this covers the shared usockets core in bun:test form. Unfixed, epoll
  // re-delivered end on every writable rearm, kqueue spun the writable
  // dispatch forever, and Windows stranded (the FIN consumed the
  // only AFD event the reset could ride).
  it("delivers end exactly once and closes after the reset", async () => {
    const issued = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    let endCount = 0;
    let closeCount = 0;
    const big = Buffer.alloc(4 * 1024 * 1024, 0x78);

    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      allowHalfOpen: true,
      socket: {
        open(s) {
          // Write until the kernel refuses a full chunk so the reset is
          // guaranteed to land behind pending writes (the peer is paused, so
          // this terminates once its receive buffer and our send buffer fill).
          while (s.write(big) === big.byteLength) {}
          issued.resolve();
        },
        data() {},
        drain(s) {
          s.write(big);
        },
        end() {
          endCount++;
          ended.resolve();
        },
        error() {},
        close() {
          closeCount++;
          closed.resolve();
        },
      },
    });

    const opened = Promise.withResolvers<Socket>();
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      allowHalfOpen: true,
      socket: {
        open: s => opened.resolve(s),
        data() {},
        end() {},
        error: (_s, e) => opened.reject(e),
        close: () => opened.reject(new Error("peer closed before setup finished")),
      },
    });
    const peer = await opened.promise;
    peer.pause();
    await issued.promise; // victim has queued more than the kernel will buffer
    peer.shutdown(); // FIN
    await ended.promise; // victim saw it
    // Leave a gap between the FIN and the RST. A re-delivered end fires on the victim's next poll,
    // so a few event-loop turns expose it. An immediate RST can overtake the FIN and read as ECONNRESET.
    for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
    peer.terminate(); // RST
    await closed.promise; // victim must tear down, not spin or strand
    expect({ endCount, closeCount }).toEqual({ endCount: 1, closeCount: 1 });
  });
});

// A paused socket must not wake the event loop for data it is not going to read. epoll and
// AFD do not report data without readable interest; kqueue keeps a read knote registered on a
// non-reading socket so the peer's FIN/RST still arrive, and that knote used to fire once per
// incoming segment. The paused socket lives in a child so nothing else turns its loop: it
// samples the usockets loop iteration counter, we send SEGMENTS one-byte writes from here,
// then it samples again. A loop that wakes per segment reports ~SEGMENTS iterations; one that
// does not reports the handful caused by our two control lines.
it.concurrent("a paused socket does not wake the event loop for every segment its peer sends", async () => {
  const SEGMENTS = 200;
  await using child = spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const { getEventLoopStats } = require("bun:internal-for-testing");
      let socket;
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open(s) {
            socket = s;
            s.pause();
            process.stdout.write("port " + server.port + "\\n");
          },
          data() {
            process.stdout.write("data while paused\\n");
          },
          close() {},
          drain() {},
        },
      });
      process.stdout.write("port " + server.port + "\\n");
      let before;
      for await (const line of console) {
        if (line === "start") {
          before = getEventLoopStats().iteration;
          process.stdout.write("started\\n");
        } else if (line === "stop") {
          process.stdout.write("iterations " + (getEventLoopStats().iteration - before) + "\\n");
          server.stop(true);
          process.exit(0);
        }
      }
      `,
    ],
    env: bunEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = child.stdout.getReader();
  let buffered = "";
  async function line() {
    while (!buffered.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) return buffered;
      buffered += new TextDecoder().decode(value);
    }
    const i = buffered.indexOf("\n");
    const out = buffered.slice(0, i);
    buffered = buffered.slice(i + 1);
    return out;
  }
  const port = Number((await line()).split(" ")[1]);
  const peer = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: { data() {}, open() {}, close() {}, drain() {} },
  });
  expect(await line()).toBe(`port ${port}`); // open() ran: the socket is paused
  child.stdin.write("start\n");
  await child.stdin.flush();
  expect(await line()).toBe("started");
  for (let i = 0; i < SEGMENTS; i++) {
    peer.write("x");
    peer.flush();
    // Separate segments need separate event-loop turns on our side; this paces the sender,
    // it is not waiting for a condition in the child.
    await new Promise<void>(resolve => setTimeout(resolve, 1));
  }
  child.stdin.write("stop\n");
  await child.stdin.flush();
  const result = await line();
  peer.end();
  expect(result).toMatch(/^iterations \d+$/);
  // Two stdin lines and process bookkeeping account for a few turns; per-segment wakeups
  // would put this near SEGMENTS.
  expect(Number(result.split(" ")[1])).toBeLessThan(SEGMENTS / 4);
  expect(await child.exited).toBe(0);
});

// Linux caps SO_RCVBUF and SO_SNDBUF at these limits (208 KB by default) without reporting it.
function linuxSocketBufferLimit(name: "rmem_max" | "wmem_max") {
  try {
    return Number(readFileSync(`/proc/sys/net/core/${name}`, "utf8"));
  } catch {
    return 0;
  }
}
const receiveBuffer = 8 * 1024 * 1024;
const sendBuffer = 1024 * 1024;

// setSocketOptions does nothing on Windows.
it.skipIf(
  isWindows ||
    (isLinux &&
      (linuxSocketBufferLimit("rmem_max") < receiveBuffer / 2 || linuxSocketBufferLimit("wmem_max") < sendBuffer)),
)("a socket with more full reads queued than one readable event takes lets the loop turn", async () => {
  const fullRead = 512 * 1024;
  const payload = Buffer.alloc(14 * fullRead);
  let sent = 0;
  let received = 0;
  let reads = 0;
  let readsThisTurn = 0;
  let mostReadsInOneTurn = 0;
  let client: Socket | undefined;
  let peer: Socket | undefined;
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const closedEarly = () => reject(new Error("socket closed before the payload was read"));
  const failed = (socket: Socket, error: Error) => reject(error);

  // The client only starts reading once the kernel holds the whole payload, so every read is full.
  function fill() {
    if (!client || !peer) return;
    while (sent < payload.length) {
      const wrote = peer.write(payload.subarray(sent));
      if (wrote <= 0) return;
      sent += wrote;
    }
    client.resume();
  }

  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        peer = socket;
        // On macOS what waits in the send buffer arrives in small pieces, so most of the payload must not fit in it.
        setSocketOptions(socket, 1, sendBuffer);
        fill();
      },
      drain: fill,
      data() {},
      close: closedEarly,
      error: failed,
    },
  });
  let immediate = setImmediate(function turn() {
    readsThisTurn = 0;
    immediate = setImmediate(turn);
  });
  try {
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      socket: {
        open(socket) {
          client = socket;
          setSocketOptions(socket, 2, receiveBuffer);
          socket.pause();
          fill();
        },
        data(socket, chunk) {
          reads++;
          mostReadsInOneTurn = Math.max(mostReadsInOneTurn, ++readsThisTurn);
          if ((received += chunk.length) === payload.length) resolve();
        },
        close: closedEarly,
        error: failed,
      },
    });
    await promise;
  } finally {
    clearImmediate(immediate);
    client?.end();
  }
  expect({ reads, mostReadsInOneTurn }).toEqual({ reads: 14, mostReadsInOneTurn: 11 });
});

// A paused socket polls for nothing, but a peer reset still reaches it (epoll reports EPOLLERR
// regardless of interest; kqueue keeps a read knote registered while reads are off, see
// epoll_kqueue.c). The reset is the end of the connection, so the pause no longer protects
// anything: the data queued ahead of the reset is delivered, then the socket closes with read
// ECONNRESET. Closing without reading discarded that data (a streamed body cut short although
// every byte arrived, #39846). Windows discards the receive queue on a reset itself. The
// node:net and node:tls shapes are in test/js/node/tls/node-tls-server.test.ts.
describe.concurrent.each(["tcp", "tls"] as const)("%s socket paused when its peer resets the connection", transport => {
  it("delivers the data queued ahead of the reset, then closes with read ECONNRESET, while still paused", async () => {
    const closedWith = Promise.withResolvers<Error | undefined>();
    let received = "";
    const pauseAndGreet = (socket: Socket) => {
      socket.pause();
      socket.write("greeting");
    };
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: transport === "tls" ? tls : undefined,
      socket: {
        open(socket) {
          // A TLS socket cannot be paused before its handshake has been read.
          if (transport === "tcp") pauseAndGreet(socket);
        },
        handshake(socket, success, authorizationError) {
          if (success) pauseAndGreet(socket);
          else closedWith.reject(authorizationError ?? new Error("server handshake failed"));
        },
        data(_socket, chunk) {
          received += chunk.toString();
        },
        close(_socket, error) {
          closedWith.resolve(error);
        },
      },
    });

    const greeted = Promise.withResolvers<Socket>();
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: transport === "tls" ? { ca: tls.cert } : undefined,
      socket: {
        data: socket => greeted.resolve(socket),
        error: (_socket, error) => greeted.reject(error),
        connectError: (_socket, error) => greeted.reject(error),
        close: () => greeted.reject(new Error("peer closed before the greeting arrived")),
      },
    });
    const peer = await greeted.promise;
    peer.write("queued behind the pause");
    peer.flush();
    peer.terminate();

    const error = (await closedWith.promise) as NodeJS.ErrnoException | undefined;
    expect({
      received: isWindows ? "" : received,
      reported: error instanceof Error,
      syscall: error?.syscall,
      code: error?.code,
    }).toEqual({
      received: isWindows ? "" : "queued behind the pause",
      reported: true,
      syscall: "read",
      code: "ECONNRESET",
    });
  });
});

// A paused socket with a backpressured write of its own must also close on the reset: an owner
// that resumes only after 'drain' (node:http's flood guard) would otherwise wait forever.
it.concurrent("a paused socket with a backpressured write still closes when its peer resets", async () => {
  const closedWith = Promise.withResolvers<Error | undefined>();
  let backpressured!: () => void;
  const isBackpressured = new Promise<void>(resolve => (backpressured = resolve));
  const big = Buffer.alloc(4 * 1024 * 1024, "x");
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.pause();
        // The peer never reads, so this fills both kernel buffers and is refused part-way.
        while (socket.write(big) === big.length) {}
        backpressured();
      },
      drain(socket) {
        while (socket.write(big) === big.length) {}
      },
      data() {},
      close(_socket, error) {
        closedWith.resolve(error);
      },
    },
  });
  const peer = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    socket: {
      open(socket) {
        socket.pause();
      },
      data() {},
      close() {},
    },
  });
  await isBackpressured;
  peer.terminate();
  const error = (await closedWith.promise) as NodeJS.ErrnoException | undefined;
  expect({ reported: error instanceof Error, code: error?.code }).toEqual({ reported: true, code: "ECONNRESET" });
});

// The raw socketpair peer runs synchronously inside open(), so the first poll event is both writable and readable.
it.skipIf(isWindows).concurrent("pause() in drain() defers data reported by the same poll event", async () => {
  const [fd, peerFd] = createSocketPair();
  const log: string[] = [];
  const received = Promise.withResolvers<void>();
  const big = Buffer.alloc(4 * 1024 * 1024, "x");
  const scratch = Buffer.alloc(1024 * 1024);
  try {
    using _socket = await Bun.connect({
      fd,
      socket: {
        open(socket) {
          // The peer isn't reading yet, so this is a partial write and the socket polls for writable.
          const written = socket.write(big);
          writeSync(peerFd, "sent before the pause");
          for (let read = 0; read < written;) read += readSync(peerFd, scratch);
        },
        drain(socket) {
          // resume() polls for writable again, so drain() runs a second time.
          if (log.length > 0) return;
          socket.pause();
          log.push("drain: pause()");
          setImmediate(() => {
            log.push("resume()");
            socket.resume();
          });
        },
        data(_socket, chunk) {
          log.push(`data: ${chunk.toString()}`);
          received.resolve();
        },
        error: (_socket, error) => received.reject(error),
        close: () => received.reject(new Error("the socket closed before the data arrived")),
      },
    });
    await received.promise;
    expect(log).toEqual(["drain: pause()", "resume()", "data: sent before the pause"]);
  } finally {
    closeSync(peerFd);
  }
});

it("a tls socket that pauses after shutdown() still reads the peer's reply once resumed", async () => {
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    allowHalfOpen: true,
    socket: {
      data() {},
      end: socket => void socket.end("reply"),
    },
  });
  let received = "";
  const closed = Promise.withResolvers<Error | undefined>();
  await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    tls: { ca: tls.cert },
    allowHalfOpen: true,
    socket: {
      handshake(socket) {
        socket.shutdown();
        socket.pause();
        setImmediate(() => socket.resume());
      },
      data: (_socket, chunk) => void (received += chunk),
      close: (_socket, error) => closed.resolve(error),
      connectError: (_socket, error) => closed.reject(error),
    },
  });
  expect({ error: await closed.promise, received }).toEqual({ error: undefined, received: "reply" });
});

// The graceful close keeps the fd until it has read the peer's close_notify or FIN.
describe.concurrent("tls socket that is paused when its graceful close starts", () => {
  const ENDINGS = {
    "end()": (socket: Socket) => void socket.end(),
    "[Symbol.dispose]()": (socket: Socket) => socket[Symbol.dispose](),
  };

  describe.each([
    ["end()", "end"],
    ["end()", "close"],
    ["[Symbol.dispose]()", "end"],
  ] as const)("pause() then %s, peer answers with %s()", (ending, answer) => {
    it("reads the peer's reply and closes", async () => {
      const closed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls,
        socket: {
          data(socket) {
            socket.write("pong");
            socket.pause();
            ENDINGS[ending](socket);
          },
          close() {
            closed.resolve();
          },
        },
      });

      const peerClosed = Promise.withResolvers<void>();
      await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: { ca: tls.cert },
        socket: {
          handshake(socket, success, authorizationError) {
            if (success) socket.write("ping");
            else peerClosed.reject(authorizationError ?? new Error("client handshake failed"));
          },
          // end() replies with close_notify and a FIN, close() with the FIN alone.
          data: socket => void socket[answer](),
          error: (_socket, error) => peerClosed.reject(error),
          connectError: (_socket, error) => peerClosed.reject(error),
          close: () => peerClosed.resolve(),
        },
      });
      await peerClosed.promise;
      await closed.promise;
    });
  });

  it("pause() then end() on the connecting side closes", async () => {
    const closed = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        data: socket => void socket.write("pong"),
      },
    });
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: { ca: tls.cert },
      socket: {
        handshake(socket, success, authorizationError) {
          if (success) socket.write("ping");
          else closed.reject(authorizationError ?? new Error("client handshake failed"));
        },
        data(socket) {
          socket.pause();
          socket.end();
        },
        error: (_socket, error) => closed.reject(error),
        connectError: (_socket, error) => closed.reject(error),
        close: () => closed.resolve(),
      },
    });
    await closed.promise;
  });

  it("pause() then end() behind unsent ciphertext closes, and the peer gets every byte", async () => {
    const chunk = Buffer.alloc(64 * 1024, "x");
    let sent = 0;
    const closed = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        data(socket) {
          socket.pause();
          // The peer cannot read before this callback returns, so the writes end in a short one.
          for (let wrote = chunk.length; wrote === chunk.length; sent += wrote) wrote = socket.write(chunk);
          socket.end();
        },
        close() {
          closed.resolve();
        },
      },
    });

    let received = 0;
    const peerClosed = Promise.withResolvers<void>();
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: { ca: tls.cert },
      socket: {
        handshake(socket, success, authorizationError) {
          if (success) socket.write("ping");
          else peerClosed.reject(authorizationError ?? new Error("client handshake failed"));
        },
        data(_socket, data) {
          received += data.length;
        },
        error: (_socket, error) => peerClosed.reject(error),
        connectError: (_socket, error) => peerClosed.reject(error),
        close: () => peerClosed.resolve(),
      },
    });
    await Promise.all([closed.promise, peerClosed.promise]);
    expect(sent).toBeGreaterThan(chunk.length);
    expect(received).toBe(sent);
  });

  // The peer's data comes behind the end(). A writable event in the middle of it must not close the socket over the rest.
  it("pause(), write() and end() in the handshake: both sides get every byte", async () => {
    const upload = Buffer.alloc(1024 * 1024, "u");
    const reply = Buffer.alloc(70_000, "r");
    const received = { server: 0, client: 0 };
    const closed = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
    const outcome = (error?: Error) => (error ? String((error as NodeJS.ErrnoException).code) : "closed");
    let replied = 0;
    // A write() may take a part of the reply. The rest goes out in drain(), and shutdown() comes behind all of it.
    const sendReply = (socket: Socket) => {
      if (replied === reply.length) return;
      while (replied < reply.length) {
        const wrote = socket.write(reply.subarray(replied));
        if (wrote <= 0) return;
        replied += wrote;
      }
      socket.shutdown();
    };
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      // Before TLS 1.3 the reply comes with the end of the handshake.
      tls: { ...tls, maxVersion: 0x0303 } as any,
      socket: {
        handshake: sendReply,
        drain: sendReply,
        data: (_socket, data) => void (received.server += data.length),
        close: (_socket, error) => closed[0].resolve(outcome(error)),
      },
    });
    let reported = 0;
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: { ca: tls.cert },
      socket: {
        handshake(socket) {
          socket.pause();
          reported = socket.write(upload);
          socket.end();
        },
        drain() {},
        data: (_socket, data) => void (received.client += data.length),
        close: (_socket, error) => closed[1].resolve(outcome(error)),
      },
    });
    const outcomes = await Promise.all(closed.map(({ promise }) => promise));
    expect({ outcomes, received }).toEqual({
      outcomes: ["closed", "closed"],
      received: { server: reported, client: reply.length },
    });
  });
});

// A close that the event loop initiated passes the read error to close(). usockets
// reports that error in the platform's own numbering (an errno on POSIX, a WSA code
// such as WSAECONNRESET = 10054 on Windows) and on_close has to map it: unmapped, a
// reset reached JS on Windows as an error without a code (errno -10054, "Unknown
// Error, read"), and loop.c's poll-error fallback as ESHUTDOWN. The code is the same
// on every platform, like node's "read ECONNRESET".
describe.concurrent("close() error after the peer resets the connection", () => {
  type CloseError = (Error & { code?: string; syscall?: string }) | undefined;
  function closeErrorShape(error: CloseError) {
    return { reported: error instanceof Error, code: error?.code, syscall: error?.syscall };
  }
  const readReset = { reported: true, code: "ECONNRESET", syscall: "read" };

  describe.each(["tcp", "tls"] as const)("%s", transport => {
    // terminate() queues nothing ahead of the RST. For tls that means no close_notify:
    // a reading peer takes a close_notify as a clean end (close() without an error),
    // and on POSIX the queued alert is delivered before the reset behind it.
    it.each(["accepted", "connected"] as const)("the %s socket reports its peer's terminate()", async reporter => {
      const accepted = Promise.withResolvers<Socket>();
      const greeted = Promise.withResolvers<Socket>();
      const closedWith = Promise.withResolvers<CloseError>();
      const greet = (socket: Socket) => {
        accepted.resolve(socket);
        socket.write("greeting");
      };
      const closed = (side: typeof reporter, error: unknown) => {
        if (side !== reporter) return;
        greeted.reject(new Error(`the ${side} socket closed before the greeting arrived`));
        closedWith.resolve(error as CloseError);
      };
      using listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: transport === "tls" ? tls : undefined,
        socket: {
          open(socket) {
            if (transport === "tcp") greet(socket);
          },
          handshake(socket, success, authorizationError) {
            if (success) greet(socket);
            else accepted.reject(authorizationError ?? new Error("server handshake failed"));
          },
          data() {},
          close: (_socket, error) => closed("accepted", error),
        },
      });
      await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: transport === "tls" ? { ca: tls.cert } : undefined,
        socket: {
          data: socket => greeted.resolve(socket),
          error: (_socket, error) => greeted.reject(error),
          connectError: (_socket, error) => greeted.reject(error),
          close: (_socket, error) => closed("connected", error),
        },
      });

      // The greeting arrived, so both sides are fully open.
      const peer = { accepted: await greeted.promise, connected: await accepted.promise }[reporter];
      peer.terminate();

      expect(closeErrorShape(await closedWith.promise)).toEqual(readReset);
    });
  });
});

// The event that carries a peer's reset is dispatched in two steps: the read loop runs
// data(), then the dispatcher closes the socket with its SO_ERROR. When data() already
// closed the socket, its fd number is free again and a socket opened in the meantime
// (here: from close()) can own it. Reading SO_ERROR from that number consumed the new
// socket's error, and its refused connect reported ECONNRESET.
//
// The fd arrangement in the fixture is what makes the stale read land on the new socket
// on POSIX, where a new socket gets the lowest free number. The fixture reports whether
// the arrangement held, so the test fails if the runtime starts opening a different number
// of fds instead of passing without reaching the stale read. A refused connect reports
// ECONNREFUSED on every platform, so the test isn't skipped anywhere. Socket handles aren't
// fd numbers on Windows, so the fixture only reports the outcome there.
describe.concurrent("a socket closed by data() while its peer's reset is being dispatched", () => {
  it("does not consume the connect error of a socket opened from close()", async () => {
    const source = `
      import { closeSync, fstatSync, openSync } from "node:fs";

      const checkFds = process.platform !== "win32";
      function isOpen(fd) {
        try {
          fstatSync(fd);
          return true;
        } catch {
          return false;
        }
      }

      // Same as refusedPort() in the test file.
      const sink = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      const holder = await Bun.connect({
        hostname: "127.0.0.1",
        port: sink.port,
        localAddress: "127.0.0.1",
        socket: { data() {} },
      });
      const refusedPort = holder.localPort;

      let acceptedFd = -1;
      const report = {};
      let connectReturned = false;
      const outcome = Promise.withResolvers();
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket) {
            acceptedFd = socket.fd;
            socket.terminate();
          },
          close() {
            // terminate() already closed the accepted socket's fd.
            if (checkFds) report.acceptedFdFreeInClose = !isOpen(acceptedFd);
            Bun.connect({
              hostname: "127.0.0.1",
              port: refusedPort,
              socket: {
                data() {},
                open: () => outcome.resolve("open"),
                connectError(_socket, error) {
                  if (checkFds) report.refusedInsideConnect = !connectReturned;
                  outcome.resolve(error.code);
                },
              },
            }).catch(() => {});
            connectReturned = true;
            // Bun.connect() to an IP literal creates its socket before it returns, and that
            // socket has to reuse the accepted socket's fd number for the stale read to hit it.
            if (checkFds) report.acceptedFdReusedByConnect = isOpen(acceptedFd);
          },
        },
      });

      // The connect opened from close() takes the lowest free fd number, and
      // peer.terminate() below frees the peer's number first. So the accepted socket
      // has to get a lower number than the peer: reserve one (any file does) before the
      // peer's socket is created and free it again before the event loop accepts.
      const reserved = openSync(import.meta.path, "r");
      const connecting = Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
      closeSync(reserved);
      const peer = await connecting;
      // Both are queued before the event loop runs again, so the accepted socket's next
      // event carries the data and the reset together.
      peer.write("x");
      peer.terminate();

      report.outcome = await outcome.promise;
      console.log(JSON.stringify(report));
      holder.terminate();
      sink.stop(true);
      server.stop(true);
    `;
    // Its own process: the fd numbers have to line up as described in the fixture.
    using dir = tempDir("socket-close-during-reset", { "fixture.ts": source });
    // Another thread of the fixture's process can take or free a number in between, so a run where they didn't line up is
    // repeated. Its outcome counts all the same, and the last run has to line up.
    for (let run = 1; ; run++) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.ts"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      const report = JSON.parse(stdout);
      expect(report.outcome).toBe("ECONNREFUSED");
      expect(exitCode).toBe(0);
      if (isWindows) return expect(report).toEqual({ outcome: "ECONNREFUSED" });
      // A BSD kernel can refuse a loopback connect inside connect(2). That socket's fd is closed again before Bun.connect() returns.
      const refusedInsideConnect = (isMacOS || isFreeBSD) && report.refusedInsideConnect === true;
      if (!refusedInsideConnect && !report.acceptedFdReusedByConnect && run < 10) continue;
      return expect(report).toEqual({
        acceptedFdFreeInClose: true,
        refusedInsideConnect,
        acceptedFdReusedByConnect: !refusedInsideConnect,
        outcome: "ECONNREFUSED",
      });
    }
  });
});

it.concurrent("concurrent end() on two allowHalfOpen TLS peers closes both sockets", async () => {
  // Each end() sends close_notify and defers its fd close for the peer's
  // reply. The reply arrives without a FIN, so the ZERO_RETURN path has to
  // complete the deferred close instead of keeping the socket half-open.
  const serverOpen = Promise.withResolvers<Socket>();
  const serverClosed = Promise.withResolvers<void>();
  const clientClosed = Promise.withResolvers<void>();
  const serverShake = Promise.withResolvers<void>();
  const clientShake = Promise.withResolvers<void>();
  const closes = { server: 0, client: 0 };

  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    allowHalfOpen: true,
    tls: { key: tls.key, cert: tls.cert },
    socket: {
      open: s => serverOpen.resolve(s),
      handshake: () => serverShake.resolve(),
      data() {},
      close: () => {
        closes.server++;
        serverClosed.resolve();
      },
    },
  });
  const client = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    allowHalfOpen: true,
    tls: { ca: tls.cert },
    socket: {
      handshake: () => clientShake.resolve(),
      data() {},
      close: () => {
        closes.client++;
        clientClosed.resolve();
      },
    },
  });

  const serverSock = await serverOpen.promise;
  await Promise.all([serverShake.promise, clientShake.promise]);

  // Both sides end before either reads the peer's close_notify.
  client.end();
  serverSock.end();

  await Promise.all([serverClosed.promise, clientClosed.promise]);
  expect(closes).toEqual({ server: 1, client: 1 });
});

it("a socket without a TLS session answers each TLS member the same way, whether it is TCP or closed TLS", async () => {
  function members(socket: Socket) {
    return {
      alpnProtocol: socket.alpnProtocol,
      disableRenegotiation: socket.disableRenegotiation(),
      exportKeyingMaterial: socket.exportKeyingMaterial(16, "label"),
      getCertificate: socket.getCertificate(),
      getCipher: socket.getCipher(),
      getEphemeralKeyInfo: socket.getEphemeralKeyInfo(),
      getPeerCertificate: socket.getPeerCertificate(),
      // @ts-expect-error
      getPeerCertificateOfAString: socket.getPeerCertificate("x"),
      getPeerX509Certificate: socket.getPeerX509Certificate(),
      getServername: socket.getServername(),
      getSession: socket.getSession(),
      getSharedSigalgs: socket.getSharedSigalgs(),
      getTLSFinishedMessage: socket.getTLSFinishedMessage(),
      getTLSPeerFinishedMessage: socket.getTLSPeerFinishedMessage(),
      getTLSTicket: socket.getTLSTicket(),
      getTLSVersion: socket.getTLSVersion(),
      getX509Certificate: socket.getX509Certificate(),
      isSessionReused: socket.isSessionReused(),
      setMaxSendFragment: socket.setMaxSendFragment(1024),
      // @ts-expect-error
      setMaxSendFragmentOfAString: socket.setMaxSendFragment("x"),
    };
  }
  const answers: ReturnType<typeof members>[] = [];
  for (const options of [undefined, tls]) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, tls: options, socket: { data() {} } });
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: options && { ca: options.cert },
      socket: {
        data() {},
        open(socket) {
          if (!options) answers.push(members(socket));
          socket.end();
        },
        close(socket) {
          if (options) answers.push(members(socket));
          resolve();
        },
        error: (_socket, error) => reject(error),
      },
    });
    await promise;
  }
  expect(answers[0]).toEqual(answers[1]);
  expect(answers[0]).toEqual({
    alpnProtocol: false,
    disableRenegotiation: undefined,
    exportKeyingMaterial: undefined,
    getCertificate: undefined,
    getCipher: undefined,
    getEphemeralKeyInfo: null,
    getPeerCertificate: null,
    getPeerCertificateOfAString: null,
    getPeerX509Certificate: undefined,
    getServername: undefined,
    getSession: undefined,
    getSharedSigalgs: null,
    getTLSFinishedMessage: undefined,
    getTLSPeerFinishedMessage: undefined,
    getTLSTicket: undefined,
    getTLSVersion: null,
    getX509Certificate: undefined,
    isSessionReused: false,
    setMaxSendFragment: false,
    setMaxSendFragmentOfAString: false,
  });
});

// In a process of its own: BoringSSL's SSL_set_session abort()s once the handshake has started.
// `finished` separates a finished handshake from one in flight; `reused` is true only if the offer reached the wire.
it("setSession() after the handshake started is ignored on every Bun socket door", async () => {
  const expected = {
    "bun-connect-handshake": { threw: null, finished: true, reused: false },
    "bun-connect-open-late": { threw: null, finished: true, reused: false },
    "bun-listen-handshake": { threw: null, finished: true },
    "bun-upgrade-tls-half": { threw: null, finished: true },
    "bun-upgrade-raw-half": { threw: null, finished: true },
    "bun-connect-failed-handshake": { threw: null, finished: false, success: false },
    "bun-connect-open-after-write": { threw: null, finished: false },
    "bun-connect-open-legal": { threw: null, finished: false, reused: true },
  };
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      join(import.meta.dirname, "../../node/tls/node-tls-set-session-after-start.fixture.ts"),
      ...Object.keys(expected),
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual(expected);
  expect(exitCode).toBe(0);
});

// The peer resets the connection while the client's loop is blocked, so the kernel rejects the send() of its write().
describe.concurrent("write() that is the first to observe the peer's reset returns -1", () => {
  it.each([["tcp"], ["tls"]])("%s", async kind => {
    using dir = tempDir("socket-write-sees-reset", {});
    const resetDoneFile = join(String(dir), "reset-done");

    const opened = Promise.withResolvers<Socket>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: kind === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
      socket: {
        open(s) {
          if (kind === "tcp") {
            s.write("hello");
            opened.resolve(s);
          }
        },
        handshake(s) {
          s.write("hello");
          opened.resolve(s);
        },
        data() {},
        error() {},
        close() {},
      },
    });

    const script = `
      const fs = require("node:fs");
      const writes = [];
      let received = "";
      let reported = false;
      function report(closed) {
        if (reported) return;
        reported = true;
        fs.writeSync(1, JSON.stringify({ writes, received, closed }) + "\\n");
        process.exit(0);
      }
      // Report whatever happened if close() never runs.
      setTimeout(report, 20000, false);
      Bun.connect({
        hostname: "127.0.0.1",
        port: Number(process.env.PEER_PORT),
        tls: process.env.PEER_KIND === "tls" ? { rejectUnauthorized: false } : undefined,
        socket: {
          data(socket, chunk) {
            received += chunk;
            if (writes.length) return;
            // Block the loop until the parent has reset the connection.
            // Nothing is polled in between, so write() meets the reset first.
            fs.writeSync(1, "busy\\n");
            const cell = new Int32Array(new SharedArrayBuffer(4));
            const deadline = Date.now() + 30000;
            while (!fs.existsSync(process.env.RESET_DONE_FILE) && Date.now() < deadline) {
              Atomics.wait(cell, 0, 0, 5);
            }
            // The kernel can apply the RST after the peer's close() returns. remotePort calls getpeername(),
            // which fails on POSIX once the socket is reset.
            while (process.platform !== "win32" && socket.remotePort !== undefined && Date.now() < deadline) {
              Atomics.wait(cell, 0, 0, 1);
            }
            writes.push(socket.write("ping"), socket.write("ping"));
          },
          error() {},
          close() {
            report(true);
          },
        },
      });
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, PEER_PORT: String(server.port), PEER_KIND: kind, RESET_DONE_FILE: resetDoneFile },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderrText = proc.stderr.text();
    let stdout = "";
    let reset = false;
    for await (const chunk of proc.stdout) {
      stdout += Buffer.from(chunk).toString();
      if (!reset && stdout.includes("busy\n")) {
        reset = true;
        // terminate() closes the fd with SO_LINGER 0, so the RST is on the wire
        // when it returns, behind the bytes the client has yet to read.
        (await opened.promise).write(" and bye");
        (await opened.promise).terminate();
        await Bun.write(resetDoneFile, "");
      }
    }
    const [stderr, exitCode] = await Promise.all([stderrText, proc.exited]);
    const lines = stdout.trim().split("\n");
    // Debug builds may write benign diagnostics to stderr, so it is only shown
    // when the fixture failed.
    expect({
      reset,
      result: JSON.parse(lines[lines.length - 1]),
      failureDetail: exitCode === 0 ? "" : stderr,
    }).toEqual({
      reset: true,
      // Windows drops what the client has yet to read when the reset arrives.
      result: {
        writes: [-1, -1],
        received: isWindows ? expect.stringMatching(/^hello( and bye)?$/) : "hello and bye",
        closed: true,
      },
      failureDetail: "",
    });
    expect(exitCode).toBe(0);
  });
});

describe("a fatal TLS alert that arrives after the handshake", () => {
  // A TLS 1.3 server checks the client certificate after the client's
  // handshake is done, so its certificate_required alert arrives after the
  // client's handshake callback. Returns the client's events up to 'close'.
  async function rejectedClientEvents(withErrorHandler: boolean) {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: tls.key, cert: tls.cert, ca: tls.cert, requestCert: true, rejectUnauthorized: true },
      socket: {
        data() {},
        error() {},
      },
    });
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: { ca: tls.cert },
      socket: {
        handshake: (socket, success) => events.push(`handshake ${success} ${socket.getTLSVersion()}`),
        data: (): any => events.push("data"),
        error: withErrorHandler
          ? (_socket, err): any => events.push(`error ${(err as Error & { code?: string }).code}: ${err.message}`)
          : undefined,
        close: (_socket, err) => {
          events.push(`close ${err}`);
          closed.resolve();
        },
      },
    });
    await closed.promise;
    return events;
  }

  it("reaches the error handler before close", async () => {
    expect(await rejectedClientEvents(true)).toEqual([
      "handshake true TLSv1.3",
      "error EPROTO: error:1000045c:SSL routines:OPENSSL_internal:TLSV1_ALERT_CERTIFICATE_REQUIRED",
      "close undefined",
    ]);
  });

  it("only closes a socket that has no error handler", async () => {
    // The peer's alert must not become an uncaught exception in this process.
    expect(await rejectedClientEvents(false)).toEqual(["handshake true TLSv1.3", "close undefined"]);
  });
});

// node:tls hands the context it built to Bun.listen() and Bun.connect() as `tls.secureContext`.
describe("tls.secureContext with no other tls option", () => {
  const native = () => (createSecureContext({ key: tls.key, cert: tls.cert }) as any).context;
  const socket = {
    open: (s: Socket) => void s.write("PLAINTEXT-HELLO"),
    data() {},
    error() {},
  };
  const notAContext = expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" });
  const wrongValues: [string, unknown][] = [
    ["a plain object", {}],
    ["a string", "x"],
    ["the node:tls wrapper", createSecureContext({ key: tls.key, cert: tls.cert })],
  ];

  it("Bun.listen() speaks TLS", async () => {
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls: { secureContext: native() } as any, socket });
    // What open() wrote travels inside the session: a client that completes the handshake is the one that reads it.
    const client = tlsConnect({ host: "127.0.0.1", port: listener.port, rejectUnauthorized: false });
    const [chunk] = await once(client, "data");
    expect({ encrypted: client.encrypted, text: chunk.toString() }).toEqual({
      encrypted: true,
      text: "PLAINTEXT-HELLO",
    });
    client.destroy();

    // A client that sends no ClientHello is sent nothing.
    const raw = net.connect(listener.port, "127.0.0.1");
    const received: Buffer[] = [];
    raw.on("data", (chunk: Buffer) => received.push(chunk));
    await once(raw, "connect");
    raw.end();
    await once(raw, "close");
    expect(Buffer.concat(received).toString("latin1")).toBe("");
  });

  it("Bun.connect() speaks TLS", async () => {
    const first = Promise.withResolvers<Buffer>();
    const server = net.createServer(raw => raw.on("error", () => {}).once("data", first.resolve));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const client = await Bun.connect({
        hostname: "127.0.0.1",
        port: (server.address() as net.AddressInfo).port,
        tls: { secureContext: native() } as any,
        socket,
      });
      // 22: a handshake record, the ClientHello.
      expect((await first.promise)[0]).toBe(22);
      client.terminate();
    } finally {
      server.close();
    }
  });

  it.each(wrongValues)("Bun.listen() throws for %s", (_, secureContext) => {
    expect(() => Bun.listen({ hostname: "127.0.0.1", port: 0, tls: { secureContext } as any, socket })).toThrow(
      notAContext,
    );
    // Not ignored next to options that make a listener TLS by themselves either.
    expect(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: tls.key, cert: tls.cert, secureContext } as any,
        socket,
      }),
    ).toThrow(notAContext);
  });

  it.each(wrongValues)("Bun.connect() throws for %s", async (_, secureContext) => {
    let dialed = 0;
    const server = net.createServer(() => void dialed++);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const port = (server.address() as net.AddressInfo).port;
      const dial = async () => Bun.connect({ hostname: "127.0.0.1", port, tls: { secureContext } as any, socket });
      await expect(dial()).rejects.toEqual(notAContext);
      expect(dialed).toBe(0);
    } finally {
      server.close();
    }
  });
});

// The context is served as it is, so its own client certificate policy holds whatever the options next to it say.
describe.concurrent("Bun.listen() with tls.secureContext and the client certificate", () => {
  const pem = (name: string) => readFileSync(join(import.meta.dir, "../../node/test/fixtures/keys", name), "utf8");
  const [key, cert, ca] = [pem("agent1-key.pem"), pem("agent1-cert.pem"), pem("ca1-cert.pem")];
  const clients = {
    none: {},
    untrusted: { key: pem("agent3-key.pem"), cert: pem("agent3-cert.pem") },
    trusted: { key, cert },
  };
  const native = (policy: object) => (createSecureContext({ key, cert, ca, ...policy }) as any).context;
  const socket = {
    handshake: (socket: Socket) =>
      void socket.end((socket.getPeerCertificate()?.subject?.CN ?? "no certificate") as string),
    data() {},
    error() {},
  };
  const strict = { requestCert: true, rejectUnauthorized: true };
  const asksOnly = { requestCert: true, rejectUnauthorized: false };
  const onlyTrusted = { none: "refused", untrusted: "refused", trusted: "agent1" };
  const everyone = { none: "no certificate", untrusted: "agent3", trusted: "agent1" };

  // What the server saw of the client it served, or "refused".
  async function outcome(port: number, maxVersion: "TLSv1.2" | "TLSv1.3", identity: object) {
    const client = tlsConnect({ port, host: "127.0.0.1", rejectUnauthorized: false, maxVersion, ...identity });
    let received = "";
    const closed = Promise.withResolvers<void>();
    client.on("data", chunk => (received += chunk)).on("error", () => {});
    client.on("close", () => closed.resolve());
    await closed.promise;
    return received || "refused";
  }

  describe.each(["TLSv1.2", "TLSv1.3"] as const)("%s", maxVersion => {
    it.each([
      ["neither asks", {}, {}, { none: "no certificate", untrusted: "no certificate", trusted: "no certificate" }],
      ["only the context asks", strict, {}, onlyTrusted],
      ["only the context asks, next to another option", strict, { sessionTimeout: 300 }, onlyTrusted],
      ["both ask", strict, strict, onlyTrusted],
      ["the options do not relax the context", strict, asksOnly, onlyTrusted],
      ["the context asks and the options reject", asksOnly, strict, onlyTrusted],
      ["the context asks and nothing rejects", asksOnly, {}, everyone],
      ["both ask and nothing rejects", asksOnly, asksOnly, everyone],
    ])("%s", async (_, contextPolicy, options, expected) => {
      const tls = { secureContext: native(contextPolicy), ...options };
      using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket } as any);
      expect({
        none: await outcome(listener.port, maxVersion, clients.none),
        untrusted: await outcome(listener.port, maxVersion, clients.untrusted),
        trusted: await outcome(listener.port, maxVersion, clients.trusted),
      }).toEqual(expected);
    });
  });

  // Clients would be checked against the context's store, not the `ca` written next to `requestCert`.
  it.each([
    ["alone", {}],
    ["next to a key, a certificate and a ca", { key, cert, ca: pem("ca2-cert.pem") }],
    ["with rejectUnauthorized: false", { rejectUnauthorized: false }],
  ])("requestCert %s throws over a context that does not ask", (_, options) => {
    const tls = { secureContext: native({}), requestCert: true, ...options };
    expect(() => Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket } as any)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }),
    );
  });
});

it("socket and tls options are not read from Object.prototype", async () => {
  const polluted: Record<string, unknown> = {
    port: 1,
    hostname: "256.256.256.256",
    unix: "/nonexistent/socket",
    tls: true,
    passphrase: 5,
    ca: 5,
  };
  Object.assign(Object.prototype, polluted);
  try {
    expect(() => Bun.listen({ socket: { data() {} } } as any)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE", message: 'Expected either "hostname" or "unix"' }),
    );
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    expect(server.port).toBeGreaterThan(1);
    expect(server.hostname).toBe("127.0.0.1");
    using secure = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} }, tls: { ...tls } });
    expect(secure.port).toBeGreaterThan(1);
  } finally {
    for (const name of Object.keys(polluted)) delete (Object.prototype as any)[name];
  }
});

it("a view of part of a buffer as a tls option is read as the view", () => {
  const { privateKey: otherKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const listen = (key: unknown) =>
    Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} }, tls: { key, cert: tls.cert } as any });
  // OpenSSL reads the first key it finds, which does not go with the certificate.
  const both = Buffer.concat([Buffer.from(otherKey), Buffer.from(tls.key)]);
  expect(() => listen(both)).toThrow("KEY_TYPE_MISMATCH");
  const [offset, length] = [both.byteOffset + Buffer.byteLength(otherKey), Buffer.byteLength(tls.key)];
  for (const view of [
    both.subarray(Buffer.byteLength(otherKey)),
    new Uint8Array(both.buffer, offset, length),
    new DataView(both.buffer, offset, length),
  ]) {
    for (const key of [view, [view]]) {
      using listener = listen(key);
      expect(listener.port).toBeGreaterThan(0);
    }
  }
});

it("Array.prototype as a tls option is an empty array, as in Node", () => {
  for (const name of ["key", "cert", "ca", "crl"]) {
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data() {} },
      tls: { [name]: Array.prototype } as any,
    });
    expect(listener.port).toBeGreaterThan(0);
  }
});

it("a view of shared memory as a tls option is refused", () => {
  const shared = new SharedArrayBuffer(8);
  const values = [shared, new Uint8Array(shared), new DataView(shared), Buffer.from(shared), [new Uint8Array(shared)]];
  for (const name of ["key", "cert", "ca", "crl", "ALPNProtocols"]) {
    for (const value of values) {
      expect(() =>
        Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} }, tls: { [name]: value } as any }),
      ).toThrow(expect.objectContaining({ name: "TypeError", code: "ERR_INVALID_ARG_TYPE" }));
    }
  }
});

describe.concurrent("end(data) larger than the send buffer", () => {
  const payload = randomFillSync(Buffer.allocUnsafe(8 << 20));

  it.each([
    ["tcp", "with"],
    ["tcp", "without"],
    ["tls", "with"],
    ["tls", "without"],
  ] as const)("%s delivers the whole chunk before the FIN %s a drain handler", async (transport, drainHandler) => {
    const received: Buffer[] = [];
    const serverClosed = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: transport === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
      socket: {
        data: (_socket, chunk) => void received.push(chunk),
        close: () => serverClosed.resolve(),
      },
    });
    const clientClosed = Promise.withResolvers<void>();
    const returned: number[] = [];
    const errors: Error[] = [];
    const drain = jest.fn();
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: transport === "tls" ? { ca: tls.cert } : undefined,
      socket: {
        open(socket) {
          returned.push(socket.end(payload), socket.write("more"), socket.end("more"));
        },
        data() {},
        ...(drainHandler === "with" ? { drain } : {}),
        close: () => clientClosed.resolve(),
        error: (_socket, error) => void errors.push(error),
      },
    });
    await Promise.all([serverClosed.promise, clientClosed.promise]);
    expect({ returned, errors, drains: drain.mock.calls.length }).toEqual({
      returned: [payload.length, -1, -1],
      errors: [],
      drains: 0,
    });
    expect(Buffer.concat(received).equals(payload)).toBe(true);
  });

  // By the time this resolves, the loop has done every read that was due when it started.
  async function pendingReadsDone() {
    await using server = net.createServer(socket => socket.end("x")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
    await once(socket, "data");
    socket.destroy();
  }

  // macOS can lose a reset that is sent while data is on its way. One that arrived shows within a few turns of the loop.
  // Otherwise a byte to the port, which is closed by now, draws another.
  async function closeOfResetPeer<T>(peer: Socket<unknown>, closed: Promise<T>) {
    let arrived = false;
    closed.then(() => (arrived = true));
    for (let turns = 0; turns < 1000 && !arrived; turns++) await new Promise(resolve => setImmediate(resolve));
    if (!arrived) peer.write("?");
    return closed;
  }

  describe.each(["tcp", "unix", "tls"] as const)("%s", transport => {
    // The peer sends its request and its FIN at once, and reads nothing until the socket under test has seen that FIN.
    it.skipIf(isWindows && transport === "unix").each([
      ["listen", "data", "without"],
      ["listen", "data", "with"],
      ["listen", "end", "with"],
      ["connect", "data", "without"],
      ["connect", "data", "with"],
      ["connect", "end", "with"],
    ] as const)(
      "Bun.%s socket sends the tail queued in %s() after the peer's FIN, %s an end handler",
      async (side, callSite, endHandler) => {
        const STEP = 256 * 1024;
        const TAIL = 2 << 20;
        using dir = transport === "unix" ? tempDir("end-after-fin", {}) : undefined;
        const requested = Promise.withResolvers<void>();
        const ended = Promise.withResolvers<void>();
        const closed = Promise.withResolvers<void>();
        const peerClosed = Promise.withResolvers<void>();
        const received: Buffer[] = [];
        const errors: string[] = [];
        let sent = 0;
        let endReturned = -2;
        let peer: Socket<unknown> | undefined;

        // Fills the kernel first, because Windows takes a first send of any size whole.
        function fillAndEnd(socket: Socket<unknown>) {
          let took = STEP;
          while (took === STEP && sent + STEP + TAIL <= payload.length) {
            took = socket.write(payload.subarray(sent, sent + STEP));
            sent += Math.max(took, 0);
          }
          endReturned = socket.end(payload.subarray(sent, sent + TAIL));
          sent += TAIL;
        }
        const underTest: SocketHandler = {
          data(socket) {
            if (callSite === "data") fillAndEnd(socket);
            requested.resolve();
          },
          ...(endHandler === "with"
            ? {
                end(socket: Socket<unknown>) {
                  if (callSite === "end") fillAndEnd(socket);
                  ended.resolve();
                },
              }
            : {}),
          close() {
            requested.resolve();
            ended.resolve();
            closed.resolve();
          },
          error: (_socket, error) => void errors.push(String(error)),
        };
        function sendRequestAndFin(socket: Socket<unknown>) {
          peer = socket;
          socket.pause();
          socket.write("request");
          socket.shutdown();
        }
        const peerHandlers: SocketHandler = {
          // A TLS socket can't be paused before it has read the handshake.
          ...(transport === "tls" ? { handshake: sendRequestAndFin } : { open: sendRequestAndFin }),
          data: (_socket, chunk) => void received.push(chunk),
          end() {},
          close: () => peerClosed.resolve(),
          error() {},
        };

        const accepting = {
          allowHalfOpen: side !== "listen",
          tls: transport === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
          socket: side === "listen" ? underTest : peerHandlers,
        };
        const connecting = {
          allowHalfOpen: side !== "connect",
          tls: transport === "tls" ? { ca: tls.cert } : undefined,
          socket: side === "connect" ? underTest : peerHandlers,
        };
        const path = dir && join(String(dir), "s.sock");
        using listener =
          path === undefined
            ? Bun.listen({ hostname: "127.0.0.1", port: 0, ...accepting })
            : Bun.listen({ unix: path, ...accepting });
        using _connected = await (path === undefined
          ? Bun.connect({ hostname: "127.0.0.1", port: (listener as Bun.TCPSocketListener).port, ...connecting })
          : Bun.connect({ unix: path, ...connecting }));

        await requested.promise;
        await (endHandler === "with" ? ended.promise : pendingReadsDone());
        peer?.resume();
        await Promise.all([closed.promise, peerClosed.promise]);

        expect({ endReturned, errors }).toEqual({ endReturned: TAIL, errors: [] });
        expect(Buffer.concat(received).equals(payload.subarray(0, sent))).toBe(true);
      },
    );
  });

  // Closing over unread input is a reset, which drops what the kernel hasn't sent. Windows queues no tail.
  describe.skipIf(isWindows).each(["tcp", "unix"] as const)("%s", transport => {
    it.each(["is paused over unread input", "has a peer that writes until the FIN"] as const)(
      "delivers the tail and the FIN of a socket that %s",
      async state => {
        using dir = tempDir("end-unread", {});
        const unix = join(String(dir), "socket");
        const closed = Promise.withResolvers<Error | undefined>();
        let readAfterPause = 0;
        let paused = false;
        using listener = Bun.listen({
          ...(transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: 0 }),
          socket: {
            data(socket) {
              if (paused) readAfterPause++;
              paused = state === "is paused over unread input";
              if (paused) socket.pause();
              socket.end(payload);
            },
            close: (_socket, error) => closed.resolve(error),
          },
        } as Bun.TCPSocketListenOptions);
        const peer = net.connect(transport === "unix" ? { path: unix } : { host: "127.0.0.1", port: listener.port });
        const received: Buffer[] = [];
        const events: string[] = [];
        peer.on("data", chunk => (received.push(chunk), peer.write("more")));
        peer.on("end", () => events.push("end"));
        peer.on("error", (error: NodeJS.ErrnoException) => events.push(`error ${error.code}`));
        peer.write("request");
        const [closeError] = await Promise.all([closed.promise, new Promise(resolve => peer.on("close", resolve))]);
        expect({ closeError, events, readAfterPause, received: Buffer.concat(received).length }).toEqual({
          closeError: undefined,
          events: ["end"],
          readAfterPause: 0,
          received: payload.length,
        });
        expect(Buffer.concat(received).equals(payload)).toBe(true);
      },
    );
  });

  // In its own process: the sweeps also advance every other socket's timeout on the thread.
  it.skipIf(isWindows).each([
    ["nothing", ["waits", "close undefined", "swept"]],
    ["close", ["waits", "close undefined", "swept"]],
    ["terminate", ["close undefined", "waits", "swept"]],
  ] as const)(
    "the wait for the peer's FIN behind a tail that was sent ends when %s follows",
    async (then, expected) => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const accepted = Promise.withResolvers();
        const peerEnded = Promise.withResolvers();
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open: socket => (socket.end(Buffer.alloc(16 << 20)), accepted.resolve(socket)),
            data: () => console.log("data"),
            timeout: () => console.log("timeout"),
            close: (socket, error) => console.log("close", error?.code),
          },
        });
        using peer = await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          allowHalfOpen: true,
          socket: { data() {}, end: () => peerEnded.resolve() },
        });
        const [socket] = await Promise.all([accepted.promise, peerEnded.promise]);
        socket.${then}?.();
        console.log("waits");
        // 10 seconds. One sweep is 4, and a timeout is due at the first sweep that isn't early.
        sweepSocketTimers(4);
        console.log("swept");
        `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({ stdout: [...expected], stderr: "" });
      expect(exitCode).toBe(0);
    },
  );

  it.skipIf(isWindows).each(["unref", "close"] as const)(
    "the wait for the peer's FIN doesn't keep the process alive after %s()",
    async call => {
      const accepted = Promise.withResolvers<Socket>();
      const peerEnded = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        allowHalfOpen: true,
        socket: {
          // A peer that reads as fast as send() copies leaves end() no tail to queue.
          open: socket => (socket.pause(), accepted.resolve(socket)),
          data() {},
          end: () => peerEnded.resolve(),
        },
      });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
          const socket = await Bun.connect({
            hostname: "127.0.0.1",
            port: ${server.port},
            socket: { data() {}, close: () => console.log("close") },
          });
          socket.end(Buffer.alloc(16 << 20));
          process.send("ended");
          await Bun.stdin.text();
          socket.${call}();
          `,
        ],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        ipc: () => void accepted.promise.then(socket => socket.resume()),
      });
      await peerEnded.promise;
      await proc.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    },
  );

  // In its own process: the sweeps also advance every other socket's timeout on the thread.
  it.skipIf(isWindows)("close() gets an error when that wait ends over unread input", async () => {
    // macOS delivers a TCP segment from another thread, so it can arrive after the sweep. What a unix socket sends is there when write() returns.
    using dir = tempDir("linger-unread-input", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const peerEnded = Promise.withResolvers();
        using server = Bun.listen({
          unix: "s.sock",
          socket: {
            open: socket => void socket.end(Buffer.alloc(16 << 20)),
            data() {},
            close: (socket, error) => console.log("close", error?.code),
          },
        });
        using peer = await Bun.connect({
          unix: "s.sock",
          allowHalfOpen: true,
          socket: { data() {}, end: () => peerEnded.resolve() },
        });
        await peerEnded.promise;
        peer.write("more");
        sweepSocketTimers(4);
        `,
      ],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "close ETIMEDOUT\n", stderr: "", exitCode: 0 });
  });

  it.skipIf(isWindows || !socketFaultInjection.available())(
    "a stopped listener outlives that wait when open() throws behind the tail",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
          import { socketFaultInjection } from "bun:internal-for-testing";
          import { once } from "node:events";
          import net from "node:net";
          const closed = Promise.withResolvers();
          function listen() {
            let listener = Bun.listen({
              hostname: "127.0.0.1",
              port: 0,
              socket: {
                open(socket) {
                  listener = listener.stop();
                  socketFaultInjection.set({ syscall: "send", action: "short", bytes: 1, repeat: 1 });
                  socket.end("tail");
                  socket.flush();
                  throw new Error("from open()");
                },
                data() {},
                error: (_socket, error) => console.log(error.message),
                close: () => closed.resolve(),
              },
            });
            return listener.port;
          }
          const peer = net.connect({ port: listen(), host: "127.0.0.1", allowHalfOpen: true });
          let received = "";
          await once(peer.on("data", chunk => (received += chunk)), "end");
          Bun.gc(true);
          peer.end();
          await closed.promise;
          console.log(received, "close");
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: "from open()\ntail close\n", stderr: "" });
      expect(exitCode).toBe(0);
    },
  );

  it("stop(true) delivers what a write() that fell short took", async () => {
    let taken = -1;
    let received = 0;
    const peerClosed = Promise.withResolvers<Error | undefined>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket) {
          taken = socket.write(Buffer.alloc(16 << 20));
          server.stop(true);
        },
      },
    });
    using _client = await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      socket: {
        open: socket => void socket.write("request"),
        data: (_socket, chunk) => void (received += chunk.length),
        close: (_socket, error) => peerClosed.resolve(error),
      },
    });
    expect({ error: await peerClosed.promise, received }).toEqual({ error: undefined, received: taken });
  });

  // An ended socket takes no more writes. Windows queues no tail.
  describe.skipIf(isWindows).each(["tcp", "unix", "tls"] as const)("%s", transport => {
    it.each(["nothing", "flush", "shutdown", "close"] as const)(
      "write() in data() is refused after end(data) left a tail and %s followed",
      async second => {
        using dir = tempDir("write-after-end", {});
        const writes: number[] = [];
        let received = Buffer.alloc(0);
        const opened = Promise.withResolvers<Socket>();
        const peerOpened = Promise.withResolvers<Socket>();
        const readOrClosed = Promise.withResolvers<void>();
        const peerClosed = Promise.withResolvers<void>();
        const ready = transport === "tls" ? "handshake" : "open";
        const unix = join(String(dir), "socket");
        using listener = Bun.listen({
          ...(transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: 0 }),
          tls: transport === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
          socket: {
            [ready]: (socket: Socket) => opened.resolve(socket),
            data(socket) {
              writes.push(socket.write("LATE"));
              readOrClosed.resolve();
            },
            close: () => readOrClosed.resolve(),
          },
        });
        await Bun.connect({
          ...(transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: listener.port }),
          tls: transport === "tls" ? { ca: tls.cert } : undefined,
          socket: {
            [ready](socket: Socket) {
              socket.pause();
              peerOpened.resolve(socket);
            },
            data: (_, chunk) => void (received = Buffer.concat([received, chunk])),
            error() {},
            close: () => peerClosed.resolve(),
          },
        });
        const [socket, peer] = await Promise.all([opened.promise, peerOpened.promise]);
        try {
          // More than the kernel takes for a peer that doesn't read.
          const size = 4 << 20;
          expect(socket.end(Buffer.alloc(size, "a"))).toBe(size);
          if (second !== "nothing") socket[second]();
          peer.write("x");
          await readOrClosed.promise;
          peer.resume();
          await peerClosed.promise;
          // A closed socket may read nothing more.
          expect(writes).toEqual(second === "close" ? writes.map(() => -1) : [-1]);
          expect(received.equals(Buffer.alloc(received.length, "a"))).toBe(true);
        } finally {
          socket.terminate();
          peer.terminate();
        }
      },
    );
  });

  // In its own process: the rule that refuses the sends is process-wide.
  it.skipIf(isWindows || !socketFaultInjection.available())(
    "write() in data() is refused while close() still sends what the TLS layer holds",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
          import { socketFaultInjection } from "bun:internal-for-testing";
          const { key, cert } = JSON.parse(process.env.TEST_TLS);
          const writes = [];
          let onlyTheChunk = true;
          const opened = Promise.withResolvers();
          const peerOpened = Promise.withResolvers();
          const read = Promise.withResolvers();
          const peerClosed = Promise.withResolvers();
          using server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            tls: { key, cert },
            socket: {
              handshake: socket => opened.resolve(socket),
              data(socket) {
                writes.push(socket.write("LATE"));
                read.resolve();
              },
            },
          });
          await Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            tls: { ca: cert },
            socket: {
              handshake(socket) {
                socket.pause();
                peerOpened.resolve(socket);
              },
              data: (socket, chunk) => void (onlyTheChunk &&= chunk.equals(Buffer.alloc(chunk.length, "a"))),
              error() {},
              close: () => peerClosed.resolve(),
            },
          });
          const [socket, peer] = await Promise.all([opened.promise, peerOpened.promise]);
          socket.write(Buffer.alloc(4 << 20, "a"));
          socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", repeat: -1, fd: socket.fd });
          socket.close();
          peer.write("x");
          await read.promise;
          socketFaultInjection.clear();
          peer.resume();
          await peerClosed.promise;
          console.log(JSON.stringify({ writes, onlyTheChunk }));
          `,
        ],
        env: { ...bunEnv, TEST_TLS: JSON.stringify({ key: tls.key, cert: tls.cert }) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: '{"writes":[-1],"onlyTheChunk":true}\n', stderr: "" });
      expect(exitCode).toBe(0);
    },
  );

  // In its own process: an uncaught error sets the exit code.
  it.skipIf(isWindows)(
    "closes without an uncaught error when the peer disconnects before the tail is sent",
    async () => {
      using dir = tempDir("end-peer-gone", {});
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
        const closed = Promise.withResolvers();
        const server = Bun.listen({
          unix: "s.sock",
          socket: {
            data: socket => console.log("end", socket.end(Buffer.alloc(16 << 20))),
            close: () => (console.log("close"), closed.resolve()),
          },
        });
        await Bun.connect({
          unix: "s.sock",
          socket: { open: socket => void socket.write("request"), data: socket => socket.close() },
        });
        await closed.promise;
        server.stop(true);
        `,
        ],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: `end ${16 << 20}\nclose\n`, stderr: "" });
      expect(exitCode).toBe(0);
    },
  );

  // In its own process: the sweeps also advance every other socket's timeout on the thread.
  // Windows takes a first send of any size whole, so nothing is queued there.
  it.skipIf(isWindows)(
    "calls timeout() while the tail waits on a peer that sent its FIN and stopped reading",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const ended = Promise.withResolvers();
        const closed = Promise.withResolvers();
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data: socket => console.log("end", socket.end(Buffer.alloc(16 << 20))),
            end: () => (console.log("peer's FIN"), ended.resolve()),
            timeout: socket => (console.log("timeout"), socket.terminate()),
            close: () => (console.log("close"), closed.resolve()),
          },
        });
        using peer = await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          allowHalfOpen: true,
          socket: {
            open(socket) {
              socket.pause();
              socket.write("request");
              socket.shutdown();
            },
            data() {},
          },
        });
        await ended.promise;
        // An accepted socket starts with a 120 second timeout. One sweep is 4 seconds, and the 30th may come a moment too early.
        sweepSocketTimers(31);
        await closed.promise;
        `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: `end ${16 << 20}\npeer's FIN\ntimeout\nclose\n`, stderr: "" });
      expect(exitCode).toBe(0);
    },
  );

  // In its own process, and not on Windows, for the same reasons.
  const timeoutHandlers = {
    "a timeout() that calls end()": `socket => (console.log("timeout"), void socket.end())`,
    "an async timeout() that calls end() later": `async socket => (console.log("timeout"), await 0, void socket.end())`,
    "a timeout() that does nothing": `() => console.log("timeout")`,
    "no timeout()": "undefined",
  };
  it
    .skipIf(isWindows)
    .each(
      (["tcp", "tls"] as const).flatMap(transport =>
        Object.keys(timeoutHandlers).map(handler => [transport, handler as keyof typeof timeoutHandlers] as const),
      ),
    )(
    "%s with %s: the timeout resets an ended socket whose peer stopped reading the tail",
    async (transport, handler) => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
          import { sweepSocketTimers } from "bun:internal-for-testing";
          const { key, cert } = JSON.parse(process.env.TEST_TLS);
          const queued = Promise.withResolvers();
          const peerClosed = Promise.withResolvers();
          using server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            tls: key ? { key, cert } : undefined,
            socket: {
              data: socket => (console.log("end", socket.end(Buffer.alloc(16 << 20))), queued.resolve()),
              timeout: ${timeoutHandlers[handler]},
              close: (socket, error) => console.log("close", error?.code, error?.syscall),
            },
          });
          function sendRequest(socket) {
            socket.write("request");
            socket.pause();
          }
          using peer = await Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            tls: key ? { ca: cert } : undefined,
            // A TLS socket can't be paused before it has read the handshake.
            socket: {
              ...(key ? { handshake: sendRequest } : { open: sendRequest }),
              data() {},
              close: (socket, error) => peerClosed.resolve(error?.code),
            },
          });
          await queued.promise;
          // An accepted socket starts with a 120 second timeout. One sweep is 4 seconds, and the 30th may come a moment too early.
          sweepSocketTimers(31);
          console.log("done");
          peer.resume();
          console.log("peer", await (${closeOfResetPeer})(peer, peerClosed.promise));
          `,
        ],
        env: { ...bunEnv, TEST_TLS: JSON.stringify(transport === "tls" ? { key: tls.key, cert: tls.cert } : {}) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const timeout = handler === "no timeout()" ? "" : "timeout\n";
      expect({ stdout, stderr }).toEqual({
        stdout: `end ${16 << 20}\n${timeout}close ETIMEDOUT write\ndone\npeer ECONNRESET\n`,
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // In its own process, and not on Windows, for the same reasons.
  it.skipIf(isWindows).each([
    ["tcp", "reads again"],
    ["tcp", "still doesn't read"],
    ["tls", "reads again"],
    ["tls", "still doesn't read"],
  ] as const)(
    "%s: the tail of an end(data) made in timeout() has a timeout of its own, and the peer %s",
    async (transport, peer) => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
          import { sweepSocketTimers } from "bun:internal-for-testing";
          const { key, cert } = JSON.parse(process.env.TEST_TLS);
          const full = Promise.withResolvers();
          const closed = Promise.withResolvers();
          const peerClosed = Promise.withResolvers();
          const chunk = Buffer.alloc(1 << 20);
          let missing = 16 << 20;
          using server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            tls: key ? { key, cert } : undefined,
            socket: {
              data(socket) {
                for (let took = chunk.length; took === chunk.length; missing += took) took = socket.write(chunk);
                full.resolve();
              },
              timeout: socket => console.log("timeout", socket.end(Buffer.alloc(16 << 20))),
              close: (socket, error) => closed.resolve(error?.code),
            },
          });
          function sendRequest(socket) {
            socket.write("request");
            socket.pause();
          }
          using peer = await Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            tls: key ? { ca: cert } : undefined,
            socket: {
              ...(key ? { handshake: sendRequest } : { open: sendRequest }),
              data: (socket, chunk) => void (missing -= chunk.length),
              close: (socket, error) => peerClosed.resolve(error?.code),
            },
          });
          await full.promise;
          // The accepted socket's 120 seconds, once or twice.
          sweepSocketTimers(${peer === "reads again" ? 31 : 62});
          peer.resume();
          const code = await closed.promise;
          console.log("close", code, "peer", await (${closeOfResetPeer})(peer, peerClosed.promise), "whole", missing === 0);
          `,
        ],
        env: { ...bunEnv, TEST_TLS: JSON.stringify(transport === "tls" ? { key: tls.key, cert: tls.cert } : {}) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({
        stdout:
          peer === "reads again"
            ? [`timeout ${16 << 20}`, "close undefined peer undefined whole true"]
            : [`timeout ${16 << 20}`, "timeout -1", "close ETIMEDOUT peer ECONNRESET whole false"],
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // Windows takes a first send of any size whole, so nothing is queued there.
  it.skipIf(isWindows || !socketFaultInjection.available())(
    "end(data) on the raw half of an upgradeTLS() pair leaves the TLS half's tail alone",
    async () => {
      const size = 12 << 20;
      let received = 0;
      let rawSent = -1;
      const closed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls,
        socket: { data: (_socket, chunk) => void (received += chunk.length), close: () => closed.resolve() },
      });
      const plain = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
      const [raw] = plain.upgradeTLS({
        tls: { ca: tls.cert },
        socket: {
          data() {},
          handshake(socket) {
            socket.end(Buffer.alloc(size));
            // The kernel may have room again by now, and two raw bytes in the middle of a record would end the connection.
            socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", fd: (socket as any).fd });
            rawSent = raw.end("zz");
            socketFaultInjection.clear();
          },
        },
      });
      await closed.promise;
      expect({ rawSent, received }).toEqual({ rawSent: 0, received: size });
    },
  );

  it.each(["end", "shutdown"] as const)(
    "%s() on the raw half of an upgradeTLS() pair leaves the TLS half's tail alone",
    async method => {
      const size = 12 << 20;
      let received = 0;
      let taken = -1;
      let closeError: Error | undefined;
      const closed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls,
        socket: { data: (_socket, chunk) => void (received += chunk.length), close: () => closed.resolve() },
      });
      const plain = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
      const [raw] = plain.upgradeTLS({
        tls: { ca: tls.cert },
        socket: {
          data() {},
          close: (_socket, error) => void (closeError = error),
          handshake(socket) {
            taken = socket.end(Buffer.alloc(size));
            raw[method]();
          },
        },
      });
      await closed.promise;
      expect({ taken, received, closeError }).toEqual({ taken: size, received: size, closeError: undefined });
    },
  );

  it.each(["tcp", "tls"] as const)("%s: shutdown() after end(data) leaves the tail alone", async transport => {
    const size = 12 << 20;
    let received = 0;
    let taken = -1;
    const closed = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: transport === "tls" ? tls : undefined,
      socket: {
        data(socket) {
          taken = socket.end(Buffer.alloc(size));
          socket.shutdown();
        },
      },
    });
    const sendRequest = (socket: Socket) => void socket.write("request");
    await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: transport === "tls" ? { ca: tls.cert } : undefined,
      socket: {
        ...(transport === "tls" ? { handshake: sendRequest } : { open: sendRequest }),
        data: (_socket, chunk) => void (received += chunk.length),
        close: () => closed.resolve(),
      },
    });
    await closed.promise;
    expect({ taken, received }).toEqual({ taken: size, received: size });
  });

  // Windows takes a first send of any size whole, so nothing is queued there.
  it
    .skipIf(isWindows)
    .each(
      (["tcp", "tls"] as const).flatMap(transport =>
        (["stop(true)", "close()", "terminate()"] as const).map(call => [transport, call] as const),
      ),
    )("%s: close() gets an error and the peer a reset for the tail that %s drops", async (transport, call) => {
    const size = 12 << 20;
    let taken = -1;
    const closed = Promise.withResolvers<Error | undefined>();
    const peerClosed = Promise.withResolvers<Error | undefined>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: transport === "tls" ? tls : undefined,
      socket: {
        data(socket) {
          taken = socket.end(Buffer.alloc(size));
          if (call === "stop(true)") server.stop(true);
          else if (call === "close()") socket.close();
          else socket.terminate();
        },
        close: (_socket, error) => closed.resolve(error),
      },
    });
    const sendRequest = (socket: Socket) => void socket.write("request");
    using client = await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: transport === "tls" ? { ca: tls.cert } : undefined,
      socket: {
        ...(transport === "tls" ? { handshake: sendRequest } : { open: sendRequest }),
        data() {},
        close: (_socket, error) => peerClosed.resolve(error),
      },
    });
    expect(await closed.promise).toMatchObject({ code: "ECANCELED", syscall: "write" });
    expect(await closeOfResetPeer(client, peerClosed.promise)).toMatchObject({ code: "ECONNRESET", syscall: "read" });
    expect(taken).toBe(size);
  });

  // In its own process: the rule that refuses the sends and the sweeps are process-wide.
  it.skipIf(isWindows || !socketFaultInjection.available()).each([
    ["the kernel takes them", "socketFaultInjection.clear()", "close undefined peer undefined hello"],
    [
      "the peer sends its FIN",
      "peer.shutdown(); await ended; socketFaultInjection.clear()",
      "close undefined peer undefined hello",
    ],
    ["the timeout passes", "sweepSocketTimers(31)", "close ETIMEDOUT peer ECONNRESET "],
    ["close() is called", "socket.close()", "close ECANCELED peer ECONNRESET "],
    ["terminate() is called", "socket.terminate()", "close ECANCELED peer ECONNRESET "],
    ["stop(true) is called", "server.stop(true)", "close ECANCELED peer ECONNRESET "],
  ])("the TLS layer holds the records of end(data) until %s", async (_, then, expected) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
        import { socketFaultInjection, sweepSocketTimers } from "bun:internal-for-testing";
        const { key, cert } = JSON.parse(process.env.TEST_TLS);
        const [opened, peerOpened, closed, peerClosed] = [0, 1, 2, 3].map(() => Promise.withResolvers());
        const { promise: ended, resolve: end } = Promise.withResolvers();
        let received = "";
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          tls: { key, cert },
          socket: {
            handshake: socket => opened.resolve(socket),
            data() {},
            end,
            close: (socket, error) => closed.resolve(error?.code),
          },
        });
        await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          tls: { ca: cert },
          socket: {
            handshake: socket => peerOpened.resolve(socket),
            data: (socket, chunk) => void (received += chunk),
            close: (socket, error) => peerClosed.resolve(error?.code),
          },
        });
        const [socket, peer] = await Promise.all([opened.promise, peerOpened.promise]);
        socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", repeat: -1, fd: socket.fd });
        console.log(socket.end("hello"), socket.write("late"), socket.end("late"));
        ${then};
        console.log("close", await closed.promise, "peer", await peerClosed.promise, received);
        `,
      ],
      env: { ...bunEnv, TEST_TLS: JSON.stringify({ key: tls.key, cert: tls.cert }) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: `5 -1 -1\n${expected}\n`, stderr: "" });
    expect(exitCode).toBe(0);
  });

  it.skipIf(isWindows)("close() on the raw half of an upgradeTLS() pair resets the TLS half's tail", async () => {
    const closed = Promise.withResolvers<Error | undefined>();
    const peerOpened = Promise.withResolvers<Socket<unknown>>();
    const peerClosed = Promise.withResolvers<Error | undefined>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: {
        open: socket => peerOpened.resolve(socket),
        handshake() {},
        data() {},
        close: (_socket, error) => peerClosed.resolve(error),
      },
    });
    const plain = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
    const [raw] = plain.upgradeTLS({
      tls: { ca: tls.cert },
      socket: {
        data() {},
        close: (_socket, error) => closed.resolve(error),
        handshake(socket) {
          socket.end(Buffer.alloc(12 << 20));
          raw.close();
        },
      },
    });
    expect(await closed.promise).toMatchObject({ code: "ECANCELED", syscall: "write" });
    expect(await closeOfResetPeer(await peerOpened.promise, peerClosed.promise)).toMatchObject({
      code: "ECONNRESET",
      syscall: "read",
    });
  });

  it.skipIf(isWindows)(
    "upgradeTLS() throws while the tail of end(data) is being sent, and the tail arrives",
    async () => {
      const size = 12 << 20;
      let received = 0;
      let taken = -1;
      let thrown: Error | undefined;
      const closed = Promise.withResolvers<void>();
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: { data: (_socket, chunk) => void (received += chunk.length), close: () => closed.resolve() },
      });
      await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: {
          data() {},
          open(socket) {
            taken = socket.end(Buffer.alloc(size));
            try {
              socket.upgradeTLS({ tls: { ca: tls.cert }, socket: { data() {} } });
            } catch (error) {
              thrown = error as Error;
            }
          },
        },
      });
      await closed.promise;
      expect(thrown?.message).toBe("upgradeTLS requires a socket that has not ended");
      expect({ taken, received }).toEqual({ taken: size, received: size });
    },
  );

  it.skipIf(isWindows)("the timeout set before upgradeTLS() bounds the tail of the TLS socket", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const { key, cert } = JSON.parse(process.env.TEST_TLS);
        const queued = Promise.withResolvers();
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          tls: { key, cert },
          socket: { data: socket => socket.pause() },
        });
        await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          socket: {
            data() {},
            open(socket) {
              socket.timeout(20);
              socket.upgradeTLS({
                tls: { ca: cert },
                socket: {
                  data() {},
                  handshake: socket => (socket.end(Buffer.alloc(16 << 20)), queued.resolve()),
                  close: (socket, error) => console.log("close", error?.code, error?.syscall),
                },
              });
            },
          },
        });
        await queued.promise;
        // 20 seconds. One sweep is 4, and a timeout is due at the first sweep that isn't early.
        sweepSocketTimers(6);
        console.log("done");
        `,
      ],
      env: { ...bunEnv, TEST_TLS: JSON.stringify({ key: tls.key, cert: tls.cert }) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "close ETIMEDOUT write\ndone\n", stderr: "" });
    expect(exitCode).toBe(0);
  });

  it.skipIf(isWindows)(
    "starts the timeout of an ended socket again each time the peer takes some of the tail",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          /* js */ `
        import { sweepSocketTimers } from "bun:internal-for-testing";
        const queued = Promise.withResolvers();
        const tookHalf = Promise.withResolvers();
        let received = 0;
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data: socket => (socket.end(Buffer.alloc(64 << 20)), queued.resolve()),
            close: (socket, error) => console.log("close", error?.code),
          },
        });
        using peer = await Bun.connect({
          hostname: "127.0.0.1",
          port: server.port,
          socket: {
            open(socket) {
              socket.write("request");
              socket.pause();
            },
            data(socket, chunk) {
              // More than the kernel held when the peer stopped reading, so the server has sent since.
              if ((received += chunk.length) < 32 << 20) return;
              socket.pause();
              tookHalf.resolve();
            },
          },
        });
        await queued.promise;
        // 100 of the accepted socket's 120 seconds. One sweep is 4 seconds.
        sweepSocketTimers(25);
        peer.resume();
        await tookHalf.promise;
        sweepSocketTimers(25);
        console.log("open after 200 seconds");
        sweepSocketTimers(7);
        console.log("done");
        `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: "open after 200 seconds\nclose ETIMEDOUT\ndone\n", stderr: "" });
      expect(exitCode).toBe(0);
    },
  );
});

describe.concurrent.each(["tcp", "tls"] as const)(
  "%s socket whose peer sends its FIN with nothing queued",
  transport => {
    async function peerEndsFirst(side: "listen" | "connect", allowHalfOpen: boolean) {
      const events: string[] = [];
      const sawEnd = Promise.withResolvers<Socket<unknown>>();
      const closed = Promise.withResolvers<void>();
      const peerClosed = Promise.withResolvers<void>();
      const underTest: SocketHandler = {
        data() {},
        end(socket) {
          events.push("end");
          sawEnd.resolve(socket);
        },
        close() {
          events.push("close");
          closed.resolve();
        },
        error: (_socket, error) => void events.push(`error ${error}`),
      };
      const peerHandlers: SocketHandler = {
        open: socket => void socket.shutdown(),
        data: (_socket, chunk) => void events.push(`peer got ${chunk}`),
        end() {},
        close: () => peerClosed.resolve(),
        error() {},
      };
      using listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        allowHalfOpen: side === "listen" ? allowHalfOpen : true,
        tls: transport === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
        socket: side === "listen" ? underTest : peerHandlers,
      });
      using _connected = await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        allowHalfOpen: side === "connect" ? allowHalfOpen : true,
        tls: transport === "tls" ? { ca: tls.cert } : undefined,
        socket: side === "connect" ? underTest : peerHandlers,
      });
      const socket = await sawEnd.promise;
      if (allowHalfOpen) socket.end("still open");
      await Promise.all([closed.promise, peerClosed.promise]);
      return events;
    }

    it.each(["listen", "connect"] as const)("Bun.%s closes a default socket after its end handler", async side => {
      expect(await peerEndsFirst(side, false)).toEqual(["end", "close"]);
    });

    it.each(["listen", "connect"] as const)("Bun.%s keeps an allowHalfOpen socket open until end()", async side => {
      expect((await peerEndsFirst(side, true)).sort()).toEqual(["close", "end", "peer got still open"]);
    });
  },
);

// With a `handshake` handler, `open` runs when the TCP connection opens, before the TLS handshake.
it.concurrent("a TLS socket ended from open() reports the failed handshake and closes", async () => {
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls: { key: tls.key, cert: tls.cert },
    socket: { data() {}, error() {} },
  });
  const events: string[] = [];
  const closed = Promise.withResolvers<void>();
  await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    tls: { ca: tls.cert },
    socket: {
      open(socket) {
        events.push("open");
        socket.end();
      },
      handshake: (_socket, success, error) => void events.push(`handshake ${success} ${error?.code}`),
      close() {
        events.push("close");
        closed.resolve();
      },
      data() {},
      error: (_socket, error) => closed.reject(error),
      connectError: (_socket, error) => closed.reject(error),
    },
  });
  await closed.promise;
  expect(events).toEqual(["open", "handshake false ECONNRESET", "close"]);
});

it.concurrent("closes an allowHalfOpen socket when shutdown() runs after its poll went idle", async () => {
  const ended = Promise.withResolvers<Socket<unknown>>();
  const drained = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const peerClosed = Promise.withResolvers<void>();
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    allowHalfOpen: true,
    socket: {
      data() {},
      end: socket => ended.resolve(socket),
      // The EOF path arms one writable wakeup, so drain is the last event before the poll goes idle.
      drain: () => drained.resolve(),
      close: () => closed.resolve(),
      error: (_socket, error) => closed.reject(error),
    },
  });
  using _peer = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    allowHalfOpen: true,
    socket: {
      open: socket => void socket.shutdown(),
      data() {},
      end() {},
      close: () => peerClosed.resolve(),
      error: (_socket, error) => peerClosed.reject(error),
    },
  });
  const socket = await ended.promise;
  await drained.promise;
  // Windows reports the FIN once more after drain. Two loop turns get past that report.
  for (let i = 0; i < 2; i++) await new Promise<void>(resolve => setImmediate(resolve));
  socket.shutdown();
  await Promise.all([closed.promise, peerClosed.promise]);
});

it.concurrent("the TLS half of an upgraded default socket closes after the peer's FIN", async () => {
  const peerClosed = Promise.withResolvers<void>();
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls: { key: tls.key, cert: tls.cert },
    allowHalfOpen: true,
    socket: {
      open: socket => void socket.shutdown(),
      data() {},
      end: socket => void socket.end(),
      close: () => peerClosed.resolve(),
      error() {},
    },
  });
  const raw = await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });
  const events: string[] = [];
  const closed = Promise.withResolvers<void>();
  raw.upgradeTLS({
    tls: { ca: tls.cert },
    socket: {
      data() {},
      end: () => void events.push("end"),
      close() {
        events.push("close");
        closed.resolve();
      },
      error: (_socket, error) => void events.push(`error ${error}`),
    },
  });
  await Promise.all([closed.promise, peerClosed.promise]);
  expect(events).toEqual(["end", "close"]);
});

it.concurrent.each(["tcp", "tls"] as const)(
  "%s frees end(data)'s queued tail when the peer closes without reading it",
  async transport => {
    const N = 8 << 20;
    let accepted = 0;
    const queued = Promise.withResolvers<number>();
    const closed = Promise.withResolvers<{ held: number; bytesWritten: number }>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: transport === "tls" ? { key: tls.key, cert: tls.cert } : undefined,
      socket: {
        data(socket) {
          // Fills the kernel first, because Windows takes a first send of any size whole.
          const step = Buffer.alloc(256 * 1024);
          for (let took = step.length, steps = 0; took === step.length && steps < 64; steps++) {
            took = socket.write(step);
            accepted += Math.max(took, 0);
          }
          accepted += socket.end(Buffer.alloc(N));
          queued.resolve(estimateShallowMemoryUsageOf(socket));
        },
        close: socket =>
          closed.resolve({ held: estimateShallowMemoryUsageOf(socket), bytesWritten: socket.bytesWritten }),
        error() {},
      },
    });
    const peer = await Bun.connect({
      hostname: "127.0.0.1",
      port: server.port,
      tls: transport === "tls" ? { ca: tls.cert } : undefined,
      socket: {
        open(socket) {
          socket.pause();
          socket.write("request");
        },
        data() {},
        error() {},
      },
    });
    expect(await queued.promise).toBeGreaterThan(1 << 20);
    peer.terminate();
    const { held, bytesWritten } = await closed.promise;
    expect(held).toBeLessThan(64 * 1024);
    expect(bytesWritten).toBe(accepted);
  },
);

describe.concurrent("Bun.connect with a tls object that sets no option", () => {
  const CLIENT_HELLO_RECORD = 22;

  // Resolves with the first bytes a raw peer gets from a client whose open() writes "SECRET".
  async function firstChunkSent(options: { tls?: unknown }, transport: "tcp" | "unix" = "tcp") {
    using dir = transport === "unix" ? tempDir("tls-unset-connect", {}) : undefined;
    const firstChunk = Promise.withResolvers<Buffer>();
    const peer = net.createServer(socket => {
      socket.on("error", () => {});
      socket.once("data", chunk => {
        firstChunk.resolve(chunk);
        socket.destroy();
      });
    });
    await once(dir ? peer.listen(join(String(dir), "s.sock")) : peer.listen(0, "127.0.0.1"), "listening");
    const address = peer.address()!;
    const client = await Bun.connect({
      ...(typeof address === "string" ? { unix: address } : { hostname: "127.0.0.1", port: address.port }),
      ...options,
      socket: {
        open(socket: Socket) {
          socket.write("SECRET");
        },
        handshake() {},
        data() {},
        error() {},
      },
    } as any);
    try {
      return await firstChunk.promise;
    } finally {
      client.end();
      peer.close();
    }
  }
  const sentClientHello = (chunk: Buffer) => ({ firstByte: chunk[0], cleartext: chunk.includes("SECRET") });

  it.each([
    ["{}", () => ({})],
    ["{ rejectUnauthorized: undefined }", () => ({ rejectUnauthorized: undefined })],
    ["{ requestCert: false }", () => ({ requestCert: false })],
    ["{ ca: undefined, cert: undefined, key: undefined }", () => ({ ca: undefined, cert: undefined, key: undefined })],
    ["{ unknownKey: 1 }", () => ({ unknownKey: 1 })],
    ["Object.create(null)", () => Object.create(null)],
  ] as [string, () => object][])("tls: %s sends a ClientHello and no cleartext", async (_, makeTls) => {
    expect(sentClientHello(await firstChunkSent({ tls: makeTls() }))).toEqual({
      firstByte: CLIENT_HELLO_RECORD,
      cleartext: false,
    });
  });

  it.skipIf(isWindows)("tls: {} sends a ClientHello and no cleartext over a unix socket", async () => {
    expect(sentClientHello(await firstChunkSent({ tls: {} }, "unix"))).toEqual({
      firstByte: CLIENT_HELLO_RECORD,
      cleartext: false,
    });
  });

  it.each([
    ["absent", {}],
    ["undefined", { tls: undefined }],
    ["null", { tls: null }],
    ["false", { tls: false }],
  ] as [string, { tls?: unknown }][])("tls %s still connects without TLS", async (_, options) => {
    expect((await firstChunkSent(options)).toString()).toBe("SECRET");
  });

  it("rejects an untrusted certificate, like tls: true", async () => {
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: { data() {}, error() {} },
    });
    async function handshakeWith(tlsOption: unknown) {
      const events: unknown[] = [];
      const closed = Promise.withResolvers<void>();
      await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: tlsOption,
        socket: {
          // Without TLS the server can't parse this and closes, so the test fails right away instead of timing out.
          open(socket: Socket) {
            socket.write("SECRET");
          },
          handshake(socket: Socket, success: boolean, error: (Error & { code?: string }) | null) {
            events.push({ success, code: error?.code, authorized: socket.authorized });
          },
          data() {},
          error() {},
          close() {
            closed.resolve();
          },
        },
      } as any);
      await closed.promise;
      return events;
    }
    const rejected = [{ success: false, code: "DEPTH_ZERO_SELF_SIGNED_CERT", authorized: false }];
    expect({ object: await handshakeWith({}), shorthand: await handshakeWith(true) }).toEqual({
      object: rejected,
      shorthand: rejected,
    });
  });

  it("completes a verified handshake when the certificate is trusted", async () => {
    using dir = tempDir("tls-unset-trusted", { "ca.pem": tls.cert });
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: { data() {}, error() {} },
    });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
          await Bun.connect({
            hostname: "127.0.0.1",
            port: ${listener.port},
            tls: {},
            socket: {
              open(socket) {
                socket.write("SECRET");
              },
              handshake(socket, success, error) {
                console.log(JSON.stringify({ success, code: error?.code ?? null, authorized: socket.authorized }));
                socket.end();
              },
              data() {},
              error() {},
            },
          });
        `,
      ],
      env: { ...bunEnv, NODE_EXTRA_CA_CERTS: join(String(dir), "ca.pem") },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ success: true, code: null, authorized: true }),
      stderr: "",
      exitCode: 0,
    });
  });

  it("upgradeTLS({ tls: {} }) upgrades a client socket and still throws on a server socket", async () => {
    const accepted = Promise.withResolvers<Socket>();
    const firstChunk = Promise.withResolvers<Buffer>();
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: socket => accepted.resolve(socket),
        data: (_socket, chunk) => firstChunk.resolve(chunk),
        error() {},
      },
    });
    const client = await Bun.connect({
      hostname: "127.0.0.1",
      port: listener.port,
      socket: { data() {}, error() {} },
    });
    const handlers = { data() {}, error() {} };
    const [, upgraded] = client.upgradeTLS({ tls: {}, socket: handlers });
    try {
      expect((await firstChunk.promise)[0]).toBe(CLIENT_HELLO_RECORD);
      const server = await accepted.promise;
      expect(() => server.upgradeTLS({ tls: {}, socket: handlers })).toThrow('Expected "tls" option');
    } finally {
      upgraded.terminate();
    }
  });

  it("Bun.listen({ tls: {} }) still listens without TLS", async () => {
    const received = Promise.withResolvers<string>();
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: {},
      socket: {
        data(_socket, chunk) {
          received.resolve(chunk.toString());
        },
        error() {},
      },
    });
    using client = await Bun.connect({
      hostname: "127.0.0.1",
      port: listener.port,
      socket: {
        open(socket) {
          socket.write("plain");
        },
        data() {},
        error() {},
      },
    });
    expect(await received.promise).toBe("plain");
  });
});

it.concurrent("end(data) from a drain handler sends the tail it queues", async () => {
  const payload = randomFillSync(Buffer.allocUnsafe(8 << 20));
  const received: Buffer[] = [];
  const serverClosed = Promise.withResolvers<void>();
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (_socket, chunk) => void received.push(chunk),
      close: () => serverClosed.resolve(),
    },
  });
  let took = 0;
  let endReturned = -2;
  const endWithTheRest = (socket: Socket<unknown>) => void (endReturned = socket.end(payload.subarray(took)));
  await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    socket: {
      open(socket) {
        took = socket.write(payload);
        // Windows takes a first send of any size whole, so no drain follows.
        if (took === payload.length) endWithTheRest(socket);
      },
      drain: endWithTheRest,
      data() {},
    },
  });
  await serverClosed.promise;
  expect(endReturned).toBe(payload.length - took);
  expect(Buffer.concat(received).equals(payload)).toBe(true);
});

describe.concurrent.each(["listen", "connect"] as const)(
  "terminate() on a Bun.%s TLS socket whose peer stopped reading",
  side => {
    const payload = Buffer.alloc(256 * 1024);

    const routes = [
      ["write() and end()", ["close"]],
      ["write() and close()", ["close"]],
      ["shutdown(true) and write()", ["end", "close"]],
    ] as const;
    // On Windows shutdown(true) brings no `end`, so the socket never starts a close of its own.
    const measured = routes.filter(([route]) => !isWindows || route !== "shutdown(true) and write()");

    it.each(measured)("closes the socket after %s", async (route, expected) => {
      const events: string[] = [];
      const opened = Promise.withResolvers<Socket<unknown>>();
      const peerOpened = Promise.withResolvers<Socket<unknown>>();
      const ended = Promise.withResolvers<void>();
      const underTest: SocketHandler = {
        open: socket => opened.resolve(socket),
        data() {},
        end() {
          events.push("end");
          ended.resolve();
        },
        close: (_socket, error) => void events.push(error ? `close ${(error as any).code}` : "close"),
        error: (_socket, error) => void events.push(`error ${(error as any).code}`),
      };
      const peerHandlers: SocketHandler = {
        open(socket) {
          socket.pause();
          peerOpened.resolve(socket);
        },
        data() {},
        error() {},
      };
      using listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: { key: tls.key, cert: tls.cert },
        socket: side === "listen" ? underTest : peerHandlers,
      });
      await Bun.connect({
        hostname: "127.0.0.1",
        port: listener.port,
        tls: { ca: tls.cert },
        socket: side === "connect" ? underTest : peerHandlers,
      });
      const [socket, peer] = await Promise.all([opened.promise, peerOpened.promise]);
      try {
        // Small buffers on both ends, so part of the TLS records stays in user space until the peer reads.
        setSocketOptions(socket, 1, 4096);
        setSocketOptions(peer, 2, 4096);
        if (route === "shutdown(true) and write()") {
          socket.shutdown(true);
          socket.write(payload);
          const noEnd = pendingEventsDone().then(() => Promise.reject(new Error("shutdown(true) brought no end")));
          await Promise.race([ended.promise, noEnd]);
          // The socket starts its own close once the `end` dispatch is over.
          await new Promise(resolve => setImmediate(resolve));
        } else {
          socket.write(payload);
          if (route === "write() and end()") socket.end();
          else socket.close();
        }
        socket.terminate();
        expect(events).toEqual([...expected]);
      } finally {
        peer.terminate();
      }
    });
  },
);

// Linux answers a write to a unix socket whose peer shut its read side down with EPIPE, and that peer can go on writing.
describe.skipIf(!isLinux)("a peer that refuses the rest of a write and stays open", () => {
  it.concurrent.each([
    ["net.Socket", "drains", ["data go away", "write EPIPE", "error EPIPE", "close"]],
    ["Bun.connect", "drains", ["data go away", "close EPIPE"]],
    ["Bun.connect", "reads nothing", ["data go away", "close EPIPE"]],
    ["Bun.connect", "reads and says nothing", ["close EPIPE"]],
  ])("%s, the peer %s", async (api, peer, events) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import { dlopen } from "bun:ffi";
        import { createSocketPair } from "bun:internal-for-testing";
        import { readSync, writeSync } from "node:fs";
        import net from "node:net";
        const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, { shutdown: { args: ["i32", "i32"], returns: "i32" } });
        const [fd, peer] = createSocketPair();
        const data = Buffer.alloc(4 << 20);
        let socket;
        if (${JSON.stringify(api)} === "net.Socket") {
          socket = new net.Socket({ fd, readable: true, writable: true });
          socket.on("data", chunk => console.log("data " + chunk));
          socket.on("error", err => console.log("error " + err.code));
          socket.on("close", () => console.log("close"));
          socket.write(data, err => console.log("write " + err?.code));
        } else {
          socket = await Bun.connect({
            fd,
            socket: { data: (_, chunk) => console.log("data " + chunk), close: (_, err) => console.log("close " + err?.code) },
          });
          socket.end(data);
        }
        // All in one turn, so the send fails with the answer unread.
        setImmediate(() => {
          if (${JSON.stringify(peer)} !== "reads and says nothing") writeSync(peer, "go away");
          libc.symbols.shutdown(peer, 0);
          if (${JSON.stringify(peer)} === "drains") while (readSync(peer, data));
          else socket.flush();
        });
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim().split("\n")).toEqual(events);
    expect(exitCode).toBe(0);
  });
});

// Sandboxes allow only the names under \Device\Afd that they know, which are those that Winsock opens.
it.skipIf(!isWindows)("sockets work if only Winsock may open the socket driver", async () => {
  using dir = tempDir("socket-driver-refused", {
    "hook.c": String.raw`
      typedef struct { unsigned short length, capacity; unsigned short *text; } Name;
      typedef struct { unsigned size; void *root; Name *name; } Attributes;
      static int (*original)(void *, unsigned, Attributes *, void *, void *, unsigned, unsigned, unsigned, unsigned, void *, unsigned);
      static int hook(void *a, unsigned b, Attributes *c, void *d, void *e, unsigned f, unsigned g, unsigned h, unsigned i, void *j, unsigned k) {
        const char *refused = "\\Device\\Afd";
        int at = 0;
        while (refused[at] && at < c->name->length / 2 && c->name->text[at] == refused[at]) at++;
        return refused[at] ? original(a, b, c, d, e, f, g, h, i, j, k) : 0xC0000022; /* STATUS_ACCESS_DENIED */
      }
      void install(void **slot) {
        original = *slot;
        *slot = hook;
      }
    `,
    "main.js": `
      const { cc, dlopen, read, CString } = require("bun:ffi");
      const { GetModuleHandleW, VirtualProtect } = dlopen("kernel32.dll", {
        GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
        VirtualProtect: { args: ["ptr", "usize", "u32", "ptr"], returns: "i32" },
      }).symbols;
      const { install } = cc({ source: "hook.c", symbols: { install: { args: ["ptr"] } } }).symbols;
      const image = GetModuleHandleW(null);
      let isHooked = false;
      for (let library = image + read.u32(image + read.u32(image, 0x3c) + 144); read.u32(library, 16); library += 20) {
        for (let i = 0, name; (name = read.u64(image + read.u32(library), i)); i += 8) {
          if (name >> 63n || String(new CString(image + Number(name) + 2)) !== "NtCreateFile") continue;
          const slot = image + read.u32(library, 16) + i;
          VirtualProtect(slot, 8, 4 /* PAGE_READWRITE */, new Uint32Array(1));
          install(slot);
          isHooked = true;
        }
      }
      async function http(options) {
        using server = Bun.serve({ ...options, fetch: () => new Response("served") });
        return await (await fetch(server.url.href.replace("unix:", "http://localhost"), options)).text();
      }
      async function udp(hostname) {
        const { promise, resolve } = Promise.withResolvers();
        const socket = await Bun.udpSocket({ hostname, socket: { data: (_, data) => resolve(String(data)) } });
        socket.send("received", socket.port, hostname);
        return await promise.finally(() => socket.close());
      }
      const ways = [
        http({ port: 0, hostname: "127.0.0.1" }),
        http({ port: 0, hostname: "::1" }),
        http({ unix: "server.sock" }),
        udp("127.0.0.1"),
        udp("::1"),
      ];
      Promise.all(ways.map(way => way.catch(error => error.code))).then(results => console.log(isHooked, ...results));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("true served served served received received\n");
  expect(exitCode).toBe(0);
});
