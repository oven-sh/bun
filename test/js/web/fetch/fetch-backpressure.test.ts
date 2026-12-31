// Receive-side backpressure: a stalled `res.body.getReader()` must stop the
// HTTP thread from buffering the entire response in memory.
import { S3Client } from "bun";
import { dlopen } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  forEachLine,
  isASAN,
  isDebug,
  isMacOS,
  isWindows,
  libcPathForDlopen,
  tempDir,
  tls,
  withoutAsanQuarantine,
} from "harness";
import { once } from "node:events";
import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { createSecureServer, type ServerHttp2Stream } from "node:http2";
import { createServer as createHttpsServer } from "node:https";
import { connect, createServer as createTcpServer } from "node:net";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStreamDefaultReader } from "node:stream/web";
import { createServer as createTlsServer } from "node:tls";
import {
  brotliCompressSync,
  createZstdCompress,
  deflateRawSync,
  deflateSync,
  gzipSync,
  constants as zlibConstants,
  zstdCompressSync,
} from "node:zlib";
import {
  Bits,
  FIXED,
  fixedDistanceCodes,
  fixedLiteralCodes,
  gzipHeader,
  header,
  putTokens,
} from "../../node/zlib/zlib-golden/write";

const CHUNK = 64 * 1024;
const COUNT = 256; // 16 MiB
const TOTAL = CHUNK * COUNT;
const PAYLOAD = Buffer.alloc(CHUNK, 65);
// BODY_HIGH_WATER_MARK (src/http/Signals.rs): what a client stages of a body nothing reads.
const MARK = 256 * 1024;

function md5(data: Uint8Array | string): string {
  return Bun.CryptoHasher.hash("md5", data, "hex");
}

// Every body here is "A" repeated. A consumer that received all of a 16 MiB one hashes to this.
const DIGEST = md5(Buffer.alloc(TOTAL, 65));

// Whether every byte of `chunk` is "A". A memcmp per 2 MiB window: a byte loop over a body in JS is
// slow in debug builds.
const A_WINDOW = Buffer.alloc(2 * 1024 * 1024, 65);
function isAllA(chunk: Uint8Array): boolean {
  const buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  for (let off = 0; off < buf.length; off += A_WINDOW.length) {
    const end = Math.min(off + A_WINDOW.length, buf.length);
    if (buf.compare(A_WINDOW, 0, end - off, off, end) !== 0) return false;
  }
  return true;
}

// Longer than any loopback buffer: tcp_rmem[2] + tcp_wmem[2] approach 256 MiB on some hosts. A
// server writes it only until the kernel stops taking bytes, and a test reads only as much of it as
// proves the pause and the resume; no test drains it.
const BIG = 16384; // 1 GiB declared
const BODY = BIG * CHUNK;

type Kind = "h1" | "h1-chunked" | "h1-gzip" | "h1-tls" | "h2" | "h3";

type Server = AsyncDisposable & {
  url: string;
  // Bytes handed to the socket so far (of the gzip stream, for h1-gzip).
  sent: () => number;
  // What `sent()` reaches once a whole body is out.
  wire: number;
  // Resolves with `sent()` once the body has stopped moving: the socket stopped taking writes past
  // its first packets (or the whole body is out), and `sent()` then held still for three samples
  // 10 ms apart. No event reports "nothing more is coming", so the second half has to sample.
  settled: () => Promise<number>;
  // `sent()` reached `n`.
  wrote: (n: number) => Promise<void>;
  // The first response's connection closed (for a body that never ends, that is the client's doing).
  closed: Promise<void>;
};

// The bookkeeping behind `Server`, shared by every transport.
function progress(wire: number) {
  let sent = 0;
  const waiters: [number, () => void][] = [];
  const blocked = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  return {
    add(n: number) {
      sent += n;
      for (let i = waiters.length; i--;) if (sent >= waiters[i][0]) waiters.splice(i, 1)[0][1]();
      if (sent >= wire) finished.resolve();
    },
    // A write that did not go through once the server is past MARK. A client holds MARK before it
    // pauses, so every server gets this far. Past it is kernel buffering; on a host without it the
    // server waits for 'drain' while the paused client waits for settled().
    block() {
      if (sent > MARK) blocked.resolve();
    },
    close: () => closed.resolve(),
    api: {
      sent: () => sent,
      wire,
      wrote: (n: number) => (sent >= n ? Promise.resolve() : new Promise<void>(resolve => waiters.push([n, resolve]))),
      closed: closed.promise,
      async settled() {
        await Promise.race([blocked.promise, finished.promise]);
        let last = -1;
        for (let stable = 0; stable < 3;) {
          await Bun.sleep(10);
          stable = sent === last ? stable + 1 : 0;
          last = sent;
        }
        return sent;
      },
    },
  };
}

// Writes `count` chunks of "A" as fast as the socket takes them.
async function serve(kind: Kind, count = COUNT): Promise<Server> {
  if (kind === "h2") {
    const p = progress(CHUNK * count);
    const srv = createSecureServer({ ...tls, allowHTTP1: false });
    const sockets = new Set<import("node:net").Socket>();
    srv.on("connection", s => {
      sockets.add(s);
      s.on("close", () => sockets.delete(s));
    });
    srv.on("stream", (stream: ServerHttp2Stream) => {
      stream.respond({ ":status": 200, "content-type": "application/octet-stream" });
      stream.on("error", () => {});
      stream.on("close", p.close);
      let i = 0;
      const push = () => {
        while (i < count) {
          i++;
          p.add(CHUNK);
          if (!stream.write(PAYLOAD)) {
            p.block();
            return void stream.once("drain", push);
          }
        }
        stream.end();
      };
      push();
    });
    srv.listen(0);
    await once(srv, "listening");
    const { port } = srv.address() as import("node:net").AddressInfo;
    return {
      url: `https://localhost:${port}/`,
      ...p.api,
      [Symbol.asyncDispose]: async () => {
        for (const s of sockets) s.destroy();
        await new Promise(r => srv.close(r));
      },
    };
  }

  if (kind === "h3") {
    const p = progress(CHUNK * count);
    const srv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls,
      http3: true,
      http1: false,
      fetch() {
        let i = 0;
        return new Response(
          new ReadableStream({
            pull(ctrl) {
              if (i++ < count) {
                p.add(CHUNK);
                ctrl.enqueue(PAYLOAD);
                // A pull-fed stream reports no failed write; past the client's mark, its pace is
                // the client's pause.
                p.block();
              } else ctrl.close();
            },
          }),
        );
      },
    });
    return { url: String(srv.url), ...p.api, [Symbol.asyncDispose]: () => srv.stop(true) };
  }

  // h1 / h1-chunked / h1-gzip / h1-tls
  // Stored blocks (level 0): the wire carries about as many bytes as the body, so the transport can
  // pause on it, and the decoder still runs over every byte.
  const gz = kind === "h1-gzip" ? gzipSync(Buffer.alloc(CHUNK * count, 65), { level: 0 }) : null;
  const p = progress(gz ? gz.length : CHUNK * count);
  const handler = (_req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
    res.on("error", () => {});
    res.on("close", p.close);
    if (gz) {
      res.setHeader("content-encoding", "gzip");
      res.setHeader("content-length", String(gz.length));
      let off = 0;
      const push = () => {
        while (off < gz.length && !res.destroyed) {
          const end = Math.min(off + CHUNK, gz.length);
          const slice = gz.subarray(off, end);
          off = end;
          p.add(slice.length);
          if (!res.write(slice)) {
            p.block();
            return void res.once("drain", push);
          }
        }
        if (!res.destroyed) res.end();
      };
      return push();
    }
    if (kind === "h1" || kind === "h1-tls") res.setHeader("content-length", String(CHUNK * count));
    res.flushHeaders();
    let i = 0;
    const push = () => {
      while (i < count && !res.destroyed) {
        i++;
        p.add(CHUNK);
        if (!res.write(PAYLOAD)) {
          p.block();
          return void res.once("drain", push);
        }
      }
      if (!res.destroyed) res.end();
    };
    push();
  };
  const srv = kind === "h1-tls" ? createHttpsServer(tls, handler) : createServer(handler);
  srv.listen(0);
  await once(srv, "listening");
  const { port } = srv.address() as import("node:net").AddressInfo;
  return {
    url: `${kind === "h1-tls" ? "https" : "http"}://127.0.0.1:${port}/`,
    ...p.api,
    [Symbol.asyncDispose]: () => {
      srv.closeAllConnections();
      return new Promise(r => srv.close(() => r(undefined)));
    },
  };
}

function fetchOpts(kind: Kind): RequestInit {
  if (kind === "h2" || kind === "h1-tls") return { tls: { rejectUnauthorized: false } } as RequestInit;
  if (kind === "h3") return { protocol: "http3", tls: { rejectUnauthorized: false } } as RequestInit;
  return {};
}

// Reads a body whose server is stalled at `stalled` until the server has written a MiB more, which
// it can only do once the client takes bytes off the socket again. Then cancels the rest.
async function readUntilResumed(reader: ReadableStreamDefaultReader<Uint8Array>, server: Server, stalled: number) {
  let total = 0;
  let foreign = 0;
  let ended = false;
  while (server.sent() < stalled + 16 * CHUNK) {
    const { value, done } = await reader.read();
    if (done) {
      ended = true;
      break;
    }
    total += value.byteLength;
    if (!isAllA(value)) foreign++;
  }
  await reader.cancel();
  return { total, foreign, ended };
}

// What every client script starts with: `url`, `opts`, a `hasher` for the bytes it receives,
// `stall()`, which tells the test that the client holds its first chunk and then waits until the
// server has stopped writing, and `report(total)`.
const CLIENT = /* js */ `
  const hasher = new Bun.CryptoHasher("md5");
  async function stall() {
    process.stdout.write("stalled\\n");
    for await (const line of console) if (line === "go") break;
  }
  function report(total) {
    process.stdout.write(JSON.stringify({ total, digest: hasher.digest("hex") }) + "\\n");
  }
`;

async function spawnClient(server: Server, kind: Kind, script: string) {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const url=${JSON.stringify(server.url)};const opts=${JSON.stringify(fetchOpts(kind))};${CLIENT}${script}`,
    ],
    env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED: "0", BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT: "1" },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = proc.stderr.text();
  let result = "";
  for await (const line of forEachLine(proc.stdout)) {
    if (line === "stalled") {
      // The client holds its first chunk and reads no further. Let the server run into the pause
      // (or, where loopback buffers take all 16 MiB, finish) before the client goes on.
      await server.settled();
      proc.stdin.write("go\n");
      proc.stdin.end();
    } else result = line;
  }
  const exitCode = await proc.exited;
  if (!result) throw new Error(`client exited ${exitCode}: ${await stderr}`);
  return { ...JSON.parse(result), stderr: await stderr, exitCode };
}

const STALL_READER = /* js */ `
  const res = await fetch(url, opts);
  const reader = res.body.getReader();
  const first = await reader.read();
  await stall();
  hasher.update(first.value);
  let total = first.value.byteLength;
  for (let r; !(r = await reader.read()).done; ) {
    hasher.update(r.value);
    total += r.value.byteLength;
  }
  report(total);
`;

const STALL_PIPE_TO = /* js */ `
  const res = await fetch(url, opts);
  let total = 0, first = true;
  await res.body.pipeTo(new WritableStream({
    async write(chunk) {
      if (first) { first = false; await stall(); }
      hasher.update(chunk);
      total += chunk.byteLength;
    },
  }));
  report(total);
`;

const STALL_FOR_AWAIT = /* js */ `
  const res = await fetch(url, opts);
  let total = 0, first = true;
  for await (const chunk of res.body) {
    if (first) { first = false; await stall(); }
    hasher.update(chunk);
    total += chunk.byteLength;
  }
  report(total);
`;

const STALL_NO_CONSUMER = /* js */ `
  const response = await fetch(url, opts);
  await stall();
  const body = new Uint8Array(await response.arrayBuffer());
  hasher.update(body);
  report(body.byteLength);
`;

for (const kind of ["h1", "h1-chunked", "h1-gzip", "h1-tls", "h2", "h3"] as Kind[]) {
  describe.concurrent(`fetch() ${kind} receive backpressure`, () => {
    const skip = kind === "h3" && isWindows;

    const scripts =
      kind === "h1-gzip"
        ? ([["getReader()", STALL_READER]] as const)
        : ([
            ["getReader()", STALL_READER],
            ["pipeTo()", STALL_PIPE_TO],
            ["for await", STALL_FOR_AWAIT],
            ["no consumer", STALL_NO_CONSUMER],
          ] as const);
    for (const [name, script] of scripts) {
      // How far the server got at the stall is not asserted: loopback buffers on some CI hosts take
      // all 16 MiB. These assert that the resume path delivers the whole body intact, that the
      // server wrote all of it, and that the client exits cleanly; the in-process "server stops
      // writing" tests below prove the pause.
      test.skipIf(skip)(`stalled ${name} drains the full body`, async () => {
        await using server = await serve(kind);
        const { total, digest, stderr, exitCode } = await spawnClient(server, kind, script);
        expect({ total, digest, sent: server.sent(), stderr }).toEqual({
          total: TOTAL,
          digest: DIGEST,
          sent: server.wire,
          stderr: "",
        });
        expect(exitCode).toBe(0);
      });
    }

    if (kind === "h1" || kind === "h1-chunked" || kind === "h1-tls") {
      test("server stops writing while the reader is stalled, then resumes", async () => {
        await using server = await serve(kind, BIG);
        const res = await fetch(server.url, fetchOpts(kind));
        const reader = res.body!.getReader();
        const first = await reader.read();
        // One chunk out and no read pending: the client pauses, and the server runs into the
        // kernel's buffers.
        const stalled = await server.settled();
        expect(stalled).toBeLessThan(BODY);
        const { total, foreign, ended } = await readUntilResumed(reader, server, stalled);
        expect({ ended, foreign, firstIsA: isAllA(first.value!), took: total > 0 && total <= server.sent() }).toEqual({
          ended: false,
          foreign: 0,
          firstIsA: true,
          took: true,
        });
      });
    }
  });
}

describe.concurrent("fetch() receive backpressure — Readable.fromWeb bridge", () => {
  // `Readable.fromWeb(res.body)` takes the native handle off the ReadableStream
  // (NativeReadable fast path) and hands chunks to node streams. A stalled
  // pipe must keep the HTTP-thread socket paused just like `getReader()` does;
  // when the pipe resumes, the body must keep coming.
  test("server stops writing while Readable.fromWeb is piped to a stalled Writable, then resumes", async () => {
    await using server = await serve("h1", BIG);
    const res = await fetch(server.url);
    let release!: () => void;
    let got = 0;
    let foreign = 0;
    let stalled = -1;
    const enough = new Error("enough");
    const sink = new Writable({
      write(chunk, _enc, cb) {
        got += chunk.length;
        if (!isAllA(chunk)) foreign++;
        // The first chunk stalls the pipe until the test releases it.
        if (!release) return void (release = cb);
        // Resumed: the server wrote a MiB past where the stall left it.
        if (server.sent() >= stalled + 16 * CHUNK) return cb(enough);
        cb();
      },
    });
    const done = pipeline(Readable.fromWeb(res.body!), sink).then(
      () => null,
      e => e,
    );

    stalled = await server.settled();
    expect(stalled).toBeLessThan(BODY);

    release();
    expect({ err: await done, foreign, took: got > 0 && got <= server.sent() }).toEqual({
      err: enough,
      foreign: 0,
      took: true,
    });
  });

  // The buffered window between the HTTP-thread recv and `res.write()` is a
  // chain of native Vecs (FetchTasklet staging + ByteStream overflow) that are
  // invisible to the JSC heap. ASAN quarantine and debug allocation tracking
  // both dwarf and invert the ~2 MB/conn gap this asserts, so the bound is
  // release-only; the drain test above covers the path on every lane. The
  // threshold is tuned for Linux loopback recv sizing.
  test.skipIf(isASAN || isDebug || process.platform !== "linux")(
    "download-proxy memory window stays bounded under concurrency",
    async () => {
      const script = /* js */ `
        import http from "node:http";
        import net from "node:net";
        import { Readable } from "node:stream";
        import { pipeline } from "node:stream/promises";
import { createServer as createTlsServer } from "node:tls";
        const C = 40, MB = 32;
        const CHUNK = Buffer.alloc(64 * 1024, 0x41), COUNT = MB * 16, TOTAL = CHUNK.length * COUNT;
        let peak = process.memoryUsage.rss();
        const sampler = setInterval(() => { const r = process.memoryUsage.rss(); if (r > peak) peak = r; }, 10);
        async function one() {
          const source = net.createServer(sock => {
            sock.write("HTTP/1.1 200 OK\\r\\ncontent-length: " + TOTAL + "\\r\\nconnection: close\\r\\n\\r\\n");
            let n = 0;
            const pump = () => { while (n < COUNT) { n++; if (!sock.write(CHUNK)) return sock.once("drain", pump); } sock.end(); };
            pump();
            sock.on("error", () => {});
          });
          await new Promise(r => source.listen(0, "127.0.0.1", r));
          const proxy = http.createServer(async (req, res) => {
            res.writeHead(200);
            await pipeline(Readable.fromWeb((await fetch("http://127.0.0.1:" + source.address().port + "/")).body), res).catch(() => {});
          });
          await new Promise(r => proxy.listen(0, "127.0.0.1", r));
          const got = await new Promise(resolve => {
            let got = 0;
            const c = net.connect(proxy.address().port, "127.0.0.1", () => c.write("GET / HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n"));
            c.on("data", d => { got += d.length; if (got >= TOTAL) c.destroy(); });
            c.on("error", () => {});
            c.on("close", () => resolve(got));
          });
          proxy.close(); source.close();
          return got;
        }
        const gots = await Promise.all(Array.from({ length: C }, () => one()));
        clearInterval(sampler);
        const short = gots.filter(g => g < TOTAL).length;
        process.stdout.write(JSON.stringify({ peakMB: Math.round(peak / 1048576), short }));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (!stdout) throw new Error(`exited ${exitCode}: ${stderr}`);
      const { peakMB, short } = JSON.parse(stdout);
      // 40 connections × 32 MB each (1.25 GB total). Before the window fix the
      // per-connection staging/overflow capacity pushed peak RSS to ~247–272 MB
      // on Linux; with it the same run sits at ~158–187 MB.
      expect({ short, peakMB, stderr }).toEqual({ short: 0, peakMB: expect.any(Number), stderr: "" });
      expect(peakMB).toBeLessThan(225);
      expect(exitCode).toBe(0);
    },
    30_000,
  );
});

