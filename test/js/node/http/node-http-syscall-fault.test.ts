import { socketFaultInjection as fault } from "bun:internal-for-testing";
import { afterEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls as certs, isWindows } from "harness";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const skip = !fault.available() || isWindows;

afterEach(() => fault.clear());

// These faults are for the server's descriptor alone.
describe.skipIf(skip)("no request is served while the kernel holds a short refusal back", () => {
  const message = "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n";

  async function visit(transport: "TCP" | tls.SecureVersion, turnAway: (socket: net.Socket) => unknown) {
    let requests = 0;
    await using server =
      transport === "TCP"
        ? http.createServer()
        : https.createServer({ ...certs, requestCert: true, rejectUnauthorized: false });
    server.on("request", (_req, res) => (requests++, res.end("secret")));
    server.on(transport === "TCP" ? "connection" : "secureConnection", socket => {
      fault.set({ syscall: "send", action: "short", bytes: 4, fd: socket._handle.fd, repeat: -1 });
      turnAway(socket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const options = { port: (server.address() as net.AddressInfo).port, host: "127.0.0.1" };
    const client =
      transport === "TCP"
        ? net.connect(options)
        : tls.connect({ ...options, rejectUnauthorized: false, maxVersion: transport });
    let received = "";
    client.on("data", chunk => (received += chunk)).write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
    await new Promise(resolve => client.on("error", () => {}).once("close", resolve));
    return { requests, received };
  }

  describe.each(["TCP", "TLSv1.2", "TLSv1.3"] as const)("%s", transport => {
    test.each<[string, (socket: net.Socket) => unknown]>([
      ["end(data)", socket => socket.end(message)],
      ["end(data, destroy)", socket => socket.end(message, () => socket.destroy())],
      ["write(data), destroySoon()", socket => (socket.write(message), socket.destroySoon())],
    ])("%s", async (_way, turnAway) => {
      expect(await visit(transport, turnAway)).toEqual({ requests: 0, received: message });
    });
  });

  // The close waits for records that TLS has sealed.
  test.each(["TLSv1.2", "TLSv1.3"] as const)("%s: write(data), destroy()", async transport => {
    const result = await visit(transport, socket => (socket.write(message), socket.destroy()));
    expect(result).toEqual({ requests: 0, received: message });
  });
});

// In-process http tests share the process-wide fault table between client
// and server, which makes errno injection ambiguous. Tests that need a
// one-sided fault run the faulted side in a subprocess.
//
// Every test below arms its fault inside its own subprocess and never touches
// the parent's fault table, so the tests can run concurrently.

describe.skipIf(skip)("node:http under injected syscall faults", () => {
  test.concurrent("upRes.pipe(res) with res.destroy() racing a queued drain (subprocess)", async () => {
    // A TLS-terminating proxy re-streams a large upstream body via pipe(),
    // 1-byte sends force backpressure → on_writable/on_drain on every
    // event-loop turn, and the downstream is destroyed while a drain callback
    // is queued. Forcing 1-byte sends makes the backpressure deterministic
    // without depending on kernel buffer sizes.
    //
    // Runs in a subprocess so the outcome is observable as exitCode/signal.
    const upstream = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      // With a smaller body the proxy finishes draining before the client's
      // destroy lands, and the test misses the queued-drain race.
      res.write(Buffer.alloc(256 * 1024, "U"));
      res.end();
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    const upstreamPort = (upstream.address() as import("node:net").AddressInfo).port;

    try {
      const fixture = /* js */ `
      const http = require("node:http");
      const https = require("node:https");
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");

      let closed = 0;
      const proxy = https.createServer({ key: process.env.KEY, cert: process.env.CERT }, (req, res) => {
        const up = http.get({ port: ${upstreamPort}, host: "127.0.0.1" }, upRes => {
          res.writeHead(upRes.statusCode, upRes.headers);
          upRes.pipe(res);
          res.on("close", () => { closed++; up.destroy(); });
        });
        up.on("error", () => res.destroy());
      });
      proxy.listen(0, "127.0.0.1", async () => {
        // 1-byte sends → guaranteed backpressure → on_drain is exercised on
        // every event-loop turn for both the proxy→client and upstream→proxy legs.
        fault.set({ syscall: "send", action: "short", bytes: 1, repeat: -1 });
        fault.set({ syscall: "writev", action: "short", bytes: 1, repeat: -1 });

        const port = proxy.address().port;
        const reqs = [];
        for (let i = 0; i < 4; i++) {
          reqs.push(new Promise(resolve => {
            const r = https.get({ port, host: "127.0.0.1", ca: process.env.CERT }, res => {
              let n = 0;
              res.on("data", c => {
                n += c.length;
                if (n > 4096) {
                  // Destroy mid-stream while drain is pending on the server side.
                  r.destroy();
                  resolve(n);
                }
              });
              res.on("error", () => resolve(n));
              res.on("end", () => resolve(n));
            });
            r.on("error", () => resolve(-1));
          }));
        }
        const received = await Promise.all(reqs);
        fault.clear();
        proxy.close(() => {
          console.log(JSON.stringify({ closed, received: received.map(n => n > 4096) }));
          process.exit(0);
        });
      });
    `;

      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, KEY: certs.key, CERT: certs.cert, BUN_DEBUG_QUIET_LOGS: "1" },
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      // Every proxy response reached a terminal 'close' and every client
      // received past the destroy threshold before tearing down.
      expect({ out: JSON.parse(stdout.trim() || "{}"), stderr, signal: proc.signalCode }).toEqual({
        out: { closed: 4, received: [true, true, true, true] },
        stderr: "",
        signal: null,
      });
      expect(exitCode).toBe(0);
    } finally {
      upstream.close();
    }
  });

  test.concurrent(
    "Bun.serve streaming response under 1-byte sends with client abort mid-body (subprocess)",
    async () => {
      // Covers the uWS HttpResponse path (AsyncSocket → us_socket_write →
      // bsd_send): backpressure on every turn, then the client aborts. The
      // server's onAborted/on_writable must settle and the process exits 0.
      const fixture = /* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const body = Buffer.alloc(16 * 1024, 0x42);
      const ABORT_AFTER = 512;
      using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
          return new Response(
            new ReadableStream({
              start(ctrl) { ctrl.enqueue(body); ctrl.close(); },
            }),
            { headers: { "content-type": "application/octet-stream" } },
          );
        },
      });
      fault.set({ syscall: "send", action: "short", bytes: 1, repeat: -1 });
      fault.set({ syscall: "writev", action: "short", bytes: 1, repeat: -1 });
      const ctrl = new AbortController();
      const res = await fetch("http://127.0.0.1:" + server.port, { signal: ctrl.signal });
      const reader = res.body.getReader();
      let n = 0;
      while (n < ABORT_AFTER) {
        const { value, done } = await reader.read();
        if (done) break;
        n += value.length;
      }
      ctrl.abort();
      fault.clear();
      console.log(JSON.stringify({ status: res.status, readPastThreshold: n >= ABORT_AFTER }));
    `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1" },
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: JSON.parse(stdout.trim() || "{}"), signal: proc.signalCode, stderr }).toEqual({
        out: { status: 200, readPastThreshold: true },
        signal: null,
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent(
    "node:http server: short sends + client destroy at first byte does not leak the response (subprocess)",
    async () => {
      const fixture = /* js */ `
      const http = require("node:http");
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      let closed = 0;
      const N = 4;
      let resolveAllClosed;
      const allClosed = new Promise(r => { resolveAllClosed = r; });
      const server = http.createServer((req, res) => {
        res.on("close", () => { if (++closed === N) resolveAllClosed(); });
        res.on("error", () => {});
        res.writeHead(200);
        res.end(Buffer.alloc(8 * 1024, 0x55));
      });
      server.listen(0, "127.0.0.1", async () => {
        fault.set({ syscall: "send", action: "short", bytes: 1, repeat: -1 });
        fault.set({ syscall: "writev", action: "short", bytes: 1, repeat: -1 });
        const port = server.address().port;
        await Promise.all(Array.from({ length: N }, () => new Promise(resolve => {
          const r = http.get({ port, host: "127.0.0.1" }, res => {
            res.once("data", () => { r.destroy(); resolve(); });
            res.on("error", resolve);
          });
          r.on("error", resolve);
        })));
        fault.clear();
        await allClosed;
        console.log(JSON.stringify({ closed, N }));
        server.close(() => process.exit(0));
      });
    `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1" },
        stderr: "pipe",
        stdout: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: JSON.parse(stdout.trim() || "{}"), signal: proc.signalCode, stderr }).toEqual({
        out: { closed: 4, N: 4 },
        signal: null,
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );
});

test.skipIf(skip).concurrent("'drain' waits for the CRLF that ends a chunk", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      /* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const http = require("node:http");
      const server = http.createServer(async (req, res) => {
        res.flushHeaders();
        await new Promise(setImmediate);
        // Two such writes take "9c3a\\r\\n" and the 0x9c3a bytes behind it.
        fault.set({ syscall: "writev", action: "short", bytes: 20000, repeat: 2 });
        res.write(Buffer.alloc(0x9c3a));
        res.on("drain", () => (console.log("drain", res.writableLength), res.end("!")));
      });
      server.listen(0, "127.0.0.1", async () => {
        const res = await fetch("http://127.0.0.1:" + server.address().port);
        console.log("received", (await res.bytes()).length);
        server.close();
      });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "drain 0\nreceived 39995\n", stderr: "", exitCode: 0 });
});

describe.skipIf(skip)("node:http pipelining under short sends", () => {
  // Every send() takes at most 12 KB, so each 16 KB response leaves a tail in
  // userspace, and the flush that follows a drain callback sends the next
  // response's tail whole. That response has ended, its buffer is empty and
  // its drain callback has not run: the next pipelined request still has to
  // queue behind it. The last end() callback exits, so a callback that does
  // not wait for its tail cuts that body short.
  test.concurrent(
    "responses whose tail leaves before their drain callback stay in order and complete (subprocess server)",
    async () => {
      const COUNT = 8;
      const BODY = Buffer.alloc(16 * 1024, "A");
      const fixture = /* js */ `
      const http = require("node:http");
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const body = Buffer.alloc(${BODY.length}, "A");
      let served = 0;
      const server = http.createServer((req, res) => {
        res.end(body, ++served === ${COUNT} ? () => process.exit(0) : undefined);
      });
      server.listen(0, "127.0.0.1", () => {
        fault.set({ syscall: "send", action: "short", bytes: 12 * 1024, repeat: -1 });
        fault.set({ syscall: "writev", action: "short", bytes: 12 * 1024, repeat: -1 });
        console.log(server.address().port);
      });
    `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1" },
        stderr: "inherit",
        stdout: "pipe",
      });
      let portLine = "";
      for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
        portLine += chunk;
        if (portLine.includes("\n")) break;
      }

      const socket = net.connect(Number(portLine), "127.0.0.1");
      const chunks: Buffer[] = [];
      socket.on("data", (chunk: Buffer) => chunks.push(chunk));
      socket.on("error", () => {});
      const request = "GET / HTTP/1.1\r\nHost: localhost\r\n\r\n";
      socket.on("connect", () => socket.write(Buffer.alloc(request.length * COUNT, request)));
      await once(socket, "close");

      const bytes = Buffer.concat(chunks);
      let complete = 0;
      let offset = 0;
      while (offset < bytes.length) {
        const bodyStart = bytes.indexOf("\r\n\r\n", offset) + 4;
        if (bodyStart < 4 || !bytes.subarray(offset, bodyStart).toString("latin1").startsWith("HTTP/1.1 200 OK\r\n"))
          break;
        if (!bytes.subarray(bodyStart, bodyStart + BODY.length).equals(BODY)) break;
        offset = bodyStart + BODY.length;
        complete++;
      }
      expect({ complete, unparsed: bytes.length - offset }).toEqual({ complete: COUNT, unparsed: 0 });
      expect(await proc.exited).toBe(0);
    },
  );
});

