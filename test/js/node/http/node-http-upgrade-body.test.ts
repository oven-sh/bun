import { beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, tempDir, tls as tlsCert } from "harness";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { duplexPair, PassThrough, type Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import tls from "node:tls";
import { promisify } from "node:util";

// The close of a tunnel gave the request body handler one more last chunk, also when the parser had given it one.
// From inside the delivery of that last chunk, the second one killed the process: "Segmentation fault at address
// 0x30", under ASAN "JSCast.h:182 member call on null pointer of type 'JSC::JSCell'".
describe("an Upgrade request with a body", () => {
  const fixture = path.join(import.meta.dir, "node-http-upgrade-body-fixture.js");
  const nativeLog = "[nodehttpresponse] ";

  type Options = Record<string, unknown>;

  // Runs the rows in order in one child. The fixture prints one JSON line per row.
  async function run(rows: Options[], env: Record<string, string | undefined> = bunEnv) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), fixture, JSON.stringify(rows)],
      env,
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const lines = stdout.split("\n").filter(Boolean);
    return {
      rows: lines.filter(line => !line.startsWith(nativeLog)).map(line => JSON.parse(line)),
      native: lines.filter(line => line.startsWith(nativeLog)).map(line => line.slice(nativeLog.length)),
      stderr,
      exitCode,
      signalCode: proc.signalCode,
    };
  }

  const exited = { stderr: "", exitCode: 0, signalCode: null };
  const ended = ["req data 100", "req end", "req close"];
  // As in Node.js, the whole body is parsed when 'upgrade' is emitted, so the request has its EOF by then.
  const destroyed = (read: string) => [`req ${read} 100`, "req aborted", "req end", "req close", "socket close"];

  describe("gets its EOF once when the listener lets go inside the last chunk", () => {
    const rows: [name: string, options: Options, expected: { events: string[]; eofs: number }][] = [
      ["req.destroy() in 'data'", { act: "req.destroy()" }, { events: destroyed("data"), eofs: 0 }],
      [
        "req.destroy() in 'readable'",
        { act: "req.destroy()", read: "readable" },
        { events: destroyed("readable"), eofs: 0 },
      ],
      ["req.destroy() over TLS", { act: "req.destroy()", secure: true }, { events: destroyed("data"), eofs: 0 }],
      [
        "req.destroy(err)",
        { act: "req.destroy(err)" },
        {
          events: ["req data 100", "req aborted", "socket error: stop", "req error: stop", "req close", "socket close"],
          eofs: 0,
        },
      ],
      [
        "socket.destroy(), then req.destroy()",
        { act: "socket.destroy() then req.destroy()" },
        { events: destroyed("data"), eofs: 0 },
      ],
      [
        "req.destroy(), then a throw",
        { act: "req.destroy() then throw" },
        {
          events: [
            "req data 100",
            "req aborted",
            "uncaughtException: listener threw",
            "req end",
            "req close",
            "socket close",
          ],
          eofs: 0,
        },
      ],
      [
        "req.destroy() at the end of a body that took two reads",
        { act: "req.destroy()", split: true },
        { events: ["req data 50", "req data 50", "req aborted", "req close", "socket close"], eofs: 1 },
      ],
      ["socket.destroy()", { act: "socket.destroy()" }, { events: [...ended, "socket close"], eofs: 0 }],
      [
        "socket.resetAndDestroy()",
        { act: "socket.resetAndDestroy()" },
        { events: [...ended, "socket close"], eofs: 0 },
      ],
      ["socket.destroySoon()", { act: "socket.destroySoon()" }, { events: [...ended, "socket close"], eofs: 0 }],
    ];

    let shared: ReturnType<typeof run>;
    let spilled: ReturnType<typeof run>;
    beforeAll(() => {
      shared = run(rows.map(([, options]) => options));
      // Gets its own child. After other rows ran in the same process, this row rarely hits the crash it guards against.
      spilled = run([{ act: "req.destroy()", read: "readable", secure: true, spill: true }]);
    });

    rows.forEach(([name, , expected], i) => {
      test(name, async () => {
        expect((await shared).rows[i]).toEqual(expected);
      });
    });
    test("the child that ran these rows exits cleanly", async () => {
      expect(await shared).toEqual({ rows: expect.any(Array), native: [], ...exited });
    });
    test("req.destroy() in 'readable', while a TLS write that spilled defers the close", async () => {
      expect(await spilled).toEqual({ rows: [{ events: destroyed("readable"), eofs: 0 }], native: [], ...exited });
    });
  });

  describe("ends when the connection closes before its last chunk", () => {
    const rows: [name: string, options: Record<string, unknown>][] = [
      ["RST", { truncate: "RST", respond: "unassigned" }],
      ["RST over TLS", { truncate: "RST", respond: "assigned", secure: true }],
      ["socket.end()", { truncate: "socket.end()", respond: "assigned" }],
    ];
    for (const [name, options] of rows) {
      test.concurrent(name, async () => {
        expect(await run([options])).toEqual({
          rows: [{ events: ["req data 50", "req end", "req close", "socket end", "socket close"], eofs: 1 }],
          native: [],
          ...exited,
        });
      });
    }
  });

  // Only a debug build prints what uws gives to the body handler of the request.
  describe.skipIf(!isDebug)("gets nothing from uws after its last chunk", () => {
    const rows: [name: string, options: Options, events: string[]][] = [
      ["the close of the socket inside that chunk", { act: "socket.destroy()" }, [...ended, "socket close"]],
      [
        "bytes of the tunnel after socket.end() inside that chunk",
        { act: "socket.end()", tunnelBytes: "0123456789" },
        // The upgrade socket got the bytes, so uws did read them.
        [...ended, "socket data 10", "socket end", "socket close"],
      ],
    ];
    for (const [name, options, events] of rows) {
      test.concurrent(name, async () => {
        // A BUN_DEBUG from the shell of the developer sends the log to a file. An empty one keeps it on stdout.
        const result = await run([options], { ...bunEnv, BUN_DEBUG: "", BUN_DEBUG_NodeHTTPResponse: "1" });
        const native = result.native.filter(line => line.startsWith("onData("));
        expect({ ...result, native }).toEqual({
          rows: [{ events, eofs: 0 }],
          native: ["onData(100 bytes, is_last = 1)"],
          ...exited,
        });
      });
    }
  });

  describe.each(["tcp", "unix"] as const)("over %s", door => {
    const head = "GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: x\r\nContent-Length: 8\r\n\r\n";

    // The 'upgrade' listener only reads, after `letGo` of the request. Resolves with the connected client and the stream that the listener got.
    async function upgrade(firstWrite: string, letGo?: (req: http.IncomingMessage) => Promise<void> | void) {
      const events: string[] = [];
      const dir = tempDir("upgrade-body", {});
      const server = http.createServer();
      const upgraded = Promise.withResolvers<Duplex>();
      server.on("upgrade", async (req, stream) => {
        for (const event of ["end", "finish", "error", "close"]) {
          req.socket.on(event, () => events.push(`socket ${event}`));
          stream.on(event, () => events.push(`stream ${event}`));
        }
        req.on("error", () => {});
        await letGo?.(req);
        stream.on("data", chunk => events.push(`stream data ${chunk}`));
        upgraded.resolve(stream);
      });
      await once(
        door === "unix" ? server.listen(path.join(String(dir), "s")) : server.listen(0, "127.0.0.1"),
        "listening",
      );
      const address = server.address();
      const client = typeof address === "string" ? net.connect(address) : net.connect(address!.port, "127.0.0.1");
      client.on("error", () => {});
      client.write(firstWrite);
      return {
        events,
        server,
        client,
        stream: await upgraded.promise,
        [Symbol.dispose]() {
          client.destroy();
          server.closeAllConnections();
          server.close();
          dir[Symbol.dispose]();
        },
      };
    }

    test.skipIf(isWindows && door === "unix").each(["destroy()", "end()"])(
      "the socket ends and closes when the client leaves with %s before the body has ended",
      async how => {
        using connection = await upgrade(head + "half");
        const { client, server, stream, events } = connection;
        const closed = once(stream, "close");
        if (how === "end()") client.resume().end();
        else client.destroy();
        await closed;
        expect(events).toEqual(["socket end", "stream end", "socket finish", "socket close", "stream close"]);
        expect(await promisify(server.getConnections).call(server)).toBe(0);
        await promisify(server.close).call(server);
      },
    );

    test.skipIf(isWindows && door === "unix")(
      "the socket stays the listener's when the client half-closes after the body has ended",
      async () => {
        using connection = await upgrade(head + "half");
        const { client, stream, events } = connection;
        const ended = once(stream, "end");
        client.end("half");
        await ended;
        stream.end("still open");
        expect((await client.toArray()).join("")).toBe("still open");
        expect(events.slice(0, 2)).toEqual(["socket end", "stream end"]);
      },
    );

    const earlyWays: [string, (req: http.IncomingMessage) => Promise<void> | void][] = [
      [
        "leaves `for await (const chunk of req)` early",
        async req => {
          for await (const _ of req) break;
        },
      ],
      ["calls req.resume() and forgets the request", req => void req.resume()],
    ];
    describe.skipIf(isWindows && door === "unix").each(earlyWays)("a listener that %s", (_, letGo) => {
      test("gets what follows the body, and keeps the socket when the client half-closes", async () => {
        using connection = await upgrade(head + "half", letGo);
        const { client, stream, events } = connection;
        const ended = once(stream, "end");
        client.end("halftunnel");
        await ended;
        stream.end("still open");
        expect((await client.toArray()).join("")).toBe("still open");
        expect(events.slice(0, 3)).toEqual(["stream data tunnel", "socket end", "stream end"]);
      });

      test("has its socket ended and closed when the client leaves before the body has ended", async () => {
        using connection = await upgrade(head + "half", letGo);
        const { client, server, stream } = connection;
        const closed = once(stream, "close");
        client.destroy();
        await closed;
        expect(await promisify(server.getConnections).call(server)).toBe(0);
      });
    });

    test.skipIf(isWindows && door === "unix")("req.destroy() before the body has ended closes the socket", async () => {
      using connection = await upgrade(head + "half", req => void req.destroy());
      const { client, server, stream } = connection;
      if (!stream.closed) await once(stream, "close");
      if (!client.closed) await once(client.resume(), "close");
      expect(await promisify(server.getConnections).call(server)).toBe(0);
    });
  });
});

