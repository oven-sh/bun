import { connect, listen, Socket, SocketHandler, TCPSocketListener } from "bun";
import { getEventLoopStats } from "bun:internal-for-testing";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isAndroid, isASAN, isDebug, isFreeBSD, isLinux, tempDir, tls } from "harness";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

type Resolve = (value?: unknown) => void;
type Reject = (reason?: any) => void;
const decoder = new TextDecoder();

it("remoteAddress works", async () => {
  var resolve: Resolve, reject: Reject;
  var remaining = 2;
  var prom = new Promise<void>((resolve1, reject1) => {
    resolve = () => {
      if (--remaining === 0) resolve1();
    };
    reject = reject1;
  });
  using server = Bun.listen({
    socket: {
      open(ws) {
        try {
          expect(ws.remoteAddress).toBe("127.0.0.1");
          resolve();
        } catch (e) {
          reject(e);

          return;
        }
      },
      close() {},
      data() {},
    },
    port: 0,
    hostname: "127.0.0.1",
  });

  await Bun.connect({
    socket: {
      open(ws) {
        try {
          // windows returns the ipv6 address
          expect(ws.remoteAddress).toMatch(/127.0.0.1/);
          resolve();
        } catch (e) {
          reject(e);
          return;
        } finally {
          ws.end();
        }
      },
      data() {},
      close() {},
    },
    hostname: server.hostname,
    port: server.port,
  });
  await prom;
});

it("should not allow invalid tls option", () => {
  [1, "string", Symbol("symbol")].forEach(value => {
    expect(() => {
      // @ts-ignore
      using server = Bun.listen({
        socket: {
          open(ws) {},
          close() {},
          data() {},
        },
        port: 0,
        hostname: "localhost",
        tls: value as any,
      });
    }).toThrow("TLSOptions must be an object");
  });
});

it("should allow using false, null or undefined tls option", () => {
  [false, null, undefined].forEach(value => {
    expect(() => {
      // @ts-ignore
      using server = Bun.listen({
        socket: {
          open(ws) {},
          close() {},
          data() {},
        },
        port: 0,
        hostname: "localhost",
        tls: value as any,
      });
    }).not.toThrow("TLSOptions must be an object");
  });
});

it("echo server 1 on 1", async () => {
  // wrap it in a separate closure so the GC knows to clean it up
  // the sockets & listener don't escape the closure
  await (async function () {
    let resolve: Resolve, reject: Reject, serverResolve: Resolve, serverReject: Reject;
    const prom = new Promise((resolve1, reject1) => {
      resolve = resolve1;
      reject = reject1;
    });
    const serverProm = new Promise((resolve1, reject1) => {
      serverResolve = resolve1;
      serverReject = reject1;
    });

    let serverData: any, clientData: any;
    const handlers = {
      open(socket) {
        socket.data.counter = 1;
        if (!socket.data?.isServer) {
          clientData = socket.data;
          clientData.sendQueue = ["client: Hello World! " + 0];
          if (!socket.write("client: Hello World! " + 0)) {
            socket.data = { pending: "server: Hello World! " + 0 };
          }
        } else {
          serverData = socket.data;
          serverData.sendQueue = ["server: Hello World! " + 0];
        }

        if (clientData) clientData.other = serverData;
        if (serverData) serverData.other = clientData;
        if (clientData) clientData.other = serverData;
        if (serverData) serverData.other = clientData;
      },
      data(socket, buffer) {
        const msg = `${socket.data.isServer ? "server:" : "client:"} Hello World! ${socket.data.counter++}`;
        socket.data.sendQueue.push(msg);

        expect(decoder.decode(buffer)).toBe(socket.data.other.sendQueue.pop());

        if (socket.data.counter > 10) {
          if (!socket.data.finished) {
            socket.data.finished = true;
            if (socket.data.isServer) {
              setTimeout(() => {
                serverResolve();
                socket.end();
              }, 1);
            } else {
              setTimeout(() => {
                resolve();
                socket.end();
              }, 1);
            }
          }
        }

        if (!socket.write(msg)) {
          socket.data.pending = msg;
          return;
        }
      },
      error(socket, error) {
        reject(error);
      },
      drain(socket) {
        reject(new Error("Unexpected backpressure"));
      },
    } as SocketHandler<any>;

    using server: TCPSocketListener<any> | undefined = listen({
      socket: handlers,
      hostname: "127.0.0.1",
      port: 0,

      data: {
        isServer: true,
        counter: 0,
      },
    });
    const clientProm = connect({
      socket: handlers,
      hostname: "127.0.0.1",
      port: server.port,
      data: {
        counter: 0,
      },
    });
    await Promise.all([prom, clientProm, serverProm]);
  })();
});

