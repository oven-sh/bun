import { drainMicrotasks } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls as tlsCert } from "harness";
import http2 from "node:http2";
import tls from "node:tls";
import {
  F,
  H2Result,
  RawH2,
  T,
  baseHeaders,
  connectH2,
  decodeStatus,
  frame,
  hpackLiteral,
  request,
  sha256,
  startFixture,
} from "./serve-http2-helpers";

const fetchH3 = (port: number, path: string, init: RequestInit = {}) =>
  fetch(`https://127.0.0.1:${port}${path}`, {
    ...init,
    protocol: "http3",
    tls: { rejectUnauthorized: false },
  } as RequestInit);

describe("Bun.serve http2 + http3 on one port", () => {
  test("fetch, static and file routes over both; alt-svc advertised on h2; reload; stop with a stream open on each", async () => {
    await using fx = await startFixture({ tls: true, http3: true });
    const session = await connectH2(fx.port, true);
    const h2hello = await request(session, { ":path": "/hello" });
    expect(h2hello.body.toString()).toBe("hello");
    expect(String(h2hello.headers["alt-svc"] ?? "")).toContain("h3=");
    expect(await (await fetchH3(fx.port, "/hello")).text()).toBe("hello");
    expect((await request(session, { ":path": "/static" })).body.toString()).toBe("from-static-route");
    expect(await (await fetchH3(fx.port, "/static")).text()).toBe("from-static-route");
    const size = 3 * 1024 * 1024 + 17;
    expect((await request(session, { ":path": "/file-route" })).body.length).toBe(size);
    expect((await (await fetchH3(fx.port, "/file-route")).arrayBuffer()).byteLength).toBe(size);
    expect((await request(session, { ":path": "/api/7" })).body.toString()).toBe("id=7");
    expect(await (await fetchH3(fx.port, "/api/7")).text()).toBe("id=7");
    // reload swaps routes on both mux apps
    expect((await request(session, { ":path": "/reload" })).body.toString()).toBe("reloaded");
    expect((await request(session, { ":path": "/reloaded-route" })).body.toString()).toBe("after-reload");
    expect(await (await fetchH3(fx.port, "/reloaded-route")).text()).toBe("after-reload");
    // graceful stop with one stream open on each transport: h2's is ahead of /stop on its connection, h3's has answered
    const closed = new Promise<void>(r => session.once("close", () => r()));
    const open2 = request(session, { ":path": "/open-until-stop" });
    const open3 = await fetchH3(fx.port, "/open-until-stop");
    expect((await request(session, { ":path": "/stop" })).body.toString()).toBe("stopping");
    expect((await open2).body.toString()).toBe("open,stopped");
    expect(await open3.text()).toBe("open,stopped");
    await closed;
  }, 30000);

  test("http1: false with both h2 and h3", async () => {
    await using fx = await startFixture({ tls: true, http3: true, http1: false });
    const session = await connectH2(fx.port, true);
    expect((await request(session, { ":path": "/hello" })).body.toString()).toBe("hello");
    expect(await (await fetchH3(fx.port, "/hello")).text()).toBe("hello");
    const h1 = await fetch(`https://127.0.0.1:${fx.port}/hello`, { tls: { rejectUnauthorized: false } }).then(
      r => "status:" + r.status,
      e => "error",
    );
    expect(h1).toBe("error");
    session.close();
  });
});