// h2 advertises a 16 MiB initial per-stream window (LOCAL_INITIAL_WINDOW_SIZE),
// so withholding WINDOW_UPDATE only takes effect past that. Asserting a tight
// RSS bound for h2 needs that window lowered, which is a separate change.

describe.concurrent("fetch() receive backpressure — the decompressor does not run ahead of the reader", () => {
  // Pausing the socket bounds COMPRESSED bytes, so a high-ratio body needs its own bound: one
  // 512 KB read of 1000:1 input inflates to ~500 MB. Each of these bodies is 256 MB of zeros and
  // at most 270 KB on the wire, so one read hands the client all of it.
  const DECODED = 256 * 1024 * 1024;
  const READS = 17;
  // Unbounded, the client holds all of DECODED (+280 to +305 MB in a debug build). Bounded, it
  // holds the reader's chunks and one decode pass (+12 to +24 MB).
  const PEAK_LIMIT = (isASAN || isDebug ? 96 : 64) * 1024 * 1024;

  type Enc = "gzip" | "deflate" | "br" | "zstd";
  const bombs: Partial<Record<Enc, Buffer>> = {};
  function bombFor(enc: Enc) {
    return (bombs[enc] ??= (() => {
      // A debug build takes seconds to really compress 256 MB, so one compressed MB is repeated:
      // gzip members and zstd frames concatenate, and so do raw deflate blocks after a full
      // flush (an empty final stored block then ends the stream). brotli has no such shortcut.
      const mb = Buffer.alloc(1 << 20);
      const repeat = (piece: Buffer) => Buffer.concat(Array(DECODED / mb.length).fill(piece));
      if (enc === "gzip") return repeat(gzipSync(mb, { level: 9 }));
      if (enc === "zstd") return repeat(zstdCompressSync(mb));
      if (enc === "deflate") {
        const block = deflateRawSync(mb, { level: 9, finishFlush: zlibConstants.Z_FULL_FLUSH });
        return Buffer.concat([repeat(block), Buffer.from([1, 0, 0, 0xff, 0xff])]);
      }
      return brotliCompressSync(Buffer.alloc(DECODED), { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 1 } });
    })());
  }

  async function listening(srv: import("node:net").Server) {
    const sockets = new Set<import("node:net").Socket>();
    srv.on("connection", s => sockets.add(s));
    srv.listen(0, "127.0.0.1");
    await once(srv, "listening");
    return {
      port: (srv.address() as import("node:net").AddressInfo).port,
      [Symbol.asyncDispose]: () => {
        for (const s of sockets) s.destroy();
        return new Promise<void>(r => srv.close(() => r()));
      },
    };
  }

  // Close-delimited. Unless `closes`, the origin never closes: for the client this body does not end.
  async function serveBomb(enc: Enc, secure: boolean, closes = false) {
    const bomb = bombFor(enc);
    const handler = (s: import("node:net").Socket) => {
      s.on("error", () => {});
      s.once("data", () => {
        s.write(`HTTP/1.1 200 OK\r\nContent-Encoding: ${enc}\r\nConnection: close\r\n\r\n`);
        if (closes) s.end(bomb);
        else s.write(bomb);
      });
    };
    const server = await listening(secure ? createTlsServer(tls, handler) : createTcpServer(handler));
    return { ...server, url: `${secure ? "https" : "http"}://127.0.0.1:${server.port}/` };
  }

  // An ambient NO_PROXY that lists 127.0.0.1 makes fetch() ignore its `proxy` option.
  const env = {
    ...bunEnv,
    NO_PROXY: undefined,
    no_proxy: undefined,
    HTTP_PROXY: undefined,
    http_proxy: undefined,
    HTTPS_PROXY: undefined,
    https_proxy: undefined,
    ALL_PROXY: undefined,
    all_proxy: undefined,
  };

  // A CONNECT proxy that pipes both ways.
  async function serveConnectProxy() {
    let connects = 0;
    const server = await listening(
      createTcpServer(client => {
        let upstream: import("node:net").Socket | undefined;
        client.on("error", () => upstream?.destroy());
        client.on("close", () => upstream?.destroy());
        client.once("data", head => {
          const [method, target] = head.toString("latin1").split(" ");
          if (method === "CONNECT") connects++;
          const colon = target.lastIndexOf(":");
          upstream = connect(Number(target.slice(colon + 1)), target.slice(0, colon), () => {
            client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            client.pipe(upstream!);
            upstream!.pipe(client);
          });
          upstream.on("error", () => client.destroy());
          upstream.on("close", () => client.destroy());
        });
      }),
    );
    return { ...server, url: `http://127.0.0.1:${server.port}`, connects: () => connects };
  }

  // Takes one chunk, lets the client's memory settle, takes a few more, and reports the largest
  // RSS growth it saw. Nothing here waits on the clock for the decoder: the pulls pace it.
  const READ_A_LITTLE = /* js */ `
    const base = process.memoryUsage.rss();
    let peak = 0;
    const sample = () => (peak = Math.max(peak, process.memoryUsage.rss() - base));
    const res = await fetch(url, opts);
    const reader = res.body.getReader();
    const first = await reader.read();
    for (let last = sample(), stable = 0; stable < 3; ) {
      await Bun.sleep(20);
      const now = process.memoryUsage.rss() - base;
      stable = Math.abs(now - last) < (1 << 20) ? stable + 1 : 0;
      last = now;
      sample();
    }
    let got = first.value.byteLength;
    for (let i = 1; i < ${READS}; i++) {
      got += (await reader.read()).value.byteLength;
      sample();
    }
    const zeros = !first.value.some(b => b !== 0);
    await reader.cancel();
    process.stdout.write(JSON.stringify({ got, peak, zeros }));
  `;

  async function runClient(url: string, opts: object, script: string, env?: Record<string, string>) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `const url=${JSON.stringify(url)};const opts=${JSON.stringify(opts)};${script}`],
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (!stdout) throw new Error(`client exited ${exitCode}: ${stderr}`);
    return { ...JSON.parse(stdout), stderr, exitCode };
  }

  function expectBounded({
    got,
    peak,
    zeros,
    exitCode,
  }: {
    got: number;
    peak: number;
    zeros: boolean;
    exitCode: number;
  }) {
    expect({
      got: got > 0,
      zeros,
      peakUnder: peak < PEAK_LIMIT || { peakMB: peak >> 20, limitMB: PEAK_LIMIT >> 20 },
    }).toEqual({ got: true, zeros: true, peakUnder: true });
    expect(exitCode).toBe(0);
  }

  test.each(["gzip", "deflate", "br", "zstd"] as Enc[])(
    "%s: a reader that takes a little holds a little",
    async enc => {
      await using server = await serveBomb(enc, false);
      expectBounded(await runClient(server.url, {}, READ_A_LITTLE));
    },
  );

  test("zstd through a CONNECT proxy: a reader that takes a little holds a little", async () => {
    await using server = await serveBomb("zstd", true);
    await using proxy = await serveConnectProxy();
    const opts = { proxy: proxy.url, tls: { rejectUnauthorized: false } };
    expectBounded(await runClient(server.url, opts, READ_A_LITTLE));
  });

  test("through a CONNECT proxy: the origin stops writing while the reader is stalled, then resumes", async () => {
    await using server = await serve("h1-tls", BIG);
    await using proxy = await serveConnectProxy();
    const res = await fetch(server.url, { ...fetchOpts("h1-tls"), proxy: { url: proxy.url, respectNoProxy: false } });
    const reader = res.body!.getReader();
    await reader.read();
    const stalled = await server.settled();
    expect(stalled).toBeLessThan(BODY);
    const { foreign, ended } = await readUntilResumed(reader, server, stalled);
    expect({ foreign, ended, connects: proxy.connects() }).toEqual({ foreign: 0, ended: false, connects: 1 });
  });

  test("gzip through a CONNECT proxy, and the origin closes: a reader that takes a little holds a little", async () => {
    await using server = await serveBomb("gzip", true, true);
    await using proxy = await serveConnectProxy();
    const opts = { proxy: proxy.url, tls: { ca: tls.cert } };
    expectBounded(await runClient(server.url, opts, READ_A_LITTLE));
  });

  // The whole body fits the stream's flow-control window, so it and END_STREAM arrive while the reader is paused.
  test("gzip over HTTP/2: a reader that takes a little holds a little", async () => {
    const server = createSecureServer({ ...tls, allowHTTP1: false });
    server.on("stream", stream => {
      stream.on("error", () => {});
      stream.respond({ ":status": 200, "content-encoding": "gzip" });
      stream.end(bombFor("gzip"));
    });
    await using origin = await listening(server);
    const opts = { protocol: "http2", tls: { ca: tls.cert } };
    expectBounded(await runClient(`https://127.0.0.1:${origin.port}/`, opts, READ_A_LITTLE));
  });

  // The whole body fits the stream's flow-control window, so it and its FIN arrive while the reader is paused.
  test.skipIf(isWindows)("gzip over HTTP/3: a reader that takes a little holds a little", async () => {
    const headers = { "content-encoding": "gzip" };
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls,
      http3: true,
      http1: false,
      fetch: () => new Response(bombFor("gzip"), { headers }),
    });
    const opts = { protocol: "http3", tls: { rejectUnauthorized: false } };
    expectBounded(await runClient(`https://127.0.0.1:${server.port}/`, opts, READ_A_LITTLE));
  });

  test.skipIf(isWindows)("gzip over HTTP/3: a reader that takes a little does not move the origin on", async () => {
    const bomb = bombFor("gzip");
    const { add, block, api } = progress(Infinity);
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls,
      http3: true,
      http1: false,
      fetch: () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              add(bomb.length);
              controller.enqueue(bomb);
              block();
            },
          }),
          { headers: { "content-encoding": "gzip" } },
        ),
    });
    const res = await fetch(`https://127.0.0.1:${server.port}/`, { protocol: "http3", tls: { ca: tls.cert } });
    // The origin has used up the 6 MiB window.
    await api.wrote(6 * 1024 * 1024);
    const stalled = await api.settled();
    const reader = res.body!.getReader();
    for (let total = 0; total < 8 * MARK;) total += (await reader.read()).value!.length;
    expect((await api.settled()) - stalled).toBeLessThan(1024 * 1024);
    await reader.cancel();
    await server.stop(true);
  });

  // Once a program has said that it won't read the rest of a body, the client drops what it holds of it.
  describe("a body that nobody will read is not decoded", () => {
    const LIMIT = (DECODED / 4) * (isASAN || isDebug ? 3 : 2);
    const OTHER_SIZE = 16 * 1024 * 1024;
    const other = gzipSync(Buffer.alloc(OTHER_SIZE, "abcdefghij"), { level: 1 });
    const respond = (headers: string, body: Buffer | string) =>
      Buffer.concat([
        Buffer.from(`HTTP/1.1 200 OK\r\n${headers}Content-Length: ${body.length}\r\n\r\n`),
        Buffer.from(body),
      ]);

    // "/": the body. "whole": the response is complete. "open": its last byte never comes.
    // "/other": another compressed body. "/after": "ok". "/closed": "ok" once a connection that carried the body has closed.
    async function serveBody(enc: Enc, secure: boolean, framing: "whole" | "open") {
      const response = respond(`Content-Encoding: ${enc}\r\n`, bombFor(enc));
      const closed = Promise.withResolvers<void>();
      let connections = 0;
      const handler = (s: import("node:net").Socket) => {
        connections++;
        s.on("error", () => {});
        s.on("data", async data => {
          const path = data.toString("latin1").split(" ")[1];
          if (path === "/other") return void s.write(respond("Content-Encoding: gzip\r\n", other));
          if (path === "/closed") await closed.promise;
          if (path !== "/") return void s.write(respond("", "ok"));
          s.on("close", () => closed.resolve());
          s.write(framing === "whole" ? response : response.subarray(0, -1));
        });
      };
      const server = await listening(secure ? createTlsServer(tls, handler) : createTcpServer(handler));
      return {
        ...server,
        url: `${secure ? "https" : "http"}://127.0.0.1:${server.port}/`,
        connections: () => connections,
      };
    }

    // The peak is the kernel's own, so no sample can miss a short rise. On Linux a child's maxRSS starts at its parent's.
    const client = (giveUp: string) => /* js */ `
      const { readFileSync } = require("node:fs");
      const { stat } = require("node:fs/promises");
      const peakRss = () =>
        process.platform === "linux"
          ? parseInt(/VmHWM:\\s+(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1]) * 1024
          : process.resourceUsage().maxRSS * 1024;
      const base = peakRss();
      let got = 0, zeros = true;
      // Returns whether to read on.
      const note = chunk => {
        if (got === 0) zeros = !chunk.some(b => b !== 0);
        got += chunk.byteLength;
        return got < (1 << 20);
      };
      const take = async reader => {
        while (note((await reader.read()).value));
      };
      // The HTTP thread handles what a program asks of it in order, so this answer comes after everything asked before it.
      const ask = path => fetch(url + path, opts).then(res => res.text());
      // After this the body waits for its reader, and the HTTP thread is at work on the other body for the
      // rest of this turn of the loop. That makes the order of events the same in every run.
      let otherBytes;
      const settle = async () => {
        const otherResponse = await fetch(url + "other", opts);
        await ask("after");
        otherBytes = otherResponse.bytes();
      };
      const extra = {};
      ${giveUp}
      const answer = await ask("after");
      process.stdout.write(
        JSON.stringify({ got, peak: peakRss() - base, zeros, answer, other: (await otherBytes)?.byteLength, ...extra }),
      );
    `;

    const ways = {
      "reader.cancel()": `
        const reader = (await fetch(url, opts)).body.getReader();
        await take(reader);
        await settle();
        reader.read();
        await reader.cancel();`,
      "body.cancel()": `
        const res = await fetch(url, opts);
        const reader = res.body.getReader();
        await take(reader);
        await settle();
        reader.read();
        reader.releaseLock();
        await res.body.cancel();`,
      "a for await loop that breaks": `
        let settled = false;
        for await (const chunk of (await fetch(url, opts)).body) {
          if (note(chunk)) continue;
          if (settled) break;
          settled = true;
          await settle();
        }`,
      "an AbortSignal": `
        const controller = new AbortController();
        const reader = (await fetch(url, { ...opts, signal: controller.signal })).body.getReader();
        await take(reader);
        await settle();
        reader.read().catch(() => {});
        controller.abort();`,
      // Its own frame: after it returns nothing refers to the response. One collection per turn of the loop until the origin has seen the close.
      "a dropped Response": `
        await (async () => {
          const reader = (await fetch(url, opts)).body.getReader();
          await take(reader);
          await settle();
          await reader.read();
          reader.releaseLock();
        })();
        let closed = false;
        const seen = ask("closed").then(() => (closed = true));
        while (!closed) {
          await stat(process.execPath);
          Bun.gc(true);
        }
        await seen;`,
    };
    type Way = keyof typeof ways;

    async function expectDropped(url: string, opts: object, giveUp: string, settles = true) {
      const { stderr, exitCode, peak, got, ...result } = await runClient(url, opts, client(giveUp));
      expect(stderr).toBe("");
      expect({
        ...result,
        got: got > 0,
        peakUnder: peak < LIMIT || { peakMB: peak >> 20, limitMB: LIMIT >> 20 },
      }).toEqual({ got: true, zeros: true, answer: "ok", other: settles ? OTHER_SIZE : undefined, peakUnder: true });
      expect(exitCode).toBe(0);
    }

    test.each<[Way, Enc]>([
      ["reader.cancel()", "gzip"],
      ["reader.cancel()", "deflate"],
      ["reader.cancel()", "br"],
      ["reader.cancel()", "zstd"],
      ["body.cancel()", "zstd"],
      ["a for await loop that breaks", "zstd"],
      ["an AbortSignal", "zstd"],
    ])("%s, %s", async (way, enc) => {
      await using server = await serveBody(enc, false, "whole");
      await expectDropped(server.url, {}, ways[way]);
    });

    test.each<[Way]>([["reader.cancel()"], ["an AbortSignal"], ["a dropped Response"]])(
      "%s while the response is still arriving closes the connection",
      async way => {
        await using server = await serveBody("zstd", false, "open");
        await expectDropped(server.url, {}, ways[way] + `await ask("closed");`);
      },
    );

    // Its framing showed that all of it had arrived, so the connection was free for the next request.
    test("a response that had arrived whole leaves its connection to the next request", async () => {
      await using server = await serveBody("zstd", false, "whole");
      const giveUp = `
        const reader = (await fetch(url, opts)).body.getReader();
        await take(reader);
        await reader.cancel();`;
      await expectDropped(server.url, {}, giveUp, false);
      expect(server.connections()).toBe(1);
    });

    // A turn of the loop between two reads makes the reader slower than the decoder.
    test("bodies that the same program does read arrive whole", async () => {
      await using server = await serveBody("zstd", false, "whole");
      const readOthers = `
        const md5 = () => new Bun.CryptoHasher("md5");
        extra.text = md5().update(await (await fetch(url + "other", opts)).text()).digest("hex");
        const hasher = md5();
        extra.reads = 0;
        for await (const chunk of (await fetch(url + "other", opts)).body) {
          hasher.update(chunk);
          extra.reads++;
          await stat(process.execPath);
        }
        extra.reads = extra.reads > 1;
        extra.streamed = hasher.digest("hex");`;
      const result = await runClient(server.url, {}, client(ways["reader.cancel()"] + readOthers));
      const digest = md5(Buffer.alloc(OTHER_SIZE, "abcdefghij"));
      expect(result).toMatchObject({
        answer: "ok",
        other: OTHER_SIZE,
        text: digest,
        streamed: digest,
        reads: true,
        stderr: "",
      });
      expect(result.exitCode).toBe(0);
    });

    test("over TLS", async () => {
      await using server = await serveBody("zstd", true, "whole");
      await expectDropped(server.url, { tls: { ca: tls.cert } }, ways["reader.cancel()"]);
    });

    test("through a CONNECT proxy", async () => {
      await using server = await serveBody("zstd", true, "whole");
      await using proxy = await serveConnectProxy();
      await expectDropped(server.url, { proxy: proxy.url, tls: { ca: tls.cert } }, ways["reader.cancel()"]);
    });

    const bodyFor = (path: string): [string | undefined, Buffer | string] =>
      path === "/" ? ["zstd", bombFor("zstd")] : path === "/other" ? ["gzip", other] : [undefined, "ok"];

    test("over HTTP/2", async () => {
      const server = createSecureServer({ ...tls, allowHTTP1: false });
      server.on("stream", (stream, headers) => {
        stream.on("error", () => {});
        const [encoding, body] = bodyFor(headers[":path"]!);
        stream.respond({ ":status": 200, ...(encoding && { "content-encoding": encoding }) });
        stream.end(body);
      });
      await using origin = await listening(server);
      const opts = { protocol: "http2", tls: { ca: tls.cert } };
      await expectDropped(`https://127.0.0.1:${origin.port}/`, opts, ways["reader.cancel()"]);
    });

    test.skipIf(isWindows)("over HTTP/3", async () => {
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls,
        http3: true,
        http1: false,
        fetch(req) {
          const [encoding, body] = bodyFor(new URL(req.url).pathname);
          return new Response(body, { headers: encoding ? { "content-encoding": encoding } : {} });
        },
      });
      const opts = { protocol: "http3", tls: { ca: tls.cert } };
      await expectDropped(`https://127.0.0.1:${server.port}/`, opts, ways["reader.cancel()"]);
    });
  });

  // A live stream: two flushed messages in one packet, then the origin goes quiet with the frame
  // open. The budget ends a pass inside the second message's last block, after zstd has taken
  // every input byte and while it still holds decoded output. No further packet will come to
  // shake that output loose.
  test("zstd: output the decoder still holds arrives without another packet", async () => {
    const z = createZstdCompress();
    const parts: Buffer[] = [];
    z.on("data", d => parts.push(d));
    const message = (n: number) => {
      const b = Buffer.alloc(n);
      for (let i = 0; i < n; i += 40_009) b[i] = 1 + (i % 251);
      return b;
    };
    for (const n of [100_000, 200_000]) {
      z.write(message(n));
      await new Promise<void>(r => z.flush(zlibConstants.ZSTD_e_flush, () => r()));
    }
    const wire = Buffer.concat(parts);
    await using server = await listening(
      createTcpServer(s => {
        s.on("error", () => {});
        s.once("data", () =>
          s.write(
            Buffer.concat([
              Buffer.from(`HTTP/1.1 200 OK\r\nContent-Encoding: zstd\r\nTransfer-Encoding: chunked\r\n\r\n`),
              Buffer.from(wire.length.toString(16) + "\r\n"),
              wire,
              Buffer.from("\r\n"),
            ]),
          ),
        );
      }),
    );
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    const reader = res.body!.getReader();
    let total = 0;
    while (total < 300_000) total += (await reader.read()).value!.byteLength;
    await reader.cancel();
    expect(total).toBe(300_000);
  });

  // The same, with a budget that ends in the last match of the packet.
  test("gzip: output the decoder still holds arrives without another packet", async () => {
    const matches = Math.ceil(MARK / 258);
    const tokens = [7, ...Array(matches).fill({ length: 258, distance: 1 })];
    const expected = Buffer.alloc(1 + matches * 258, 7);
    const block = putTokens(header(new Bits(), FIXED, false), tokens, fixedLiteralCodes, fixedDistanceCodes);
    const wire = Buffer.concat([gzipHeader(), block.end()]);
    await using server = await listening(
      createTcpServer(s => {
        s.on("error", () => {});
        s.once("data", () =>
          s.write(
            Buffer.concat([
              Buffer.from(`HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n`),
              Buffer.from(wire.length.toString(16) + "\r\n"),
              wire,
              Buffer.from("\r\n"),
            ]),
          ),
        );
      }),
    );
    const res = await fetch(`http://127.0.0.1:${server.port}/`);
    const reader = res.body!.getReader();
    const chunks: Uint8Array[] = [];
    for (let total = 0; total < expected.length; total += chunks.at(-1)!.length) {
      chunks.push((await reader.read()).value!);
    }
    await reader.cancel();
    expect(chunks.at(-1)!.length).toBe(expected.length - MARK);
    expect(expected.equals(Buffer.concat(chunks))).toBe(true);
  });

  // `await (await fetch(url)).text()` turns the consumer to BufferAll, possibly while the HTTP
  // thread is inside a pass it began under the reader's budget. A paused consumer asks for the
  // rest of such a pass; one that has just stopped being a reader never does, and without the
  // client going on by itself the request hangs. Which thread gets there first is down to
  // scheduling, so this repeats the request; a debug build is too slow to repeat it enough.
  test.skipIf(isDebug || isASAN)("text() racing a budgeted pass gets the whole body every time", async () => {
    const SIZE = 400_000;
    const body = gzipSync(Buffer.alloc(SIZE, "abcdefghij"), { level: 1 });
    await using server = await listening(
      createTcpServer(s => {
        s.on("error", () => {});
        s.on("data", () => {
          // The head goes out a tick before the body, so the caller has the Response in hand
          // when the body's only packet is decoded.
          s.write(`HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n`);
          setImmediate(() =>
            s.write(
              Buffer.concat([Buffer.from(body.length.toString(16) + "\r\n"), body, Buffer.from("\r\n0\r\n\r\n")]),
            ),
          );
        });
      }),
    );
    const script = /* js */ `
      const TOTAL = 4000, CONCURRENCY = 16;
      let started = 0, done = 0, wrong = 0;
      async function worker() {
        while (started < TOTAL) {
          started++;
          const text = await (await fetch(url)).text();
          if (text.length !== ${SIZE}) wrong++;
          done++;
        }
      }
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      process.stdout.write(JSON.stringify({ done, wrong }));
    `;
    const { done, wrong, exitCode } = await runClient(`http://127.0.0.1:${server.port}/`, {}, script);
    expect({ done, wrong }).toEqual({ done: 4000, wrong: 0 });
    expect(exitCode).toBe(0);
  });

  // A bounded decode delivers every byte. The size is not a multiple of anything, so the budget
  // ends passes in the middle of blocks, and of the decoders' own flush windows.
  describe("a bounded decode still delivers the whole body", () => {
    const SIZE = 8 * 1024 * 1024 + 77_777;
    // Zero runs broken by short islands: the ratio stays high, the block structure irregular.
    const raw = Buffer.alloc(SIZE);
    for (let i = 0, x = 12345; i < SIZE; i += 70_001) {
      for (let j = 0; j < 257 && i + j < SIZE; j++) raw[i + j] = (x = (x * 1103515245 + 12345) & 0x7fffffff) & 0xff;
    }
    const digest = md5(raw);

    type Kind = Enc | "br-hq";
    const bodies: { [k: string]: Buffer } = {};
    // br-hq packs the body into a few hundred bytes, so the decoder has taken all of its input
    // long before it has produced the budget's worth of output: the decoder holds the rest.
    function bodyFor(kind: Kind) {
      const q = zlibConstants.BROTLI_PARAM_QUALITY;
      return (bodies[kind] ??=
        kind === "gzip"
          ? gzipSync(raw, { level: 1 })
          : kind === "deflate"
            ? deflateSync(raw, { level: 1 })
            : kind === "br"
              ? brotliCompressSync(raw, { params: { [q]: 0 } })
              : kind === "br-hq"
                ? brotliCompressSync(Buffer.alloc(SIZE), { params: { [q]: 4 } })
                : zstdCompressSync(raw, { level: 1 } as any));
    }

    // Content-Length bodies end with the origin's FIN, which reaches a client that still holds
    // most of the body undecoded. Chunked ones stay open.
    async function serveBody(kind: Kind, chunked: boolean) {
      const body = bodyFor(kind);
      const enc = kind === "br-hq" ? "br" : kind;
      const server = await listening(
        createTcpServer(s => {
          s.on("error", () => {});
          s.once("data", () => {
            if (chunked) {
              s.write(`HTTP/1.1 200 OK\r\nContent-Encoding: ${enc}\r\nTransfer-Encoding: chunked\r\n\r\n`);
              s.write(`${body.length.toString(16)}\r\n`);
              s.write(body);
              s.write("\r\n0\r\n\r\n");
            } else {
              s.write(
                `HTTP/1.1 200 OK\r\nContent-Encoding: ${enc}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`,
              );
              s.end(body);
            }
          });
        }),
      );
      return { ...server, url: `http://127.0.0.1:${server.port}/` };
    }

    const STREAM = /* js */ `
      const res = await fetch(url, opts);
      const hasher = new Bun.CryptoHasher("md5");
      let total = 0, chunks = 0;
      for await (const chunk of res.body) {
        total += chunk.byteLength;
        chunks++;
        hasher.update(chunk);
      }
      process.stdout.write(JSON.stringify({ total, several: chunks > 1, digest: hasher.digest("hex") }));
    `;
    const BUFFER = /* js */ `
      const bytes = await (await fetch(url, opts)).bytes();
      const digest = new Bun.CryptoHasher("md5").update(bytes).digest("hex");
      process.stdout.write(JSON.stringify({ total: bytes.byteLength, digest }));
    `;

    const cases: [Kind, boolean][] = [
      ["gzip", false],
      ["gzip", true],
      ["deflate", false],
      ["br", false],
      ["br-hq", false],
      ["zstd", false],
      ["zstd", true],
    ];
    describe.each(cases)("%s chunked=%p", (kind, chunked) => {
      // `several`: the budget split the decode across pulls instead of one SIZE-byte chunk.
      test.each([
        ["a streaming reader", STREAM, { several: true }],
        ["res.bytes()", BUFFER, {}],
      ])("%s", async (_, script, seen) => {
        await using server = await serveBody(kind, chunked);
        const { stderr, exitCode, ...result } = await runClient(server.url, {}, script);
        expect(stderr).toBe("");
        expect(result).toEqual({
          total: SIZE,
          digest: kind === "br-hq" ? md5(Buffer.alloc(SIZE)) : digest,
          ...seen,
        });
        expect(exitCode).toBe(0);
      });
    });
  });

  // A gzip body that arrives whole, and whose trailer says it inflates to between 512 KB and
  // 32 MB, is worth one pass into an allocation of that size. A reader's budget rules
  // that pass out, and such a body is usually here before anyone has said how the Response is
  // read. So the client holds it undecoded until a consumer attaches: `.bytes()` gets the one
  // pass, a reader gets its passes.
  describe("a gzip body that arrived whole waits for its consumer", () => {
    const SIZE = 1024 * 1024 + 77;
    const raw = Buffer.alloc(SIZE, "alpha beta gamma delta lorem ipsum ");
    const digest = md5(raw);
    // A few KB, so one packet carries it.
    const wire = gzipSync(raw);

    type Framing = "content-length" | "chunked";
    // "with the head": one write, so the body is complete before the caller has a Response.
    // "after the head": the body goes out when `sendBody()` says so.
    type When = "with the head" | "after the head";
    async function serveWhole(framing: Framing, when: When, secure = false) {
      const head =
        framing === "chunked"
          ? `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n`
          : `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${wire.length}\r\n\r\n`;
      const body =
        framing === "chunked"
          ? Buffer.concat([Buffer.from(`${wire.length.toString(16)}\r\n`), wire, Buffer.from("\r\n0\r\n\r\n")])
          : wire;
      const requested = Promise.withResolvers<import("node:net").Socket>();
      const closed = Promise.withResolvers<void>();
      let connections = 0;
      const handler = (s: import("node:net").Socket) => {
        connections++;
        s.on("error", () => {});
        s.on("close", () => closed.resolve());
        s.on("data", () => {
          s.write(when === "with the head" ? Buffer.concat([Buffer.from(head), body]) : head);
          requested.resolve(s);
        });
      };
      const server = await listening(secure ? createTlsServer(tls, handler) : createTcpServer(handler));
      return {
        ...server,
        url: `${secure ? "https" : "http"}://127.0.0.1:${server.port}/`,
        closed: closed.promise,
        connections: () => connections,
        sendBody: async () => {
          const socket = await requested.promise;
          await new Promise<void>(written => socket.write(body, () => written()));
        },
        // What an origin's keep-alive timeout does: the connection ends after a complete response.
        end: async () => void (await requested.promise).end(),
      };
    }

    const consumers: [string, (res: Response) => Promise<string>][] = [
      ["res.bytes()", async res => md5(await res.bytes())],
      [
        "a streaming reader",
        async res => {
          const hasher = new Bun.CryptoHasher("md5");
          for await (const chunk of res.body!) hasher.update(chunk);
          return hasher.digest("hex");
        },
      ],
    ];

    // Every pass logs "Decompressing N bytes". Only a debug build has the log.
    test.skipIf(!isDebug)("res.bytes() inflates it in one pass", async () => {
      await using server = await serveWhole("content-length", "with the head");
      const script = /* js */ `
        const bytes = await (await fetch(${JSON.stringify(server.url)})).bytes();
        console.log("RESULT", bytes.byteLength, new Bun.CryptoHasher("md5").update(bytes).digest("hex"));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, BUN_DEBUG_HTTPInternalState: "1" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      // Output.scoped writes to whichever stream it chose at init; scan both.
      const output = stdout + stderr;
      expect({
        result: output.match(/RESULT .*/g),
        passes: output.match(/Decompressing \d+ bytes.*/g),
      }).toEqual({
        result: [`RESULT ${SIZE} ${digest}`],
        passes: [`Decompressing ${wire.length} bytes`],
      });
      expect(exitCode).toBe(0);
    });

    test.skipIf(!isDebug)("a shorter one takes one pass for a reader too", async () => {
      const short = gzipSync(raw.subarray(0, 400 * 1024));
      using server = Bun.serve({
        port: 0,
        fetch: () => new Response(short, { headers: { "Content-Encoding": "gzip" } }),
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `for await (const _ of (await fetch(${JSON.stringify(server.url.href)})).body);`],
        env: { ...bunEnv, BUN_DEBUG_HTTPInternalState: "1" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect((stdout + stderr).match(/Decompressing \d+ bytes.*/g)).toEqual([`Decompressing ${short.length} bytes`]);
      expect(exitCode).toBe(0);
    });

    describe.each(["content-length", "chunked"] as Framing[])("%s", framing => {
      test.each(consumers)("%s takes a body that came with the head", async (_, consume) => {
        await using server = await serveWhole(framing, "with the head");
        expect(await consume(await fetch(server.url))).toBe(digest);
      });

      test.each(consumers)("%s takes a body that came after the head", async (_, consume) => {
        await using server = await serveWhole(framing, "after the head");
        const res = await fetch(server.url);
        await server.sendBody();
        expect(await consume(res)).toBe(digest);
      });

      // Nothing is held for a consumer that is already there.
      test.each(consumers)("%s already waits when the body comes", async (_, consume) => {
        await using server = await serveWhole(framing, "after the head");
        const consumed = consume(await fetch(server.url));
        await server.sendBody();
        expect(await consumed).toBe(digest);
      });
    });

    test.each(consumers)("%s takes a body that came with the head over TLS", async (_, consume) => {
      await using server = await serveWhole("content-length", "with the head", true);
      const res = await fetch(server.url, { tls: { rejectUnauthorized: false } });
      expect(await consume(res)).toBe(digest);
    });

    test.each([
      ["res.bytes()", `[await (await fetch(url, opts)).bytes()]`],
      ["a streaming reader", `await Array.fromAsync((await fetch(url, opts)).body)`],
    ])("%s takes a body that came with the head through a CONNECT proxy", async (_, chunks) => {
      await using server = await serveWhole("content-length", "with the head", true);
      await using proxy = await serveConnectProxy();
      const opts = { proxy: proxy.url, tls: { rejectUnauthorized: false } };
      const script = /* js */ `
        const url = ${JSON.stringify(server.url)}, opts = ${JSON.stringify(opts)};
        const body = Buffer.concat(${chunks});
        const digest = new Bun.CryptoHasher("md5").update(body).digest("hex");
        process.stdout.write(JSON.stringify({ total: body.length, digest }));
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, connects: proxy.connects() }).toEqual({
        stdout: JSON.stringify({ total: SIZE, digest }),
        stderr: "",
        connects: 1,
      });
      expect(exitCode).toBe(0);
    });

    test.each(["content-length", "chunked"] as Framing[])(
      "%s: a held body gives its connection back",
      async framing => {
        await using server = await serveWhole(framing, "with the head");
        const held = await fetch(server.url);
        const next = await fetch(server.url);
        expect({
          next: md5(await next.bytes()),
          held: md5(await held.bytes()),
          connections: server.connections(),
        }).toEqual({ next: digest, held: digest, connections: 1 });
      },
    );

    test.each(consumers)("%s takes a held body after the origin closed the connection", async (_, consume) => {
      await using server = await serveWhole("content-length", "with the head");
      const res = await fetch(server.url);
      await server.end();
      expect(await consume(res)).toBe(digest);
    });

    // `server.closed` settles once the client has closed its side. Only then does the consumer attach.
    test.each([
      ["res.bytes()", `[await res.bytes()]`],
      ["a streaming reader", `await Array.fromAsync(res.body)`],
    ])("%s takes a held body after the origin closed the tunnel", async (_, chunks) => {
      await using server = await serveWhole("content-length", "with the head", true);
      await using proxy = await serveConnectProxy();
      const opts = { proxy: proxy.url, tls: { rejectUnauthorized: false } };
      const script = /* js */ `
        const res = await fetch(${JSON.stringify(server.url)}, ${JSON.stringify(opts)});
        process.stdout.write("held\\n");
        for await (const line of console) if (line === "go") break;
        const body = Buffer.concat(${chunks});
        const digest = new Bun.CryptoHasher("md5").update(body).digest("hex");
        process.stdout.write(JSON.stringify({ total: body.length, digest }) + "\\n");
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderr = proc.stderr.text();
      let result = "";
      for await (const line of forEachLine(proc.stdout)) {
        if (line === "held") {
          await server.end();
          await server.closed;
          proc.stdin.write("go\n");
          proc.stdin.end();
        } else result = line;
      }
      const exitCode = await proc.exited;
      expect({ result, stderr: await stderr, connects: proxy.connects() }).toEqual({
        result: JSON.stringify({ total: SIZE, digest }),
        stderr: "",
        connects: 1,
      });
      expect(exitCode).toBe(0);
    });

    test("held and never read: the process is not held", async () => {
      await using server = await serveWhole("content-length", "with the head");
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `globalThis.keep = await fetch(${JSON.stringify(server.url)});`],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });

    test("held, and its Response is collected: the request ends", async () => {
      await using server = await serveWhole("content-length", "with the head");
      // A request keeps its session alive, and a session closes its connections when it's collected.
      // Its own frame, so that nothing on this one still refers to the response afterwards.
      async function abandon() {
        expect((await new Bun.FetchSession().fetch(server.url)).status).toBe(200);
      }
      await abandon();
      await collectUntil(server.closed);
    });

    describe("held: it takes no request slot", () => {
      async function expectAllHeads(url: string, opts: object) {
        const script = /* js */ `
          const responses = await Promise.all(Array.from({ length: 6 }, () => fetch(url, opts)));
          const sizes = [];
          for (const res of responses) sizes.push((await res.bytes()).length);
          console.log(JSON.stringify({ sizes }));
        `;
        expect(await runClient(url, opts, script, { BUN_CONFIG_MAX_HTTP_REQUESTS: "2" })).toEqual({
          sizes: Array(6).fill(SIZE),
          stderr: "",
          exitCode: 0,
        });
      }

      test.each(["content-length", "chunked"] as Framing[])("%s", async framing => {
        await using server = await serveWhole(framing, "with the head");
        await expectAllHeads(server.url, {});
      });

      test("through a CONNECT proxy", async () => {
        await using server = await serveWhole("content-length", "with the head", true);
        await using proxy = await serveConnectProxy();
        await expectAllHeads(server.url, { proxy: proxy.url, tls: { ca: tls.cert } });
      });

      test("over HTTP/2", async () => {
        const server = createSecureServer({ ...tls, allowHTTP1: false });
        server.on("stream", (stream: ServerHttp2Stream) => {
          stream.on("error", () => {});
          stream.respond({ ":status": 200, "content-encoding": "gzip" });
          stream.end(wire);
        });
        await using origin = await listening(server);
        await expectAllHeads(`https://127.0.0.1:${origin.port}/`, { protocol: "http2", tls: { ca: tls.cert } });
      });

      test.skipIf(isWindows)("over HTTP/3", async () => {
        await using server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          tls,
          http3: true,
          http1: false,
          fetch: () => new Response(wire, { headers: { "content-encoding": "gzip" } }),
        });
        await expectAllHeads(`https://127.0.0.1:${server.port}/`, { protocol: "http3", tls: { ca: tls.cert } });
      });
    });
  });

  // The consumer sets the pace on every transport, and also once the transport is gone.
  describe("however the response ends", () => {
    const MIB = 1 << 20;
    // More than a whole-body consumer gets in one turn of the HTTP thread.
    const SIZE = 5 * MIB;
    const repeat = (count: number, piece: Buffer, end: Buffer): Buffer[] => [...Array(count).fill(piece), end];
    const mib = Buffer.alloc(MIB, 65);
    // Less than one pass of the decoder.
    const small = Buffer.alloc(MARK / 2, 65);
    function withWrongCrc(member: Buffer) {
      member[member.length - 8] ^= 1;
      return member;
    }
    // All "A". When a damaged body fails shows how far the decoder has come.
    const bodies: Record<string, () => [Enc, Buffer[]]> = {
      whole: () => ["gzip", repeat(SIZE / small.length, gzipSync(small), gzipSync(""))],
      wholeInOnePacket: () => ["zstd", repeat(SIZE / MIB, zstdCompressSync(mib), zstdCompressSync(""))],
      damaged: () => ["gzip", repeat(SIZE / small.length, gzipSync(small), withWrongCrc(gzipSync("")))],
      // The empty pieces give the HTTP thread the turns to get to the end.
      damagedInOnePiece: () => ["gzip", [Buffer.concat(bodies.damaged()[1]), ...Array(4).fill(Buffer.alloc(0))]],
      // About as long on the wire.
      longerThanTheWindow: () => ["gzip", repeat(20, gzipSync(mib, { level: 0 }), gzipSync(""))],
      // Its end is far enough out for everything else in a test to come first.
      damagedFarOut: () => ["zstd", repeat(256, zstdCompressSync(mib), Buffer.from("not zstd"))],
      inflatedInOneCall: () => ["gzip", [gzipSync(Buffer.alloc(24 * MIB, 65))]],
      // By its last four bytes, one call would do.
      notInflatedInOneCall: () => ["gzip", repeat(39, gzipSync(mib), gzipSync(mib))],
    };
    function bodyFor(path: string) {
      const [enc, pieces] = bodies[path.split("/").at(-1)!]();
      return { enc, pieces, wire: Buffer.concat(pieces) };
    }

    type Origin = AsyncDisposable & { url: string; opts: object; end: () => Promise<unknown> };
    const insecure = { tls: { rejectUnauthorized: false } };

    async function http1(
      framing: Framing,
      how: "reset" | "end" | "end of the tunnel" | "late body",
      secure = how === "end of the tunnel",
    ): Promise<Origin> {
      const raw: import("node:net").Socket[] = [];
      const answered: import("node:net").Socket[] = [];
      const late: (() => void)[] = [];
      const firstAnswer = Promise.withResolvers<void>();
      const handler = (s: import("node:net").Socket) => {
        s.on("error", () => {});
        // A response that has arrived whole gives its connection to the next request.
        s.on("data", request => {
          const path = /^[A-Z]+ (\S+) HTTP/.exec(request.toString("latin1"))?.[1];
          if (!path) return;
          const { enc, wire } = bodyFor(path);
          const [field, before, after] = {
            "content-length": [`Content-Length: ${wire.length}`, "", ""],
            "chunked": ["Transfer-Encoding: chunked", `${wire.length.toString(16)}\r\n`, "\r\n0\r\n\r\n"],
            "close-delimited": ["Connection: close", "", ""],
          }[framing];
          const head = `HTTP/1.1 200 OK\r\nContent-Encoding: ${enc}\r\n${field}\r\n\r\n`;
          const body = Buffer.concat([Buffer.from(before), wire, Buffer.from(after)]);
          if (how === "late body") late.push(() => s.end(body));
          // One write, so the body is with the client when it has the head.
          s.write(how === "late body" ? head : Buffer.concat([Buffer.from(head), body]));
          answered.push(s);
          firstAnswer.resolve();
        });
      };
      const server = secure ? createTlsServer(tls, handler) : createTcpServer(handler);
      server.on("connection", s => raw.push(s));
      const listener = await listening(server);
      const proxy = how === "end of the tunnel" ? await serveConnectProxy() : undefined;
      return {
        url: `${secure ? "https" : "http"}://127.0.0.1:${listener.port}/`,
        opts: { ...insecure, proxy: proxy?.url },
        async end() {
          await firstAnswer.promise;
          if (how === "reset") for (const s of raw) s.resetAndDestroy();
          else if (how === "end") for (const s of answered) s.end();
          else if (how === "late body") for (const write of late) write();
          // The proxy answers the close, unless the client has closed first.
          else await Promise.all(answered.map(s => s.closed || new Promise(closed => s.once("close", closed).end())));
        },
        async [Symbol.asyncDispose]() {
          await proxy?.[Symbol.asyncDispose]();
          await listener[Symbol.asyncDispose]();
        },
      };
    }

    type StreamEnd = "content-length" | "end of the stream" | "open stream";

    async function http2(how: StreamEnd, pieceByPiece = false): Promise<Origin> {
      const late: [ServerHttp2Stream, Buffer[]][] = [];
      const server = createSecureServer({ ...tls, allowHTTP1: false });
      server.on("stream", (stream: ServerHttp2Stream, headers) => {
        const { enc, pieces, wire } = bodyFor(headers[":path"]!);
        stream.on("error", () => {});
        stream.respond({
          ":status": 200,
          "content-encoding": enc,
          ...(how === "content-length" ? { "content-length": wire.length } : {}),
        });
        if (pieceByPiece) late.push([stream, pieces]);
        else if (how === "end of the stream") stream.end(wire);
        else stream.write(wire);
      });
      const listener = await listening(server);
      // The client has read a piece when it answers the PING behind it.
      async function send([stream, pieces]: (typeof late)[number]) {
        const session = stream.session!;
        for (const piece of pieces) {
          stream.write(piece);
          await new Promise(answered => session.ping(answered));
        }
      }
      return {
        ...listener,
        url: `https://127.0.0.1:${listener.port}/`,
        opts: { ...insecure, protocol: "http2" },
        end: () => Promise.all(late.map(send)),
      };
    }

    async function http3(how: StreamEnd | "late end of the stream"): Promise<Origin> {
      const late: ReadableStreamDefaultController[] = [];
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls,
        http3: true,
        http1: false,
        fetch(request) {
          const { enc, wire } = bodyFor(request.url);
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(wire);
              if (how === "end of the stream") controller.close();
              if (how === "late end of the stream") late.push(controller);
            },
          });
          return new Response(how === "content-length" ? wire : stream, { headers: { "content-encoding": enc } });
        },
      });
      return {
        url: server.url.href,
        opts: { ...insecure, protocol: "http3" },
        end: async () => late.forEach(controller => controller.close()),
        [Symbol.asyncDispose]: () => server.stop(true),
      };
    }

    // `ended()` has the origin end what it answered. It returns once another request is through,
    // so the HTTP thread is past that. `read()` stops when the body ends or fails, or at `most`.
    async function run(origin: Origin, script: string, extraEnv: object = {}) {
      await using other = Bun.serve({ port: 0, fetch: () => new Response("other") });
      const prelude = /* js */ `
        const get = (path, more) => fetch(${JSON.stringify(origin.url)} + path, { ...${JSON.stringify(origin.opts)}, ...more });
        const s3file = (key, endpoint = ${JSON.stringify(origin.url)}) =>
          new Bun.S3Client({ accessKeyId: "t", secretAccessKey: "t", endpoint, bucket: "b" }).file(key);
        const getOther = async () => (await fetch(${JSON.stringify(other.url.href)})).text();
        async function ended() {
          process.stdout.write("end\\n");
          for await (const line of console) if (line === "go") break;
          await getOther();
        }
        async function read(chunks, most = Infinity) {
          let total = 0, foreign = 0, code;
          try {
            for await (const chunk of chunks) {
              total += chunk.length;
              if (!Buffer.alloc(chunk.length, 65).equals(chunk)) foreign++;
              if (total >= most) break;
            }
          } catch (e) {
            code = e.code;
          }
          return { total, foreign, code };
        }
        const report = result => process.stdout.write(JSON.stringify(result) + "\\n");
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", prelude + script],
        env: { ...env, ...extraEnv },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderr = proc.stderr.text();
      const lines: string[] = [];
      for await (const line of forEachLine(proc.stdout)) {
        if (line === "end") {
          await origin.end();
          proc.stdin.write("go\n");
          proc.stdin.end();
        } else lines.push(line);
      }
      const exitCode = await proc.exited;
      const result = lines.find(line => line.startsWith("{"));
      if (!result) throw new Error(`client exited ${exitCode}: ${await stderr}`);
      return { result: JSON.parse(result), stderr: await stderr, exitCode, lines };
    }

    const whole = { total: SIZE, foreign: 0 };
    // What was decoded and not read yet is dropped with the error.
    const mostOfIt = ({ total, ...rest }: { total: number }) => ({ most: total > SIZE - MIB || total, ...rest });

    const origins: [string, () => Promise<Origin>][] = [
      ["content-length, reset", () => http1("content-length", "reset")],
      ["chunked, reset", () => http1("chunked", "reset")],
      ["close-delimited, reset", () => http1("close-delimited", "reset")],
      ["content-length, reset under TLS", () => http1("content-length", "reset", true)],
      ["close-delimited, end", () => http1("close-delimited", "end")],
      ["content-length, end of the tunnel", () => http1("content-length", "end of the tunnel")],
      ["close-delimited, end of the tunnel", () => http1("close-delimited", "end of the tunnel")],
      ["HTTP/2, content-length", () => http2("content-length")],
      ["HTTP/2, content-length, piece by piece", () => http2("content-length", true)],
      ["HTTP/2, end of the stream", () => http2("end of the stream")],
      ["HTTP/2, open stream", () => http2("open stream")],
      ["HTTP/3, content-length", () => http3("content-length")],
      ["HTTP/3, end of the stream", () => http3("end of the stream")],
      ["HTTP/3, open stream", () => http3("open stream")],
    ];
    describe.each(origins)("%s", (name, serve) => {
      const isOpen = name.endsWith("open stream");
      test.skipIf(isWindows && name.startsWith("HTTP/3"))("the body is decoded as it is read", async () => {
        await using origin = await serve();
        const { result, exitCode } = await run(
          origin,
          `const [damaged, streamed, buffered] = await Promise.all([get("damaged"), get("whole"), get("whole")]);
           await ended();
           report({
             damaged: await read(damaged.body),
             streamed: await read(streamed.body, ${isOpen ? SIZE : Infinity}),
             buffered: ${isOpen ? "undefined" : "await read([await buffered.bytes()])"},
           });`,
        );
        expect({ ...result, damaged: mostOfIt(result.damaged), exitCode }).toEqual({
          damaged: { most: true, foreign: 0, code: "ZlibError" },
          streamed: whole,
          buffered: isOpen ? undefined : whole,
          exitCode: 0,
        });
      });
    });

    describe.each(origins.filter(([name]) => /^(content-length, end of the tunnel|HTTP\/2, end)/.test(name)))(
      "%s, body not read",
      (_, serve) => {
        test("the next request does not wait for it", async () => {
          await using origin = await serve();
          const { result, stderr, exitCode } = await run(
            origin,
            `const first = await get("whole");
             await ended();
             report({ first: await read(first.body), next: await read((await get("whole")).body) });`,
            { BUN_CONFIG_MAX_HTTP_REQUESTS: "1" },
          );
          expect({ result, stderr, exitCode }).toEqual({
            result: { first: whole, next: whole },
            stderr: "",
            exitCode: 0,
          });
        });

        test("the upload is cancelled short of its length, and the body is still there", async () => {
          await using origin = await serve();
          const { result, stderr, exitCode } = await run(
            origin,
            `const cancelled = Promise.withResolvers();
             const body = new ReadableStream({
               start: controller => controller.enqueue(new Uint8Array(1)),
               cancel: cancelled.resolve,
             });
             const res = await get("whole", { method: "POST", body, duplex: "half", headers: { "content-length": "2" } });
             await ended();
             await cancelled.promise;
             await getOther();
             report(await read(res.body));`,
          );
          expect({ result, stderr, exitCode }).toEqual({ result: whole, stderr: "", exitCode: 0 });
        });

        // terminate() waits until the HTTP thread has handed the request back.
        test("the worker that fetched it terminates", async () => {
          await using origin = await serve();
          const { result, stderr, exitCode } = await run(
            origin,
            `import { once } from "node:events";
             import { Worker } from "node:worker_threads";
             const worker = new Worker(
               \`const { parentPort, workerData } = require("node:worker_threads");
                 parentPort.on("message", () => {});
                 fetch(...workerData).then(res => parentPort.postMessage((globalThis.res = res).status));\`,
               { eval: true, workerData: ${JSON.stringify([origin.url + "damaged", origin.opts])} },
             );
             const [status] = await once(worker, "message");
             await ended();
             await worker.terminate();
             report({ status });`,
          );
          expect({ result, stderr, exitCode }).toEqual({ result: { status: 200 }, stderr: "", exitCode: 0 });
        });
      },
    );

    test("a body that is not read does not keep what was uploaded", async () => {
      await using origin = await http2("end of the stream");
      const { result, stderr, exitCode } = await run(
        origin,
        `const upload = Buffer.alloc(${16 * MIB}, 1);
         const post = () => get("whole", { method: "POST", body: upload });
         const rss = async () => (await getOther(), Bun.gc(true), process.memoryUsage.rss());
         const kept = [await post()];
         const before = await rss();
         for (let i = 0; i < 8; i++) kept.push(await post());
         report({ grown: (await rss()) - before, last: await read(kept.at(-1).body) });`,
        withoutAsanQuarantine(env),
      );
      // The uploads are 128 MiB.
      const most = (isASAN || isDebug ? 80 : 48) * MIB;
      expect({ ...result, grown: result.grown < most || result.grown, stderr, exitCode }).toEqual({
        grown: true,
        last: whole,
        stderr: "",
        exitCode: 0,
      });
    });

    test.each([
      ["not read", ""],
      ["not read to its end", "await res.body.getReader().read();"],
    ])("a body that is %s counts towards the next collection", async (_, use) => {
      await using origin = await http2("end of the stream");
      const { result, stderr, exitCode } = await run(
        origin,
        `import { heapStats } from "bun:jsc";
         const extra = () => heapStats().extraMemorySize - process.memoryUsage().arrayBuffers;
         const before = extra();
         for (let i = 0; i < 10; i++) {
           const res = await get("whole");
           ${use}
         }
         report({ MiB: (extra() - before) >> 20 });`,
        { BUN_JSC_useGC: "0" },
      );
      // The last ones may still be on their way.
      expect({ counted: result.MiB >= 8 || result.MiB, stderr, exitCode }).toEqual({
        counted: true,
        stderr: "",
        exitCode: 0,
      });
    });

    test("a body that fails keeps its error when the upload's cancel() aborts the request", async () => {
      await using origin = await http2("content-length", true);
      const { result, exitCode } = await run(
        origin,
        `import { readFileSync, writeSync } from "node:fs";
         const abort = new AbortController();
         const body = new ReadableStream({
           start: controller => controller.enqueue(new Uint8Array(1)),
           cancel: () => abort.abort(),
         });
         const res = await get("damagedInOnePiece", { method: "POST", body, duplex: "half", signal: abort.signal });
         const bytes = res.bytes().catch(e => e.code);
         // Blocks, so the end of the stream and the failure are looked at together.
         writeSync(1, "end\\n");
         readFileSync(0);
         report({ code: await bytes });`,
      );
      expect({ result, exitCode }).toEqual({ result: { code: "ZlibError" }, exitCode: 0 });
    });

    test.each([
      ["res.bytes()", `get("damagedFarOut").then(res => res.bytes())`],
      ["s3file.bytes()", `s3file("damagedFarOut").bytes()`],
    ])("the next request waits until %s is decoded", async (_, long) => {
      await using origin = await http1("content-length", "end");
      const { result, exitCode } = await run(
        origin,
        `report({ first: await Promise.race([${long}.catch(() => "long"), getOther()]) });
         process.exit(0);`,
        { BUN_CONFIG_MAX_HTTP_REQUESTS: "1" },
      );
      expect({ result, exitCode }).toEqual({ result: { first: "long" }, exitCode: 0 });
    });

    test.each([
      ["with the head", () => http1("content-length", "end")],
      ["later", () => http2("content-length", true)],
    ])("the next request does not wait for the reader of a body that arrives %s", async (_, serve) => {
      await using origin = await serve();
      const { result, stderr, exitCode } = await run(
        origin,
        `const reader = (await get("whole")).body.getReader();
         const first = reader.read();
         await ended();
         let total = (await first).value.length;
         for (let r; !(r = await reader.read()).done; ) total += r.value.length;
         report({ total });`,
        { BUN_CONFIG_MAX_HTTP_REQUESTS: "1" },
      );
      expect({ result, stderr, exitCode }).toEqual({ result: { total: SIZE }, stderr: "", exitCode: 0 });
    });

    describe.each(origins.filter(([name]) => /^HTTP.., content-length$/.test(name)))("%s", (name, serve) => {
      test.skipIf(isWindows && name.startsWith("HTTP/3"))("res.bytes() gets more than the window holds", async () => {
        await using origin = await serve();
        const { result, stderr, exitCode } = await run(
          origin,
          `const res = await get("longerThanTheWindow"); await getOther(); report(await read([await res.bytes()]));`,
        );
        expect({ result, stderr, exitCode }).toEqual({
          result: { total: 20 * MIB, foreign: 0 },
          stderr: "",
          exitCode: 0,
        });
      });
    });

    test("a body that is read right away counts once towards the next collection", async () => {
      await using origin = await http1("content-length", "end");
      const { result, stderr, exitCode } = await run(
        origin,
        `import { heapStats } from "bun:jsc";
         const extra = () => heapStats().extraMemorySize - process.memoryUsage().arrayBuffers;
         const before = extra();
         for (let i = 0; i < 10; i++) await (await get("whole")).bytes();
         report({ MiB: (extra() - before) >> 20 });`,
        { BUN_JSC_useGC: "0" },
      );
      expect({ result, stderr, exitCode }).toEqual({ result: { MiB: 0 }, stderr: "", exitCode: 0 });
    });

    // `far` occupies the HTTP thread, which then sends before it polls. Windows drops what it has received with the reset.
    test.skipIf(isWindows)("the end of an early response is read after the upload ran into a reset", async () => {
      await using origin = await http1("content-length", "end");
      const { result, exitCode } = await run(
        origin,
        `import { once } from "node:events";
         import { createServer } from "node:net";
         const wire = await (await get("whole", { decompress: false })).bytes();
         const head = "HTTP/1.1 200 OK\\r\\nContent-Encoding: gzip\\r\\nContent-Length: " + wire.length + "\\r\\n\\r\\n";
         const peers = [], uploads = [], responses = [];
         const server = createServer(socket =>
           socket.once("data", () => {
             peers.push(socket);
             socket.write(Buffer.concat([Buffer.from(head), wire.subarray(0, -1)]));
           }),
         );
         await once(server.listen(0, "127.0.0.1"), "listening");
         for (let i = 0; i < 8; i++) {
           const body = new ReadableStream({ start: controller => void uploads.push(controller) });
           uploads[i].enqueue(new Uint8Array(1));
           const url = "http://127.0.0.1:" + server.address().port;
           responses.push(await fetch(url, { method: "POST", body, duplex: "half" }));
         }
         const far = await get("damagedFarOut");
         for (const peer of peers) await new Promise(sent => peer.write(wire.subarray(-1), sent));
         far.bytes().catch(() => {});
         for (let i = 0; i < 8; i++) {
           await getOther();
           peers[i].resetAndDestroy();
           uploads[i].enqueue(new Uint8Array(1));
         }
         await getOther();
         report({ bodies: await Promise.all(responses.map(res => read(res.body))) });
         process.exit(0);`,
      );
      expect({ result, exitCode }).toEqual({ result: { bodies: Array(8).fill(whole) }, exitCode: 0 });
    });

    // The stalled request shares its connection, and so its timer, with the body.
    test("reading a held HTTP/2 body does not put off the timeout of another request", async () => {
      const server = createSecureServer({ ...tls, allowHTTP1: false });
      server.on("stream", (stream: ServerHttp2Stream, headers) => {
        stream.on("error", () => {});
        if (headers[":path"] === "/stalled") return;
        stream.respond({ ":status": 200, "content-encoding": "zstd" });
        stream.write(Buffer.concat(Array(1 << 14).fill(zstdCompressSync(mib))));
      });
      await using listener = await listening(server);
      const { result, exitCode } = await run(
        {
          ...listener,
          url: `https://127.0.0.1:${listener.port}/`,
          opts: { ...insecure, protocol: "http2" },
          end: async () => {},
        },
        `const reader = (await get("held")).body.getReader();
         let code;
         get("stalled").catch(e => (code = e.name));
         while (!code) await reader.read().catch(() => {}), await Bun.sleep(5);
         report({ code });
         process.exit(0);`,
        { BUN_CONFIG_HTTP_IDLE_TIMEOUT: "1" },
      );
      expect({ result, exitCode }).toEqual({ result: { code: "TimeoutError" }, exitCode: 0 });
    }, 20_000);

    test("an HTTP/2 origin that went quiet times out once the held body is read", async () => {
      await using origin = await http2("open stream");
      const { result, exitCode } = await run(
        origin,
        `const res = await get("whole");
         await ended();
         report({ code: await res.body.pipeTo(new WritableStream()).catch(e => e.name) });`,
        { BUN_CONFIG_HTTP_IDLE_TIMEOUT: "1" },
      );
      expect({ result, exitCode }).toEqual({ result: { code: "TimeoutError" }, exitCode: 0 });
    }, 20_000);

    // A damaged body is reported on stderr once the decoder gets there. `busy` occupies the HTTP
    // thread, which then finds the consumer's request for more and its withdrawal together.
    test.each([
      ["res.body.cancel()", `res.body.cancel();`],
      ["abort() after reader.read()", `res.body.getReader().read().catch(() => {}); abort.abort();`],
      ["abort() after res.bytes()", `res.bytes().catch(() => {}); abort.abort();`],
    ])("%s ends the decoding", async (_, giveUp) => {
      await using origin = await http1("content-length", "end");
      const { result, stderr, exitCode } = await run(
        origin,
        `const abort = new AbortController();
         const held = await get("inflatedInOneCall");
         const res = await get("damagedFarOut", { signal: abort.signal });
         const busy = held.bytes();
         ${giveUp}
         report({ busy: (await busy).length, other: await getOther() });`,
      );
      expect({ result, stderr, exitCode }).toEqual({
        result: { busy: 24 * MIB, other: "other" },
        stderr: "",
        exitCode: 0,
      });
    });

    // Bodies take turns, so the short one ends first though it was asked for last.
    test.each([
      [
        "res.bytes()",
        `const [far, res] = [await get("damagedFarOut"), await get("whole")];
         const [long, short] = [far.bytes(), res.bytes()];`,
      ],
      [
        "s3file.bytes()",
        `import { once } from "node:events";
         import { createServer } from "node:net";
         const res = await get("whole");
         const wire = await (await get("damagedFarOut", { decompress: false })).bytes();
         const { promise: short, resolve } = Promise.withResolvers();
         const bucket = createServer(socket =>
           socket.once("data", () => {
             const head = "HTTP/1.1 200 OK\\r\\nContent-Encoding: zstd\\r\\nContent-Length: " + wire.length + "\\r\\n\\r\\n";
             socket.write(Buffer.concat([Buffer.from(head), wire]));
             resolve(res.bytes());
           }),
         );
         await once(bucket.listen(0, "127.0.0.1"), "listening");
         const long = s3file("k", "http://127.0.0.1:" + bucket.address().port).bytes();`,
      ],
    ])("%s leaves room for another body", async (_, both) => {
      await using origin = await http1("content-length", "end");
      const { result, exitCode } = await run(
        origin,
        `${both}
         report({ first: await Promise.race([short.then(bytes => bytes.length), long.catch(e => e.code)]) });
         process.exit(0);`,
      );
      expect({ result, exitCode }).toEqual({ result: { first: SIZE }, exitCode: 0 });
    });

    test.each(["content-length", "chunked", "close-delimited"] as Framing[])(
      "s3file.bytes() gets a whole %s body",
      async framing => {
        await using origin = await http1(framing, "end");
        const { result, stderr, exitCode } = await run(
          origin,
          `const bytes = s3file("whole").bytes(); await ended(); report(await read([await bytes]));`,
        );
        expect({ result, stderr, exitCode }).toEqual({ result: whole, stderr: "", exitCode: 0 });
      },
    );

    test("s3file.stream() is decoded as it is read after a reset", async () => {
      await using origin = await http1("content-length", "reset");
      const { result, exitCode } = await run(
        origin,
        `const stream = s3file("damaged").stream();
         const reader = stream.getReader();
         await reader.read();
         reader.releaseLock();
         await ended();
         report(await read(stream));`,
      );
      expect({ ...mostOfIt(result), exitCode }).toEqual({ most: true, foreign: 0, code: "ZlibError", exitCode: 0 });
    });

    // The scopes log every pass, and every time reading from the socket starts again.
    test.skipIf(!isDebug)("the socket is not read while there is input left to decode", async () => {
      await using origin = await http1("close-delimited", "end");
      const { result, lines, stderr, exitCode } = await run(
        origin,
        `const res = await get("whole"); await ended(); report(await read([await res.bytes()]));`,
        { BUN_DEBUG_HTTPInternalState: "1", BUN_DEBUG_fetch: "1" },
      );
      const events = (lines.join("\n") + stderr).match(/Decompressing|resume receive/g)!;
      expect({ result, passesBefore: events.indexOf("resume receive"), exitCode }).toEqual({
        result: whole,
        passesBefore: SIZE / MARK + 1,
        exitCode: 0,
      });
    });

    test.skipIf(!isDebug)("reading from the socket stops when a turn leaves input to decode", async () => {
      await using origin = await http1("close-delimited", "late body");
      const { result, lines, stderr, exitCode } = await run(
        origin,
        `const bytes = (await get("wholeInOnePacket")).bytes(); await ended(); report(await read([await bytes]));`,
        { BUN_DEBUG_HTTPInternalState: "1", BUN_DEBUG_fetch: "1" },
      );
      const events = (lines.join("\n") + stderr).match(/Decompressing|pause receive/g)!;
      expect({ result, passesBefore: events.indexOf("pause receive"), exitCode }).toEqual({
        result: whole,
        passesBefore: (4 * MIB) / MARK,
        exitCode: 0,
      });
    });

    test.skipIf(!isDebug)("only the first pass gets the room that one call would need", async () => {
      await using origin = await http1("content-length", "end");
      const { result, lines, stderr, exitCode } = await run(
        origin,
        `report(await read([await (await get("notInflatedInOneCall")).bytes()]));`,
        { BUN_DEBUG_HTTPInternalState: "1" },
      );
      const passes = (lines.join("\n") + stderr).match(/Decompressing/g)!.length;
      expect({ result, rest: passes > (8 * MIB) / MARK || passes, exitCode }).toEqual({
        result: { total: 40 * MIB, foreign: 0 },
        rest: true,
        exitCode: 0,
      });
    });

    // An endless body. The decoder fails long after it started, and before it gets to the filler.
    async function endless(protocol: "http2" | "http3") {
      const { enc, wire } = bodyFor("damagedFarOut");
      const window = (protocol === "http2" ? 16 : 6) * MIB;
      const { add, api } = progress(Infinity);
      const next = () => {
        const piece = api.sent() ? PAYLOAD : wire;
        add(piece.length);
        return piece;
      };
      const rest = {
        opts: { ...insecure, protocol },
        end: () => api.wrote(window),
        pastTheWindow: () => api.sent() - window,
      };
      if (protocol === "http3") {
        const server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          tls,
          http3: true,
          http1: false,
          fetch: () =>
            new Response(new ReadableStream({ pull: controller => controller.enqueue(next()) }), {
              headers: { "content-encoding": enc },
            }),
        });
        return { ...rest, url: server.url.href, [Symbol.asyncDispose]: () => server.stop(true) };
      }
      const server = createSecureServer({ ...tls, allowHTTP1: false, maxSessionMemory: 64 });
      server.on("stream", (stream: ServerHttp2Stream) => {
        stream.on("error", () => {});
        stream.respond({ ":status": 200, "content-encoding": enc });
        (function push() {
          while (stream.write(next()));
          stream.once("drain", push);
        })();
      });
      const listener = await listening(server);
      return { ...rest, ...listener, url: `https://127.0.0.1:${listener.port}/` };
    }

    describe.each(["http2", "http3"] as const)("%s", protocol => {
      test.skipIf(isWindows && protocol === "http3")(
        "the origin is not asked for more while there is input left to decode",
        async () => {
          await using origin = await endless(protocol);
          const { result, exitCode } = await run(
            origin,
            `const res = await get(""); await ended(); report({ code: await res.bytes().catch(e => e.code) });`,
          );
          const past = origin.pastTheWindow();
          expect({ result, little: past < MARK || past, exitCode }).toEqual({
            result: { code: "ZstdDecompressionError" },
            little: true,
            exitCode: 0,
          });
        },
      );
    });

    // What arrives within the stream's window is taken out of the connection, decoded or not.
    test.skipIf(isWindows)(
      "the end of an HTTP/3 stream cancels the upload while there is input left to decode",
      async () => {
        await using origin = await http3("late end of the stream");
        const { result, stderr, exitCode } = await run(
          origin,
          `const cancelled = Promise.withResolvers();
         const body = new ReadableStream({
           start: controller => controller.enqueue(new Uint8Array(1)),
           cancel: cancelled.resolve,
         });
         const reader = (await get("wholeInOnePacket", { method: "POST", body, duplex: "half" })).body.getReader();
         let total = (await reader.read()).value.length;
         await ended();
         await cancelled.promise;
         for (let r; !(r = await reader.read()).done; ) total += r.value.length;
         report({ total });`,
        );
        expect({ result, stderr, exitCode }).toEqual({ result: { total: SIZE }, stderr: "", exitCode: 0 });
      },
    );
  });
});