describe("tcp socket binaryType", () => {
  const binaryType = ["arraybuffer", "uint8array", "buffer"] as const;
  for (const type of binaryType) {
    it(type, async () => {
      // wrap it in a separate closure so the GC knows to clean it up
      // the sockets & listener don't escape the closure
      await (async function () {
        let resolve: Resolve, reject: Reject, serverResolve: Resolve, serverReject: Reject;
        const prom = new Promise((resolve1, reject1) => {
          resolve = resolve1;
          reject = reject1;
        });
        const serverProm = new Promise((resolve1, reject1) => {
          serverResolve = resolve1;
          serverReject = reject1;
        });

        let serverData: any, clientData: any;
        const handlers = {
          open(socket) {
            socket.data.counter = 1;
            if (!socket.data?.isServer) {
              clientData = socket.data;
              clientData.sendQueue = ["client: Hello World! " + 0];
              if (!socket.write("client: Hello World! " + 0)) {
                socket.data = { pending: "server: Hello World! " + 0 };
              }
            } else {
              serverData = socket.data;
              serverData.sendQueue = ["server: Hello World! " + 0];
            }

            if (clientData) clientData.other = serverData;
            if (serverData) serverData.other = clientData;
            if (clientData) clientData.other = serverData;
            if (serverData) serverData.other = clientData;
          },
          data(socket, buffer) {
            expect(
              buffer instanceof
                (type === "arraybuffer"
                  ? ArrayBuffer
                  : type === "uint8array"
                    ? Uint8Array
                    : type === "buffer"
                      ? Buffer
                      : Error),
            ).toBe(true);
            const msg = `${socket.data.isServer ? "server:" : "client:"} Hello World! ${socket.data.counter++}`;
            socket.data.sendQueue.push(msg);

            expect(decoder.decode(buffer)).toBe(socket.data.other.sendQueue.pop());

            if (socket.data.counter > 10) {
              if (!socket.data.finished) {
                socket.data.finished = true;
                if (socket.data.isServer) {
                  setTimeout(() => {
                    serverResolve();
                    socket.end();
                  }, 1);
                } else {
                  setTimeout(() => {
                    resolve();
                    socket.end();
                  }, 1);
                }
              }
            }

            if (!socket.write(msg)) {
              socket.data.pending = msg;
              return;
            }
          },
          error(socket, error) {
            reject(error);
          },
          drain(socket) {
            reject(new Error("Unexpected backpressure"));
          },

          binaryType: type,
        } as SocketHandler<any>;

        using server: TCPSocketListener<any> | undefined = listen({
          socket: handlers,
          hostname: "127.0.0.1",
          port: 0,
          data: {
            isServer: true,
            counter: 0,
          },
        });

        const clientProm = connect({
          socket: handlers,
          hostname: "127.0.0.1",
          port: server.port,
          data: {
            counter: 0,
          },
        });

        await Promise.all([prom, clientProm, serverProm]);
      })();
    });
  }
});

it("should not leak memory", async () => {
  // The fixture counts live Listener and TCPSocket objects after the sockets
  // close. The count is heap-wide, and under `bun test --parallel` this
  // process also holds the previous file's global (its own TCPSocket
  // prototype, and any sockets it left behind), so the fixture runs alone.
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "tcp-server-leak-fixture.ts")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
});

