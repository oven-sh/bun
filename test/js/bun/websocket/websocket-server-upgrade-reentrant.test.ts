import { expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";

// server.upgrade(req, opts) reads opts.data / opts.headers via property
// access, which can invoke user getters. A getter that calls
// server.upgrade(req) again on the same request used to perform a second
// upgrade on a uws response that had already been converted into a
// WebSocket, double-deref'ing the RequestContext in the process.

// server.upgrade() reads Sec-WebSocket-Key/Protocol/Extensions from
// req.headers via FetchHeaders::fastGet, which returns a ZigString that
// BORROWS from the header map entry's StringImpl. It then invokes the
// opts.data / opts.headers getters (arbitrary user JS) before using those
// borrowed slices in the actual upgrade. A getter that mutates req.headers
// frees the backing StringImpl, and the subsequent resp.upgrade() read
// freed memory.
//
// WTF::StringImpl is allocated via bmalloc, which is not ASAN-instrumented by
// default. On Linux, `Malloc=1` makes bmalloc route through the system allocator
// so ASAN observes the free and flags the use-after-free in
// uWS::HttpResponse::upgrade(). We only do this on Linux: on Windows the
// bmalloc system-heap path crashes (SIGILL on aarch64), and with WTF allocations
// going through system malloc LeakSanitizer starts reporting pre-existing
// process-lifetime WebKit singletons, so we also disable LSan for the subprocess.
// On non-Linux platforms the test still verifies the upgrade completes
// successfully — regressions are caught by the Linux ASAN lane.
test("server.upgrade() clones Sec-WebSocket-* from request.headers before running option getters", async () => {
  using dir = tempDir("ws-upgrade-header-uaf", {
    "index.ts": `
      const server = Bun.serve({
        port: 0,
        fetch(req, server) {
          // Materialize the JS FetchHeaders so server.upgrade() reads the
          // Sec-WebSocket-* values from it (the borrowed-StringImpl path)
          // rather than from the raw uWS request buffer.
          req.headers.get("sec-websocket-key");

          const ok = server.upgrade(req, {
            get data() {
              // Drop the sole ref on the StringImpl that sec_websocket_key /
              // protocol / extensions were borrowed from. Without the fix,
              // the subsequent resp.upgrade() reads these freed bytes.
              req.headers.set("sec-websocket-key", "overwritten-overwritten-overwritten");
              req.headers.set("sec-websocket-protocol", "overwritten-overwritten-overwritten");
              req.headers.set("sec-websocket-extensions", "overwritten-overwritten-overwritten");
              return undefined;
            },
          });
          if (!ok) return new Response("no upgrade", { status: 500 });
        },
        websocket: {
          open(ws) {
            ws.send("hello");
          },
          message() {},
          close() {},
        },
      });

      const ws = new WebSocket(server.url.href.replace("http", "ws"), "chat");
      const got = await new Promise<string>((resolve, reject) => {
        ws.onmessage = e => {
          resolve(String(e.data));
          ws.close();
        };
        ws.onerror = () => reject(new Error("ws error"));
        ws.onclose = e => {
          if (e.code !== 1000 && e.code !== 1005) reject(new Error("ws closed: " + e.code + " " + e.reason));
        };
      });
      console.log("got=" + got);
      server.stop(true);
      process.exit(0);
    `,
  });

  const env: Record<string, string | undefined> = { ...bunEnv };
  if (isLinux) {
    // Route bmalloc through the system heap so ASAN sees StringImpl frees.
    env.Malloc = "1";
    // Skip symbolization so an ASAN abort (the pre-fix behaviour) exits
    // promptly; disable LSan because routing WTF allocations through system
    // malloc makes pre-existing process-lifetime WebKit singletons visible
    // to LeakSanitizer at exit.
    env.ASAN_OPTIONS = [bunEnv.ASAN_OPTIONS, "symbolize=0", "detect_leaks=0"].filter(Boolean).join(":");
  }

  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.ts"],
    env,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toContain("got=hello");
  expect(exitCode).toBe(0);
});

for (const via of ["data", "headers"] as const) {
  test(`server.upgrade() is safe against re-entrant upgrade from options.${via} getter`, async () => {
    using dir = tempDir("ws-upgrade-reentrant", {
      "index.ts": `
        let opens = 0;
        const server = Bun.serve({
          port: 0,
          fetch(req, server) {
            let once = false;
            const outer = server.upgrade(req, {
              get ${via}() {
                if (!once) {
                  once = true;
                  const inner = server.upgrade(req);
                  console.log("inner=" + inner);
                }
                return ${via === "data" ? "{ tag: 'outer' }" : "undefined"};
              },
            });
            console.log("outer=" + outer);
            if (!outer) return new Response("no upgrade");
          },
          websocket: {
            open(ws) {
              opens++;
              ws.send("hello");
            },
            message(ws) {
              ws.close();
            },
            close() {},
          },
        });

        const ws = new WebSocket(server.url.href.replace("http", "ws"));
        await new Promise<void>((resolve, reject) => {
          ws.onopen = () => ws.send("ping");
          ws.onmessage = () => {
            ws.close();
            resolve();
          };
          ws.onerror = (e) => reject(new Error("ws error"));
          ws.onclose = () => resolve();
        });

        console.log("opens=" + opens);
        server.stop(true);
        process.exit(0);
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    // The inner (re-entrant) upgrade consumes the request; the outer call
    // must observe this and return false instead of upgrading again.
    expect(stdout).toContain("inner=true");
    expect(stdout).toContain("outer=false");
    // Exactly one WebSocket connection should have been opened.
    expect(stdout).toContain("opens=1");
    expect(exitCode).toBe(0);
  });
}

test.concurrent.each([
  ["in the tick of the request", ""],
  ["in a later tick", "await new Promise(setImmediate);"],
])("server.upgrade() nested 300 deep %s upgrades the request once", async (_, wait) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const results = [];
      let depth = 0;
      const server = Bun.serve({
        port: 0,
        async fetch(req, server) {
          ${wait}
          const options = {
            get data() {
              if (++depth < 300) results.push(server.upgrade(req, options));
            },
          };
          results.push(server.upgrade(req, options));
        },
        websocket: { open: ws => ws.send("hello"), message() {} },
      });
      const ws = new WebSocket(server.url.href.replace("http", "ws"));
      ws.onmessage = e => {
        console.log(e.data, results.length, results.lastIndexOf(true));
        ws.close();
      };
      ws.onclose = () => server.stop(true);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // Only the innermost call, which returns first, upgrades.
  expect({ stdout, stderr }).toEqual({ stdout: "hello 300 0\n", stderr: "" });
  expect(exitCode).toBe(0);
});

// When server.upgrade() runs while uws is dispatching a request, uws flags the
// connection it's parsing as upgraded. It used to set that flag for ANY upgrade
// during the dispatch, including one for a request from a different connection
// (left pending by fetch() and upgraded later from another request's handler, or
// from a microtask drained during it). uws then treated the connection being
// parsed as closed: it dropped the rest of the read buffer (pipelined requests)
// and skipped the post-parse bookkeeping.
test("server.upgrade() of another connection's pending request doesn't drop pipelined requests", async () => {
  let pendingUpgrade: { request: Request; resolve: (response: Response | undefined) => void } | undefined;
  const upgradeRequestReceived = Promise.withResolvers<void>();
  const websocketOpened = Promise.withResolvers<void>();

  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      const { pathname } = new URL(request.url);
      switch (pathname) {
        case "/ws":
          return new Promise<Response | undefined>(resolve => {
            pendingUpgrade = { request, resolve };
            upgradeRequestReceived.resolve();
          });
        case "/approve": {
          const upgraded = server.upgrade(pendingUpgrade!.request);
          pendingUpgrade!.resolve(undefined);
          return new Response(upgraded ? "approved" : "upgrade failed");
        }
        default:
          return new Response(pathname);
      }
    },
    websocket: {
      open() {
        websocketOpened.resolve();
      },
      message() {},
    },
  });

  const ws = new WebSocket(new URL("/ws", server.url).href.replace("http", "ws"));
  const websocketFailed = (event: Event) => {
    const error = new Error(`client WebSocket ${event.type}`);
    upgradeRequestReceived.reject(error);
    websocketOpened.reject(error);
  };
  ws.addEventListener("error", websocketFailed);
  ws.addEventListener("close", websocketFailed);
  await upgradeRequestReceived.promise;

  // Send both requests in one write so the parser gets the second one in the
  // same read as the one whose handler calls upgrade(). `Connection: close` on
  // the second makes the server close the connection after responding. If the
  // second request is dropped, the connection stays open instead.
  const received: Buffer[] = [];
  const connectionClosed = Promise.withResolvers<void>();
  await Bun.connect({
    hostname: server.hostname,
    port: server.port,
    socket: {
      open(socket) {
        socket.write(
          "GET /approve HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n" +
            "GET /second HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        );
      },
      data(_socket, data) {
        received.push(Buffer.from(data));
      },
      close() {
        connectionClosed.resolve();
      },
      error(_socket, error) {
        connectionClosed.reject(error);
      },
    },
  });

  await Promise.all([connectionClosed.promise, websocketOpened.promise]);
  const responses = Buffer.concat(received).toString();
  expect(responses.match(/HTTP\/1\.1 200 OK\r\n/g)).toHaveLength(2);
  expect(responses).toEndWith("\r\n\r\n/second");
  expect(responses).toContain("\r\n\r\napproved");

  ws.removeEventListener("close", websocketFailed);
  ws.close();
});

// uSockets won't adopt a socket into another context once it has sent its FIN. upgrade() used to hit
// that only after destroying the HTTP state, then constructed the WebSocket state in a socket the HTTP
// context still owned, so closing it ran the wrong destructor.
test("rejects an upgrade on a socket that was already ended", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const http = require("node:http");
      const net = require("node:net");
      const { once } = require("node:events");
      const { WebSocketServer } = require("ws");
      const wss = new WebSocketServer({ noServer: true });
      wss.on("headers", (headers, req) => req.socket.end());
      const serverSocketClosed = Promise.withResolvers();
      const server = http.createServer();
      server.on("upgrade", (req, socket) => {
        socket.on("error", () => {});
        socket.on("close", serverSocketClosed.resolve);
        wss.handleUpgrade(req, socket, Buffer.alloc(0), ws => ws.on("error", () => {}));
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const client = net.connect(server.address().port, "127.0.0.1");
      client.on("error", () => {});
      client.resume();
      client.write(
        "GET / HTTP/1.1\\r\\nHost: a\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n" +
          "Sec-WebSocket-Version: 13\\r\\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\\r\\n\\r\\n",
      );
      await once(client, "close");
      await serverSocketClosed.promise;
      server.close();
      console.log("closed");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "closed\n", stderr: "" });
  expect(exitCode).toBe(0);
});