test("the stream that stands for a Duplex takes the calls that the Duplex has no method for", async () => {
  const [serverSide, client] = duplexPair();
  const server = http.createServer();
  server.emit("connection", serverSide);
  client.write("POST / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: x\r\nContent-Length: 4\r\n\r\nBO");
  const [, stream] = await once(server, "upgrade");
  stream.setTimeout(0).setNoDelay(true).setKeepAlive(true).unref().ref().resetAndDestroy();
  expect([stream.destroyed, serverSide.destroyed]).toEqual([true, true]);
});

describe("an Upgrade request with a body, on a connection that was emitted as 'connection'", () => {
  async function upgrade(scheme = "http", serverListens = true) {
    const server = http.createServer({ connectionsCheckingInterval: 10 });
    const emit = (socket: net.Socket) => void server.emit("connection", socket);
    const front = scheme === "https" ? tls.createServer(tlsCert, emit) : net.createServer(emit);
    const listeners = serverListens ? [server, front] : [front];
    await Promise.all(listeners.map(listener => once(listener.listen(0, "127.0.0.1"), "listening")));
    const to = { port: (front.address() as net.AddressInfo).port, host: "127.0.0.1" };
    const client = scheme === "https" ? tls.connect({ ...to, ca: tlsCert.cert }) : net.connect(to);
    client.on("error", () => {});
    client.write("POST / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: x\r\nContent-Length: 4\r\n\r\nBO");
    const [req, stream] = await once(server, "upgrade");
    return {
      server,
      req,
      stream,
      [Symbol.dispose]() {
        client.destroy();
        front.close();
        server.close();
      },
    };
  }

  test("the timeout of the stream leaves the connection open", async () => {
    using connection = await upgrade();
    await new Promise(timedOut => connection.stream.setTimeout(1, timedOut));
    expect(connection.req.socket.destroyed).toBe(false);
  });

  test("requestTimeout closes the connection, with no listener for 'error'", async () => {
    using connection = await upgrade();
    connection.server.requestTimeout = connection.server.headersTimeout = 1;
    await new Promise(closed => connection.stream.once("close", closed));
    expect(connection.stream.errored.code).toBe("ERR_HTTP_REQUEST_TIMEOUT");
  });

  // Not with once(), which listens for 'error' too.
  const closeOf = (emitter: NodeJS.EventEmitter) => new Promise<void>(closed => emitter.once("close", () => closed()));

  describe.each(["http", "https"])("%s: closeAllConnections() behind", scheme => {
    describe.each([true, false])("a server that listens itself: %p", serverListens => {
      test.each<[string, (stream: Duplex) => void]>([
        ["end()", stream => stream.end()],
        ["end() with a chunk", stream => stream.end("a")],
      ])("%s, with no listener for 'error'", async (_, finish) => {
        using connection = await upgrade(scheme, serverListens);
        const { server, req, stream } = connection;
        const { socket } = req;
        const closed = Promise.all([stream, socket].map(closeOf));
        finish(stream);
        server.closeAllConnections();
        await closed;
        expect([stream.destroyed, socket.destroyed]).toEqual([true, true]);
      });

      test("end(), with a listener for 'error', which hears of it", async () => {
        using connection = await upgrade(scheme, serverListens);
        const { server, stream } = connection;
        const codes: string[] = [];
        stream.on("error", (error: NodeJS.ErrnoException) => codes.push(error.code!));
        const closed = closeOf(stream);
        stream.end();
        server.closeAllConnections();
        await closed;
        expect(codes).toEqual(["ERR_STREAM_DESTROYED"]);
      });

      test("the start of a pipeline() to and one from the stream, which both fail", async () => {
        using connection = await upgrade(scheme, serverListens);
        const { server, stream } = connection;
        const source = new PassThrough();
        source.write("a");
        const ends = Promise.allSettled([pipeline(source, stream), pipeline(stream, new PassThrough())]);
        server.closeAllConnections();
        expect((await ends).map(end => end.status)).toEqual(["rejected", "rejected"]);
      });
    });
  });
});