// No collection runs in these clients, so no finalizer can give a slot back.
describe.concurrent("fetch() gives the request slot of an unread body to the next request", () => {
  async function run(script: string, url: string, opts: object = {}, limit: { max?: string } = { max: "4" }) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `const url = ${JSON.stringify(url)}, opts = ${JSON.stringify(opts)};${script}`],
      env: { ...bunEnv, BUN_CONFIG_MAX_HTTP_REQUESTS: limit.max, BUN_JSC_useGC: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const printed = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });

  async function serveRaw(response: Buffer[], onRequest: (path: string) => unknown = () => {}) {
    const sockets = new Set<import("node:net").Socket>();
    const origin = createTcpServer(socket => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("data", data => {
        onRequest(data.toString("latin1").split(" ")[1]);
        socket.write(Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\n"), ...response]));
      });
    });
    await once(origin.listen(0, "127.0.0.1"), "listening");
    return {
      url: `http://127.0.0.1:${(origin.address() as import("node:net").AddressInfo).port}/`,
      [Symbol.dispose]() {
        origin.close();
        for (const socket of sockets) socket.destroy();
      },
    };
  }

  const STATUSES = /* js */ `
    let ok = 0;
    const count = ({ status }) => void (status === 200 && ok++);
    for (let i = 0; i < 6; i++) count(await fetch(url, opts));
    await Promise.all(Array.from({ length: 6 }, () => fetch(url, opts).then(count)));
    // Looking at \`body\` isn't reading it.
    for (let i = 0; i < 6; i++) {
      const res = await fetch(url, opts);
      if (res.body) count(res);
    }
    console.log(ok);
    process.exit(0);
  `;

  const big = Buffer.alloc(1024 * 1024, "a");
  const gzipped = gzipSync(Buffer.alloc(64 * 1024 * 1024));
  const quiet = [Buffer.from("Content-Length: 100000\r\n\r\nonly this much")];
  test.each<[string, Buffer[]]>([
    ["larger than the receive buffer", [Buffer.from(`Content-Length: ${big.length}\r\n\r\n`), big]],
    [
      "compressed, and held undecoded",
      [Buffer.from(`Content-Encoding: gzip\r\nContent-Length: ${gzipped.length}\r\n\r\n`), gzipped],
    ],
    ["cut off by an origin that went quiet", quiet],
    [
      "chunked, and larger than the receive buffer",
      [
        Buffer.from(`Transfer-Encoding: chunked\r\n\r\n${big.length.toString(16)}\r\n`),
        big,
        Buffer.from("\r\n0\r\n\r\n"),
      ],
    ],
    [
      "chunked, and cut off by an origin that went quiet",
      [Buffer.from("Transfer-Encoding: chunked\r\n\r\n186a0\r\nonly this much")],
    ],
  ])("the dropped bodies are %s", async (_, response) => {
    using origin = await serveRaw(response);
    expect(await run(STATUSES, origin.url)).toEqual(printed("18\n"));
  });

  test("over HTTP/2, with fewer streams on a connection than there are bodies", async () => {
    const server = createSecureServer({ ...tls, allowHTTP1: false, settings: { maxConcurrentStreams: 5 } });
    server.on("stream", (stream: ServerHttp2Stream) => {
      stream.on("error", () => {});
      stream.respond({ ":status": 200 });
      stream.write("only this much");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const url = `https://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/`;
      expect(await run(STATUSES, url, { protocol: "http2", tls: { ca: tls.cert } })).toEqual(printed("18\n"));
    } finally {
      server.close();
    }
  });

  test.skipIf(isWindows)("over HTTP/3", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls,
      http3: true,
      http1: false,
      fetch: () => new Response(new ReadableStream({ start: controller => controller.enqueue(PAYLOAD) })),
    });
    const url = `https://127.0.0.1:${server.port}/`;
    expect(await run(STATUSES, url, { protocol: "http3", tls: { ca: tls.cert } })).toEqual(printed("18\n"));
  });

  describe.each<[string, Buffer[]]>([
    ["larger than the receive buffer", [Buffer.from(`Content-Length: ${big.length}\r\n\r\n`), big]],
    ["cut off by an origin that went quiet", quiet],
  ])("a body %s whose reader let go", (_, response) => {
    test.each([
      ["before it read", "res.body.getReader().releaseLock()"],
      ["after a read", "const reader = res.body.getReader(); await reader.read(); reader.releaseLock()"],
      ["by leaving a loop", "for await (const chunk of res.body.values({ preventCancel: true })) break"],
    ])("%s", async (_, letGo) => {
      using origin = await serveRaw(response);
      const script = /* js */ `
        let ok = 0;
        for (let i = 0; i < 6; i++) {
          const res = await fetch(url);
          ${letGo};
          ok++;
        }
        console.log(ok);
        process.exit(0);
      `;
      expect(await run(script, origin.url)).toEqual(printed("6\n"));
    });
  });

  test("the next reader gets the rest of a body whose first reader let go", async () => {
    using origin = await serveRaw([Buffer.from(`Content-Length: ${big.length}\r\n\r\n`), big]);
    const script = /* js */ `
      let total = 0;
      const responses = await Promise.all(
        Array.from({ length: 9 }, async () => {
          const res = await fetch(url);
          const reader = res.body.getReader();
          const { value } = await reader.read();
          total += value.length;
          reader.releaseLock();
          return res;
        }),
      );
      for (const res of responses) for await (const chunk of res.body) total += chunk.length;
      console.log(total);
    `;
    expect(await run(script, origin.url)).toEqual(printed(`${9 * big.length}\n`));
  });

  test("bodies that are read after all the heads are in arrive whole", async () => {
    using origin = await serveRaw([Buffer.from(`Content-Length: ${big.length}\r\n\r\n`), big]);
    const script = /* js */ `
      const responses = await Promise.all(Array.from({ length: 9 }, () => fetch(url)));
      let total = 0;
      for (const res of responses) total += (await res.bytes()).length;
      console.log(total);
    `;
    expect(await run(script, origin.url)).toEqual(printed(`${9 * big.length}\n`));
  });

  describe("an event stream", () => {
    const byDefault = { max: undefined };
    // In turns of 32, because an origin on macOS queues at most 128 connections.
    const REPEAT = /* js */ `
      async function repeat(count, once) {
        for (; count > 0; count -= 32) await Promise.all(Array.from({ length: Math.min(count, 32) }, once));
      }
    `;
    // One more than the default limit, all open and read, and then a request to each origin.
    const STREAMS = /* js */ `
      ${REPEAT}
      const heads = new Set();
      await repeat(257, async () => {
        const reader = (await fetch(url, opts)).body.getReader();
        heads.add(new TextDecoder().decode((await reader.read()).value));
        // Stays pending: the origin sends no more.
        reader.read().catch(() => {});
      });
      const other = opts.other && (await fetch(opts.other));
      console.log([...heads].join(), (await fetch(url, opts)).status, other?.status);
      process.exit(0);
    `;
    const chunked = (contentType: string) => [
      Buffer.from(`Content-Type: ${contentType}\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n:\n\r\n`),
    ];

    describe("doesn't count toward the default limit once its head is in", () => {
      test.each(["text/event-stream", "Text/Event-Stream ; charset=utf-8"])("%s", async contentType => {
        using origin = await serveRaw(chunked(contentType));
        using other = await serveRaw([Buffer.from("Content-Length: 0\r\n\r\n")]);
        expect(await run(STREAMS, origin.url, { other: other.url }, byDefault)).toEqual(printed(":\n 200 200\n"));
      });

      test("read with res.text()", async () => {
        using origin = await serveRaw(chunked("text/event-stream"));
        const script = /* js */ `
          ${REPEAT}
          await repeat(257, async () => void (await fetch(url)).text().catch(() => {}));
          console.log((await fetch(url)).status);
          process.exit(0);
        `;
        expect(await run(script, origin.url, {}, byDefault)).toEqual(printed("200\n"));
      });

      test("over HTTP/2", async () => {
        const server = createSecureServer({ ...tls, allowHTTP1: false });
        server.on("stream", (stream: ServerHttp2Stream) => {
          stream.on("error", () => {});
          stream.respond({ ":status": 200, "content-type": "text/event-stream" });
          stream.write(":\n");
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        try {
          const url = `https://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/`;
          const opts = { protocol: "http2", tls: { ca: tls.cert } };
          expect(await run(STREAMS, url, opts, byDefault)).toEqual(printed(":\n 200 undefined\n"));
        } finally {
          server.close();
        }
      });

      test.skipIf(isWindows)("over HTTP/3", async () => {
        using server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          tls,
          http3: true,
          http1: false,
          fetch: () =>
            new Response(new ReadableStream({ start: controller => controller.enqueue(":\n") }), {
              headers: { "content-type": "text/event-stream" },
            }),
        });
        const opts = { protocol: "http3", tls: { ca: tls.cert } };
        expect(await run(STREAMS, `https://127.0.0.1:${server.port}/`, opts, byDefault)).toEqual(
          printed(":\n 200 undefined\n"),
        );
      });
    });

    // An aborted request shows that the HTTP thread has looked at "/waits". The probes take no slot, so they get to the
    // origin before "/waits" only if that has none either.
    const FILL = /* js */ `
      ${REPEAT}
      const controller = new AbortController();
      const { signal } = controller;
      await repeat(opts.count, async (_, i) => {
        // The first of each turn is redirected to "/taken".
        const res = await fetch((i === 0 && opts.redirect) || url + "taken", { signal });
        res.text().catch(() => {});
      });
      const waits = fetch(url + "waits");
      const aborted = new AbortController();
      const looked = fetch(url + "aborted", { signal: aborted.signal }).catch(() => {});
      aborted.abort();
      await looked;
      for (let i = 0; i < 3; i++) {
        const { promise, resolve, reject } = Promise.withResolvers();
        const socket = { open: it => void it.write("GET /probe HTTP/1.1\\r\\n\\r\\n"), data: resolve, close: reject };
        await Bun.connect({ hostname: "127.0.0.1", port: new URL(url).port, socket });
        await promise;
      }
      controller.abort();
      console.log((await waits).status);
      process.exit(0);
    `;
    const waited = (count: number) => [...Array(count).fill("/taken"), "/probe", "/probe", "/probe", "/waits"];

    test.each([4, 256])("counts toward BUN_CONFIG_MAX_HTTP_REQUESTS=%d", async count => {
      const requests: string[] = [];
      using origin = await serveRaw(chunked("text/event-stream"), path => requests.push(path));
      expect(await run(FILL, origin.url, { count }, { max: `${count}` })).toEqual(printed("200\n"));
      expect(requests).toEqual(waited(count));
    });

    test("that is a redirect doesn't free the slot of the response it leads to", async () => {
      const requests: string[] = [];
      using origin = await serveRaw(quiet, path => requests.push(path));
      const redirect = createTcpServer(socket => {
        socket.on("error", () => {});
        socket.on("data", () => {
          socket.end(
            `HTTP/1.1 302 Found\r\nLocation: ${origin.url}taken\r\nContent-Type: text/event-stream\r\nContent-Length: 0\r\n\r\n`,
          );
        });
      });
      await once(redirect.listen(0, "127.0.0.1"), "listening");
      const opts = {
        count: 256,
        redirect: `http://127.0.0.1:${(redirect.address() as import("node:net").AddressInfo).port}/`,
      };
      const result = await run(FILL, origin.url, opts, byDefault).finally(() => redirect.close());
      expect(result).toEqual(printed("200\n"));
      expect(requests).toEqual(waited(256));
    });
  });

  // "/waits" can only start when a slot is free, and cancelling a body is what frees one. An aborted request
  // fails without a slot, which shows that the HTTP thread has looked at everything that was queued before it.
  describe.each(["right away", "in a later turn of the loop"])("a body that is taken %s holds its slot", when => {
    test.each([
      ["res.text()", "res.text().catch(() => {})"],
      ["a reader", "res.body.getReader().read()"],
      ["a second reader", "res.body.getReader().releaseLock(), res.body.getReader().read()"],
      ["res.body.text()", "res.body.text().catch(() => {})"],
      ["Bun.write()", "Bun.write(opts.file + i, res).catch(() => {})"],
      ["Bun.serve()", "await forward(res)"],
    ])("%s", async (_, take) => {
      using dir = tempDir("fetch-slot-of-a-read-body", {});
      const requests: string[] = [];
      using origin = await serveRaw(quiet, path => path === "/aborted" || requests.push(path));
      const script = /* js */ `
        // Resolves when a client of the server has the first bytes.
        function forward(res) {
          const { port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(res.body) });
          const socket = require("node:net").connect(port, "127.0.0.1");
          socket.write("GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n");
          return new Promise(resolve => socket.once("data", resolve));
        }
        const controller = new AbortController();
        for (let i = 0; i < 4; i++) {
          const res = await fetch(url + "taken", { signal: controller.signal });
          ${when === "right away" ? "" : "await new Promise(setImmediate);"}
          ${take};
        }
        async function settle() {
          for (let i = 0; i < 4; i++) {
            const probe = new AbortController();
            const aborted = fetch(url + "aborted", { signal: probe.signal }).catch(() => {});
            probe.abort();
            await aborted;
            await require("node:fs/promises").stat(process.execPath);
          }
        }
        await settle();
        let state = "waiting";
        const waits = fetch(url + "waits").then(() => (state = "answered"));
        await settle();
        console.log(state);
        controller.abort();
        console.log(await waits);
        process.exit(0);
      `;
      // Not stderr: a server reports the abort of a body that it's sending.
      const { stdout, exitCode } = await run(script, origin.url, { file: join(String(dir), "body") });
      expect({ stdout, exitCode }).toEqual({ stdout: "waiting\nanswered\n", exitCode: 0 });
      expect(requests).toEqual(["/taken", "/taken", "/taken", "/taken", "/waits"]);
    });
  });
});

