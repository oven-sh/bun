import type { Socket } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls as tlsCert } from "harness";
import { join } from "node:path";

/** The lines a child process prints, one per call. */
function lineReader(stream: ReadableStream<Uint8Array>): () => Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  return async () => {
    while (!buffered.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("the child process exited before it printed a line");
      buffered += decoder.decode(value, { stream: true });
    }
    const end = buffered.indexOf("\n");
    const line = buffered.slice(0, end);
    buffered = buffered.slice(end + 1);
    return line;
  };
}

test("Date header is not updated every request", async () => {
  const twoSecondsAgo = new Date(Date.now() - 2 * 1000);
  await using server = Bun.serve({
    port: 0,
    fetch() {
      return new Response("OK");
    },
  });

  // Make multiple requests in quick succession
  const responses = await Promise.all([
    fetch(server.url),
    fetch(server.url),
    fetch(server.url),
    fetch(server.url),
    fetch(server.url),
  ]);

  // All responses should have the same Date header since they were made within the same second
  const dates = responses.map(r => r.headers.get("Date"));
  const uniqueDates = new Set(dates);

  // Should only have 1 unique date value since all requests were made rapidly
  expect(uniqueDates.size).toBe(1);
  expect(dates[0]).toBeTruthy();

  for (const delay of [250, 250, 250, 250, 250]) {
    await Bun.sleep(delay);
    const laterResponses = await Promise.all([
      fetch(server.url),
      fetch(server.url),
      fetch(server.url),
      fetch(server.url),
      fetch(server.url),
    ]);
    const laterDates = laterResponses.map(r => r.headers.get("Date"));
    const laterUniqueDates = new Set(laterDates);
    expect(laterUniqueDates.size).toBe(1);
    uniqueDates.add([...laterUniqueDates][0]);
  }

  // There should only really be two, but I don't trust timers to be SUPER accurate.
  expect(uniqueDates.size).toBeLessThan(4);

  for (const date of [...uniqueDates]) {
    const d = new Date(date!);
    const stamp = d.getTime();
    expect(Number.isFinite(stamp)).toBe(true);
    expect(stamp).toBeGreaterThan(0);
    expect(stamp).toBeGreaterThan(twoSecondsAgo.getTime());
    expect(stamp).toBeLessThan(Date.now() + 100);
  }
});

