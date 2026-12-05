/**
 * All tests in this file run in both Bun and Node.js: `bun test` runs them
 * here, and the last test runs this same file under Node.js.
 *
 * llhttp completes a message without a body right after the callback that
 * runs the listener, so Node sets req.complete there while nothing reads req:
 * https://github.com/nodejs/node/blob/v26.3.0/lib/_http_common.js#L143-L163
 */
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { connect, createServer as createNetServer } from "node:net";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

type Seen = Record<string, boolean>;

async function withServer(server: http.Server, run: (port: number) => Promise<void>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await run((server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

// Raw bytes, so that the request is exactly what the test says it is.
function send(port: number, payload: string, onError: (err: Error) => void) {
  const socket = connect(port, "127.0.0.1");
  socket.on("error", onError);
  socket.write(payload);
  return socket;
}

describe("req.complete of a request without a body", () => {
  const head = "GET / HTTP/1.1\r\nHost: x\r\n";
  const cases: [name: string, event: string, payload: string, options: object][] = [
    ["'request' for a GET", "request", head + "\r\n", {}],
    ["'request' for a HEAD", "request", "HEAD / HTTP/1.1\r\nHost: x\r\n\r\n", {}],
    ["'request' for an empty POST", "request", "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n", {}],
    ["'request' with optimizeEmptyRequests", "request", head + "\r\n", { optimizeEmptyRequests: true }],
    ["'checkContinue'", "checkContinue", head + "Expect: 100-continue\r\n\r\n", {}],
    ["'checkExpectation'", "checkExpectation", head + "Expect: meow\r\n\r\n", {}],
  ];
  for (const [name, event, payload, options] of cases) {
    test(`is false inside ${name} and true once the listener returns`, async () => {
      const seen: Seen = {};
      const { promise: finished, resolve: onFinish, reject } = Promise.withResolvers<void>();
      const server = http.createServer(options);
      server.on(event, (req: http.IncomingMessage, res: http.ServerResponse) => {
        seen.listener = req.complete;
        process.nextTick(() => (seen.nextTick = req.complete));
        res.on("finish", () => {
          seen.finish = req.complete;
          onFinish();
        });
        // res.end() dumps req, so sample once more before it runs.
        setImmediate(() => {
          seen.immediate = req.complete;
          res.end();
        });
      });
      await withServer(server, async port => {
        send(port, payload, reject);
        await finished;
      });
      assert.deepStrictEqual(seen, { listener: false, nextTick: true, immediate: true, finish: true });
    });
  }

  // llhttp completes these at the end of the head, and Node emits the event after the parser returns.
  for (const [event, payload] of [
    ["connect", "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n"],
    ["upgrade", head + "Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n"],
  ]) {
    test(`is true inside '${event}'`, async () => {
      const { promise: seen, resolve: onSeen, reject } = Promise.withResolvers<boolean>();
      const server = http.createServer();
      server.on(event, (req: http.IncomingMessage, socket: Socket) => {
        onSeen(req.complete);
        socket.destroy();
      });
      await withServer(server, async port => {
        send(port, payload, reject);
        assert.strictEqual(await seen, true);
      });
    });
  }

  test("with optimizeEmptyRequests, the parser lets go of the request when its response finishes", async () => {
    const { promise: closed, resolve: onClose, reject } = Promise.withResolvers<boolean>();
    const server = http.createServer({ optimizeEmptyRequests: true } as http.ServerOptions, (req, res) => {
      const parser = (req.socket as any).parser;
      res.on("close", () => onClose(parser.incoming === req));
      res.end("ok");
    });
    await withServer(server, async port => {
      send(port, head + "\r\n", reject);
      assert.strictEqual(await closed, false);
    });
  });

  test("is true for a request that is pipelined behind a pending response", async () => {
    const seen: Record<string, Seen> = {};
    const { promise: finished, resolve: onFinish, reject } = Promise.withResolvers<void>();
    let pending = 2;
    const server = http.createServer((req, res) => {
      const entry: Seen = (seen[req.url!] = { listener: req.complete });
      process.nextTick(() => (entry.nextTick = req.complete));
      res.on("finish", () => --pending === 0 && onFinish());
      setImmediate(() => res.end());
    });
    await withServer(server, async port => {
      send(port, "GET /1 HTTP/1.1\r\nHost: x\r\n\r\nGET /2 HTTP/1.1\r\nHost: x\r\n\r\n", reject);
      await finished;
    });
    assert.deepStrictEqual(seen, {
      "/1": { listener: false, nextTick: true },
      "/2": { listener: false, nextTick: true },
    });
  });

  test("is true in 'dropRequest' listeners once they return", async () => {
    const seen: Seen = {};
    const { promise: dropped, resolve: onDropped, reject } = Promise.withResolvers<void>();
    const server = http.createServer((req, res) => res.end());
    server.maxRequestsPerSocket = 1;
    server.on("dropRequest", (req: http.IncomingMessage) => {
      seen.listener = req.complete;
      process.nextTick(() => {
        seen.nextTick = req.complete;
        onDropped();
      });
    });
    await withServer(server, async port => {
      // The server destroys the connection after the 503. By then `dropped` has settled.
      send(port, "GET /1 HTTP/1.1\r\nHost: x\r\n\r\nGET /2 HTTP/1.1\r\nHost: x\r\n\r\n", reject);
      await dropped;
    });
    assert.deepStrictEqual(seen, { listener: false, nextTick: true });
  });

  test("stays true when the client goes away before the response ends", async () => {
    // What req.complete is for: telling a request that arrived in full from
    // one that was cut short. A long-lived response (SSE, long polling) to a
    // GET sees the first kind.
    const { promise: closed, resolve: onClose, reject } = Promise.withResolvers<Seen>();
    const server = http.createServer((req, res) => {
      req.on("close", () => onClose({ complete: req.complete, aborted: req.aborted }));
      res.write("data: hi\n\n");
    });
    let seen: Seen | undefined;
    await withServer(server, async port => {
      const socket = send(port, head + "\r\n", reject);
      socket.once("data", () => socket.destroy());
      seen = await closed;
    });
    assert.deepStrictEqual(seen, { complete: true, aborted: true });
  });
});

test("req.complete stays false while a declared body is still arriving", async () => {
  const seen: Seen = {};
  const { promise: dispatched, resolve: onDispatched } = Promise.withResolvers<void>();
  const { promise: ended, resolve: onEnd, reject } = Promise.withResolvers<void>();
  const server = http.createServer((req, res) => {
    seen.listener = req.complete;
    process.nextTick(() => {
      seen.nextTick = req.complete;
      onDispatched();
    });
    req.on("end", () => {
      seen.end = req.complete;
      res.end();
      onEnd();
    });
    req.resume();
  });
  await withServer(server, async port => {
    const socket = send(port, "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nhe", reject);
    await dispatched;
    socket.write("llo");
    await ended;
  });
  assert.deepStrictEqual(seen, { listener: false, nextTick: false, end: true });
});

for (const [framing, header, first, last] of [
  ["Content-Length", "Content-Length: 5", "he", "llo"],
  ["chunked", "Transfer-Encoding: chunked", "2\r\nhe\r\n", "3\r\nllo\r\n0\r\n\r\n"],
]) {
  test(`a ${framing} body is complete after the ticks and promise jobs of the last chunk's 'data' listeners`, async () => {
    const order: string[] = [];
    const { promise: firstChunk, resolve: onFirstChunk } = Promise.withResolvers<void>();
    const { promise: ended, resolve: onEnd, reject } = Promise.withResolvers<void>();
    const server = http.createServer((req, res) => {
      req.on("data", async chunk => {
        order.push(`data ${chunk}`);
        await null;
        await null;
        order.push(`jobs ${chunk} ${req.complete}`);
        await new Promise(process.nextTick);
        order.push(`tick ${chunk} ${req.complete}`);
        onFirstChunk();
      });
      req.on("end", () => {
        order.push("end");
        res.end();
        onEnd();
      });
    });
    await withServer(server, async port => {
      const socket = send(port, `POST / HTTP/1.1\r\nHost: x\r\n${header}\r\n\r\n${first}`, reject);
      await firstChunk;
      socket.write(last);
      await ended;
    });
    assert.deepStrictEqual(order, [
      "data he",
      "jobs he false",
      "tick he false",
      "data llo",
      "jobs llo false",
      "tick llo false",
      "end",
    ]);
  });
}

// A write larger than the uWS cork buffer releases the cork, so the response that closes the connection is out before the body is parsed.
for (const respond of ["write() and end()", "end(chunk)"]) {
  test(`a Connection: close response by ${respond} does not drop the body that came with the head`, async () => {
    const events: string[] = [];
    const { promise: closed, resolve: onClose, reject } = Promise.withResolvers<void>();
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => (body += chunk));
      req.on("end", () => events.push(`end ${body}`));
      req.on("close", () => {
        events.push(`close ${req.complete}`);
        onClose();
      });
      const chunk = Buffer.alloc(20 * 1024, "x");
      if (respond === "end(chunk)") {
        res.end(chunk);
      } else {
        res.write(chunk);
        res.end();
      }
    });
    await withServer(server, async port => {
      send(port, "POST / HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 5\r\n\r\nhello", reject).resume();
      await closed;
    });
    assert.deepStrictEqual(events, ["end hello", "close true"]);
  });
}