describe.each(["http", "https"])("%s: an Upgrade request with a body", scheme => {
  const upgrade = (framing: string) =>
    `POST /up HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: x\r\n${framing}\r\n\r\n`;

  async function open(onRequest?: http.RequestListener, options: http.ServerOptions = {}) {
    const server =
      scheme === "https"
        ? https.createServer({ ...tlsCert, ...options }, onRequest)
        : http.createServer(options, onRequest);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const to = { port: (server.address() as net.AddressInfo).port, host: "127.0.0.1" };
    const client = scheme === "https" ? tls.connect({ ...to, ca: tlsCert.cert }) : net.connect(to);
    await once(client, scheme === "https" ? "secureConnect" : "connect");
    let received = "";
    const closed = once(client, "close");
    return {
      server,
      client,
      closed,
      read: () => client.on("data", chunk => (received += chunk.toString("latin1"))),
      marks: () => received.match(/<[^>]*>/g),
      [Symbol.dispose]() {
        client.destroy();
        server.closeAllConnections();
        server.close();
      },
    };
  }

  test.concurrent.each([
    ["at the end of the request", "end()", false],
    ["at the end of the request", "destroy()", false],
    ["that the client doesn't take", "destroy()", true],
  ])("a write %s fails with no 'error' when the client leaves with %s", async (_what, how, pending) => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [req, stream] = await once(server, "upgrade");
    const errors: string[] = [];
    stream.on("error", (err: NodeJS.ErrnoException) => errors.push(String(err.code)));
    const { promise: written, resolve } = Promise.withResolvers<unknown>();
    if (pending) stream.write(Buffer.alloc(8 * 1024 * 1024), resolve);
    else req.resume().on("end", () => stream.write("101", resolve));
    const closed = new Promise(resolve => stream.once("close", resolve));
    if (how === "end()") client.end();
    else client.destroy();
    await Promise.all([written, closed]);
    expect(errors).toEqual([]);
  });

  test.concurrent("a ServerResponse made in the listener finishes when the body ends while it drains", async () => {
    const chunk = Buffer.alloc(1024 * 1024, "a");
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [req, stream] = await once(server, "upgrade");
    const res = new http.ServerResponse(req);
    res.assignSocket(stream);
    res.on("finish", () => stream.end("<end>"));
    // Many writes, because Windows takes a first send of any size whole.
    for (let i = 0; i < 16; i++) res.write(chunk);
    res.end();
    client.write("DY");
    await once(req.resume(), "end");
    connection.read();
    await connection.closed;
    expect(connection.marks()).toEqual(["<end>"]);
  });

  // Not concurrent: an uncaught 'error' fails the test that is running.
  test.each([
    ["no listener for 'error'", () => {}],
    ["a pipe into the stream", (stream: Duplex) => new PassThrough().pipe(stream)],
  ])("a malformed chunk closes the connection, with %s", async (_what, use) => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Transfer-Encoding: chunked"));
    const [, stream] = await once(server, "upgrade");
    use(stream);
    const closed = new Promise(resolve => stream.once("close", resolve));
    client.resume().write("zz\r\n");
    await Promise.all([closed, connection.closed]);
    expect(stream.errored.code).toBe("HPE_INVALID_CHUNK_SIZE");
  });

  test("requestTimeout closes the connection before the body has ended", async () => {
    using connection = await open(undefined, { connectionsCheckingInterval: 10 });
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [, stream] = await once(server, "upgrade");
    const closed = new Promise(resolve => stream.once("close", resolve));
    server.requestTimeout = server.headersTimeout = 1;
    client.resume();
    await Promise.all([closed, connection.closed]);
    expect(stream.errored.code).toBe("ERR_HTTP_REQUEST_TIMEOUT");
  });

  test.concurrent("closeAllConnections() closes the connection only before the body has ended", async () => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [, stream] = await once(server, "upgrade");
    const closed = new Promise(resolve => stream.once("close", resolve));
    server.closeAllConnections();
    client.resume();
    await Promise.all([closed, connection.closed]);

    using other = await open();
    other.client.write(upgrade("Content-Length: 4") + "BO");
    const [req, tunnel] = await once(other.server, "upgrade");
    other.client.write("DY");
    await once(req.resume(), "end");
    other.server.closeAllConnections();
    other.read();
    tunnel.end("<end>");
    await other.closed;
    expect(other.marks()).toEqual(["<end>"]);
  });

  test.each<[string, (req: http.IncomingMessage) => Promise<void> | void]>([
    [
      "leaves `for await`",
      async req => {
        for await (const _ of req) break;
      },
    ],
    ["sets req.socket to null", req => void (req.resume().socket = null!)],
    [
      "leaves `for await` with an object of its own in req.client",
      async req => {
        Object.assign(req, { client: { clientId: "a" } });
        for await (const _ of req) break;
      },
    ],
  ])("a body that isn't read to its end: a listener that %s gets what follows it", async (_what, letGo) => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4"));
    const [req, stream] = await once(server, "upgrade");
    const left = letGo(req);
    const follows = once(stream, "data");
    client.write("BODY<tunnel>");
    await left;
    expect(String((await follows)[0])).toBe("<tunnel>");
    // The body has ended, so the connection is the listener's.
    server.closeAllConnections();
    connection.read();
    stream.end("<end>");
    await connection.closed;
    expect(connection.marks()).toEqual(["<end>"]);
  });

  test.concurrent("a listener that leaves `for await` while the body is held back gets what follows it", async () => {
    using connection = await open();
    const { server, client } = connection;
    const body = Buffer.alloc(1024 * 1024, "x");
    client.write(upgrade(`Content-Length: ${1 + body.length}`) + "x");
    const [req, stream] = await once(server, "upgrade");
    for await (const _ of req) {
      client.end(Buffer.concat([body, Buffer.from("tunnel")]));
      while (req.readableLength < req.readableHighWaterMark) await new Promise(setImmediate);
      break;
    }
    expect((await stream.toArray()).join("")).toBe("tunnel");
  });

  const wholeBodies = [
    ["Content-Length: 4", "BODY"],
    ["Transfer-Encoding: chunked", "4\r\nBODY\r\n0\r\n\r\n"],
  ];

  test.concurrent.each(wholeBodies)("what follows the body in its read is the head (%s)", async (framing, body) => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade(framing) + body + "early");
    const [req, stream, head] = await once(server, "upgrade");
    client.end("later");
    expect({
      body: (await req.toArray()).join(""),
      head: String(head),
      tunnel: (await stream.toArray()).join(""),
      bytesRead: stream.bytesRead,
    }).toEqual({ body: "BODY", head: "early", tunnel: "later", bytesRead: client.bytesWritten });
  });

  test.concurrent.each(wholeBodies)(
    "a TLS session that the listener starts gets only what the client sent in it (%s)",
    async (framing, body) => {
      using connection = await open();
      const { server, client } = connection;
      const received = Promise.withResolvers<string>();
      server.on("upgrade", (_req, stream) => {
        stream.write("101");
        new tls.TLSSocket(stream, { isServer: true, ...tlsCert })
          .toArray()
          .then(chunks => received.resolve(chunks.join("")), received.reject);
      });
      client.write(upgrade(framing) + body + "early");
      await once(client, "data");
      tls.connect({ socket: client, host: "127.0.0.1", ca: tlsCert.cert }).end("in the session");
      expect(await received.promise).toBe("in the session");
    },
  );

  test.concurrent.each([
    ["the read that ends the body", ["DYearly"]],
    ["a read of its own", ["DY", "early"]],
  ])("a reader that comes late gets what followed the body in %s", async (_, writes) => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [req, stream] = await once(server, "upgrade");
    for (const bytes of writes) {
      client.write(bytes);
      while (req.socket.bytesRead < client.bytesWritten) await new Promise(setImmediate);
    }
    let tunnel = "";
    stream.on("data", (chunk: Buffer) => (tunnel += chunk));
    client.end("later");
    await once(stream, "end");
    expect(tunnel).toBe("earlylater");
  });

  test.concurrent("a listener that ends the stream in the last chunk still gets what follows the body", async () => {
    using connection = await open();
    const { server, client } = connection;
    client.allowHalfOpen = true;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [req, stream] = await once(server, "upgrade");
    await once(req, "data");
    req.once("data", () => stream.end());
    client.resume().write("DYearly");
    await once(client, "end");
    client.end("later");
    expect((await stream.toArray()).join("")).toBe("earlylater");
  });

  // http-proxy and faye-websocket call these on what the listener got.
  test.concurrent("the stream that stands for the socket has the members of a net.Socket", async () => {
    using connection = await open();
    const { server, client } = connection;
    client.write(upgrade("Content-Length: 4") + "BO");
    const [req, stream] = await once(server, "upgrade");
    expect(stream).not.toBe(req.socket);
    expect(stream.setTimeout(0).setNoDelay(true).setKeepAlive(true, 0).unref().ref()).toBe(stream);
    const describeSocket = (socket: net.Socket) => ({
      address: socket.address(),
      local: [socket.localAddress, socket.localFamily, socket.localPort],
      remote: [socket.remoteAddress, socket.remoteFamily, socket.remotePort],
      bytes: [socket.bytesRead, socket.bytesWritten],
      state: [socket.connecting, socket.pending, socket.readyState, socket.timeout],
    });
    expect(describeSocket(stream)).toEqual(describeSocket(req.socket));
    expect(stream.remotePort).toBe(client.localPort);
    Object.assign(stream, { remoteAddress: "192.0.2.1", localPort: 1, connecting: true });
    expect([stream.remoteAddress, stream.localPort, stream.connecting]).toEqual(["192.0.2.1", 1, true]);
    await new Promise(timedOut => stream.setTimeout(1, timedOut));
    stream.write("<bye>");
    stream.destroySoon();
    connection.read();
    await connection.closed;
    expect(connection.marks()).toEqual(["<bye>"]);
  });
});