// The first chunk stalls, so the writable callback calls the second pull(), which releases every ref on
// the request but the callback's own. Only an optimized build can fold that ref away.
describe.each([true, false])("a request outlives the writable callback it ends in (development: %p)", development => {
  // More than the initial HTTP/2 window, and several QUIC congestion windows.
  const chunk = Buffer.alloc(1024 * 1024, "0123456789a");

  async function readH2(port: number, secure: boolean, onStalled: () => void) {
    const raw = await RawH2.connect(port, secure);
    try {
      raw.headers(1, baseHeaders("/"));
      await raw.waitFor(f => f.type === T.DATA && f.streamId === 1);
      onStalled();
      const increment = Buffer.alloc(4);
      increment.writeUInt32BE(chunk.length);
      raw.write(frame(T.WINDOW_UPDATE, 0, 0, increment));
      raw.write(frame(T.WINDOW_UPDATE, 0, 1, increment));
      return await raw.body(1);
    } finally {
      raw.close();
    }
  }

  async function readH3(port: number, _secure: boolean, onStalled: () => void) {
    const res = await fetchH3(port, "/");
    onStalled();
    return await res.bytes();
  }

  test.each([
    ["h2", true, readH2],
    ["h2c", false, readH2],
    ["h3", true, readH3],
  ] as const)("%s", async (_name, secure, read) => {
    let pulls = 0;
    let pullsWhileStalled: number | undefined;
    let pendingInCallback: number | undefined;
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      development,
      tls: secure ? tlsCert : undefined,
      http2: true,
      http3: secure,
      fetch: () =>
        new Response(
          new ReadableStream(
            {
              pull(controller) {
                if (++pulls === 1) return controller.enqueue(chunk);
                controller.close();
                drainMicrotasks();
                pendingInCallback = server.pendingRequests;
              },
            },
            { highWaterMark: 0 },
          ),
        ),
    });

    const body = await read(server.port!, secure, () => (pullsWhileStalled = pulls));
    expect({ pullsWhileStalled, pendingInCallback, pendingAfter: server.pendingRequests, body: sha256(body) }).toEqual({
      pullsWhileStalled: 1,
      pendingInCallback: 1,
      pendingAfter: 0,
      body: sha256(chunk),
    });
  });
});