test("res.end() on a socket that the listener destroyed does not finish the response", async () => {
  const events: string[] = [];
  const { promise: closed, resolve: onClose } = Promise.withResolvers<void>();
  const server = http.createServer((req, res) => {
    req.on("aborted", () => events.push("req aborted"));
    req.on("error", (err: NodeJS.ErrnoException) => events.push(`req error ${err.code}`));
    req.on("close", () => {
      events.push("req close");
      onClose();
    });
    res.on("finish", () => events.push("res finish"));
    req.socket.destroy();
    res.end("hi");
  });
  await withServer(server, async port => {
    send(port, "GET / HTTP/1.1\r\nHost: x\r\n\r\n", () => {});
    await closed;
  });
  assert.deepStrictEqual(events, ["req aborted", "req error ECONNRESET", "req close"]);
});

// llhttp frames a body by Content-Length and Transfer-Encoding, whatever the method is.
for (const method of ["HEAD", "OPTIONS", "GET"]) {
  test(`a ${method} request with Content-Length has a body`, async () => {
    const seen: Record<string, unknown> = {};
    const { promise: dispatched, resolve: onDispatched } = Promise.withResolvers<void>();
    const { promise: ended, resolve: onEnd, reject } = Promise.withResolvers<void>();
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => (body += chunk));
      req.on("end", () => {
        Object.assign(seen, { body, end: req.complete });
        res.end();
        onEnd();
      });
      process.nextTick(() => {
        seen.nextTick = req.complete;
        onDispatched();
      });
    });
    await withServer(server, async port => {
      const socket = send(port, `${method} / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\n`, reject);
      await dispatched;
      socket.write("hello");
      await ended;
    });
    assert.deepStrictEqual(seen, { nextTick: false, body: "hello", end: true });
  });
}