// stop(true) from alpnCallback or serverName closes the socket whose SSL call
// is on the stack, so that close waits until the callback returns. stop(true)
// once spun on that socket and never returned. The fixture runs in a child
// process, because such a spin also blocks the event loop that times a test
// out. The cases are not concurrent: the runner kills a child that a timed-out
// test leaves behind only when that test runs alone.
describe("TLS listener: stop(true) from inside a selection callback", () => {
  it.each(["alpnCallback", "serverName"])("%s: stop(true) returns and the connection closes", async hook => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "tls-stop-from-selection-fixture.ts"), hook],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      events: ["returned", "handshake:false", "close"],
      clientConnected: false,
      serverClosedFirst: true,
    });
    expect(exitCode).toBe(0);
  });
});

/** Past 50 ms a batch gets four times what the rest of the loop took. A slow build, or a process that loses the CPU, needs a longer iteration. */
async function afterSlowIteration<T>(attempt: (slowIteration: number) => Promise<T>, expected: T) {
  let result: T | undefined;
  // All longer than the 50 ms in which a batch takes whatever comes.
  for (const slowIteration of [60, 200, 600]) {
    if (Bun.deepEquals((result = await attempt(slowIteration)), expected)) break;
  }
  expect(result).toEqual(expected);
}

describe.each(["tcp", "unix"])("a long %s accept queue", transport => {
  const count = 100;
  const smallest = 32;

  type Address = { unix: string };
  type Connect = (count: number) => void;
  /** `startedAt` is a time before the iteration of the listen. */
  type Open = { batch: number; nth: number; connect: Connect; startedAt: number };
  /** How many connections the listener accepts each time before the event loop goes on. */
  async function batchSizes(
    queue: (connect: Connect, address: Address, fail: (error: Error) => void) => unknown,
    onOpen: (open: Open) => void,
    listenOptions?: object,
  ) {
    using dir = tempDir("accept-queue", {});
    const sizes: number[] = [];
    const clients: Promise<Socket>[] = [];
    const allAccepted = Promise.withResolvers<void>();
    let accepted = 0;
    let nth = 0;
    const unix = join(String(dir), "s");
    const startedAt = await nextIteration();
    using server = Bun.listen({
      ...((transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: 0 }) as Address),
      ...listenOptions,
      socket: {
        open() {
          accepted++;
          if (++nth === 1) {
            setImmediate(() => {
              sizes.push(nth);
              nth = 0;
              if (accepted >= clients.length) allAccepted.resolve();
            });
          }
          onOpen({ batch: sizes.length + 1, nth, connect, startedAt });
        },
        // With this a TLS socket's `open` doesn't wait for the handshake.
        handshake() {},
        data() {},
      },
    });
    const address = (
      transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: (server as any).port }
    ) as Address;
    // Each call runs connect(2) before it returns, so the connection is queued without a turn of the event loop.
    function connect(count: number) {
      for (let i = 0; i < count; i++) {
        const client = Bun.connect({
          ...address,
          socket: { data() {}, close: (_, error) => allAccepted.reject(error ?? new Error("closed in the queue")) },
        });
        client.catch(allAccepted.reject);
        clients.push(client);
      }
    }
    try {
      await queue(connect, address, allAccepted.reject);
      await allAccepted.promise;
      return sizes;
    } finally {
      for (const client of await Promise.allSettled(clients)) {
        if (client.status === "fulfilled") client.value.terminate();
      }
    }
  }

  /** Ends after a poll: an immediate that an immediate schedules has one ahead of it. Returns a time before that poll. */
  async function nextIteration() {
    await new Promise(resolve => setImmediate(resolve));
    const start = performance.now();
    await new Promise(resolve => setImmediate(resolve));
    return start;
  }

  /** Takes more than 50 ms, and more than the four times the time from `start` that a batch gets for it. */
  function outlastBudget(start: number, atLeast = 60) {
    const now = performance.now();
    const end = now + Math.max(atLeast, 5 * (now - start));
    while (performance.now() < end);
  }

  it("is taken in batches when its handlers are slow", async () => {
    const sizes = await batchSizes(
      connect => connect(count),
      ({ batch, nth, startedAt }) => batch === 1 && nth === 1 && outlastBudget(startedAt),
    );
    expect(sizes[0]).toBe(smallest);
  });

  it("is not held to the smallest batch when they are not", async () => {
    // A process that loses the CPU in the middle of a batch gets the smallest one.
    let most = 0;
    for (let attempt = 0; attempt < 20 && most <= smallest; attempt++) {
      const sizes = await batchSizes(
        connect => connect(count),
        () => {},
      );
      most = Math.max(most, sizes[0]);
    }
    expect(most).toBeGreaterThan(smallest);
  });

  it("is not held to four times a quick iteration", async () => {
    let most = 0;
    for (let attempt = 0; attempt < 20 && most <= smallest; attempt++) {
      const sizes = await batchSizes(
        connect => connect(1),
        ({ batch, nth, connect, startedAt }) => {
          if (batch !== 1 || nth !== 1) return;
          outlastBudget(startedAt, 0);
          connect(smallest);
        },
      );
      most = Math.max(most, sizes[0]);
    }
    expect(most).toBeGreaterThan(smallest);
  });

  /** The first batch follows a slow iteration, and its first handler takes as long again. */
  const slowBatch = (slowIteration: number, onOpen: (open: Open) => void, listenOptions?: object) =>
    batchSizes(
      connect => {
        connect(count);
        Bun.sleepSync(slowIteration);
      },
      open => {
        if (open.batch !== 1) return;
        if (open.nth === 1) Bun.sleepSync(Math.ceil(performance.now() - open.startedAt));
        onOpen(open);
      },
      listenOptions,
    );
  // Only a kernel that tells the length of the queue lets a round be what it found. Elsewhere it is a whole backlog.
  const knowsLength = isFreeBSD || ((isLinux || isAndroid) && transport === "tcp");

  // The round after the smallest batch has 68 connections. The next has to be shorter than 68 less an eighth.
  it.each([
    [0, count],
    [59, count + 59],
    [60, knowsLength ? count : count + 60],
  ])("after a slow iteration, with %d more arriving, is taken up to the %dth", async (arrivals, expected) => {
    await afterSlowIteration(
      // Late enough for all to fit a backlog of 128.
      async slow => (await slowBatch(slow, ({ nth, connect }) => nth === 60 && connect(arrivals)))[0],
      expected,
    );
  });

  it("is left for later when its peers fill it again", async () => {
    await afterSlowIteration(
      async slow => (await slowBatch(slow, ({ nth, connect }) => nth > smallest && nth % 20 && connect(1)))[0],
      knowsLength ? count : smallest + 512,
    );
  });

  it("gets no time for a slow iteration when it is for TLS handshakes", async () => {
    expect((await slowBatch(60, () => {}, { tls }))[0]).toBe(smallest);
  });

  it("gets no time for an iteration that was over before it formed", async () => {
    let start = 0;
    const sizes = await batchSizes(
      async connect => {
        // Four times this is more than the handler takes.
        Bun.sleepSync(isDebug || isASAN ? 300 : 60);
        start = await nextIteration();
        connect(count);
      },
      ({ batch, nth }) => batch === 1 && nth === 1 && outlastBudget(start),
    );
    expect(sizes[0]).toBe(smallest);
  });

  it("gets no time for the batch before it, or for what that one had time for", async () => {
    const opened = Promise.withResolvers<void>();
    let lastOpen = 0;
    let wasAhead = false;
    using busy = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: () => opened.resolve(),
        data() {
          wasAhead = !lastOpen;
          // Four times this is more than the handler of the second batch takes.
          Bun.sleepSync(60);
        },
      },
    });
    using client = await Bun.connect({
      hostname: "127.0.0.1",
      port: busy.port,
      socket: { data() {}, close: (_, error) => opened.reject(error ?? new Error("closed in the queue")) },
    });
    await opened.promise;
    const sizes = await batchSizes(
      connect => {
        client.write("ahead of the first batch");
        connect(count);
      },
      ({ batch, nth, startedAt }) => {
        if (batch <= 2 && nth === 1) outlastBudget(lastOpen || startedAt);
        lastOpen = performance.now();
      },
    );
    expect(sizes.slice(0, 2)).toEqual([smallest, smallest]);
    // epoll reports in the order of arrival.
    if (isLinux) expect(wasAhead).toBe(true);
  });

  it("gets no time for what the loop slept", async () => {
    let least = Infinity;
    // A process that loses the CPU on its way into the poll or out of it gets time for that.
    for (let attempt = 0; attempt < 3 && least > smallest; attempt++) {
      await using stack = new AsyncDisposableStack();
      const sizes = await batchSizes(
        (_, address, fail) => {
          // A loop that sleeps can't say so, and the length of its sleep is what must not count.
          const script = `Bun.sleepSync(300); Bun.connect({ ...${JSON.stringify(address)}, socket: { data() {} } })`;
          const proc = Bun.spawn({
            cmd: [bunExe(), "-e", script],
            env: bunEnv,
            stdio: ["ignore", "ignore", "inherit"],
          });
          stack.use(proc).exited.then(code => fail(new Error(`the client exited with ${code}`)));
          return nextIteration();
        },
        ({ batch, nth, connect }) => {
          if (batch !== 1 || nth !== 1) return;
          connect(count);
          // Less than four times the sleep.
          Bun.sleepSync(200);
        },
      );
      least = Math.min(least, sizes[0]);
    }
    expect(least).toBe(smallest);
  });
});