describe.concurrent("fetch() receive backpressure — buffered consumers are not throttled", () => {
  const cases: [string, (r: Response) => Promise<string>][] = [
    ["res.arrayBuffer()", async r => md5(new Uint8Array(await r.arrayBuffer()))],
    ["res.bytes()", async r => md5(await r.bytes())],
    ["res.text()", async r => md5(await r.text())],
    ["res.blob()", async r => md5(await (await r.blob()).bytes())],
    ["res.body.bytes()", async r => md5(await r.body!.bytes())],
    ["res.body.text()", async r => md5(await r.body!.text())],
    ["res.body.blob()", async r => md5(await (await r.body!.blob()).bytes())],
    [
      "Bun.readableStreamToArrayBuffer(res.body)",
      async r => md5(new Uint8Array(await Bun.readableStreamToArrayBuffer(r.body!))),
    ],
    ["Bun.readableStreamToBytes(res.body)", async r => md5(await Bun.readableStreamToBytes(r.body!))],
    ["Bun.readableStreamToText(res.body)", async r => md5(await Bun.readableStreamToText(r.body!))],
    ["Bun.readableStreamToBlob(res.body)", async r => md5(await (await Bun.readableStreamToBlob(r.body!)).bytes())],
    [
      "Bun.readableStreamToArray(res.body)",
      async r => {
        const hasher = new Bun.CryptoHasher("md5");
        for (const chunk of await Bun.readableStreamToArray(r.body!)) hasher.update(chunk);
        return hasher.digest("hex");
      },
    ],
  ];

  for (const [name, consume] of cases) {
    test(name, async () => {
      await using server = await serve("h1");
      expect({ digest: await consume(await fetch(server.url)), sent: server.sent() }).toEqual({
        digest: DIGEST,
        sent: TOTAL,
      });
    });
  }

  // 16 MiB of "A" is not JSON. The parse only runs once the whole body is in.
  test("res.body.json() rejects on full body", async () => {
    await using server = await serve("h1");
    const err = await (await fetch(server.url)).body!.json().then(
      () => null,
      e => e,
    );
    expect({ name: err?.name, sent: server.sent() }).toEqual({ name: "SyntaxError", sent: TOTAL });
  });
});