for (const path of ["the listener of the server", "emit('connection')"]) {
  test(`res.end(chunk) after the client went away ends the response and does not finish it (${path})`, async () => {
    const { promise: sampled, resolve: onSampled } = Promise.withResolvers<unknown>();
    const events: string[] = [];
    const server = http.createServer((req, res) => {
      res.on("prefinish", () => events.push("prefinish"));
      res.on("finish", () => events.push("finish"));
      res.on("close", () => {
        res.end("late", () => events.push("end callback"));
        // 'finish' and the callback would come on a later tick. The close of the server is behind them.
        const { finished, writableEnded, writableFinished } = res;
        front.close(() => onSampled({ events, finished, writableEnded, writableFinished }));
      });
      client.destroy();
    });
    const front = path === "emit('connection')" ? createNetServer(socket => server.emit("connection", socket)) : server;
    front.listen(0, "127.0.0.1");
    await once(front, "listening");
    const client = send((front.address() as AddressInfo).port, "GET / HTTP/1.1\r\nHost: x\r\n\r\n", () => {});
    assert.deepStrictEqual(await sampled, {
      events: ["prefinish"],
      finished: true,
      writableEnded: true,
      writableFinished: false,
    });
  });
}

describe("a connection given to the server with emit('connection')", () => {
  async function withForwarder(server: http.Server, run: (port: number) => Promise<void>, onRead = () => {}) {
    const forwarder = createNetServer(socket => {
      server.emit("connection", socket);
      // Runs after the listener of the parser, so the request has taken the chunk.
      socket.on("data", onRead);
    });
    forwarder.listen(0, "127.0.0.1");
    await once(forwarder, "listening");
    try {
      await run((forwarder.address() as AddressInfo).port);
    } finally {
      forwarder.close();
    }
  }

  test("a request that nobody reads ends and closes after its response", async () => {
    const events: string[] = [];
    const { promise: closed, resolve: onClose, reject } = Promise.withResolvers<void>();
    const server = http.createServer((req, res) => {
      req.on("end", () => events.push("end"));
      req.on("close", () => {
        events.push("close");
        onClose();
      });
      res.end("ok");
    });
    await withForwarder(server, async port => {
      send(port, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n", reject).resume();
      await closed;
    });
    assert.deepStrictEqual(events, ["end", "close"]);
  });

  test("a body that the listener reads is complete when the response ends first", async () => {
    const { promise: responded, resolve: onResponse } = Promise.withResolvers<void>();
    const { promise: ended, resolve: onEnd, reject } = Promise.withResolvers<string>();
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => {
        body += chunk;
        if (!res.writableEnded) res.end("ok");
      });
      req.on("end", () => onEnd(body));
    });
    await withForwarder(server, async port => {
      const socket = send(port, "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\nhello", reject);
      socket.once("data", () => onResponse());
      await responded;
      socket.end("world");
      assert.strictEqual(await ended, "helloworld");
    });
  });

  test("a body that nobody reads is dropped, not buffered", async () => {
    const length = 4 * 1024 * 1024;
    const { promise: ended, resolve: onEnd, reject } = Promise.withResolvers<void>();
    let request: http.IncomingMessage | undefined;
    let mostHeld = 0;
    const server = http.createServer((req, res) => {
      request = req;
      req.on("end", onEnd);
      res.end("ok");
    });
    await withForwarder(
      server,
      async port => {
        const socket = send(port, `POST / HTTP/1.1\r\nHost: x\r\nContent-Length: ${length}\r\n\r\n`, reject);
        socket.resume();
        socket.end(Buffer.alloc(length, "x"));
        await ended;
      },
      () => (mostHeld = Math.max(mostHeld, request?.readableLength ?? 0)),
    );
    assert.ok(mostHeld < length / 4, `the request held ${mostHeld} of ${length} bytes`);
  });

  // Resolves with the body that the server got. `feed` hands it the socket and the bytes.
  async function bodyFedBy(payload: string, feed: (socket: Socket, handOver: () => void) => void) {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", chunk => (body += chunk));
      req.on("end", () => resolve(body));
      req.on("end", () => res.end());
    });
    server.on("clientError", reject);
    const front = createNetServer(socket => feed(socket, () => server.emit("connection", socket)));
    await once(front.listen(0, "127.0.0.1"), "listening");
    const client = send((front.address() as AddressInfo).port, payload, reject);
    try {
      return await promise;
    } finally {
      client.destroy();
      front.close();
    }
  }

  test("no tick or microtask runs inside the emit('data') of a listener that hands over its read", async () => {
    const order: string[] = [];
    const body = await bodyFedBy("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\n\r\nabc", (socket, handOver) => {
      socket.once("data", chunk => {
        queueMicrotask(() => order.push("microtask"));
        process.nextTick(() => order.push("tick"));
        handOver();
        socket.emit("data", chunk);
        order.push("returned");
      });
    });
    assert.deepStrictEqual({ body, first: order[0] }, { body: "abc", first: "returned" });
  });

  for (const [name, later] of [
    ["ticks", process.nextTick],
    ["microtasks", queueMicrotask],
  ] as const) {
    test(`a body that the program replays from ${name} arrives whole`, async () => {
      const body = await bodyFedBy("", (socket, handOver) => {
        handOver();
        later(() => socket.emit("data", Buffer.from("2\r\nef\r\n")));
        later(() => socket.emit("data", Buffer.from("2\r\ngh\r\n0\r\n\r\n")));
        socket.emit(
          "data",
          Buffer.from("POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nab\r\n2\r\ncd\r\n"),
        );
      });
      assert.strictEqual(body, "abcdefgh");
    });
  }
});