describe.skipIf(skip)("node:http pipelining under stalled sends", () => {
  // The second request is parsed while the first response still has a backlog,
  // so the connection's reads are paused behind it. The next writable events
  // then move nothing (send() reports 0, as it does for ENOBUFS). The client is
  // alive and reading: the server has to retry, not take the stall for a dead
  // peer and close over both responses.
  test.concurrent(
    "a writable event that moves nothing does not close a live connection whose reads are paused (subprocess server)",
    async () => {
      const SIZE = 8 * 1024 * 1024;
      const fixture = /* js */ `
      const http = require("node:http");
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const body = Buffer.alloc(${SIZE}, "A");
      const server = http.createServer((req, res) => {
        if (req.url === "/first") return res.end(body);
        fault.set({ syscall: "send", action: "zero", repeat: 6 });
        res.end("second", () => process.exit(0));
      });
      server.listen(0, "127.0.0.1", () => console.log(server.address().port));
    `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1" },
        stderr: "inherit",
        stdout: "pipe",
      });
      let portLine = "";
      for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
        portLine += chunk;
        if (portLine.includes("\n")) break;
      }

      const socket = net.connect(Number(portLine), "127.0.0.1");
      const chunks: Buffer[] = [];
      socket.on("data", (chunk: Buffer) => chunks.push(chunk));
      socket.on("error", () => {});
      socket.on("connect", () =>
        socket.write(
          "GET /first HTTP/1.1\r\nHost: localhost\r\n\r\nGET /second HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        ),
      );
      await once(socket, "close");

      const bytes = Buffer.concat(chunks);
      const firstBody = bytes.indexOf("\r\n\r\n") + 4;
      const secondHead = bytes.indexOf("HTTP/1.1 200 OK\r\n", firstBody);
      const firstEnd = secondHead < 0 ? bytes.length : secondHead;
      expect({
        first: firstEnd - firstBody,
        firstIntact: bytes.subarray(firstBody, firstEnd).equals(Buffer.alloc(SIZE, "A")),
        second: secondHead < 0 ? null : bytes.subarray(bytes.indexOf("\r\n\r\n", secondHead) + 4).toString("latin1"),
      }).toEqual({ first: SIZE, firstIntact: true, second: "second" });
      expect(await proc.exited).toBe(0);
    },
  );
});