describe.concurrent("fetch() receive backpressure — streaming consumer shapes", () => {
  test("reader.cancel() mid-stream lets a subsequent request complete", async () => {
    await using server = await serve("h1");
    const r1 = await fetch(server.url, { keepalive: true });
    const reader = r1.body!.getReader();
    await reader.read();
    await reader.cancel();
    // reader.cancel() aborts the in-flight request (#33227), closing the
    // connection; the client must recover so a later request still completes.
    // The abort-vs-drain behavior itself is asserted in regression/issue/33227.
    const body = await (await fetch(server.url, { keepalive: true })).bytes();
    expect({ length: body.byteLength, digest: md5(body) }).toEqual({ length: TOTAL, digest: DIGEST });
  });

  test("res.body.tee() both branches drain", async () => {
    await using server = await serve("h1");
    const [a, b] = (await fetch(server.url)).body!.tee();
    const sum = async (s: ReadableStream<Uint8Array>) => {
      const hasher = new Bun.CryptoHasher("md5");
      let n = 0;
      for await (const c of s) {
        n += c.byteLength;
        hasher.update(c);
      }
      return { n, digest: hasher.digest("hex") };
    };
    expect(await Promise.all([sum(a), sum(b)])).toEqual([
      { n: TOTAL, digest: DIGEST },
      { n: TOTAL, digest: DIGEST },
    ]);
  });

  // macOS answers a reset that overtakes a delayed ACK with a challenge, and drops the second reset as a duplicate. The
  // client then hears of it from its keepalive probe, a minute later.
  async function untilAcknowledged(socket: import("bun").Socket, written: () => number) {
    if (!isMacOS) return;
    const [IPPROTO_TCP, TCP_CONNECTION_INFO] = [6, 0x106];
    const libc = dlopen(libcPathForDlopen(), {
      getsockopt: { args: ["i32", "i32", "i32", "ptr", "ptr"], returns: "i32" },
    });
    const info = Buffer.alloc(112);
    // What a paused client has no room for stays unacknowledged.
    for (const deadline = Date.now() + 2000; Date.now() < deadline; await Bun.sleep(1)) {
      const size = new Uint32Array([info.length]);
      expect(libc.symbols.getsockopt((socket as any).fd, IPPROTO_TCP, TCP_CONNECTION_INFO, info, size)).toBe(0);
      // tcpi_txbytes - tcpi_txretransmitbytes, tcpi_snd_sbbytes
      const transmitted = Number(info.readBigUInt64LE(64) - info.readBigUInt64LE(72));
      if (transmitted <= written() - info.readUInt32LE(32)) break;
    }
    libc.close();
  }

  // The peer dying while the transport is receive-paused is only observable
  // once the read poll is re-armed: the resume after the first pull must
  // surface it instead of silently dropping a socket that already has an
  // error latched (which left reader.read() pending forever).
  for (const [name, kill] of [
    ["terminate (RST)", (s: import("bun").Socket) => s.terminate()],
    ["end (FIN)", (s: import("bun").Socket) => s.end()],
  ] as const) {
    test(`peer ${name} while receive is paused rejects the body`, async () => {
      // Declares far more than it will send and writes until the kernel stops taking it, which,
      // with an untouched body, is once the client holds the high-water mark and has paused.
      const declared = 1 << 30;
      const head = `HTTP/1.1 200 OK\r\nContent-Length: ${declared}\r\n\r\n`;
      const blocked = Promise.withResolvers<import("bun").Socket>();
      let sent = 0;
      const push = (s: import("bun").Socket) => {
        while (sent < declared) {
          const n = s.write(PAYLOAD);
          sent += Math.max(n, 0);
          if (n < PAYLOAD.length) return void (sent > MARK && blocked.resolve(s));
        }
      };
      using listener = Bun.listen({
        port: 0,
        hostname: "127.0.0.1",
        socket: {
          // Not in open(): with the request unread, end() is a reset too.
          data(s) {
            s.write(head);
            push(s);
          },
          drain(s) {
            if (sent) push(s);
          },
        },
      });
      const res = await fetch(`http://127.0.0.1:${listener.port}/`);
      const peer = await blocked.promise;
      await untilAcknowledged(peer, () => head.length + sent);
      kill(peer);
      const reader = res.body!.getReader();
      let total = 0;
      let foreign = 0;
      const err = await (async () => {
        for (let r; !(r = await reader.read()).done;) {
          total += r.value.byteLength;
          if (!isAllA(r.value)) foreign++;
        }
      })().then(
        () => null,
        e => e,
      );
      expect({ name: err?.name, code: err?.code, message: err?.message, partial: total < declared, foreign }).toEqual({
        name: "TypeError",
        code: "ECONNRESET",
        message:
          "ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()",
        partial: true,
        foreign: 0,
      });
    });
  }

  test("two sequential keep-alive responses each drain fully", async () => {
    await using server = await serve("h1");
    for (let i = 0; i < 2; i++) {
      const reader = (await fetch(server.url, { keepalive: true })).body!.getReader();
      const first = await reader.read();
      // Hold the first chunk until the server has run into the pause (or written everything).
      await server.settled();
      const hasher = new Bun.CryptoHasher("md5").update(first.value!);
      let total = first.value!.byteLength;
      for (let r; !(r = await reader.read()).done;) {
        total += r.value.byteLength;
        hasher.update(r.value);
      }
      expect({ total, digest: hasher.digest("hex") }).toEqual({ total: TOTAL, digest: DIGEST });
    }
    expect(server.sent()).toBe(2 * TOTAL);
  });
});