describe("ticks and microtasks wait for the script that feeds the parser of a server's own socket", () => {
  const get = (path: string) => `GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`;
  const storage = new AsyncLocalStorage<string>();

  /** `onConnection` calls `around` with the function that feeds the parser. Resolves once `count` responses have arrived. */
  async function orderOf(
    count: number,
    sent: string,
    onConnection: (socket: Socket, around: (feed: () => void) => void) => void,
    options: http.ServerOptions = {},
  ) {
    const order: string[] = [];
    const server = http.createServer(options, (req, res) => {
      storage.enterWith("request");
      order.push(req.url!);
      req.resume();
      process.nextTick(() => res.end("."));
    });
    server.on("connection", socket =>
      onConnection(socket, feed =>
        storage.run("script", () => {
          queueMicrotask(() => order.push("microtask"));
          process.nextTick(() => order.push("tick"));
          const rejected = Promise.reject(new Error("handled below"));
          feed();
          rejected.catch(() => {});
          order.push(`returned to ${storage.getStore()}`);
        }),
      ),
    );
    await withServer(server, async port => {
      const client = connect(port, "127.0.0.1").setEncoding("latin1");
      client.write(sent);
      let received = "";
      for await (const chunk of client) {
        received += chunk;
        if (received.split("HTTP/1.1 200").length > count) break;
      }
    });
    return order;
  }

  for (const [name, chunk, options] of [
    ["no body", get("/a"), {}],
    ["a body", "POST /a HTTP/1.1\r\nHost: x\r\nContent-Length: 1\r\n\r\nx", {}],
    ["HTTP/1.0", "POST /a HTTP/1.0\r\nConnection: keep-alive\r\nContent-Length: 1\r\n\r\nx", {}],
    ["the last one", "GET /a HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n", { insecureHTTPParser: true }],
  ] as const) {
    test(`emit('data') with a request: ${name}`, async () => {
      const order = await orderOf(
        1,
        "",
        (socket, around) => setImmediate(around, () => socket.emit("data", Buffer.from(chunk))),
        options,
      );
      assert.deepStrictEqual(order, ["/a", "returned to script", "tick", "microtask"]);
    });
  }

  test("read()", async () => {
    const order = await orderOf(1, get("/a"), (socket, around) => {
      socket.once("readable", () => around(() => socket.read()));
    });
    assert.deepStrictEqual(order, ["/a", "returned to script", "tick", "microtask"]);
  });

  for (const [name, sent, onConnection] of [
    [
      "emit('data')",
      "",
      (socket, around) =>
        setImmediate(around, () => {
          socket.emit("data", Buffer.from(get("/a") + get("/b")));
          socket.emit("data", Buffer.from(get("/c")));
        }),
    ],
    [
      "read()",
      get("/a") + get("/b") + get("/c"),
      (socket, around) => {
        socket.on("readable", () => around(() => socket.read()));
      },
    ],
  ] as [string, string, Parameters<typeof orderOf>[2]][]) {
    test(`${name} with several requests`, async () => {
      const order = await orderOf(3, sent, onConnection);
      assert.deepStrictEqual(
        order.filter(it => it.startsWith("/")),
        ["/a", "/b", "/c"],
      );
      assert.ok(order.indexOf("returned to script") < order.indexOf("tick"), order.join());
    });
  }

  test("emit('data') right after the end of a response", async () => {
    const urls: string[] = [];
    const server = http.createServer((req, res) => {
      urls.push(req.url!);
      setImmediate(() => {
        res.end(".");
        if (req.url === "/a") req.socket.emit("data", Buffer.from(get("/b")));
      });
    });
    await withServer(server, async port => {
      const client = connect(port, "127.0.0.1").setEncoding("latin1");
      client.write(get("/a"));
      let received = "";
      for await (const chunk of client) {
        received += chunk;
        if (received.split("HTTP/1.1 200").length > 2) break;
      }
    });
    assert.deepStrictEqual(urls, ["/a", "/b"]);
  });
});