describe.skipIf(skip).each(["http", "https"])("%s: the end of the response is unsent", protocol => {
  const behind = "GET /behind HTTP/1.1\r\nHost: a\r\n\r\n";
  test.concurrent.each([
    ["end", "a request in the same read", behind, ""],
    ["end", "a request in a later read", "", behind],
    ["destroySoon", "a request in the same read", behind, ""],
    ["destroySoon", "a request in a later read", "", behind],
  ])("at socket.%s(), with %s", async (method, _, sameRead, laterRead) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
        const { socketFaultInjection: fault } = require("bun:internal-for-testing");
        const isTls = ${protocol === "https"};
        const events = [];
        let received = "";
        const server = require("node:${protocol}").createServer(isTls ? { key: process.env.KEY, cert: process.env.CERT } : {});
        server.on("request", (req, res) => {
          events.push(req.url);
          if (req.url === "/behind") return;
          const { socket } = req;
          socket.on("close", () => (events.push("close"), server.close()));
          res.on("finish", () => events.push("finish"));
          fault.set({ syscall: "send", action: "zero", repeat: -1, fd: socket._handle.fd });
          res.end("whole");
          socket.${method}();
          client.write(${JSON.stringify(laterRead)});
          const expected = ahead.length + ${sameRead.length + laterRead.length};
          (function sendOnceRead() {
            if (socket.bytesRead < expected) setImmediate(sendOnceRead);
            else fault.clear();
          })();
        });
        const ahead = "GET /ahead HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n";
        let client;
        server.listen(0, "127.0.0.1", () => {
          const to = { port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false };
          client = require(isTls ? "node:tls" : "node:net").connect(to).on("data", chunk => (received += chunk));
          client.on("error", error => events.push(error.code));
          client.write(ahead + ${JSON.stringify(sameRead)});
        });
        process.on("exit", () => console.log(events.join(), received.split("\\r\\n\\r\\n")[1]));
        `,
      ],
      env: { ...bunEnv, KEY: certs.key, CERT: certs.cert },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "/ahead,finish,close whole\n", stderr: "" });
    expect(exitCode).toBe(0);
  });
});

describe.skipIf(skip).each(["http", "https"])("%s: the end of the response is unsent", protocol => {
  test.concurrent.each(["end", "destroySoon"])("at socket.%s(), ahead of another request", async method => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
        const { socketFaultInjection: fault } = require("bun:internal-for-testing");
        const isTls = ${protocol === "https"};
        const events = [];
        let received = "";
        const server = require("node:${protocol}").createServer(isTls ? { key: process.env.KEY, cert: process.env.CERT } : {});
        server.on("request", (req, res) => {
          events.push(req.url);
          if (req.url === "/behind") return;
          req.socket.on("close", () => (events.push("close"), server.close()));
          res.on("finish", () => events.push("finish"));
          fault.set({ syscall: "send", action: "zero", repeat: -1 });
          res.end("whole");
          req.socket.${method}();
          setImmediate(fault.clear);
        });
        server.listen(0, "127.0.0.1", () => {
          const to = { port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false };
          const client = require(isTls ? "node:tls" : "node:net").connect(to).on("data", chunk => (received += chunk));
          client.on("error", error => events.push(error.code));
          client.write(["/ahead", "/behind"].map(path => "GET " + path + " HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n").join(""));
        });
        process.on("exit", () => console.log(events.join(), received.split("\\r\\n\\r\\n")[1]));
        `,
      ],
      env: { ...bunEnv, KEY: certs.key, CERT: certs.cert },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "/ahead,finish,close whole\n", stderr: "" });
    expect(exitCode).toBe(0);
  });
});