// A body stream that exists but that nothing reads: `res.body` was touched, or its reader
// was released. Before, the first chunk delivered to such a stream switched the fetch over
// to buffering the rest of the body in memory, with no bound, and kept the process alive
// while it did. The transport has to stay paused instead (the bytes have nowhere to go),
// the stream has to stay readable, and the paused body must not hold an idle process.

// Sends the headers and one chunk; the test writes the rest through `response`.
async function serveByHand() {
  let respond!: (res: import("node:http").ServerResponse) => void;
  const response = new Promise<import("node:http").ServerResponse>(resolve => (respond = resolve));
  const srv = createServer((_req, res) => {
    res.on("error", () => {});
    res.flushHeaders();
    res.write(PAYLOAD);
    respond(res);
  });
  srv.listen(0);
  await once(srv, "listening");
  const { port } = srv.address() as import("node:net").AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    response,
    [Symbol.asyncDispose]: () => {
      srv.closeAllConnections();
      return new Promise<void>(r => srv.close(() => r(undefined)));
    },
  };
}

describe.concurrent("fetch() receive backpressure — body stream nothing is reading", () => {
  const shapes: [string, (res: Response) => Promise<ReadableStream<Uint8Array>>][] = [
    ["res.body read by nothing", async res => res.body!],
    [
      "one read(), then releaseLock()",
      async res => {
        const reader = res.body!.getReader();
        await reader.read();
        reader.releaseLock();
        return res.body!;
      },
    ],
  ];

  for (const [name, shape] of shapes) {
    test(`${name}: the server blocks, and a later reader resumes the body`, async () => {
      await using server = await serve("h1-chunked", BIG);
      const body = await shape(await fetch(server.url));

      const stalled = await server.settled();
      expect(stalled).toBeLessThan(BODY);

      const { total, foreign, ended } = await readUntilResumed(body.getReader(), server, stalled);
      expect({ ended, foreign, took: total > 0 && total <= server.sent() }).toEqual({
        ended: false,
        foreign: 0,
        took: true,
      });
      // cancel() closed the connection.
      await server.closed;
    });
  }

  // The other ways back to a parked body: a buffered read and a native sink both have to
  // pick the transport up again and see the whole body.
  for (const [name, drain] of [
    ["res.text()", (res: Response) => res.text().then(md5)],
    ["HTMLRewriter.transform(res)", (res: Response) => new HTMLRewriter().on("x", {}).transform(res).bytes().then(md5)],
  ] as const) {
    test(`res.body read by nothing, then ${name} drains the whole body`, async () => {
      await using server = await serve("h1");
      const res = await fetch(server.url);
      void res.body;
      // Let the client park (16 MiB body, 256 KiB mark): wait until bytes stop moving. How far
      // the server got is not asserted; loopback buffers on some hosts can take the whole body.
      await server.settled();
      expect({ digest: await drain(res), sent: server.sent() }).toEqual({ digest: DIGEST, sent: TOTAL });
    });
  }
});