// Nothing keeps the cached Date header current between responses. The response that finds it a second old formats
// it again. bun-serve-date-fixture.ts is the server.
describe.concurrent("Date header is current after the server was idle", () => {
  const fixture = join(import.meta.dir, "bun-serve-date-fixture.ts");
  const env = { ...bunEnv, TLS_CERT: tlsCert.cert, TLS_KEY: tlsCert.key };

  /** One request. Returns the second of its Date header once that is shown to be current. */
  async function currentSecond(origin: string, protocol: string, keepalive = true): Promise<number> {
    const response = await fetch(origin, { protocol, keepalive, tls: { rejectUnauthorized: false } } as RequestInit);
    await response.arrayBuffer();
    const received = Date.now();
    const date = response.headers.get("date");
    expect(date).toMatch(
      /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/,
    );
    const second = Date.parse(date!) / 1000;
    // x-now is the clock of the server when the handler ran. The header is the second in which the turn of the loop
    // that ran the handler began, which can be the one before.
    expect(second).toBeGreaterThanOrEqual(Math.floor(Number(response.headers.get("x-now")) / 1000) - 1);
    expect(second).toBeLessThanOrEqual(Math.floor(received / 1000));
    return second;
  }
  /** Resolves when a header that still says `second` is no longer current. */
  async function untilStale(second: number) {
    while (Math.floor(Date.now() / 1000) < second + 2) await Bun.sleep(20);
  }

  test.each(["http1.1", "http2", "http3"])("%s", async protocol => {
    await using server = Bun.spawn({
      cmd: [bunExe(), fixture],
      env: { ...env, PROTOCOL: protocol },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    const port = Number(await lineReader(server.stdout)());
    const origin = `${protocol === "http1.1" ? "http" : "https"}://127.0.0.1:${port}/`;

    // The server has no connection when this one is closed.
    const first = await currentSecond(origin, protocol, false);
    await untilStale(first);
    const afterNoConnection = await currentSecond(origin, protocol);
    expect(afterNoConnection).toBeGreaterThan(first);
    // That connection stays open.
    await untilStale(afterNoConnection);
    expect(await currentSecond(origin, protocol)).toBeGreaterThan(afterNoConnection);

    server.stdin.end();
    expect(await server.exited).toBe(0);
  });

  // A timer used to refresh the header. After either of these, `bun --hot` keeps the process alive in a wait that
  // runs no timers.
  test.each([
    ["a server that does not keep the process alive", "UNREF"],
    ["an unhandled rejection", "UNHANDLED_REJECTION"],
  ])("with bun --hot and %s", async (_, shape) => {
    await using server = Bun.spawn({
      cmd: [bunExe(), "--hot", fixture],
      env: { ...env, PROTOCOL: "http1.1", [shape]: "1" },
      stdout: "pipe",
      // The rejection is printed.
      stderr: "ignore",
    });
    const origin = `http://127.0.0.1:${Number(await lineReader(server.stdout)())}/`;

    const first = await currentSecond(origin, "http1.1");
    await untilStale(first);
    expect(await currentSecond(origin, "http1.1")).toBeGreaterThan(first);
  });
});

// No timer keeps the Date header current: neither in a process that serves no HTTP, nor in a server between
// responses. Each child holds one idle socket, and the other end of the socket is this process. Two events from
// here, WINDOW_MS apart, are all that the loop of the child has to turn for: it reports how many times it turned
// from the first to the second.
//
// What else turns the loop of an idle process is off in the child: the idle GC timer (1 s for its first 30 fires
// after the heap grows, then 30 s), the incremental sweeper of JSC, and on Windows the allocator sweep that the
// libuv loop comes back for after JS ran. The 4 s sweep of the socket timeouts stays on, and can fall in the window
// once.
describe("no timer behind the Date header turns an idle event loop", () => {
  const WINDOW_MS = 3200;
  // A timer that fires each second turns the loop 3 times in the window. The event that ends the window turns it
  // once.
  const TURNS_WITH_A_TIMER = 4;
  const fixture = join(import.meta.dir, "bun-serve-date-idle-fixture.ts");
  const env = {
    ...bunEnv,
    BUN_GC_TIMER_DISABLE: "1",
    BUN_JSC_sweepSynchronously: "1",
    BUN_GC_RUNS_UNTIL_SKIP_RELEASE_ACCESS: "0",
  };

  // The two events of the socket of a child. `end` resolves to what the child prints.
  type Idle = { start(): Promise<void>; end(): Promise<{ iterations: number }> };
  const kinds = ["tcp", "serve", "node:http"] as const;
  const idle = {} as Record<(typeof kinds)[number], Idle>;
  const children = new AsyncDisposableStack();

  /** A child with a client socket to a listener of this process. */
  async function idleClient() {
    const connected = Promise.withResolvers<Socket>();
    const listener = children.use(
      Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: { open: connected.resolve, data() {} },
      }),
    );
    const client = children.use(
      Bun.spawn({
        cmd: [bunExe(), fixture, "tcp", String(listener.port)],
        env,
        stdout: "pipe",
        stderr: "inherit",
      }),
    );
    const nextLine = lineReader(client.stdout);
    const socket = await Promise.race([
      connected.promise,
      client.exited.then(code => Promise.reject(new Error(`the client exited with code ${code}`))),
    ]);
    idle.tcp = {
      async start() {
        socket.write("s");
      },
      async end() {
        socket.write("e");
        return JSON.parse(await nextLine());
      },
    };
  }

  /** A child that serves HTTP, with one connection from this process. */
  async function idleServer(kind: "serve" | "node:http") {
    const server = children.use(
      Bun.spawn({
        cmd: [bunExe(), fixture, kind],
        env,
        stdout: "pipe",
        stderr: "inherit",
      }),
    );
    const nextLine = lineReader(server.stdout);
    const port = Number(await nextLine());

    // The response to the request that is in flight, if any.
    let answered: PromiseWithResolvers<void> | undefined;
    const socket = children.use(
      await Bun.connect({
        hostname: "127.0.0.1",
        port,
        socket: {
          data(_, chunk) {
            if (chunk.toString().startsWith("HTTP/1.1 200")) answered?.resolve();
          },
          close() {
            answered?.reject(new Error("the server closed the connection"));
          },
          error(_, error) {
            answered?.reject(error);
          },
        },
      }),
    );
    // Both requests are on this one connection, so it is open for all of the idle time.
    const request = async (path: string) => {
      answered = Promise.withResolvers<void>();
      socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
      await answered.promise;
    };
    idle[kind] = {
      start: () => request("/start"),
      async end() {
        await request("/end");
        return JSON.parse(await nextLine());
      },
    };
  }

  beforeAll(async () => {
    await Promise.all([idleClient(), idleServer("serve"), idleServer("node:http")]);
  });
  afterAll(() => children.disposeAsync());

  test.concurrent.each([
    ["a TCP client socket", "tcp"],
    ["a Bun.serve keep-alive connection", "serve"],
    ["a node:http keep-alive connection", "node:http"],
  ] as const)("%s", async (_, kind) => {
    await idle[kind].start();
    // The wait is the test: nothing may turn the loop of the child meanwhile, so there is no signal to wait for.
    await Bun.sleep(WINDOW_MS);
    const { iterations } = await idle[kind].end();
    expect(iterations).toBeLessThan(TURNS_WITH_A_TIMER);
  });
});
