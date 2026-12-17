import { connect, listen, Socket, SocketHandler, TCPSocketListener } from "bun";
import { getEventLoopStats } from "bun:internal-for-testing";
import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  isAndroid,
  isASAN,
  isDebug,
  isFreeBSD,
  isGlibc,
  isLinux,
  isMusl,
  isWindows,
  tempDir,
  tls,
} from "harness";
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

// The accept queue tests block the event loop and count its iterations, so they are not concurrent.
// Their sleeps wait for nothing: they are the slow work that the length of a batch depends on.
const count = 100;
const smallest = 32;
const isSlowBuild = isDebug || isASAN;
// Four times this is more than `outlast` takes for a quick iteration.
const stall = isSlowBuild ? 150 : 60;

/** An immediate that an immediate schedules has a poll ahead of it. */
async function quickIterations(iterations: number) {
  for (let i = 0; i < iterations; i++) await new Promise(resolve => setImmediate(resolve));
}

async function slowIteration(ms: number) {
  Bun.sleepSync(ms);
  await quickIterations(1);
}

/** Takes more than the 50 ms in which a batch takes whatever comes, and more than `ms`. */
function outlast(ms = 0) {
  const end = performance.now() + Math.max(60, ms);
  while (performance.now() < end);
}

/** A batch that has to go far gets four times a slow iteration. A process that loses the CPU needs a slower one. */
async function expectWithEnoughTime<T>(attempt: (slow: number) => Promise<T>, expected: T) {
  let result: T | undefined;
  for (const slow of isSlowBuild ? [150, 450] : [60, 200, 450]) {
    if (Bun.deepEquals((result = await attempt(slow)), expected)) break;
  }
  expect(result).toEqual(expected);
}

/** To lose the CPU makes a slow iteration of a quick one. */
async function expectSmallest(attempt: () => Promise<number>) {
  let least = Infinity;
  for (let i = 0; i < 3 && least > smallest; i++) least = Math.min(least, await attempt());
  expect(least).toBe(smallest);
}

type Address = { unix: string };
type Connect = (count: number) => void;
type Queue = (connect: Connect, address: Address, fail: (error: Error) => void) => unknown;
type Open = { batch: number; nth: number; connect: Connect };

/** How many connections a listener accepts each time before the event loop goes on. */
async function batchSizes(transport: string, queue: Queue, onOpen: (open: Open) => unknown, listenOptions?: object) {
  using dir = tempDir("accept-queue", {});
  const sizes: number[] = [];
  const clients: Promise<Socket>[] = [];
  const allAccepted = Promise.withResolvers<void>();
  let accepted = 0;
  let nth = 0;
  const unix = join(String(dir), "s");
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
        onOpen({ batch: sizes.length + 1, nth, connect });
      },
      // With this a TLS socket's `open` doesn't wait for the handshake.
      handshake() {},
      data() {},
    },
  });
  const address = (transport === "unix" ? { unix } : { hostname: "127.0.0.1", port: (server as any).port }) as Address;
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
    // The loop forgets half of a slow iteration with each one after it.
    await quickIterations(24);
    await queue(connect, address, allAccepted.reject);
    await allAccepted.promise;
    return sizes;
  } finally {
    for (const client of await Promise.allSettled(clients)) {
      if (client.status === "fulfilled") client.value.terminate();
    }
  }
}

async function firstBatch(transport: string, queue: Queue, onOpen: (open: Open) => unknown, listenOptions?: object) {
  return (await batchSizes(transport, queue, open => open.batch === 1 && onOpen(open), listenOptions))[0];
}

/** `count` connections wait for `ms`, after an iteration of `before` and then `quick` quick ones. */
const queueFor =
  (ms: number, before = ms, quick = 0): Queue =>
  async connect => {
    await slowIteration(before);
    await quickIterations(quick);
    connect(count);
    Bun.sleepSync(ms);
  };