// A Response whose body nothing ever touches (looked at for its status, then forgotten). The
// rule above applies to it as well: its body is received up to the mark, so a short one
// completes and its connection goes back to the pool while the Response is still around, and a
// long one leaves the transport paused until the Response is collected, at which point its fetch
// is aborted like an abandoned stream's.

type Framing = "content-length" | "chunked" | "close-delimited";

// A raw HTTP/1.1 origin, so that each test says exactly how its bodies are framed. Every
// response is `length` bytes of body, written as fast as the socket takes them. With `holdTail`
// the last CHUNK of every body is held back until `finishHeld()`, which also stops holding.
// The origin never ends a body by closing, so every close it sees is the client's.
async function rawOrigin(framing: Framing, length: number, holdTail = false) {
  const frame =
    framing === "chunked"
      ? Buffer.concat([Buffer.from(`${CHUNK.toString(16)}\r\n`), PAYLOAD, Buffer.from("\r\n")])
      : PAYLOAD;
  const tail = framing === "chunked" ? Buffer.concat([frame, Buffer.from("0\r\n\r\n")]) : frame;
  const head =
    framing === "content-length"
      ? `HTTP/1.1 200 OK\r\nContent-Length: ${length}\r\n\r\n`
      : framing === "chunked"
        ? "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"
        : "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n";

  let connections = 0;
  let closed = 0;
  let holding = holdTail;
  const held: (() => void)[] = [];
  const sockets = new Set<import("node:net").Socket>();
  const closeWaiters: [number, () => void][] = [];
  let requested = 0;
  const requestWaiters: [number, () => void][] = [];

  function respond(socket: import("node:net").Socket) {
    socket.write(head);
    let left = length / CHUNK;
    const push = () => {
      while (left > 1 && !socket.destroyed) {
        left--;
        if (!socket.write(frame)) return void socket.once("drain", push);
      }
      const end = () => void (socket.destroyed || socket.write(tail));
      if (holding) held.push(end);
      else end();
    };
    push();
  }

  const srv = createTcpServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => {
      closed++;
      sockets.delete(socket);
      for (const [n, resolve] of closeWaiters) if (closed >= n) resolve();
    });
    // A pooled connection carries one request after another.
    let pending = "";
    socket.on("data", data => {
      pending += data.toString("latin1");
      for (let end; (end = pending.indexOf("\r\n\r\n")) !== -1;) {
        pending = pending.slice(end + 4);
        requested++;
        for (const [n, resolve] of requestWaiters) if (requested >= n) resolve();
        respond(socket);
      }
    });
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const { port } = srv.address() as import("node:net").AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    connections: () => connections,
    closed: () => closed,
    closedAtLeast: (n: number) =>
      closed >= n ? Promise.resolve() : new Promise<void>(resolve => closeWaiters.push([n, resolve])),
    requests: (n: number) =>
      requested >= n ? Promise.resolve() : new Promise<void>(resolve => requestWaiters.push([n, resolve])),
    finishHeld() {
      holding = false;
      for (const end of held.splice(0)) end();
    },
    [Symbol.asyncDispose]: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>(resolve => srv.close(() => resolve()));
    },
  };
}

// One full collection per event-loop turn (an fs round trip, not a timer) until `event` settles.
// What `event` waits for is several hops away from the collection itself: the finalizer runs in
// the sweep, the abort is a message to the HTTP thread, and the origin sees the close on its own
// socket. Loop on the event, not on a count of collections.
async function collectUntil<T>(event: Promise<T>): Promise<T> {
  let settled = false;
  const result = event.finally(() => (settled = true));
  while (!settled) {
    await stat(import.meta.path);
    Bun.gc(true);
  }
  return result;
}

describe.concurrent("fetch() receive backpressure — a Response whose body nothing touches", () => {
  const N = 4;

  test("a long body, Response held untouched: the process is not held and the body stays where it is", async () => {
    await using server = await serve("h1-chunked", BIG);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `globalThis.keep = await fetch(${JSON.stringify(server.url)});`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(server.sent()).toBeLessThan(BODY);
  });

  for (const framing of ["content-length", "chunked", "close-delimited"] as Framing[]) {
    test(`a long ${framing} body, Response collected: its fetch is aborted`, async () => {
      await using origin = await rawOrigin(framing, TOTAL);
      // Its own frame, so that nothing on this one still refers to a response afterwards.
      async function abandonOne() {
        expect((await fetch(origin.url)).status).toBe(200);
      }
      for (let i = 0; i < N; i++) await abandonOne();
      await collectUntil(origin.closedAtLeast(N));
    });
  }

  // The boundary of the abort above: a consumer that waits for the whole body (`.text()` through
  // a promise, `Bun.write()` through a native callback) may be all that is left of a Response.
  // Its body still has to arrive.
  const wholeBodyConsumers: [string, (res: Response, dir: string) => Promise<number>][] = [
    ["res.text()", res => res.text().then(text => text.length)],
    ["Bun.write(file, res)", (res, dir) => Bun.write(join(dir, "body"), res)],
  ];
  for (const [name, consume] of wholeBodyConsumers) {
    test(`a Response collected while ${name} waits for its body: the body still arrives`, async () => {
      using dir = tempDir("fetch-collected-while-consumed", {});
      await using origin = await rawOrigin("content-length", 2 * CHUNK, true);
      let response!: WeakRef<Response>;
      // Its own frame: once it returns, the consumer's promise is all that is held.
      async function start() {
        const res = await fetch(origin.url);
        response = new WeakRef(res);
        return consume(res, String(dir));
      }
      const received = start();
      await origin.requests(1);
      // One full collection per event-loop turn (an fs round trip) until the Response is gone.
      do {
        await stat(import.meta.path);
        Bun.gc(true);
      } while (!response || response.deref());
      origin.finishHeld();
      // Before, the collection let go of the body instead, and Bun.write() never settled.
      expect({ received: await received, closed: origin.closed() }).toEqual({ received: 2 * CHUNK, closed: 0 });
    });
  }
});

// An origin whose body stays under the mark, as an event stream does between events: a head and
// one small chunk, then nothing until `trickle()` sends every response one more chunk and
// `finish()` ends them. The origin never closes, so every close it sees is the client's.
const PIECE = 1024;
async function quietOrigin() {
  const piece = Buffer.from(`${PIECE.toString(16)}\r\n${Buffer.alloc(PIECE, 65)}\r\n`);
  let closed = 0;
  let responded = 0;
  const responses = new Set<import("node:net").Socket>();
  const sockets = new Set<import("node:net").Socket>();
  const closeWaiters: [number, () => void][] = [];
  const responseWaiters: [number, () => void][] = [];
  const srv = createTcpServer(socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => {
      closed++;
      sockets.delete(socket);
      responses.delete(socket);
      for (const [n, resolve] of closeWaiters) if (closed >= n) resolve();
    });
    socket.once("data", () => {
      socket.write("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\n\r\n");
      socket.write(piece, () => {
        responses.add(socket);
        responded++;
        for (const [n, resolve] of responseWaiters) if (responded >= n) resolve();
      });
    });
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  const { port } = srv.address() as import("node:net").AddressInfo;
  const toEach = (data: string | Buffer) =>
    Promise.all(Array.from(responses, socket => new Promise(resolve => socket.write(data, resolve))));
  return {
    url: `http://127.0.0.1:${port}/`,
    respondedTo: (n: number) =>
      responded >= n ? Promise.resolve() : new Promise<void>(resolve => responseWaiters.push([n, resolve])),
    trickle: () => toEach(piece),
    finish: () => toEach("0\r\n\r\n"),
    closedAtLeast: (n: number) =>
      closed >= n ? Promise.resolve() : new Promise<void>(resolve => closeWaiters.push([n, resolve])),
    [Symbol.asyncDispose]: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>(resolve => srv.close(() => resolve()));
    },
  };
}