// Elsewhere the accept isn't deferred until the request is there, so request handlers don't run inside a batch.
describe.skipIf(!isLinux && !isAndroid)("an accept queue of HTTP requests with slow handlers", () => {
  type Serve = (onRequest: () => void, connection: string) => Promise<{ port: number } & AsyncDisposable>;
  const servers: Record<string, Serve> = {
    async "Bun.serve"(onRequest, connection) {
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch() {
          onRequest();
          return new Response("ok", { headers: { connection } });
        },
      });
      return { port: server.port!, [Symbol.asyncDispose]: () => server.stop(true) };
    },
    async "node:http"(onRequest, connection) {
      const server = createServer((req, res) => {
        onRequest();
        res.setHeader("connection", connection).end("ok");
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      return {
        port: (server.address() as AddressInfo).port,
        async [Symbol.asyncDispose]() {
          server.closeAllConnections();
          await server[Symbol.asyncDispose]();
        },
      };
    },
  };

  const queued = 40;
  const arrivals = 3;
  it.each([
    ["Bun.serve", "keep-alive", queued + arrivals],
    ["node:http", "keep-alive", queued + arrivals],
    // These wait for the client's FIN, so the batch ends with what is queued behind the first 32.
    ["Bun.serve", "close", queued],
  ])("%s, connection: %s, answers %d after a slow iteration", async (name, connection, expected) => {
    await afterSlowIteration(
      async slowIteration => {
        let requests = 0;
        let sockets: Socket[] = [];
        let socketsBefore = 0;
        const request = (socket: Socket) => socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        const firstBatch = Promise.withResolvers<{ requests: number; accepted: number } | void>();
        await using server = await servers[name](() => {
          if (++requests === queued) sockets.slice(queued).forEach(request);
          if (requests > 1) return;
          setImmediate(() =>
            firstBatch.resolve({ requests, accepted: getEventLoopStats().sweepTimerCount - socketsBefore }),
          );
          Bun.sleepSync(slowIteration);
        }, connection);
        const clients = Array.from({ length: queued + arrivals }, () =>
          Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            socket: { data() {}, close: (_, error) => firstBatch.reject(error ?? new Error("closed in the queue")) },
          }),
        );
        try {
          sockets = await Promise.all(clients);
          socketsBefore = getEventLoopStats().sweepTimerCount;
          sockets.slice(0, queued).forEach(request);
          Bun.sleepSync(slowIteration);
          return await firstBatch.promise;
        } finally {
          firstBatch.resolve();
          for (const client of await Promise.allSettled(clients)) {
            if (client.status === "fulfilled") client.value.terminate();
          }
        }
      },
      { requests: expected, accepted: expected },
    );
  });
});