describe.each(["tcp", "unix"])("a long %s accept queue", transport => {
  it("is taken in batches when its handlers are slow", async () => {
    await expectSmallest(() =>
      firstBatch(
        transport,
        connect => connect(count),
        ({ nth }) => nth === 1 && outlast(),
      ),
    );
  });

  it("is not held to the smallest batch when they are not", async () => {
    // A process that loses the CPU in the middle of a batch gets the smallest one.
    let most = 0;
    for (let attempt = 0; attempt < 20 && most <= smallest; attempt++) {
      const size = await firstBatch(
        transport,
        connect => connect(count),
        () => {},
      );
      most = Math.max(most, size);
    }
    expect(most).toBeGreaterThan(smallest);
  });

  // Only a kernel that tells the length of the queue lets a round be what it found. Elsewhere it is a whole backlog.
  const knowsLength = isFreeBSD || ((isLinux || isAndroid) && transport === "tcp");

  // The round after the smallest batch has 68 connections. The next has to be shorter than 68 less an eighth.
  it.each([
    [59, count + 59],
    [60, knowsLength ? count : count + 60],
  ])("after slow iterations, with %d more arriving, is taken up to the %dth", async (arrivals, expected) => {
    await expectWithEnoughTime(
      slow =>
        firstBatch(transport, queueFor(slow), ({ nth, connect }) => {
          if (nth === 1) outlast();
          // Late enough for all to fit a backlog of 128.
          if (nth === 60) connect(arrivals);
        }),
      expected,
    );
  });

  it("is left for later when its peers fill it again", async () => {
    await expectWithEnoughTime(
      slow =>
        firstBatch(transport, queueFor(slow), ({ nth, connect }) => {
          if (nth === 1) outlast();
          if (nth > smallest && nth % 20) connect(1);
        }),
      knowsLength ? count : smallest + 512,
    );
  });
});