describe.concurrent("Bun.serve http2 lifecycle", () => {
  test("graceful stop: GOAWAY, in-flight stream completes, process exits", async () => {
    await using fx = await startFixture({ tls: true });
    const session = await connectH2(fx.port, true);
    const goaway = new Promise<number>(resolve => session.on("goaway", code => resolve(code)));
    const slow = request(session, { ":path": "/slow?ms=200" });
    await request(session, { ":path": "/hello" });
    const stopped = await request(session, { ":path": "/stop" });
    expect(stopped.body.toString()).toBe("stopping");
    expect(await goaway).toBe(0);
    expect((await slow).body.toString()).toBe("slow");
    // No new streams are accepted after GOAWAY; the server closes the drained connection.
    await new Promise<void>(r => (session.closed ? r() : session.once("close", () => r())));
  });

  test("idleTimeout closes a silent connection; server.timeout(req, 0) exempts it", async () => {
    // usockets ticks timeouts in 4 s steps, so this test needs real seconds.
    await using fx = await startFixture({ tls: false, idleTimeout: 2 });
    const idle = await connectH2(fx.port, false);
    const idleClosed = new Promise<void>(r => idle.once("close", () => r()));
    const busy = await connectH2(fx.port, false);
    const kept = request(busy, { ":path": "/keepalive?ms=9000" });
    await idleClosed;
    expect((await kept).body.toString()).toBe("kept");
    expect(fx.stderr()).not.toContain("KEEPALIVE-ABORTED");
    busy.close();
  }, 30000);

  test("graceful stop closes a connection whose last stream ends outside a socket event", async () => {
    await using fx = await startFixture({ tls: false });
    const session = await connectH2(fx.port, false);
    const closed = new Promise<void>(r => session.once("close", () => r()));
    const slow = request(session, { ":path": "/slow?ms=300" });
    expect((await request(session, { ":path": "/stop" })).body.toString()).toBe("stopping");
    expect((await slow).body.toString()).toBe("slow");
    // The timer-resolved response retired the last stream from a JS callback;
    // the server must still notice the drained GOAWAY'd connection and close it.
    await closed;
  });

  test("graceful stop: GOAWAY carries the last processed stream id; later streams get nothing and their DATA is tolerated", async () => {
    await using fx = await startFixture({ tls: false });
    const raw = await RawH2.connect(fx.port, false);
    await raw.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) !== 0);
    raw.headers(1, baseHeaders("/slow?ms=300"));
    raw.headers(3, baseHeaders("/stop"));
    const g = await raw.goaway();
    expect(g.code).toBe(0);
    expect(g.lastStreamId).toBe(3);
    raw.headers(5, baseHeaders("/echo", "POST"), F.END_HEADERS);
    raw.write(frame(T.DATA, 0, 5, Buffer.alloc(16384)));
    raw.write(frame(T.DATA, F.END_STREAM, 5, Buffer.alloc(16384)));
    expect((await raw.body(3)).toString()).toBe("stopping");
    expect((await raw.body(1)).toString()).toBe("slow");
    await raw.waitForClose();
    expect(raw.frames.some(f => f.streamId === 5)).toBe(false);
    expect(raw.frames.filter(f => f.type === T.GOAWAY).every(f => f.payload.readUInt32BE(4) === 0)).toBe(true);
    raw.close();
  });

  test("a paused (slowly read) request body does not idle out the connection", async () => {
    // usockets ticks timeouts in 4 s steps, so this needs real seconds.
    await using fx = await startFixture({ tls: false, idleTimeout: 2 });
    const session = await connectH2(fx.port, false);
    const res = await new Promise<H2Result>((resolve, reject) => {
      const r = session.request({ ":path": "/slow-read?ms=700", ":method": "POST" }, { endStream: false });
      const chunks: Buffer[] = [];
      let headers: http2.IncomingHttpHeaders = {};
      r.on("response", h => (headers = h));
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => resolve({ status: Number(headers[":status"]), headers, body: Buffer.concat(chunks) }));
      r.on("error", reject);
      // 12 × 512 KB; at 700 ms per delivered chunk the stream sits paused
      // (window closed) for well over idleTimeout in total.
      let i = 0;
      const next = () => (i++ < 12 ? r.write(Buffer.alloc(512 * 1024), next) : r.end());
      next();
    });
    expect(res.body.toString()).toBe(String(12 * 512 * 1024));
    session.close();
  }, 40000);

  // usockets ticks timeouts every 4 s and idleTimeout rounds to ticks, so 8 s
  // (two ticks) with keepalive traffic every 2 s is the smallest setting that
  // separates "refreshed the timer" from "did not".
  for (const [name, keepalive] of [
    ["PING", (raw: RawH2) => raw.write(frame(T.PING, 0, 0, Buffer.from("keepaliv")))],
    // An open POST sending empty non-final DATA frames.
    ["empty DATA", (raw: RawH2) => raw.write(frame(T.DATA, 0, 101))],
    // One byte on the wire, all of it padding.
    ["padded empty DATA", (raw: RawH2) => raw.write(frame(T.DATA, F.PADDED, 101, Buffer.from([0])))],
  ] as const) {
    test(`${name} frames do not keep a connection alive whose streams are all stalled at a zero window`, async () => {
      await using fx = await startFixture({ tls: false, idleTimeout: 8 });
      const stalled = await RawH2.connect(fx.port, false, { settings: Buffer.from([0, 4, 0, 0, 0, 0]) }); // INITIAL_WINDOW_SIZE = 0
      await stalled.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) !== 0);
      for (let i = 0, id = 1; i < 8; i++, id += 2) stalled.headers(id, baseHeaders("/big"));
      stalled.write(frame(T.HEADERS, F.END_HEADERS, 101, hpackLiteral(baseHeaders("/echo", "POST"))));
      await stalled.waitFor(f => f.type === T.HEADERS && f.streamId === 15);
      // Control: a connection making real progress every 2 s on the same server outlives it.
      const live = await RawH2.connect(fx.port, false);
      let liveId = 1;
      const t0 = Date.now();
      const tick = setInterval(() => {
        if (!stalled.closed) keepalive(stalled);
        if (!live.closed) {
          live.headers(liveId, baseHeaders("/hello"));
          liveId += 2;
        }
      }, 2000);
      try {
        await stalled.waitForClose();
        expect(Date.now() - t0).toBeLessThan(20000);
        expect(stalled.frames.some(f => f.type === T.GOAWAY)).toBe(true);
        expect(live.closed).toBe(false);
      } finally {
        clearInterval(tick);
        stalled.close();
        live.close();
      }
    }, 40000);
  }

  test("server.timeout(req, n) on h2 is per connection: the most permissive open request wins", async () => {
    await using fx = await startFixture({ tls: false, idleTimeout: 4 });
    const session = await connectH2(fx.port, false);
    // 30 s is set first, then 1 s; both sleep 6 s. Max-wins keeps the
    // connection; last-wins, min-wins or a no-op would all close it at the 4 s tick.
    const a = request(session, { ":path": "/t?s=30&ms=6000" });
    await new Promise<void>(r => setTimeout(r, 100));
    const b = request(session, { ":path": "/t?s=1&ms=6000" });
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.body.toString(), rb.body.toString()]).toEqual(["t30", "t1"]);
    session.close();
  }, 40000);

  // Same two shapes serve.test.ts has for HTTP/1: stop(true) synchronously
  // inside the handler, and stop(true) between two awaits; each over a GET and
  // a POST whose body is still arriving.
  for (const shape of ["sync", "after-await"] as const) {
    for (const method of ["GET", "POST"] as const) {
      test(`server.stop(true) from inside an h2 handler (${shape}, ${method}) lets the process exit`, async () => {
        const src = `
          const server = Bun.serve({
            port: 0,
            http2: true,
            idleTimeout: 30,
            error() { return new Response("error", { status: 500 }); },
            async fetch(req, server) {
              ${shape === "after-await" ? "await Bun.sleep(20);" : ""}
              server.stop(true);
              ${shape === "after-await" ? "await Bun.sleep(20);" : ""}
              return new Response("bye");
            },
          });
          const http2 = require("node:http2");
          const s = http2.connect("http://127.0.0.1:" + server.port);
          s.on("error", () => {});
          const r = s.request({ ":path": "/", ":method": ${JSON.stringify(method)} }, { endStream: ${method === "GET"} });
          r.on("error", () => {});
          r.on("response", () => {});
          r.resume();
          ${method === "POST" ? 'r.write(Buffer.alloc(100000)); setTimeout(() => { try { r.end("x"); } catch {} }, 50);' : ""}
          r.on("close", () => s.close());
        `;
        await using proc = Bun.spawn({ cmd: [bunExe(), "-e", src], env: bunEnv, stdout: "inherit", stderr: "pipe" });
        const [stderr, code] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(stderr).not.toContain("error:");
        expect(code).toBe(0);
      }, 20000);
    }
  }

  test("server.timeout(req, n) on h2: once the more permissive request ends, the remaining one's budget applies", async () => {
    await using fx = await startFixture({ tls: false }); // idleTimeout 30
    const session = await connectH2(fx.port, false);
    const closed = new Promise<void>(r => session.once("close", () => r()));
    // A keeps the 30 s default and answers after 1.5 s; B, opened while A is in
    // flight, asks for 1 s and would answer after 60 s. While both are open the
    // 30 s wins. Once A has retired, B's 1 s is the connection's budget: the
    // server idles it out at the next 4 s tick, not 30 s later.
    const a = request(session, { ":path": "/slow?ms=1500" });
    const pending = request(session, { ":path": "/t?s=1&ms=60000" }).catch(e => e);
    expect((await a).body.toString()).toBe("slow");
    const t0 = Date.now();
    await closed;
    expect(Date.now() - t0).toBeLessThan(15000);
    const result = await pending;
    expect(result instanceof Error ? NaN : result.status).toBeNaN();
  }, 30000);

  test("--max-http-header-size applies to h2 like HTTP/1.1", async () => {
    await using fx = await startFixture({ tls: false, execArgv: ["--max-http-header-size=4096"] });
    const big = Buffer.alloc(8192, "c").toString();
    const h1 = await fetch(`http://127.0.0.1:${fx.port}/hello`, { headers: { "x-big": big } });
    expect(h1.status).toBe(431);
    const raw = await RawH2.connect(fx.port, false);
    raw.headers(1, [...baseHeaders("/hello"), ["x-big", big]]);
    const h = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
    expect(decodeStatus(h.payload)).toBe(431);
    raw.headers(3, baseHeaders("/hello"));
    expect((await raw.body(3)).toString()).toBe("hello");
    raw.close();
  });

  test("a name and its value may take 64 KiB when --max-http-header-size allows for it", async () => {
    await using fx = await startFixture({ tls: false, execArgv: ["--max-http-header-size=100000"] });
    const field = (length: number): [string, string] => ["x-big", Buffer.alloc(length - 5, "c").toString()];
    const raw = await RawH2.connect(fx.port, false);
    raw.headers(1, [...baseHeaders("/hello"), field(65536)]);
    expect((await raw.body(1)).toString()).toBe("hello");
    raw.headers(3, [...baseHeaders("/hello"), field(65537)]);
    expect(await raw.goaway()).toEqual({ lastStreamId: 1, code: 11 });
    raw.close();
  });

  test("stop(true) sends GOAWAY before closing", async () => {
    await using fx = await startFixture({ tls: false });
    const raw = await RawH2.connect(fx.port, false);
    await raw.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) !== 0);
    raw.headers(1, baseHeaders("/abort"));
    await new Promise<void>(r => setImmediate(r));
    fx.proc.stdin.end();
    await raw.waitForClose();
    expect(raw.frames.some(f => f.type === T.GOAWAY)).toBe(true);
    await fx.proc.exited;
    raw.close();
  });

  test("idle timer is re-armed after a request that was exempted from it", async () => {
    await using fx = await startFixture({ tls: false, idleTimeout: 2 });
    const session = await connectH2(fx.port, false);
    const closed = new Promise<number>(r => session.once("close", () => r(Date.now())));
    // /keepalive sets server.timeout(req, 0) for its duration; once it's done the
    // connection's idle timeout must apply again.
    expect((await request(session, { ":path": "/keepalive?ms=5000" })).body.toString()).toBe("kept");
    const tDone = Date.now();
    expect((await closed) - tDone).toBeLessThan(15000);
  }, 40000);

  test("h2 is not negotiated below TLS 1.2; a TLS 1.2 client offering only ECDHE-RSA-AES128-GCM-SHA256 works", async () => {
    await using fx = await startFixture({ tls: true });
    const old = await new Promise<string>(resolve => {
      const s = tls.connect(
        {
          port: fx.port,
          host: "127.0.0.1",
          maxVersion: "TLSv1.1",
          minVersion: "TLSv1",
          ALPNProtocols: ["h2"],
          rejectUnauthorized: false,
        },
        () => resolve("connected:" + s.alpnProtocol),
      );
      s.on("error", e => resolve("error"));
    });
    expect(old).toBe("error");
    const sock = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const s = tls.connect(
        {
          port: fx.port,
          host: "127.0.0.1",
          maxVersion: "TLSv1.2",
          ciphers: "ECDHE-RSA-AES128-GCM-SHA256",
          ALPNProtocols: ["h2"],
          rejectUnauthorized: false,
        },
        () => resolve(s),
      );
      s.on("error", reject);
    });
    expect(sock.alpnProtocol).toBe("h2");
    sock.destroy();
  });

  test("stop(true) with open streams aborts them and closes connections", async () => {
    await using fx = await startFixture({ tls: false });
    const session = await connectH2(fx.port, false);
    const pending = request(session, { ":path": "/abort" }).catch(e => e);
    await request(session, { ":path": "/hello" });
    const closed = new Promise<void>(r => session.on("close", () => r()));
    fx.proc.stdin.end();
    await closed;
    // The stream never got a response: node surfaces the abrupt close either
    // as a stream error or as an end with no HEADERS; both have no :status.
    const result = await pending;
    expect(result instanceof Error ? NaN : result.status).toBeNaN();
    await fx.proc.exited;
    expect(fx.stderr()).toContain("ABORTED");
    expect(fx.proc.exitCode).toBe(0);
  });

  test("client disconnect with many open streams", async () => {
    await using fx = await startFixture({ tls: true });
    for (let round = 0; round < 3; round++) {
      const session = await connectH2(fx.port, true);
      for (let i = 0; i < 20; i++) {
        const r = session.request({ ":path": "/abort" });
        r.on("error", () => {});
      }
      await request(session, { ":path": "/hello" });
      session.destroy();
    }
    const session = await connectH2(fx.port, true);
    expect((await request(session, { ":path": "/hello" })).body.toString()).toBe("hello");
    while ((fx.stderr().match(/ABORTED/g) ?? []).length < 60) {
      await request(session, { ":path": "/hello" });
    }
    session.close();
  });

  test("maxRequestBodySize applies without content-length", async () => {
    using dir = tempDir("serve-http2-maxbody", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const server = Bun.serve({
          port: 0, http2: true, maxRequestBodySize: 1000,
          async fetch(req) { try { return new Response(String((await req.arrayBuffer()).byteLength)); } catch (e) { return new Response("too large", { status: 413 }); } },
        });
        console.log(server.port);
        process.stdin.on("end", () => process.exit(0)); process.stdin.resume();`,
      ],
      env: bunEnv,
      cwd: String(dir),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
    });
    const reader = proc.stdout.getReader();
    let line = "";
    while (!line.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("server exited before printing its port");
      line += new TextDecoder().decode(value);
    }
    const port = Number(line.trim());
    const raw = await RawH2.connect(port, false);
    await raw.waitFor(f => f.type === T.SETTINGS);
    raw.headers(1, baseHeaders("/", "POST"), F.END_HEADERS);
    raw.write(frame(T.DATA, 0, 1, Buffer.alloc(800)));
    raw.write(frame(T.DATA, F.END_STREAM, 1, Buffer.alloc(800)));
    const h = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
    expect(decodeStatus(h.payload)).toBe(413);
    raw.close();
    // Fresh connection so `:status: 413` isn't served from the HPACK dynamic table.
    const raw2 = await RawH2.connect(port, false);
    await raw2.waitFor(f => f.type === T.SETTINGS);
    raw2.headers(1, [...baseHeaders("/", "POST"), ["content-length", "5000"]], F.END_HEADERS);
    const h2 = await raw2.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
    expect(decodeStatus(h2.payload)).toBe(413);
    raw2.close();
    proc.stdin.end();
    await proc.exited;
  });
});

describe("Bun.serve http2 responses", () => {
  // On its own: what another test closes meanwhile would be reused first.
  test("requestIP() is null once the connection has closed", async () => {
    const options = { hostname: "127.0.0.1", socket: { data() {} } };
    using other = Bun.listen({ ...options, port: 0 });
    let address: unknown;
    const sockets: Promise<Bun.Socket>[] = [];
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      http2: true,
      fetch(req, server) {
        server.stop(true);
        // They get the descriptors that were just closed.
        for (let i = 0; i < 4; i++) sockets.push(Bun.connect({ ...options, port: other.port }));
        address = server.requestIP(req);
        return new Response();
      },
    });
    const raw = await RawH2.connect(server.port!, false);
    raw.headers(1, baseHeaders("/"));
    await raw.waitForClose();
    for (const socket of await Promise.all(sockets)) socket.terminate();
    expect(address).toBeNull();
  });

  function spawnServer(setup: string, fetch: string, secure = false) {
    return Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `${setup}
        const options = { port: 0, hostname: "127.0.0.1", http2: true, idleTimeout: 0 };
        console.log(Bun.serve({ ...options, tls: ${secure ? JSON.stringify(tlsCert) : undefined}, fetch(req) { ${fetch} } }).port);`,
      ],
      // One timer less to wake the event loop by chance.
      env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
      stdout: "pipe",
      stderr: "inherit",
    });
  }

  async function portOf(proc: ReturnType<typeof spawnServer>) {
    let line = "";
    for await (const chunk of proc.stdout) {
      line += new TextDecoder().decode(chunk);
      if (line.includes("\n")) return Number(line);
    }
    throw new Error("server exited before printing its port");
  }

  /** `schedule` calls `send`. */
  const spawnWithOpenStreams = (write: "enqueue" | "write", schedule: string) =>
    spawnServer(
      `const streams = [];
      const begin = c => (streams.push(c), c.${write}("first"), new Promise(() => {}));
      const source = { enqueue: { pull: begin }, write: { type: "direct", pull: begin } }.${write};
      const send = () => streams.forEach(c => c.${write}("second"));`,
      `if (req.method === "GET") return new Response(new ReadableStream(source));
      ${schedule};
      return new Response();`,
    );

  async function expectBothChunks(port: number, count: number) {
    const raw = await RawH2.connect(port, false);
    const ids = Array.from({ length: count }, (_, i) => 1 + 2 * i);
    const everyStreamGot = (text: string) =>
      Promise.all(
        ids.map(id => raw.waitFor(f => f.type === T.DATA && f.streamId === id && String(f.payload) === text)),
      );
    for (const id of ids) raw.headers(id, baseHeaders("/"));
    await everyStreamGot("first");
    raw.headers(1 + 2 * count, baseHeaders("/", "POST"));
    await everyStreamGot("second");
    raw.close();
    const chunksOf = (id: number) =>
      raw.frames.filter(f => f.type === T.DATA && f.streamId === id).map(f => String(f.payload));
    expect(ids.map(chunksOf)).toEqual(ids.map(() => ["first", "second"]));
  }

  test.concurrent.each([1, 2, 50])("chunks for %d open streams are sent before the next callback", async count => {
    // The event loop does not get another turn.
    await using proc = spawnWithOpenStreams(
      "enqueue",
      `setImmediate(send);
      setImmediate(() => {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
        process.kill(process.pid, "SIGKILL");
      })`,
    );
    await expectBothChunks(await portOf(proc), count);
  });

  // On Windows the exit resets the connection, which can discard what the client has not read yet.
  test.concurrent.skipIf(isWindows)("chunks for open streams are sent before process.exit()", async () => {
    await using proc = spawnWithOpenStreams("write", "setImmediate(() => (send(), process.exit()))");
    await expectBothChunks(await portOf(proc), 3);
    expect(await proc.exited).toBe(0);
  });

  /** The largest windows and frames of 256 KiB, so that it has nothing to send while it reads. */
  async function connectWithWideWindows(proc: ReturnType<typeof spawnServer>) {
    const settings = Buffer.from([0, 4, 0x7f, 0xff, 0xff, 0xff, 0, 5, 0, 4, 0, 0]);
    const raw = await RawH2.connect(await portOf(proc), false, { settings });
    raw.write(frame(T.WINDOW_UPDATE, 0, 0, Buffer.from([0x7f, 0xff, 0, 0])));
    return raw;
  }

  test.concurrent.each([
    ["pull()", "new ReadableStream({ pull: c => (left ? c.enqueue(next()) : c.close()) })"],
    [
      "write()",
      `new ReadableStream({ type: "direct", async pull(c) { while (left) await c.write(next()); c.close(); } })`,
    ],
    ["a generator", "(async function* () { while (left) yield next(); })()"],
  ])("a body from %s goes on when the client has nothing to send", async (_, body) => {
    const [size, count, pattern] = [256 * 1024, 40, "abcdefghijklmnopqrstuvwxyz0123456789_"];
    await using proc = spawnServer(
      `let left = ${count}, stalls = 0, last = Infinity;
      // Views, because the collector wakes the event loop too.
      const bytes = Buffer.alloc(${size + count}, "${pattern}");
      function next() {
        // A stall lasts until the timer of the Date header fires, which is once a second.
        if (performance.now() - last > 500) stalls++;
        last = performance.now();
        return bytes.subarray(left, left-- + ${size});
      }`,
      `return new Response(left ? ${body} : String(stalls));`,
    );
    const raw = await connectWithWideWindows(proc);
    raw.headers(1, baseHeaders("/"));
    const received = await raw.body(1);
    raw.headers(3, baseHeaders("/"));
    const stalls = Number(await raw.body(3));
    raw.close();
    const bytes = Buffer.alloc(size + count, pattern);
    const chunks = Array.from({ length: count }, (_, i) => bytes.subarray(count - i, count - i + size));
    expect(received.equals(Buffer.concat(chunks))).toBe(true);
    expect(stalls).toBeLessThan(4);
  });

  test.concurrent("a response that ends with its request unread does not hold back later ones", async () => {
    await using proc = spawnServer(
      `const both = Promise.withResolvers();
      let count = 0;`,
      `if (++count === 2) setImmediate(both.resolve);
      if (count > 2) return Bun.sleep(1).then(() => new Response("later"));
      const size = count === 1 ? 300 * 1024 : 900 * 1024;
      return both.promise.then(() => new Response(new Uint8Array(size)));`,
    );
    const raw = await connectWithWideWindows(proc);
    raw.headers(1, baseHeaders("/", "POST"), F.END_HEADERS);
    raw.headers(3, baseHeaders("/"));
    const lengths = [(await raw.body(1)).length, (await raw.body(3)).length];
    raw.headers(5, baseHeaders("/"));
    const later = String(await raw.body(5));
    raw.close();
    expect({ lengths, later }).toEqual({ lengths: [300 * 1024, 900 * 1024], later: "later" });
  });

  test.concurrent.each([false, true])(
    "a response is sent when another one ends with its request unread (TLS: %p)",
    async secure => {
      await using proc = spawnServer(
        `const waiting = Promise.withResolvers();`,
        `if (req.method === "GET") return waiting.promise.then(() => new Response());
      req.text().catch(waiting.resolve);
      return new Response((async function* () { yield "bye"; })());`,
        secure,
      );
      const raw = await RawH2.connect(await portOf(proc), secure, { settings: Buffer.from([0, 4, 0, 0, 0, 0]) });
      raw.headers(1, baseHeaders("/"));
      raw.headers(3, baseHeaders("/", "POST"), F.END_HEADERS);
      await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 3);
      raw.write(frame(T.WINDOW_UPDATE, 0, 3, Buffer.from([0, 0, 0, 3])));
      const { flags } = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
      const body = String(await raw.body(3));
      raw.close();
      expect({ flags, body }).toEqual({ flags: F.END_HEADERS | F.END_STREAM, body: "bye" });
    },
  );

  test.concurrent("a body goes on when another response ends with its request unread", async () => {
    await using proc = spawnServer(
      `const both = Promise.withResolvers();
      let count = 0;`,
      `if (++count === 2) setImmediate(both.resolve);
      const chunks = count === 1 ? [..."abcd"].map(fill => Buffer.alloc(256 * 1024, fill)) : ["e"];
      async function pull(c) {
        await both.promise;
        for (const chunk of chunks) await c.write(chunk);
        c.close();
      }
      return new Response(new ReadableStream({ type: "direct", pull }));`,
    );
    const raw = await connectWithWideWindows(proc);
    raw.headers(1, baseHeaders("/"));
    raw.headers(3, baseHeaders("/", "POST"), F.END_HEADERS);
    const bodies = [sha256(await raw.body(1)), String(await raw.body(3))];
    raw.close();
    expect(bodies).toEqual([sha256(Buffer.concat([..."abcd"].map(fill => Buffer.alloc(256 * 1024, fill)))), "e"]);
  });
});