test.skipIf(skip).concurrent.each([
  ["no body", "GET /behind HTTP/1.1\r\nHost: a\r\n\r\n"],
  ["a body", "POST /behind HTTP/1.1\r\nHost: a\r\nContent-Length: 10\r\n\r\n"],
])("https: server.close() closes a socket that ended ahead of a request with %s", async (_, behind) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      /* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const ahead = "GET /ahead HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n";
      const server = require("node:https").createServer({ key: process.env.KEY, cert: process.env.CERT }, (req, res) => {
        const { socket } = req;
        fault.set({ syscall: "send", action: "zero", repeat: -1, fd: socket._handle.fd });
        res.end("whole");
        socket.end();
        client.write(${JSON.stringify(behind)});
        (function closeOnceRead() {
          if (socket.bytesRead < ahead.length + ${behind.length}) return setImmediate(closeOnceRead);
          server.close(() => console.log("closed"));
          fault.clear();
        })();
      });
      let client;
      server.listen(0, "127.0.0.1", () => {
        let received = "";
        const to = { port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false, allowHalfOpen: true };
        client = require("node:tls").connect(to).on("data", chunk => (received += chunk));
        client.on("end", () => client.unref());
        process.on("exit", () => console.log(received.split("\\r\\n\\r\\n")[1]));
        client.write(ahead);
      });
      `,
    ],
    env: { ...bunEnv, KEY: certs.key, CERT: certs.cert },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "closed\nwhole\n", stderr: "" });
  expect(exitCode).toBe(0);
});

describe.skipIf(skip)("node:http seeded backpressure fuzz", () => {
  const seed = Number(process.env.BUN_SOCKET_FUZZ_SEED ?? 0x5e1d) >>> 0 || 1;
  function makePrng(s: number) {
    return () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 0x1_0000_0000;
    };
  }

  test.concurrent(
    "randomized short-send sizes during streaming response deliver intact (subprocess server)",
    async () => {
      const rand = makePrng(seed);
      const bodyLen = 4 * 1024;

      const fixture = /* js */ `
      const http = require("node:http");
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const body = Buffer.alloc(${bodyLen}, 0x71);
      const server = http.createServer((req, res) => {
        res.on("error", () => {});
        const url = new URL(req.url, "http://x");
        const bytes = Number(url.searchParams.get("bytes"));
        const after = Number(url.searchParams.get("after"));
        fault.set({ syscall: "send", action: "short", bytes, after, repeat: -1 });
        fault.set({ syscall: "writev", action: "short", bytes, after, repeat: -1 });
        res.writeHead(200, { "content-length": String(body.length) });
        res.end(body);
        res.on("close", () => fault.clear());
      });
      server.listen(0, "127.0.0.1", () => {
        console.log(server.address().port);
      });
      process.on("SIGTERM", () => server.close(() => process.exit(0)));
    `;

      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1" },
        stderr: "pipe",
        stdout: "pipe",
      });
      const reader = proc.stdout.getReader();
      let portLine = "";
      while (!portLine.includes("\n")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("server exited before printing port: " + (await proc.stderr.text()));
        portLine += new TextDecoder().decode(value);
      }
      reader.releaseLock();
      const port = Number(portLine.trim());

      const stderrPromise = proc.stderr.text();
      const results: Array<{ bytes: number; after: number; got: number }> = [];
      let loopError: unknown;
      try {
        for (let i = 0; i < 8; i++) {
          const bytes = 1 + Math.floor(rand() * 64);
          const after = Math.floor(rand() * 4);
          const got = await new Promise<number>((resolve, reject) => {
            const req = http.get({ port, host: "127.0.0.1", path: `/?bytes=${bytes}&after=${after}` }, res => {
              let n = 0;
              res.on("data", c => (n += c.length));
              res.on("end", () => resolve(n));
              res.on("error", reject);
            });
            req.on("error", reject);
          });
          results.push({ bytes, after, got });
        }
      } catch (e) {
        loopError = e;
      }
      proc.kill("SIGTERM");
      await proc.exited;
      const stderr = await stderrPromise;
      if (loopError) throw new Error(`${loopError}\nserver stderr:\n${stderr}`);
      expect({ results, stderr }).toEqual({
        results: results.map(({ bytes, after }) => ({ bytes, after, got: bodyLen })),
        stderr: "",
      });
    },
  );
});