describe("the time for an accept queue", () => {
  /** The first handler takes `times` as long as the iteration `before`, or as the wait of the queue. */
  function slowBatch(ms: number, before: number, quick: number, times: { before?: number; waited?: number }) {
    let start = 0;
    let tookBefore = 0;
    return firstBatch(
      "tcp",
      async connect => {
        start = performance.now();
        await quickIterations(1);
        Bun.sleepSync(before);
        const end = performance.now();
        await quickIterations(1 + quick);
        tookBefore = performance.now() - start;
        start = end;
        connect(count);
        Bun.sleepSync(ms);
      },
      ({ nth }) =>
        nth === 1 && outlast((times.before ?? 0) * tookBefore + (times.waited ?? 0) * (performance.now() - start)),
    );
  }

  it("is more than twice the wait", async () => {
    await expectWithEnoughTime(slow => slowBatch(slow, slow, 0, { waited: 2 }), count);
  });

  it("is no more than four times the wait", async () => {
    expect(await slowBatch(20, stall, 0, { waited: 5 })).toBe(smallest);
  });

  it("grows with an iteration twice as slow as the last", async () => {
    await expectWithEnoughTime(slow => slowBatch(slow, slow / 2, 0, { before: 4 }), count);
  });

  it("does not grow faster than that", async () => {
    await expectSmallest(() => slowBatch(stall, 10, 0, { before: 9 }));
  });

  it("is there when every other iteration is slow", async () => {
    await expectWithEnoughTime(slow => slowBatch(slow, slow, 1, {}), count);
  });

  it.each([
    ["one slow iteration", 0, 0],
    ["a slow iteration long after the last", stall, 8],
  ])("is not there for %s", async (_, before, quick) => {
    await expectSmallest(() => slowBatch(stall, before, quick, {}));
  });

  it("is not there for a slow iteration when the loop has slept since the last", async () => {
    await expectSmallest(() =>
      firstBatch(
        "tcp",
        async connect => {
          await slowIteration(2 * stall);
          await Bun.sleep(5);
          connect(count);
          Bun.sleepSync(stall);
        },
        ({ nth }) => nth === 1 && outlast(),
      ),
    );
  });

  it("leaves out the batches before", async () => {
    await expectSmallest(async () => {
      let outside = 0;
      let lastOpen = 0;
      const sizes = await batchSizes(
        "tcp",
        connect => {
          lastOpen = performance.now();
          connect(count);
        },
        ({ nth }) => {
          if (nth === 1) outlast(5 * (outside += performance.now() - lastOpen));
          lastOpen = performance.now();
        },
      );
      return Math.max(...sizes);
    });
  });

  it("is not there for TLS handshakes", async () => {
    expect(await firstBatch("tcp", queueFor(stall), ({ nth }) => nth === 1 && outlast(), { tls })).toBe(smallest);
  });

  it("is not there while TLS handshakes wait for their turn", async () => {
    // Five get their turn in each iteration.
    const handshakes = 30;
    const opened = Promise.withResolvers<void>();
    let opens = 0;
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      socket: { open: () => void (++opens === handshakes && opened.resolve()), handshake() {}, data() {} },
    });
    const clients = Array.from({ length: handshakes }, () =>
      Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: { data() {}, close: (_, error) => opened.reject(error ?? new Error("closed in the queue")) },
      }),
    );
    try {
      const [sockets] = await Promise.all([Promise.all(clients), opened.promise]);
      const size = await firstBatch(
        "tcp",
        (...args) => {
          // The first byte of a ClientHello.
          for (const socket of sockets) socket.write("\x16");
          return queueFor(stall)(...args);
        },
        ({ nth }) => nth === 1 && outlast(),
      );
      expect(size).toBe(smallest);
    } finally {
      for (const client of await Promise.allSettled(clients)) {
        if (client.status === "fulfilled") client.value.terminate();
      }
    }
  });

  /** What is written to the result makes `data` run in the next poll. */
  async function openConnection(stack: DisposableStack, data: () => void) {
    const opened = Promise.withResolvers<void>();
    const server = stack.use(
      Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: () => opened.resolve(), data } }),
    );
    const client = stack.use(
      await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: { data() {}, close: (_, error) => opened.reject(error ?? new Error("closed in the queue")) },
      }),
    );
    await opened.promise;
    return client;
  }

  it("is there behind a poll that could have slept", async () => {
    await expectWithEnoughTime(async slow => {
      using stack = new DisposableStack();
      const data = Promise.withResolvers<void>();
      const client = await openConnection(stack, () => data.resolve());
      return await firstBatch(
        "tcp",
        async connect => {
          client.write("1");
          Bun.sleepSync(slow);
          // A poll can't sleep after an immediate or with a timer due. Timers run between this handler and the next poll.
          await data.promise;
          connect(count);
          Bun.sleepSync(slow);
        },
        ({ nth }) => nth === 1 && outlast(),
      );
    }, count);
  });

  /** The batch of another listener is ahead in the poll, and takes `times` as long as the wait of the queue. */
  async function behindListener(ms: number, before: number, times: number) {
    let start = 0;
    let client: Promise<Socket> | undefined;
    using ahead = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { open: () => Bun.sleepSync(times * (performance.now() - start)), data() {} },
    });
    try {
      return await firstBatch(
        "tcp",
        async connect => {
          Bun.sleepSync(before);
          start = performance.now();
          await quickIterations(1);
          client = Bun.connect({ hostname: "127.0.0.1", port: ahead.port, socket: { data() {} } });
          connect(count);
          Bun.sleepSync(ms);
        },
        ({ nth }) => nth === 1 && outlast(),
      );
    } finally {
      (await client)?.terminate();
    }
  }

  // epoll reports in the order of arrival.
  describe.skipIf(!isLinux)("behind another listener", () => {
    it("is there when that one has used up its own", async () => {
      await expectWithEnoughTime(slow => behindListener(slow, slow / 2, 4), count);
    });

    it("is not there when that one took twice as long", async () => {
      expect(await behindListener(stall / 2, stall / 2, 9)).toBe(smallest);
    });

    it("is not there for one slow iteration", async () => {
      await expectSmallest(() => behindListener(stall, 0, 0));
    });
  });

  it.skipIf(!isLinux)(
    "is there when the loop polls again at once because more was ready than fits a poll",
    async () => {
      const perPoll = 1024;
      let reads = 0;
      let onRead = () => {};
      const sockets: Socket[] = [];
      const socket = { open: (socket: Socket) => void sockets.push(socket), data: () => onRead() };
      using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
      try {
        // Both ends of each connection make two full polls.
        while (sockets.length < 2 * perPoll) {
          await Promise.all(
            Array.from({ length: 256 }, () => Bun.connect({ hostname: "127.0.0.1", port: server.port, socket })),
          );
          while (sockets.length % 512) await quickIterations(1);
        }
        await expectWithEnoughTime(
          slow =>
            firstBatch(
              "tcp",
              async connect => {
                const queued = Promise.withResolvers<void>();
                reads = 0;
                onRead = () => {
                  if (++reads % perPoll) return;
                  if (reads > perPoll) connect(count);
                  Bun.sleepSync(slow);
                  if (reads > perPoll) queued.resolve();
                };
                for (const socket of sockets) socket.write("1");
                await queued.promise;
              },
              ({ nth }) => nth === 1 && outlast(),
            ),
          count,
        );
      } finally {
        for (const socket of sockets) socket.terminate();
      }
    },
  );

  it("leaves out what the loop slept, and what was ahead of that", async () => {
    await expectSmallest(async () => {
      await using stack = new AsyncDisposableStack();
      return await firstBatch(
        "tcp",
        async (_, address, fail) => {
          // A loop that sleeps can't say so, and it has to be asleep when the connection comes.
          const script = `Bun.sleepSync(${2 * stall + 200}); Bun.connect({ ...${JSON.stringify(address)}, socket: { data() {} } })`;
          const proc = Bun.spawn({
            cmd: [bunExe(), "-e", script],
            env: bunEnv,
            stdio: ["ignore", "ignore", "inherit"],
          });
          stack.use(proc).exited.then(code => fail(new Error(`the client exited with ${code}`)));
          await slowIteration(stall);
          Bun.sleepSync(stall);
        },
        ({ nth, connect }) => {
          if (nth !== 1) return;
          connect(count);
          outlast();
        },
      );
    });
  });
});