for (const expectation of ["100-continue", "something-else"]) {
  test(`an HTTP/1.0 request with Expect: ${expectation} is a plain request`, async () => {
    const events: string[] = [];
    const server = http.createServer((req, res) => {
      events.push("request");
      req.resume();
      res.end("ok");
    });
    server.on("checkContinue", () => events.push("checkContinue"));
    server.on("checkExpectation", () => events.push("checkExpectation"));
    await withServer(server, async port => {
      const { promise: failed, reject } = Promise.withResolvers<never>();
      const socket = send(port, `POST / HTTP/1.0\r\nExpect: ${expectation}\r\nContent-Length: 2\r\n\r\nhi`, reject);
      let received = "";
      socket.on("data", chunk => (received += chunk));
      await Promise.race([once(socket, "close"), failed]);
      assert.deepStrictEqual(
        { events, status: received.split("\r\n")[0] },
        { events: ["request"], status: "HTTP/1.1 200 OK" },
      );
    });
  });
}

// Only in Bun: when Node.js runs this file it must not spawn itself again.
if (typeof Bun !== "undefined") {
  const { bunEnv, nodeExeAtLeast } = await import("harness");
  // Before v26.7.0 node's writableFinished did not wait for 'finish'.
  const node = nodeExeAtLeast("26.7.0");

  describe("Node.js compatibility", () => {
    (node ? test : test.skip)("all tests pass in Node.js", async () => {
      // A direct run, not `node --test`: the runner mode forks a second node
      // process per file. node:test still exits non-zero on any failure.
      await using proc = Bun.spawn({
        cmd: [node!, "--v8-pool-size=1", fileURLToPath(import.meta.url)],
        env: { ...bunEnv, UV_THREADPOOL_SIZE: "2" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      assert.deepStrictEqual({ exitCode, output: exitCode === 0 ? "" : stdout + stderr }, { exitCode: 0, output: "" });
    });
  });
}