// S3 downloads go through the same HTTP client with their own body producer
// (S3DownloadStreamWrapper). The same rule applies: a reader that stalls pauses the transport,
// an unread stream does not hold the process, and a collected one aborts the download.
describe.concurrent("S3 receive backpressure", () => {
  // A GET-only fake bucket: every object is BODY bytes written as fast as the socket takes them.
  async function fakeBucket() {
    const server = await serve("h1-chunked", BIG);
    const s3 = new S3Client({ accessKeyId: "test", secretAccessKey: "test", endpoint: server.url, bucket: "b" });
    return Object.assign(server, { s3 });
  }

  test("a reader that stalls and comes back drains the body; cancel() closes the connection", async () => {
    await using bucket = await fakeBucket();
    const reader = bucket.s3.file("big").stream().getReader();
    const first = await reader.read();
    const stalled = await bucket.settled();
    expect(stalled).toBeLessThan(BODY);
    const { total, foreign, ended } = await readUntilResumed(reader, bucket, stalled);
    expect({ ended, foreign, firstIsA: isAllA(first.value!), took: total > 0 && total <= bucket.sent() }).toEqual({
      ended: false,
      foreign: 0,
      firstIsA: true,
      took: true,
    });
    await bucket.closed;
  });

  test("Bun.write(file, s3file) streams to disk with the byte count", async () => {
    using dir = tempDir("s3-to-file", {});
    await using server = await serve("h1");
    const s3 = new S3Client({ accessKeyId: "test", secretAccessKey: "test", endpoint: server.url, bucket: "b" });
    const dest = join(String(dir), "out.bin");
    expect(await Bun.write(dest, s3.file("k"))).toBe(TOTAL);
    expect({ size: statSync(dest).size, digest: md5(await Bun.file(dest).bytes()), sent: server.sent() }).toEqual({
      size: TOTAL,
      digest: DIGEST,
      sent: TOTAL,
    });
  });

  // A paused, unread stream releases the loop: the process exits with most of the body unsent.
  // Without the pause it would either read all of BODY first or never exit.
  test("an unread S3 stream does not hold the process", async () => {
    await using bucket = await fakeBucket();
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const s3 = new Bun.S3Client({ accessKeyId: "t", secretAccessKey: "t", endpoint: ${JSON.stringify(bucket.url)}, bucket: "b" });
         globalThis.keep = s3.file("k").stream();
         const r = globalThis.keep.getReader(); await r.read(); r.releaseLock();`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(bucket.sent()).toBeLessThan(BODY);
  });

  test("a collected S3 stream aborts the download", async () => {
    await using bucket = await fakeBucket();
    // Its own frame: after it returns nothing refers to the stream.
    await (async () => {
      const r = bucket.s3.file("k").stream().getReader();
      await r.read();
      // Collected earlier, by a test beside this one, it would end the download before that settles.
      await bucket.settled();
      r.releaseLock();
    })();
    await collectUntil(bucket.closed);
    expect(bucket.sent()).toBeLessThan(BODY);
  });

  // An error body is collected whole for the error message; the mark must not pause it.
  test("a non-2xx response larger than the mark rejects instead of stalling", async () => {
    const message = Buffer.alloc(400 * 1024, "e").toString();
    await using bucket = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(`<Error><Code>AccessDenied</Code><Message>${message}</Message></Error>`, { status: 403 }),
    });
    const s3 = new S3Client({ accessKeyId: "t", secretAccessKey: "t", endpoint: bucket.url.href, bucket: "b" });
    const err = await s3
      .file("denied")
      .stream()
      .getReader()
      .read()
      .then(
        () => null,
        e => e,
      );
    expect({ name: err?.name, code: err?.code, message: err?.message }).toEqual({
      name: "S3Error",
      code: "AccessDenied",
      message,
    });
  });

  // The other direction: a fetch body uploaded to S3. The multipart sink's queue back-pressures
  // the fetch, and both `Bun.write(s3file, res)` and `s3file.writer()` resolve with the bytes sent.
  async function fakeUploadBucket(holdParts?: Promise<void>) {
    let uploaded = 0;
    let foreign = 0;
    let parts = 0;
    let completed = 0;
    const firstPart = Promise.withResolvers<void>();
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (req.method === "POST" && url.searchParams.has("uploads"))
          return new Response("<InitiateMultipartUploadResult><UploadId>u</UploadId></InitiateMultipartUploadResult>");
        if (req.method === "PUT") {
          const body = await req.bytes();
          firstPart.resolve();
          await holdParts;
          uploaded += body.byteLength;
          if (!isAllA(body)) foreign++;
          return new Response("", { headers: { etag: `"e${++parts}"` } });
        }
        if (req.method === "POST" && url.searchParams.has("uploadId")) {
          await req.text();
          completed++;
          return new Response(
            "<CompleteMultipartUploadResult><Bucket>b</Bucket><Key>k</Key><ETag>e</ETag></CompleteMultipartUploadResult>",
          );
        }
        if (req.method === "DELETE") return new Response(null, { status: 204 });
        return new Response("", { status: 400 });
      },
    });
    const s3 = new S3Client({ accessKeyId: "t", secretAccessKey: "t", endpoint: server.url.href, bucket: "b" });
    return Object.assign(server, {
      s3,
      firstPart: firstPart.promise,
      uploaded: () => uploaded,
      foreign: () => foreign,
      completed: () => completed,
    });
  }

  test("fetch → Bun.write(s3file, res) is paced by the part uploads, and an aborted source commits nothing", async () => {
    const hold = Promise.withResolvers<void>();
    await using origin = await serve("h1-chunked", BIG);
    await using bucket = await fakeUploadBucket(hold.promise);
    const abort = new AbortController();
    // partSize 5 MiB × queueSize 1: with the first part held, the sink fills and the origin has
    // to stop long before its 1 GiB is out.
    const written = Bun.write(
      bucket.s3.file("up", { partSize: 5 * 1024 * 1024, queueSize: 1 }) as any,
      await fetch(origin.url, { signal: abort.signal }),
    );
    await bucket.firstPart;
    expect(await origin.settled()).toBeLessThan(BODY);
    // Aborting the source fails the upload: nothing is committed.
    abort.abort();
    hold.resolve();
    const err = await written.then(
      () => null,
      e => e,
    );
    expect({ name: err?.name, message: err?.message, completed: bucket.completed() }).toEqual({
      name: "AbortError",
      message: "The operation was aborted.",
      completed: 0,
    });
  });

  test("Bun.write(s3file, res) resolves with the byte count", async () => {
    await using origin = await serve("h1");
    await using bucket = await fakeUploadBucket();
    expect(await Bun.write(bucket.s3.file("up") as any, await fetch(origin.url))).toBe(TOTAL);
    expect({ uploaded: bucket.uploaded(), foreign: bucket.foreign(), completed: bucket.completed() }).toEqual({
      uploaded: TOTAL,
      foreign: 0,
      completed: 1,
    });
  });

  test("s3file.writer().end() resolves with the byte count, also once the writer is collected", async () => {
    const hold = Promise.withResolvers<void>();
    await using bucket = await fakeUploadBucket(hold.promise);
    const collected = Promise.withResolvers<void>();
    const registry = new FinalizationRegistry(() => collected.resolve());
    // Its own frame: once it returns, only the pending end() refers to the upload.
    function start() {
      const writer = bucket.s3.file("up2").writer();
      registry.register(writer, null);
      writer.write(Buffer.alloc(1000, 1));
      writer.write("héllo");
      return writer.end();
    }
    const ended = start();
    await bucket.firstPart;
    // The count must not depend on the writer object: it is collectable while the PUT is out.
    await collectUntil(collected.promise);
    hold.resolve();
    expect(await ended).toBe(1006);
  });
});

describe.concurrent("fetch() receive backpressure — a body nothing waits for does not hold the process", () => {
  // The client keeps the unread body reachable and has nothing else to do: it has to exit
  // on its own. Before, it stayed alive draining the body into memory, or, when the pause
  // won the race at start, stayed alive holding the paused body.
  const idleClients = [
    ["the Response, body touched", /* js */ `globalThis.keep = res; void res.body;`],
    [
      "the stream, reader released",
      /* js */ `const reader = res.body.getReader(); await reader.read(); reader.releaseLock(); globalThis.keep = res.body;`,
    ],
    ["an idle reader", /* js */ `const reader = res.body.getReader(); await reader.read(); globalThis.keep = reader;`],
  ] as const;

  // If the process is still around after 6 s, say what it is holding (an unref'd timer, so it
  // cannot itself be the reason), then how much a late reader finds buffered and whether more
  // follows. Only ever printed by a failing run.
  const diagnose = /* js */ `
    setTimeout(async () => {
      const { getEventLoopStats } = require("bun:internal-for-testing");
      const stats = getEventLoopStats();
      const reader = (globalThis.keep instanceof Response ? globalThis.keep.body : globalThis.keep instanceof ReadableStream ? globalThis.keep : null)?.getReader() ?? globalThis.keep;
      const reads = [];
      for (let i = 0; i < 6; i++) {
        const r = await Promise.race([reader.read(), Bun.sleep(300).then(() => null)]);
        reads.push(r === null ? "pending" : r.done ? "done" : r.value.byteLength);
        if (r === null) break;
      }
      console.error("still alive: " + JSON.stringify({ stats, reads, after: getEventLoopStats() }));
    }, 6000).unref();
  `;

  for (const [holding, script] of idleClients) {
    test(`a process holding ${holding} exits on its own`, async () => {
      await using server = await serve("h1-chunked", BIG);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `const res = await fetch(${JSON.stringify(server.url)}); ${script} ${diagnose}`],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderr = proc.stderr.text();
      // Took the whole body: it is draining. Still around after 10 s with little taken: it is
      // holding the paused body. Neither exited.
      let deadline!: ReturnType<typeof setTimeout>;
      const outcome = await Promise.race([
        proc.exited.then(exitCode => ({ exitCode })),
        server.wrote(BODY).then(() => ({ stillAlive: true, drained: true })),
        new Promise<{ stillAlive: true; serverSentKiB: number }>(resolve => {
          deadline = setTimeout(() => resolve({ stillAlive: true, serverSentKiB: server.sent() >> 10 }), 10_000);
        }),
      ]);
      clearTimeout(deadline);
      if ("stillAlive" in outcome) proc.kill();
      expect({ outcome, stderr: await stderr }).toEqual({ outcome: { exitCode: 0 }, stderr: "" });
    }, 20_000);
  }

  // The other half of the rule: a consumer that does wait for bytes keeps the process
  // alive, including one that picks the body up again after a release (the chunk that
  // arrives while the body is released is what lets go of the loop).
  const waitingClients = [
    [
      "read() pending on a reader",
      /* js */ `
        const reader = res.body.getReader();
        let total = (await reader.read()).value.byteLength;
        console.log("waiting");
        for (let r; !(r = await reader.read()).done; ) total += r.value.byteLength;
        console.log("total " + total);
      `,
      2,
    ],
    [
      "read() pending on a reader acquired after a release",
      /* js */ `
        let reader = res.body.getReader();
        let total = (await reader.read()).value.byteLength;
        reader.releaseLock();
        console.log("released");
        // The test writes a chunk on "released" and says "go" once the socket took it: that chunk
        // arrives while nothing reads the body.
        for await (const line of console) if (line === "go") break;
        reader = res.body.getReader();
        const next = reader.read();
        console.log("waiting");
        for (let r = await next; !r.done; r = await reader.read()) total += r.value.byteLength;
        console.log("total " + total);
      `,
      3,
    ],
  ] as const;

  for (const [name, script, chunks] of waitingClients) {
    test(`a process with a ${name} stays alive until the body ends`, async () => {
      await using server = await serveByHand();
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", `const res = await fetch(${JSON.stringify(server.url)}); ${script}`],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderr = proc.stderr.text();
      const upstream = await server.response;
      const lines: string[] = [];
      for await (const line of forEachLine(proc.stdout)) {
        lines.push(line);
        if (line === "released")
          upstream.write(Buffer.alloc(CHUNK, 66), () => {
            proc.stdin.write("go\n");
            proc.stdin.end();
          });
        if (line === "waiting") upstream.end(Buffer.alloc(CHUNK, 67));
      }
      expect({ lines: lines.slice(-2), stderr: await stderr, exitCode: await proc.exited }).toEqual({
        lines: ["waiting", `total ${chunks * CHUNK}`],
        stderr: "",
        exitCode: 0,
      });
    });
  }
});

// Serial on purpose: both count the connections a pooled client opens, and a connection is back in
// the pool only once the HTTP thread has taken the last of its body. A sibling test keeping that
// thread busy would turn a late return into an extra connection.
describe.serial("fetch() receive backpressure — an unread body hands its connection back", () => {
  // A small body nobody reads is still taken off the socket, so the keep-alive connection goes
  // back to the pool instead of staying pinned under it.
  test("small unread bodies complete and their connection is reused", async () => {
    // The body trails the headers in several packets; the last one is held until the Response
    // exists and its body is a stream nothing reads, so it reaches such a stream chunk by chunk.
    // The client has to keep taking it (it is under the high-water mark) for the response to
    // finish and the connection to go back to the pool. A client that parks on the first unread
    // chunk needs a new connection for every request here.
    const PART = 32 * 1024;
    const PARTS = 4;
    let connections = 0;
    let lastPart = Promise.withResolvers<void>();
    let finished = Promise.withResolvers<void>();
    const srv = createServer(async (_req, res) => {
      res.on("finish", () => finished.resolve());
      res.setHeader("content-length", String(PART * PARTS));
      res.flushHeaders();
      for (let i = 0; i < PARTS - 1; i++) await new Promise(r => res.write(Buffer.alloc(PART, 65), r));
      await lastPart.promise;
      res.end(Buffer.alloc(PART, 65));
    }).on("connection", () => connections++);
    srv.listen(0);
    await once(srv, "listening");
    try {
      const url = `http://127.0.0.1:${(srv.address() as import("node:net").AddressInfo).port}/`;
      const N = 10;
      for (let i = 0; i < N; i++) {
        lastPart = Promise.withResolvers();
        finished = Promise.withResolvers();
        const res = await fetch(url);
        expect(res.status).toBe(200);
        void res.body;
        lastPart.resolve();
        await finished.promise;
      }
      // Not exactly 1: a request can start before the previous body's last packet was taken.
      expect(connections).toBeLessThan(N / 2);
    } finally {
      srv.closeAllConnections();
      await new Promise(r => srv.close(() => r(undefined)));
    }
  });

  // Not close-delimited: such a body ends with its connection, so there is nothing to reuse.
  for (const framing of ["content-length", "chunked"] as Framing[]) {
    test(`a short ${framing} body, Response still held: it is received, and its connection is reused`, async () => {
      const N = 4;
      // Each body's tail is held back until its Response exists, so every body is still underway
      // when fetch() resolves, as it is over a real network.
      await using origin = await rawOrigin(framing, 2 * CHUNK, true);
      const responses: Response[] = [];
      for (let i = 0; i < N; i++) responses.push(await fetch(origin.url));
      // Every body is underway, so no connection was free for the next request.
      expect(origin.connections()).toBe(N);

      origin.finishHeld();
      // The held bodies complete on their own and give their connections back. One request after
      // another from here needs at most one more connection (the first can leave before the tails
      // were taken); before, every one of them did, since each held body pinned its connection.
      for (let i = 0; i < N; i++) {
        const body = await (await fetch(origin.url)).bytes();
        expect({ length: body.byteLength, allA: isAllA(body) }).toEqual({ length: 2 * CHUNK, allA: true });
      }
      expect(origin.connections() - N).toBeLessThanOrEqual(1);
      expect({ closed: origin.closed(), held: responses.length }).toEqual({ closed: 0, held: N });
    });
  }
});

// A body stream nothing can read is collected and its fetch aborted, even under the mark.
// Serial: every test here runs full collections, which would stall the concurrent blocks above.
describe.serial("fetch() receive backpressure — an abandoned body stream under the mark", () => {
  const N = 4;
  const shapes: [string, "quiet" | "trickle", (res: Response) => Promise<unknown>][] = [
    ["res.body touched", "quiet", async res => res.body],
    ["getReader(), never read", "quiet", async res => void res.body!.getReader()],
    // A pull that is in flight when the stream is dropped waits for bytes, and holds the
    // stream until some arrive for it.
    [
      "one read(), then releaseLock()",
      "trickle",
      async res => {
        const reader = res.body!.getReader();
        await reader.read();
        reader.releaseLock();
      },
    ],
    ["dropped while a reader holds the lock", "trickle", async res => void (await res.body!.getReader().read())],
  ];

  test.each(shapes)("%s, %s peer: the stream is collected and its fetch is aborted", async (_name, peer, shape) => {
    await using origin = await quietOrigin();
    // Its own frame, so that nothing on this one still refers to a response afterwards.
    async function abandonOne() {
      await shape(await fetch(origin.url));
    }
    for (let i = 0; i < N; i++) await abandonOne();
    await origin.respondedTo(N);
    if (peer === "trickle") await origin.trickle();
    await collectUntil(origin.closedAtLeast(N));
  });

  test("an S3 stream, trickle peer: the stream is collected and its download is aborted", async () => {
    await using origin = await quietOrigin();
    const s3 = new S3Client({ accessKeyId: "test", secretAccessKey: "test", endpoint: origin.url, bucket: "b" });
    // Its own frame: after it returns nothing refers to the stream.
    await (async () => {
      const reader = s3.file("k").stream().getReader();
      await reader.read();
      reader.releaseLock();
    })();
    await origin.respondedTo(1);
    await origin.trickle();
    await collectUntil(origin.closedAtLeast(1));
  });

  // The other side of that rule: a consumer is often held by nothing but its own promise, and
  // its body must still arrive, through full collections between the pieces of a body that is
  // never anywhere near the mark.
  const PIECES = 4;
  const count = async (chunks: AsyncIterable<{ length: number }>) => {
    let total = 0;
    for await (const chunk of chunks) total += chunk.length;
    return total;
  };
  const consumers: [string, (res: Response, dir: string) => Promise<number>][] = [
    [
      "a reader loop",
      async res => {
        let total = 0;
        for (let r, reader = res.body!.getReader(); !(r = await reader.read()).done;) total += r.value.byteLength;
        return total;
      },
    ],
    [
      "pipeTo()",
      async res => {
        let total = 0;
        await res.body!.pipeTo(new WritableStream({ write: chunk => void (total += chunk.byteLength) }));
        return total;
      },
    ],
    ["tee()", async res => Math.min(...(await Promise.all(res.body!.tee().map(count))))],
    ["Readable.fromWeb()", res => count(Readable.fromWeb(res.body as any))],
    ["textStream()", res => count(res.textStream())],
    ["res.body.text()", async res => (await res.body!.text()).length],
    ["res.text() after res.body", async res => (void res.body, (await res.text()).length)],
    ["HTMLRewriter.transform()", async res => (await new HTMLRewriter().on("x", {}).transform(res).text()).length],
    ["Bun.write() after res.body", (res, dir) => (void res.body, Bun.write(join(dir, "body"), res))],
    [
      "a Bun.serve response",
      async res => {
        using proxy = Bun.serve({ port: 0, fetch: () => new Response(res.body) });
        return (await (await fetch(proxy.url)).bytes()).byteLength;
      },
    ],
  ];

  test.each(consumers)("%s gets a whole body that trickles in while the collector runs", async (_name, consume) => {
    using dir = tempDir("fetch-trickle-consumer", {});
    await using origin = await quietOrigin();
    // Its own frame: once it returns, the consumer's promise is all that is held.
    const received = (async () => consume(await fetch(origin.url), String(dir)))();
    await origin.respondedTo(1);
    for (let i = 1; i < PIECES; i++) {
      await stat(import.meta.path);
      Bun.gc(true);
      await origin.trickle();
    }
    await stat(import.meta.path);
    Bun.gc(true);
    await origin.finish();
    expect(await received).toBe(PIECES * PIECE);
  });
});