describe.concurrent("an accept batch in a process of its own", () => {
  type Run = { before: number; slow: number; handler?: number; http?: boolean; prefix?: string[]; env?: object };
  async function firstBatchIn({ before, slow, handler = 60, http = false, prefix = [], env }: Run) {
    const script = `
      let taken = 0;
      function take() {
        if (++taken > 1) return;
        setImmediate(() => (console.log(taken), process.exit(0)));
        Bun.sleepSync(${handler});
      }
      const address = { hostname: "127.0.0.1", port: 0 };
      address.port = (${http}
        ? Bun.serve({ ...address, fetch: () => (take(), new Response("ok", { headers: { connection: "close" } })) })
        : Bun.listen({ ...address, socket: { open: take, data() {} } })
      ).port;
      const connect = () => Array.from({ length: ${count} }, () => Bun.connect({ ...address, socket: { data() {} } }));
      await new Promise(resolve => setImmediate(resolve));
      if (${http}) {
        const clients = connect();
        Bun.sleepSync(${before});
        for (const client of await Promise.all(clients)) client.write("GET / HTTP/1.1\\r\\nHost: localhost\\r\\n\\r\\n");
      } else {
        Bun.sleepSync(${before});
        await new Promise(resolve => setImmediate(resolve));
        connect();
      }
      Bun.sleepSync(${slow});
    `;
    await using proc = Bun.spawn({
      cmd: [...prefix, bunExe(), "-e", script],
      env: { ...bunEnv, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return Number(stdout);
  }

  it("takes 2 s at most", async () => {
    // Four times the second iteration is more than the handler takes.
    expect(await firstBatchIn({ before: 280, slow: 560, handler: 2010 })).toBe(smallest);
  });

  // Windows has no such limit. On musl Bun raises its own hard limit when it may.
  it.skipIf(isWindows || isMusl)("doesn't take the last descriptors", async () => {
    // Enough for both ends of all connections. Half of what is left after the smallest batch is not.
    const prefix = ["sh", "-c", 'ulimit -n 250 && exec "$0" "$@"'];
    await expectWithEnoughTime(
      async slow => {
        const size = await firstBatchIn({ before: slow, slow, prefix });
        return { more: size > smallest, all: size === count };
      },
      { more: true, all: false },
    );
  });

  const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
  it.skipIf(!isGlibc || !cc).each([
    ["goes on", false, count],
    ["ends with the smallest that waits for the client's FIN", true, smallest],
  ])("%s where TCP_INFO is all zeros, as on gVisor", async (_, http, expected) => {
    using dir = tempDir("accept-queue-tcp-info", {
      "shim.c": /* c */ `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <netinet/in.h>
        #include <netinet/tcp.h>
        #include <string.h>
        int getsockopt(int fd, int level, int name, void *value, socklen_t *length) {
          if (level == IPPROTO_TCP && name == TCP_INFO) return memset(value, 0, *length), 0;
          return ((int (*)(int, int, int, void *, socklen_t *)) dlsym(RTLD_NEXT, "getsockopt"))(fd, level, name, value, length);
        }
      `,
    });
    const shim = join(String(dir), "shim.so");
    await using compiler = Bun.spawn({
      cmd: [cc!, "-shared", "-fPIC", "-o", shim, "shim.c", "-ldl"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    expect(await compiler.stderr.text()).toBe("");
    expect(await compiler.exited).toBe(0);
    const env = { LD_PRELOAD: [shim, bunEnv.LD_PRELOAD].filter(Boolean).join(":") };
    await expectWithEnoughTime(slow => firstBatchIn({ before: slow, slow, http, env }), expected);
  });
});

// Elsewhere the accept isn't deferred until the request is there, so request handlers don't run inside a batch.
describe.skipIf(!isLinux && !isAndroid)("an accept queue of HTTP requests with slow handlers", () => {
  /** `onRequest` returns the Connection header of the response. */
  type Serve = (onRequest: () => string) => Promise<{ port: number } & AsyncDisposable>;
  const servers: Record<string, Serve> = {
    async "Bun.serve"(onRequest) {
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => new Response("ok", { headers: { connection: onRequest() } }),
      });
      return { port: server.port!, [Symbol.asyncDispose]: () => server.stop(true) };
    },
    async "node:http"(onRequest) {
      const server = createServer((req, res) => res.setHeader("connection", onRequest()).end("ok"));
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
  it.each([
    ["node:http", "keep-alive", 0, queued],
    ["Bun.serve", "keep-alive", 3, queued + 3],
    // These wait for the client's FIN, so the batch ends with what is queued behind the first 32.
    ["Bun.serve", "close", 3, queued],
  ])("%s, connection: %s, %d arriving, answers %d after slow iterations", async (name, connection, late, expected) => {
    await expectWithEnoughTime(
      async slow => {
        // The accept of a connection that sends nothing is deferred for a second.
        if (late) slow = Math.min(slow, 300);
        let requests = 0;
        let sockets: Socket[] = [];
        let socketsBefore = 0;
        const request = (socket: Socket) => socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        const batch = Promise.withResolvers<{ requests: number; accepted: number } | void>();
        await using server = await servers[name](() => {
          if (++requests === 1) {
            setImmediate(() =>
              batch.resolve({ requests, accepted: getEventLoopStats().sweepTimerCount - socketsBefore }),
            );
            outlast();
          }
          if (requests === queued) sockets.slice(queued).forEach(request);
          return connection;
        });
        const clients = Array.from({ length: queued + late }, () =>
          Bun.connect({
            hostname: "127.0.0.1",
            port: server.port,
            socket: { data() {}, close: (_, error) => batch.reject(error ?? new Error("closed in the queue")) },
          }),
        );
        try {
          Bun.sleepSync(slow);
          sockets = await Promise.all(clients);
          socketsBefore = getEventLoopStats().sweepTimerCount;
          sockets.slice(0, queued).forEach(request);
          Bun.sleepSync(slow);
          return await batch.promise;
        } finally {
          batch.resolve();
          for (const client of await Promise.allSettled(clients)) {
            if (client.status === "fulfilled") client.value.terminate();
          }
        }
      },
      { requests: expected, accepted: expected },
    );
  });
});
