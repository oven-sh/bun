import { Socket } from "bun";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, gcTick, isASAN, isWindows, tempDir, tls } from "harness";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { truncateSync } from "node:fs";
import { createServer } from "node:http";
import {
  connect,
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
  type Socket as NetSocket,
} from "node:net";
import { createServer as createTlsServer } from "node:tls";
import {
  brotliCompressSync,
  brotliDecompressSync,
  constants,
  deflateRawSync,
  deflateSync,
  gunzipSync,
  gzipSync,
  inflateRawSync,
  inflateSync,
  zstdCompressSync,
  zstdDecompressSync,
} from "node:zlib";
import path from "path";

const gzipped = path.join(import.meta.dir, "fixture.html.gz");
const html = path.join(import.meta.dir, "fixture.html");
let htmlText: string;
beforeAll(async () => {
  htmlText = (await Bun.file(html).text()).replace(/\r\n/g, "\n");
});

it("fetch() with a buffered gzip response works (one chunk)", async () => {
  using server = Bun.serve({
    port: 0,

    async fetch(req) {
      gcTick();
      return new Response(require("fs").readFileSync(gzipped), {
        headers: {
          "Content-Encoding": "gzip",
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    },
  });
  gcTick();

  const res = await fetch(server.url, { verbose: true });
  gcTick();
  const arrayBuffer = await res.arrayBuffer();
  const clone = new Buffer(arrayBuffer);
  gcTick();
  await (async function () {
    const second = Buffer.from(htmlText);
    gcTick();
    expect(second.equals(clone)).toBe(true);
  })();
  gcTick();
});

it("fetch() with a redirect that returns a buffered gzip response works (one chunk)", async () => {
  using server = Bun.serve({
    port: 0,

    async fetch(req) {
      if (req.url.endsWith("/redirect"))
        return new Response(await Bun.file(gzipped).arrayBuffer(), {
          headers: {
            "Content-Encoding": "gzip",
            "Content-Type": "text/html; charset=utf-8",
          },
        });

      return Response.redirect("/redirect");
    },
  });

  const url = new URL("hey", server.url);
  const res = await fetch(url, { verbose: true });
  const text = (await res.text()).replace(/\r\n/g, "\n");
  expect(text).toEqual(htmlText);
});

it("fetch() with a protocol-relative redirect that returns a buffered gzip response works (one chunk)", async () => {
  using server = Bun.serve({
    port: 0,

    async fetch(req, server) {
      if (req.url.endsWith("/redirect"))
        return new Response(await Bun.file(gzipped).arrayBuffer(), {
          headers: {
            "Content-Encoding": "gzip",
            "Content-Type": "text/html; charset=utf-8",
          },
        });

      const { host } = server.url;
      return Response.redirect(`//${host}/redirect`);
    },
  });

  const res = await fetch(new URL("hey", server.url), { verbose: true });
  expect(new URL(res.url)).toEqual(new URL("redirect", server.url));
  expect(res.redirected).toBe(true);
  expect(res.status).toBe(200);
  const text = (await res.text()).replace(/\r\n/g, "\n");
  expect(text).toEqual(htmlText);
});

it("fetch() with a gzip response works (one chunk, streamed, with a delay)", async () => {
  using server = Bun.serve({
    port: 0,

    fetch(req) {
      return new Response(
        new ReadableStream({
          type: "direct",
          async pull(controller) {
            await 2;

            const buffer = await Bun.file(import.meta.dir + "/fixture.html.gz").arrayBuffer();
            controller.write(buffer);
            controller.close();
          },
        }),
        {
          headers: {
            "Content-Encoding": "gzip",
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": "1",
          },
        },
      );
    },
  });

  const res = await fetch(server.url);
  const text = (await res.text()).replace(/\r\n/g, "\n");
  expect(text).toEqual(htmlText);
});

// RFC 9110 §8.4.1: content codings are case-insensitive. `x-gzip` is a
// registered deprecated alias of `gzip`. Node/undici lowercase the
// Content-Encoding value before matching and accept `x-gzip`; we must too,
// otherwise res.text()/res.json() silently return raw compressed bytes.
describe("fetch() decodes Content-Encoding case-insensitively", () => {
  const payload = JSON.stringify({ hello: "world", n: 42 });
  const bodies = {
    gzip: gzipSync(payload),
    deflate: deflateSync(payload),
    br: brotliCompressSync(payload),
    zstd: zstdCompressSync(payload),
  };
  // [Content-Encoding header value as sent on the wire, compressor]
  const cases: Array<[string, keyof typeof bodies]> = [
    ["gzip", "gzip"],
    ["GZIP", "gzip"],
    ["Gzip", "gzip"],
    ["x-gzip", "gzip"],
    ["X-Gzip", "gzip"],
    ["X-GZIP", "gzip"],
    ["deflate", "deflate"],
    ["Deflate", "deflate"],
    ["DEFLATE", "deflate"],
    ["br", "br"],
    ["BR", "br"],
    ["Br", "br"],
    ["zstd", "zstd"],
    ["ZSTD", "zstd"],
    ["Zstd", "zstd"],
    ["identity, gzip", "gzip"],
    ["gzip , identity", "gzip"],
    ["identity,br,identity", "br"],
  ];

  it.each(cases)("Content-Encoding: %s", async (enc, kind) => {
    // Use node:http so the header value reaches the wire exactly as written.
    const server = createServer((req, res) => {
      res.setHeader("Content-Encoding", enc);
      res.setHeader("Content-Type", "application/json");
      res.end(bodies[kind]);
    });
    await once(server.listen(0), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/`);
      expect(res.status).toBe(200);
      // Must be the decoded JSON, not the raw compressed bytes.
      expect(await res.json()).toEqual({ hello: "world", n: 42 });
    } finally {
      server.close();
    }
  });

  // The subprocess reads via `res.body` (ReadableStream) so the
  // ResponseBodyStreaming signal is set, which makes the chunked-encoding
  // handler call `decompress_chunk` per on_data instead of buffering the
  // whole body first. Server writes yield to the event loop between chunks
  // so they arrive in separate TCP segments / on_data callbacks, driving
  // the decoder across multiple calls.
  describe.each(["gzip", "deflate", "br", "zstd"] as const)(
    "streaming %s decompression over multiple chunks",
    encoding => {
      it.concurrent("res.body", async () => {
        // Body large enough that the compressed form spans many 17-byte writes.
        const expected = JSON.stringify({
          data: Array.from({ length: 64 }, (_, i) => ({ i, s: `item-${i}` })),
        });
        const compress = { gzip: gzipSync, deflate: deflateSync, br: brotliCompressSync, zstd: zstdCompressSync };
        const compressed = compress[encoding](expected);
        const server = createNetServer(socket => {
          socket.setNoDelay(true);
          socket.write(
            "HTTP/1.1 200 OK\r\n" +
              `Content-Encoding: ${encoding}\r\n` +
              "Transfer-Encoding: chunked\r\n" +
              "Content-Type: application/json\r\n" +
              "Connection: close\r\n\r\n",
          );
          (async () => {
            for (let i = 0; i < compressed.length; i += 17) {
              const chunk = compressed.subarray(i, i + 17);
              socket.write(chunk.length.toString(16) + "\r\n");
              socket.write(chunk);
              socket.write("\r\n");
              await new Promise(r => setImmediate(r));
            }
            socket.end("0\r\n\r\n");
          })().catch(() => socket.destroy());
        });
        await once(server.listen(0), "listening");
        try {
          const { port } = server.address() as import("node:net").AddressInfo;
          await using proc = Bun.spawn({
            cmd: [
              bunExe(),
              "-e",
              `const res = await fetch(process.argv[1]);
               if (res.status !== 200) throw new Error("status " + res.status);
               const chunks = [];
               for await (const c of res.body) chunks.push(c);
               process.stdout.write(Buffer.concat(chunks).toString("utf8"));`,
              `http://127.0.0.1:${port}/`,
            ],
            env: bunEnv,
            stderr: "pipe",
          });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect({ stdout, stderr, exitCode }).toEqual({
            stdout: expected,
            stderr: expect.not.stringContaining("error"),
            exitCode: 0,
          });
        } finally {
          server.close();
        }
      });
    },
  );

  it("unknown Content-Encoding still passes through untouched", async () => {
    const server = createServer((req, res) => {
      res.setHeader("Content-Encoding", "foobar");
      res.setHeader("Content-Type", "text/plain");
      res.end("plain-text-body");
    });
    await once(server.listen(0), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("plain-text-body");
    } finally {
      server.close();
    }
  });

  // We can only strip one coding; a stacked Content-Encoding is passed through raw with the header intact.
  it.each(["gzip, br", "deflate, gzip"])("stacked Content-Encoding: %s passes through untouched", async enc => {
    const body = brotliCompressSync(gzipSync(payload));
    const server = createServer((req, res) => {
      res.setHeader("Content-Encoding", enc);
      res.end(body);
    });
    await once(server.listen(0), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/`);
      expect(res.headers.get("content-encoding")).toBe(enc);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(body);
    } finally {
      server.close();
    }
  });

  // RFC 9112 §6.1: `Transfer-Encoding: gzip, chunked` is chunked framing.
  it.each(["gzip, chunked", "identity,chunked", "Chunked"])("Transfer-Encoding: %s is chunked framing", async te => {
    const server = createNetServer(socket => {
      socket.on("error", () => {});
      socket.once("data", () => {
        socket.write(`HTTP/1.1 200 OK\r\nTransfer-Encoding: ${te}\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n`);
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/`);
      expect(await res.text()).toBe("hello world");
    } finally {
      server.close();
    }
  });

  it.each(["chunked, gzip", "foobar"])("Transfer-Encoding: %s is rejected", async te => {
    const server = createNetServer(socket => {
      socket.on("error", () => {});
      socket.once("data", () => {
        socket.end(`HTTP/1.1 200 OK\r\nTransfer-Encoding: ${te}\r\nConnection: close\r\n\r\n0\r\n\r\n`);
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      await expect(async () => await fetch(`http://127.0.0.1:${port}/`)).toThrow("UnsupportedTransferEncoding");
    } finally {
      server.close();
    }
  });
});

it("fetch() with a gzip response works (multiple chunks, TCP server)", async done => {
  const compressed = await Bun.file(gzipped).arrayBuffer();
  var socketToClose!: Socket;
  let pending,
    pendingChunks: any[] = [];
  const server = Bun.listen({
    // Explicit IPv4 loopback: "localhost" may bind only ::1 while fetch()
    // resolves it to 127.0.0.1, giving ConnectionRefused on some hosts.
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      drain(socket) {
        if (pending) {
          while (pendingChunks.length) {
            const chunk = pendingChunks.shift();
            const written = socket.write(chunk);

            if (written < chunk.length) {
              pendingChunks.push(chunk.slice(written));
              return;
            }
          }
          const resolv = pending;
          pending = null;
          resolv();
        }
      },
      async open(socket) {
        socketToClose = socket;

        var corked: any[] = [];
        var cork = true;
        let written = 0;
        let pendingChunks: any[] = [];
        async function write(chunk: any) {
          let defer = Promise.withResolvers();

          if (cork) {
            corked.push(chunk);
          }

          if (!cork && corked.length) {
            const toWrite = corked.join("");
            const wrote = socket.write(toWrite);
            if (wrote !== toWrite.length) {
              pendingChunks.push(toWrite.slice(wrote));
            }
            corked.length = 0;
          }

          if (!cork) {
            if (pendingChunks.length) {
              pendingChunks.push(chunk);
              pending = defer.resolve;
              await defer.promise;
              defer = Promise.withResolvers();
              pending = defer.resolve;
            }

            const written = socket.write(chunk);
            if (written < chunk.length) {
              console.log("written", written);
              pendingChunks.push(chunk.slice(written));
              pending = defer.resolve;
              await defer.promise;
              defer = Promise.withResolvers();
              pending = defer.resolve;
            }
          }

          const promise = defer.promise;
          if (pendingChunks.length) {
            pending = promise;
            await promise;
          } else {
            pending = null;
          }
        }
        await write("HTTP/1.1 200 OK\r\n");
        await write("Content-Encoding: gzip\r\n");
        await write("Content-Type: text/html; charset=utf-8\r\n");
        await write("Content-Length: " + compressed.byteLength + "\r\n");
        await write("X-WTF: " + "lol".repeat(1000) + "\r\n");
        await write("\r\n");
        for (var i = 100; i < compressed.byteLength; i += 100) {
          cork = false;
          await write(compressed.slice(i - 100, i));
        }
        await write(compressed.slice(i - 100));
        await write("\r\n");

        socket.flush();
      },
    },
  });
  await 1;

  const res = await fetch(`http://${server.hostname}:${server.port}`);
  const text = (await res.text()).replace(/\r\n/g, "\n");
  expect(text).toEqual(htmlText);
  socketToClose.end();
  server.stop();
  done();
});

// A buffered (non-streaming) fetch() must be able to decompress a response
// body larger than 1 GiB. The HTTP client's Decompressor runs unbounded, the
// same as the original Zig implementation; only available memory limits it.
// Run in a subprocess so the ~1 GiB output buffer does not linger in the test
// process.
it("fetch() with a buffered gzip response whose decompressed size exceeds 1 GiB works", async () => {
  const fixture = /* js */ `
      import { createGzip } from "node:zlib";

      const CHUNK = Buffer.alloc(1024 * 1024);
      const N = 1025; // 1 GiB + 1 MiB
      const chunks = [];
      await new Promise((resolve, reject) => {
        const gz = createGzip();
        gz.on("data", c => chunks.push(c));
        gz.on("end", resolve);
        gz.on("error", reject);
        let i = 0;
        const pump = () => {
          while (i < N) {
            i++;
            if (!gz.write(CHUNK)) return void gz.once("drain", pump);
          }
          gz.end();
        };
        pump();
      });
      const body = Buffer.concat(chunks);

      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
          return new Response(body, {
            headers: {
              "Content-Encoding": "gzip",
              "Content-Length": String(body.length),
            },
          });
        },
      });
      try {
        const res = await fetch(\`http://127.0.0.1:\${server.port}/\`);
        const buf = await res.arrayBuffer();
        console.log("OK", buf.byteLength);
      } finally {
        server.stop(true);
      }
    `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: `OK ${1025 * 1024 * 1024}`,
    stderr: expect.not.stringContaining("error"),
    exitCode: 0,
  });
}, 60_000);

describe("corrupt compressed responses", () => {
  // A body decompression failure is a body error: fetch() must resolve (status
  // and headers are available) and the body reader rejects. Previously, when
  // head+body arrived in a single read, the decompress error failed the HTTP
  // task before the head reached JS and fetch() itself rejected, so the error
  // surface depended on packet timing.
  const corrupt = (compress: (b: Buffer) => Buffer) => {
    const payload = compress(Buffer.alloc(18000, "The quick brown fox jumps over the lazy dog. "));
    // Flip a run of early bytes so every codec reports a decode error (br/zstd
    // store this input near-literally, so a single mid-stream flip passes).
    for (let i = 2; i < 8; i++) payload[i] ^= 0xff;
    return payload;
  };
  const bodies: Record<string, [Buffer, string]> = {
    gzip: [corrupt(gzipSync), "ZlibError"],
    deflate: [corrupt(deflateSync), "ZlibError"],
    br: [corrupt(brotliCompressSync), "BrotliDecompressionError"],
    zstd: [corrupt(zstdCompressSync), "ZstdDecompressionError"],
  };
  const listen = (srv: import("node:net").Server) =>
    new Promise<number>(r => srv.listen(0, "127.0.0.1", () => r((srv.address() as { port: number }).port)));

  for (const [encoding, [body, errorCode]] of Object.entries(bodies)) {
    for (const framing of ["content-length", "chunked"] as const) {
      it(`${encoding} ${framing}: fetch() resolves, body read rejects`, async () => {
        const head =
          framing === "content-length"
            ? `HTTP/1.1 200 OK\r\nx-marker: present\r\nContent-Encoding: ${encoding}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`
            : `HTTP/1.1 200 OK\r\nx-marker: present\r\nContent-Encoding: ${encoding}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n`;
        const payload =
          framing === "content-length"
            ? body
            : Buffer.concat([Buffer.from(body.length.toString(16) + "\r\n"), body, Buffer.from("\r\n0\r\n\r\n")]);

        // Single write so head+body land in one client read (the case that
        // previously rejected fetch()). The split-read timing was already
        // correct and is equivalent after this fix.
        const srv = createNetServer(sock => {
          sock.on("error", () => {});
          sock.end(Buffer.concat([Buffer.from(head), payload]));
        });
        const port = await listen(srv);
        try {
          const res = await fetch(`http://127.0.0.1:${port}/`);
          expect(res.status).toBe(200);
          expect(res.headers.get("x-marker")).toBe("present");
          const bodyErr = await res.arrayBuffer().then(
            () => null,
            e => e,
          );
          expect(bodyErr).toBeInstanceOf(Error);
          expect((bodyErr as { code?: string }).code).toBe(errorCode);
          // The streaming body reader must surface the same failure.
          const res2 = await fetch(`http://127.0.0.1:${port}/`);
          expect(res2.status).toBe(200);
          const reader = res2.body!.getReader();
          let streamErr: unknown = null;
          try {
            while (!(await reader.read()).done) {}
          } catch (e) {
            streamErr = e;
          }
          expect(streamErr).toBeInstanceOf(Error);
          expect((streamErr as { code?: string }).code).toBe(errorCode);
        } finally {
          srv.close();
        }
      });
    }
  }

  it("writes nothing to stderr", async () => {
    using server = Bun.serve({
      port: 0,
      fetch(req) {
        const encoding = new URL(req.url).pathname.slice(1);
        return new Response(bodies[encoding][0], { headers: { "Content-Encoding": encoding } });
      },
    });
    const fixture = /* js */ `
      for (const encoding of ${JSON.stringify(Object.keys(bodies))}) {
        const url = process.argv[1] + encoding;
        const whole = await (await fetch(url)).bytes().catch(e => e.code);
        const streamed = await Array.fromAsync((await fetch(url)).body).catch(e => e.code);
        console.log(encoding, whole, streamed);
      }
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture, server.url.href],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: Object.entries(bodies)
        .map(([encoding, [, code]]) => `${encoding} ${code} ${code}\n`)
        .join(""),
      stderr: "",
      exitCode: 0,
    });
  });

  it("redirect with a malformed chunked body: follow succeeds, manual surfaces the body error", async () => {
    // Redirects are followed on the response head (WHATWG HTTP-redirect fetch),
    // so a parse failure in the discarded 3xx body must not affect redirect:
    // "follow"; under redirect:"manual" the 302 body surfaces the error.
    await using final = Bun.serve({ port: 0, fetch: () => new Response("FINAL") });
    const location = `${final.url.origin}/final`;
    const srv = createNetServer(sock => {
      sock.on("error", () => {});
      sock.end(
        "HTTP/1.1 302 Found\r\n" +
          `Location: ${location}\r\n` +
          "Transfer-Encoding: chunked\r\n" +
          "Connection: close\r\n\r\n" +
          "ZZ\r\n",
      );
    });
    const port = await listen(srv);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { redirect: "follow" });
      expect({ status: res.status, redirected: res.redirected, url: res.url, body: await res.text() }).toEqual({
        status: 200,
        redirected: true,
        url: location,
        body: "FINAL",
      });

      // With redirect:"manual" the 302 *is* the final response.
      const manual = await fetch(`http://127.0.0.1:${port}/`, { redirect: "manual" });
      expect(manual.status).toBe(302);
      expect(manual.headers.get("location")).toBe(location);
      const bodyErr = await manual.arrayBuffer().then(
        () => null,
        e => e,
      );
      expect(bodyErr).toBeInstanceOf(Error);
      expect((bodyErr as { code?: string }).code).toBe("InvalidHTTPResponse");
    } finally {
      srv.close();
    }
  });

  describe("close-delimited (FIN) framing", () => {
    const FULL = 50000;
    const plain = Buffer.alloc(FULL, "A");

    for (const [encoding, compress] of [
      ["gzip", gzipSync],
      ["deflate", deflateSync],
      ["br", brotliCompressSync],
      ["zstd", zstdCompressSync],
    ] as const) {
      it(`${encoding}: complete stream resolves with the full body`, async () => {
        const body = compress(plain);
        const srv = createNetServer(sock => {
          sock.on("error", () => {});
          sock.once("data", () => {
            sock.write(`HTTP/1.1 200 OK\r\nContent-Encoding: ${encoding}\r\nConnection: close\r\n\r\n`);
            sock.end(body);
          });
        });
        const port = await listen(srv);
        try {
          const res = await fetch(`http://127.0.0.1:${port}/`);
          const buf = Buffer.from(await res.arrayBuffer());
          expect({ status: res.status, len: buf.length, ok: buf.equals(plain) }).toEqual({
            status: 200,
            len: FULL,
            ok: true,
          });
        } finally {
          srv.close();
        }
      });
    }

    it("identity: uncompressed close-delimited body is delivered intact", async () => {
      const body = Buffer.alloc(4096, "x");
      const srv = createNetServer(sock => {
        sock.on("error", () => {});
        sock.once("data", () => {
          sock.write("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n");
          sock.end(body);
        });
      });
      const port = await listen(srv);
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`);
        expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
      } finally {
        srv.close();
      }
    });
  });

  it("redirect loop with a non-empty body rejects with TooManyRedirects", async () => {
    // Real-world 302s carry an HTML body, which routes the intermediate
    // head through store_metadata(); hitting the redirect limit must still
    // reject fetch() rather than resolve with that 302.
    const body = "<html><body>Moved.</body></html>";
    const srv = createNetServer(sock => {
      sock.on("error", () => {});
      let acc = "";
      sock.on("data", d => {
        acc += d;
        if (!acc.includes("\r\n\r\n")) return;
        acc = "";
        sock.end(
          `HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:${port}/loop\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
        );
      });
    });
    const port = await listen(srv);
    try {
      const err = await fetch(`http://127.0.0.1:${port}/`).then(
        r => ({ status: r.status }),
        e => e,
      );
      expect(err).toBeInstanceOf(Error);
      expect((err as { code?: string }).code).toBe("TooManyRedirects");
    } finally {
      srv.close();
    }
  });
});

// RFC 1952 §2.2: a gzip file is a sequence of members. Concatenated members
// (cat a.gz b.gz, bgzf, pigz, pre-compressed segment stitching) must all be
// decoded. Previously fetch() silently returned only the first member.
describe("fetch() decodes multi-member Content-Encoding: gzip", () => {
  const P1 = Buffer.alloc(18000, "The quick brown fox jumps over the lazy dog. ");
  const P2 = Buffer.alloc(14000, "SECOND-MEMBER-");
  const M1 = gzipSync(P1);
  const M2 = gzipSync(P2);
  const BODY = Buffer.concat([M1, M2]);
  const EXPECT = Buffer.concat([P1, P2]).toString("utf8");

  type Case = [label: string, pieces: Buffer[], chunked: boolean];
  const cases: Case[] = [
    ["content-length, one write", [BODY], false],
    [
      "content-length, split mid member #1 trailer",
      [BODY.subarray(0, M1.length - 5), BODY.subarray(M1.length - 5)],
      false,
    ],
    ["content-length, split at member boundary", [M1, M2], false],
    ["chunked, one chunk", [BODY], true],
    ["chunked, one chunk per member", [M1, M2], true],
    // gzip padding: trailing zeros after the last member must be tolerated.
    ["content-length, trailing zero padding", [Buffer.concat([BODY, Buffer.alloc(8)])], false],
    // Trailing non-gzip-magic bytes after the last member must be tolerated
    // as garbage (not treated as another member), matching browsers/curl/Go.
    ["content-length, trailing CRLF garbage", [Buffer.concat([BODY, Buffer.from("\r\n")])], false],
  ];

  describe("res.arrayBuffer()", () => {
    it.concurrent.each(cases)("%s", async (_label, pieces, chunked) => {
      const total = pieces.reduce((n, p) => n + p.length, 0);
      const server = createNetServer(socket => {
        socket.on("error", () => {});
        socket.setNoDelay(true);
        const head = chunked
          ? "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
          : `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${total}\r\nConnection: close\r\n\r\n`;
        socket.write(head);
        (async () => {
          for (const p of pieces) {
            if (chunked) {
              socket.write(p.length.toString(16) + "\r\n");
              socket.write(p);
              socket.write("\r\n");
            } else {
              socket.write(p);
            }
            await new Promise(r => setImmediate(r));
          }
          socket.end(chunked ? "0\r\n\r\n" : (undefined as any));
        })().catch(() => socket.destroy());
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      try {
        const { port } = server.address() as import("node:net").AddressInfo;
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `const res = await fetch(process.argv[1]);
             const buf = Buffer.from(await res.arrayBuffer());
             process.stdout.write(buf);`,
            `http://127.0.0.1:${port}/`,
          ],
          env: bunEnv,
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ len: stdout.length, stdout, stderr, exitCode }).toEqual({
          len: EXPECT.length,
          stdout: EXPECT,
          stderr: expect.not.stringContaining("error"),
          exitCode: 0,
        });
      } finally {
        server.close();
      }
    });
  });

  // A single valid gzip member followed by non-gzip-magic trailing bytes
  // must still decode successfully (prior Bun behavior, and what browsers /
  // curl / Go do). The multi-member loop only resumes on 0x1f so stray
  // CRLF/footer junk from misconfigured origins does not fail the fetch.
  it.concurrent("single member with trailing garbage", async () => {
    const body = Buffer.concat([M1, Buffer.from("\r\ngarbage")]);
    const server = createNetServer(socket => {
      socket.on("error", () => {});
      socket.end(
        Buffer.concat([
          Buffer.from(
            `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`,
          ),
          body,
        ]),
      );
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const res = await fetch(process.argv[1]);
           process.stdout.write(Buffer.from(await res.arrayBuffer()));`,
          `http://127.0.0.1:${port}/`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ len: stdout.length, stdout, stderr, exitCode }).toEqual({
        len: P1.length,
        stdout: P1.toString(),
        stderr: expect.not.stringContaining("error"),
        exitCode: 0,
      });
    } finally {
      server.close();
    }
  });

  // In one read these bodies decode to P1. The result can't depend on where the reads split.
  it.concurrent.each([
    ["a gzip member", M2],
    ["0x1f and no gzip header", Buffer.from([0x1f, 0x00, 0x41])],
  ])("trailing garbage still ends the body when a later read starts with %s", async (_name, later) => {
    const first = Buffer.concat([M1, Buffer.from("\r\n")]);
    const { promise: firstRead, resolve: onFirstRead } = Promise.withResolvers<void>();
    const server = createNetServer(socket => {
      socket.on("error", () => {});
      socket.once("data", async () => {
        socket.write(
          Buffer.concat([
            Buffer.from(
              `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${first.length + later.length}\r\nConnection: close\r\n\r\n`,
            ),
            first,
          ]),
        );
        await firstRead;
        socket.end(later);
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/`);
      onFirstRead();
      expect(await res.text()).toBe(P1.toString());
    } finally {
      server.close();
    }
  });

  // ASAN builds do not allocate with mimalloc.
  it.skipIf(isASAN)("does not keep the memory that stray bytes in the place of ISIZE ask for", async () => {
    const script = /* js */ `
      const { heapStats } = require("bun:jsc");
      const plain = require("node:crypto").randomBytes(3000);
      const body = Buffer.concat([Bun.gzipSync(plain), Buffer.from([0, 0, 0, 0, 1])]);
      using server = Bun.serve({ port: 0, fetch: () => new Response(body, { headers: { "Content-Encoding": "gzip" } }) });
      const [kept, before] = [[], heapStats().mimalloc.allocated.current];
      for (let i = 0; i < 20; i++) kept.push(await (await fetch(server.url)).bytes());
      console.log(kept.every(it => plain.equals(it)), heapStats().mimalloc.allocated.current - before < 16 << 20);
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("true true\n");
    expect(exitCode).toBe(0);
  });

  // What is reserved on the word of the last member's ISIZE is too little for all members.
  it.concurrent("content-length, last member > 512 KiB (exact-size branch)", async () => {
    const big = Buffer.alloc(600 * 1024, "BIG-LAST-MEMBER-");
    const body = Buffer.concat([M1, gzipSync(big)]);
    const server = createNetServer(socket => {
      socket.on("error", () => {});
      socket.end(
        Buffer.concat([
          Buffer.from(
            `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`,
          ),
          body,
        ]),
      );
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const expected = Buffer.concat([P1, big]);
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const res = await fetch(process.argv[1]);
           const buf = Buffer.from(await res.arrayBuffer());
           console.log(buf.length, Bun.hash(buf).toString(16));`,
          `http://127.0.0.1:${port}/`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
        stdout: `${expected.length} ${Bun.hash(expected).toString(16)}`,
        stderr: expect.not.stringContaining("error"),
        exitCode: 0,
      });
    } finally {
      server.close();
    }
  });

  // Streaming body path (ResponseBodyStreaming signal set): exercises the
  // per-chunk Decompressor::decompress_chunk path with a member boundary
  // between chunks.
  it.concurrent("streaming body, member boundary between chunks", async () => {
    const server = createNetServer(socket => {
      socket.on("error", () => {});
      socket.setNoDelay(true);
      socket.write(
        "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n",
      );
      (async () => {
        for (const p of [M1, M2]) {
          socket.write(p.length.toString(16) + "\r\n");
          socket.write(p);
          socket.write("\r\n");
          await new Promise(r => setImmediate(r));
        }
        socket.end("0\r\n\r\n");
      })().catch(() => socket.destroy());
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const res = await fetch(process.argv[1]);
           const chunks = [];
           for await (const c of res.body) chunks.push(c);
           process.stdout.write(Buffer.concat(chunks));`,
          `http://127.0.0.1:${port}/`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ len: stdout.length, stdout, stderr, exitCode }).toEqual({
        len: EXPECT.length,
        stdout: EXPECT,
        stderr: expect.not.stringContaining("error"),
        exitCode: 0,
      });
    } finally {
      server.close();
    }
  });
});

// https://fetch.spec.whatwg.org/#http-network-fetch closes the stream when the transmission is done normally.
// https://github.com/nodejs/undici/blob/v8.3.0/lib/web/fetch/index.js#L2267-L2284
describe("a compressed stream that is unfinished when the body ends", () => {
  const events = (count: number) => Buffer.from(Array.from({ length: count }, (_, i) => `data: ${i * i}\n\n`).join(""));
  const small = events(100);
  // More than one pass of the decoder, and more than one zstd block.
  const large = events(20_000);
  // Arrives in one read, and waits for the reader.
  const zeros = Buffer.alloc(1024 * 1024);
  const fast = { level: 1 };
  const sync = { ...fast, finishFlush: constants.Z_SYNC_FLUSH };
  const brotliFlush = { finishFlush: constants.BROTLI_OPERATION_FLUSH };
  const brotliFast = { params: { [constants.BROTLI_PARAM_QUALITY]: 2 } };
  const zstdFlush = { finishFlush: constants.ZSTD_e_flush };
  const codings = {
    "gzip": {
      finished: (b: Buffer) => gzipSync(b, fast),
      flushed: (b: Buffer) => gzipSync(b, sync),
      decodeStart: (b: Buffer) => gunzipSync(b, sync),
      checksumFromEnd: 8,
      code: "ZlibError",
    },
    "deflate": {
      finished: (b: Buffer) => deflateSync(b, fast),
      flushed: (b: Buffer) => deflateSync(b, sync),
      decodeStart: (b: Buffer) => inflateSync(b, sync),
      checksumFromEnd: 4,
      code: "ZlibError",
    },
    "raw deflate": {
      finished: (b: Buffer) => deflateRawSync(b, fast),
      flushed: (b: Buffer) => deflateRawSync(b, sync),
      decodeStart: (b: Buffer) => inflateRawSync(b, sync),
      checksumFromEnd: 0,
      code: "ZlibError",
    },
    "br": {
      finished: (b: Buffer) => brotliCompressSync(b, brotliFast),
      flushed: (b: Buffer) => brotliCompressSync(b, { ...brotliFast, ...brotliFlush }),
      decodeStart: (b: Buffer) => brotliDecompressSync(b, brotliFlush),
      checksumFromEnd: 0,
      code: "BrotliDecompressionError",
    },
    "zstd": {
      finished: (b: Buffer) => zstdCompressSync(b, { params: { [constants.ZSTD_c_checksumFlag]: 1 } }),
      flushed: (b: Buffer) => zstdCompressSync(b, zstdFlush),
      decodeStart: (b: Buffer) => zstdDecompressSync(b, zstdFlush),
      checksumFromEnd: 4,
      code: "ZstdDecompressionError",
    },
  };

  type Route = "http" | "https" | "CONNECT tunnel";
  /** `origin` writes plaintext. `wire` is the other end of the client's TCP connection, at a relay or a proxy. */
  type Connection = { origin: NetSocket; wire: NetSocket };

  const servers: NetServer[] = [];
  const sockets = new Set<NetSocket>();
  const wireByUpstreamPort = new Map<number | undefined, NetSocket>();
  const waiting = new Map<string, (connection: Connection) => void>();
  const targets = {} as Record<Route, { url: string; proxy: BunFetchRequestInit["proxy"] }>;
  let requests = 0;

  beforeAll(async () => {
    const track = (socket: NetSocket) => {
      sockets.add(socket);
      return socket.on("error", () => {}).on("close", () => sockets.delete(socket));
    };
    const listen = async (server: NetServer) => {
      servers.push(server);
      await once(server.listen(0, "127.0.0.1"), "listening");
      return (server.address() as AddressInfo).port;
    };
    const onRequest = (origin: NetSocket) =>
      track(origin).once("data", head =>
        waiting.get(String(head).split(" ")[1])!({ origin, wire: wireByUpstreamPort.get(origin.remotePort)! }),
      );
    const relay = (port: number, isProxy: boolean) =>
      createNetServer(wire => {
        track(wire).once("data", first => {
          wire.pause();
          const upstream = track(connect(port, "127.0.0.1")).once("connect", () => {
            wireByUpstreamPort.set(upstream.localPort, wire);
            if (isProxy) wire.write("HTTP/1.1 200 OK\r\n\r\n");
            else upstream.write(first);
            wire.pipe(upstream).pipe(wire);
          });
          wire.on("close", () => upstream.destroy());
        });
      });
    const http = await listen(createNetServer(onRequest));
    const https = await listen(createTlsServer(tls, onRequest));
    targets["http"] = { url: `http://127.0.0.1:${await listen(relay(http, false))}`, proxy: false };
    targets["https"] = { url: `https://127.0.0.1:${await listen(relay(https, false))}`, proxy: false };
    targets["CONNECT tunnel"] = {
      url: `https://127.0.0.1:${https}`,
      proxy: { url: `http://127.0.0.1:${await listen(relay(https, true))}`, respectNoProxy: false },
    };
  });
  afterAll(() => {
    for (const socket of sockets) socket.destroy();
    for (const server of servers) server.close();
  });

  async function request(route: Route, head: Buffer, init: BunFetchRequestInit = {}) {
    const path = `/${requests++}`;
    const accepted = new Promise<Connection>(resolve => waiting.set(path, resolve));
    const response = fetch(targets[route].url + path, { proxy: targets[route].proxy, tls: { ca: tls.cert }, ...init });
    // `response` can only settle first by rejecting.
    const connection = await Promise.race([accepted, response as Promise<never>]);
    expect(connection.wire).toBeDefined();
    // The client can hang up before `response` settles: it needs no connection to hold a whole message.
    const { promise: wireClosed, resolve } = Promise.withResolvers<boolean>();
    connection.wire.once("close", resolve);
    connection.origin.write(head);
    return { ...connection, wireClosed, response: await response };
  }
  const outcome = (bytes: Promise<Uint8Array>, expected: Buffer) =>
    bytes.then(
      received => (expected.equals(received) ? "ok" : `${received.length} bytes in place of ${expected.length}`),
      error => error.code ?? error.message,
    );

  const framings = {
    "Content-Length": (body: Buffer) => [`Content-Length: ${body.length}\r\n`, body, ""],
    "chunked": (body: Buffer) => [
      "Transfer-Encoding: chunked\r\n",
      Buffer.concat([Buffer.from(`${body.length.toString(16)}\r\n`), body, Buffer.from("\r\n")]),
      "0\r\n\r\n",
    ],
    "close": (body: Buffer) => ["", body, ""],
  } satisfies Record<string, (body: Buffer) => [field: string, framed: Buffer, terminator: string]>;
  type Framing = keyof typeof framings;
  const frame = (coding: string, framing: Framing, body: Buffer, connection = "close") => {
    const [field, framed, terminator] = framings[framing](body);
    const head = `HTTP/1.1 200 OK\r\nContent-Encoding: ${coding.replace("raw ", "")}\r\nConnection: ${connection}\r\n${field}\r\n`;
    return { head: Buffer.from(head), framed, terminator };
  };

  /** The head, the body and its end are one write. */
  async function readWhole(route: Route, coding: string, framing: Framing, body: Buffer, expected: Buffer) {
    const { head, framed, terminator } = frame(coding, framing, body);
    const exchange = await request(route, Buffer.concat([head, framed, Buffer.from(terminator)]));
    exchange.origin.end();
    return await outcome(exchange.response.bytes(), expected);
  }

  /** The body follows the head. `end` runs when the reader has all that the body decodes to. */
  async function readStreamed(
    route: Route,
    coding: string,
    framing: Framing,
    body: Buffer,
    expected: Buffer,
    end: (connection: Connection, terminator: string) => void,
  ) {
    const { head, framed, terminator } = frame(coding, framing, body);
    const exchange = await request(route, head);
    const read = async () => {
      const chunks: Uint8Array[] = [];
      let missing = expected.length;
      exchange.origin.write(framed);
      if (missing === 0) end(exchange, terminator);
      for await (const chunk of exchange.response.body!) {
        chunks.push(chunk);
        if ((missing -= chunk.length) === 0) end(exchange, terminator);
      }
      return Buffer.concat(chunks);
    };
    return await outcome(read(), expected);
  }
  const endNormally = ({ origin }: Connection, terminator: string) => void origin.end(terminator);

  /** Runs `cell` for each pair of a row and a framing. */
  async function grid<T>(rows: Record<string, T>, cell: (row: T, framing: Framing) => Promise<unknown>) {
    const names = Object.keys(framings) as Framing[];
    const results = Object.entries(rows).map(async ([name, row]) => {
      const cells = await Promise.all(names.map(async framing => [framing, await cell(row, framing)]));
      return [name, Object.fromEntries(cells)];
    });
    return Object.fromEntries(await Promise.all(results));
  }
  const filled = (rows: object, result: unknown) =>
    Object.fromEntries(
      Object.keys(rows).map(name => [name, { "Content-Length": result, "chunked": result, "close": result }]),
    );

  describe.each(Object.entries(codings))("%s", (coding, { finished, flushed, decodeStart, checksumFromEnd, code }) => {
    const firstHalf = (b: Buffer) => b.subarray(0, b.length >> 1);
    const cutInHalf = firstHalf(finished(large));
    const lastByteMissing = finished(small).subarray(0, -1);
    const unfinished: Record<string, [body: Buffer, expected: Buffer]> = {
      "flushed": [flushed(small), small],
      "flushed, large": [flushed(large), large],
      "cut in half": [cutInHalf, decodeStart(cutInHalf)],
      "last byte missing": [lastByteMissing, checksumFromEnd ? small : decodeStart(lastByteMissing)],
      "one byte": [finished(small).subarray(0, 1), Buffer.alloc(0)],
    };
    const damaged: Record<string, Buffer> = {
      "invalid block": Buffer.concat([flushed(small), Buffer.alloc(16, 0xff)]),
    };
    if (checksumFromEnd) {
      const body = Buffer.from(finished(small));
      body[body.length - checksumFromEnd] ^= 1;
      damaged["wrong checksum"] = body;
    }

    it("the cut bodies decode to a part of the content", () => {
      for (const [name, plain] of [
        ["cut in half", large],
        ["last byte missing", small],
      ] as const) {
        const expected = unfinished[name][1];
        expect(expected.length).toBeWithin(1, plain.length + 1);
        expect(plain.subarray(0, expected.length).equals(expected)).toBe(true);
      }
      expect(unfinished["cut in half"][1].length).toBeLessThan(large.length);
    });

    describe.each(["http", "https", "CONNECT tunnel"] as const)("%s", route => {
      it("gives what it decodes to", async () => {
        const results = await grid(unfinished, async ([body, expected], framing) => [
          await readWhole(route, coding, framing, body, expected),
          await readStreamed(route, coding, framing, body, expected, endNormally),
        ]);
        expect(results).toEqual(filled(unfinished, ["ok", "ok"]));
      });

      it("rejects if it is also damaged", async () => {
        const results = await grid(damaged, async (body, framing) => [
          await readWhole(route, coding, framing, body, small),
          await readStreamed(route, coding, framing, body, Buffer.alloc(0), endNormally),
        ]);
        expect(results).toEqual(filled(damaged, [code, code]));
      });

      it("rejects if the message is incomplete too", async () => {
        const read = (framing: Framing, body: Buffer, end: Parameters<typeof readStreamed>[5]) =>
          readStreamed(route, coding, framing, body, small, end);
        const reset = ({ wire }: Connection) => void wire.resetAndDestroy();
        const closeInTrailers = ({ origin }: Connection) => void origin.end("0\r\n");
        expect({
          "close before the last chunk": await read("chunked", flushed(small), ({ origin }) => void origin.end()),
          "close in the trailer section": await read("chunked", flushed(small), closeInTrailers),
          "reset of a close-delimited body": await read("close", flushed(small), reset),
          "finished, close in the trailer section": await read("chunked", finished(small), closeInTrailers),
          "finished, reset of a close-delimited body": await read("close", finished(small), reset),
        }).toEqual({
          "close before the last chunk": "ECONNRESET",
          "close in the trailer section": "ECONNRESET",
          "reset of a close-delimited body": "ECONNRESET",
          "finished, close in the trailer section": "ok",
          "finished, reset of a close-delimited body": "ok",
        });
      });

      it("rejects if the close comes before the request body is sent", async () => {
        const { head, framed } = frame(coding, "close", flushed(small));
        const body = new ReadableStream({ start: controller => controller.enqueue(small) });
        const { response, origin } = await request(route, Buffer.concat([head, framed]), { method: "POST", body });
        origin.end();
        expect(await outcome(response.bytes(), small)).toBe("ECONNRESET");
      });

      it("rejects if a close in the trailer section comes with the body", async () => {
        const read = async ([body, expected]: [Buffer, Buffer]) => {
          const { head, framed } = frame(coding, "chunked", body);
          const exchange = await request(route, Buffer.concat([head, framed, Buffer.from("0\r\n")]));
          exchange.origin.end();
          return await outcome(exchange.response.bytes(), expected);
        };
        expect({
          unfinished: await Promise.all(Object.values(unfinished).map(read)),
          finished: await read([finished(zeros), zeros]),
        }).toEqual({ unfinished: Object.keys(unfinished).map(() => "ECONNRESET"), finished: "ok" });
      });
    });

    it.each([
      ["Content-Length", "close"],
      ["Content-Length", "keep-alive"],
      ["chunked", "close"],
      ["chunked", "keep-alive"],
    ] as const)("%s, %s: a reset after the message changes nothing", async (framing, connection) => {
      const { head, framed, terminator } = frame(coding, framing, flushed(zeros), connection);
      const message = Buffer.concat([head, framed, Buffer.from(terminator)]);
      const { response, wire, wireClosed } = await request("http", message);
      if (connection === "keep-alive") expect(wire.readyState).toBe("open");
      wire.resetAndDestroy();
      await wireClosed;
      const chunks = Array.fromAsync(response.body!).then(chunks => Buffer.concat(chunks));
      expect(await outcome(chunks, zeros)).toBe("ok");
    });

    it("a finished stream that waits for its reader outlasts a reset of a close-delimited body", async () => {
      const { head, framed } = frame(coding, "close", finished(zeros));
      const { response, wire } = await request("http", Buffer.concat([head, framed]));
      wire.resetAndDestroy();
      await once(wire, "close");
      const chunks = Array.fromAsync(response.body!).then(chunks => Buffer.concat(chunks));
      expect(await outcome(chunks, zeros)).toBe("ok");
    });

    describe.each(["https", "CONNECT tunnel"] as const)("%s: a close-delimited body", route => {
      it("rejects at a TLS record that does not decrypt", async () => {
        const badRecord = Buffer.concat([Buffer.from([0x17, 0x03, 0x03, 0x00, 0x20]), Buffer.alloc(0x20)]);
        const end = ({ wire }: Connection) => void wire.write(badRecord);
        expect(await readStreamed(route, coding, "close", flushed(small), small, end)).toBe("EPROTO");
      });

      // Like Node, unlike https://www.rfc-editor.org/rfc/rfc9112#section-9.8
      it("ends at a FIN without close_notify", async () => {
        const end = ({ wire }: Connection) => void wire.end();
        expect(await readStreamed(route, coding, "close", flushed(small), small, end)).toBe("ok");
      });
    });

    it("rejects in S3Client", async () => {
      const s3 = new Bun.S3Client({ endpoint: targets.http.url, accessKeyId: "a", secretAccessKey: "b", bucket: "s3" });
      const rows = { bytes: (file: Bun.S3File) => file.bytes(), stream: (file: Bun.S3File) => file.stream().bytes() };
      const results = await grid(rows, (read, framing) => {
        const { head, framed, terminator } = frame(coding, framing, flushed(small));
        const key = String(requests++);
        waiting.set(`/s3/${key}`, ({ origin }) => origin.end(Buffer.concat([head, framed, Buffer.from(terminator)])));
        return outcome(read(s3.file(key)), small);
      });
      expect(results).toEqual(filled(rows, code));
    });

    it("rejects in a DecompressionStream", async () => {
      const format = ({ "raw deflate": "deflate-raw", "br": "brotli" }[coding] ?? coding) as CompressionFormat;
      const read = async (body: Buffer) => {
        const { head, framed, terminator } = frame(coding, "chunked", body);
        const exchange = await request("http", Buffer.concat([head, framed, Buffer.from(terminator)]), {
          decompress: false,
        });
        const decoded = exchange.response.body!.pipeThrough(new DecompressionStream(format));
        return await outcome(new Response(decoded).bytes(), small);
      };
      expect([await read(finished(small)), await read(flushed(small))]).toEqual(["ok", "unexpected end of file"]);
    });

    it("leaves nothing behind for the next response on the connection, or after a redirect", async () => {
      const ports = new Set<number | undefined>();
      using server = Bun.serve({
        port: 0,
        fetch(req, server) {
          ports.add(server.requestIP(req)?.port);
          const { pathname } = new URL(req.url);
          if (pathname === "/redirect") return Response.redirect("/flushed");
          const body = pathname === "/flushed" ? flushed(small) : finished(small);
          return new Response(body, { headers: { "Content-Encoding": coding.replace("raw ", "") } });
        },
      });
      const results: unknown[] = [];
      for (const path of ["flushed", "finished", "redirect"]) {
        results.push(await outcome((await fetch(server.url + path)).bytes(), small));
      }
      expect({ results, connections: ports.size }).toEqual({ results: ["ok", "ok", "ok"], connections: 1 });
    });
  });

  it.each(["file", "bytes"])("rejects if the close comes before a request body of %s is sent", async kind => {
    using dir = tempDir("fetch-gzip-upload", { upload: "" });
    const upload = path.join(String(dir), "upload");
    // More than the socket buffers hold.
    const size = 64 * 1024 * 1024;
    truncateSync(upload, size);
    const { head, framed } = frame("gzip", "close", codings.gzip.flushed(small));
    const key = `/${requests++}`;
    waiting.set(key, ({ origin, wire }) => {
      wire.unpipe().pause();
      origin.end(Buffer.concat([head, framed]));
    });
    const body = kind === "file" ? Bun.file(upload) : new Uint8Array(size);
    const response = await fetch(targets.http.url + key, { method: "POST", body, proxy: false });
    // Winsock takes a send() of any size whole, so there the request is sent.
    expect(await outcome(response.bytes(), small)).toBe(isWindows ? "ok" : "ECONNRESET");
  });

  // Winsock takes a send() of any size whole, so there the request is sent.
  it.skipIf(isWindows).each(["close_notify", "FIN"])(
    "rejects if a %s comes before a CONNECT tunnel has sent the request body",
    async kind => {
      const { head, framed } = frame("gzip", "close", codings.gzip.flushed(small));
      const key = `/${requests++}`;
      const accepted = new Promise<Connection>(resolve => waiting.set(key, resolve));
      const { url, proxy } = targets["CONNECT tunnel"];
      const body = new Uint8Array(64 * 1024 * 1024);
      const pending = fetch(url + key, { method: "POST", body, proxy, tls: { ca: tls.cert } });
      const { origin, wire } = await accepted;
      wire.unpipe().pause();
      origin.write(Buffer.concat([head, framed]));
      const reader = (await pending).body!.getReader();
      for (let missing = small.length; missing > 0;) missing -= (await reader.read()).value!.length;
      (kind === "FIN" ? wire : origin).end();
      expect(
        await reader.read().then(
          () => "ok",
          error => error.code,
        ),
      ).toBe("ECONNRESET");
    },
  );

  it("rejects if a reset comes right behind more than the reader takes at once", async () => {
    const more = codings.gzip.flushed(zeros);
    // The second member starts early, so the stream is unfinished even where a reset discards unread bytes.
    const start = Buffer.concat([codings.gzip.finished(small), more.subarray(0, 1)]);
    const end = ({ wire }: Connection) => void wire.write(more.subarray(1), () => wire.resetAndDestroy());
    const results: unknown[] = [];
    for (let i = 0; i < 8; i++) results.push(await readStreamed("http", "gzip", "close", start, small, end));
    expect(results).toEqual(Array(8).fill("ECONNRESET"));
  });
});

describe("empty compressed responses", () => {
  // A response that declares Content-Encoding but sends zero body bytes must
  // resolve as an empty body, like Node — not fail with ZlibError.
  // https://github.com/oven-sh/bun/issues/23149
  for (const [name, write] of Object.entries({
    "chunked": `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
    "content-length-0": `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 0\r\n\r\n`,
    "close-delimited": `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nConnection: close\r\n\r\n`,
  })) {
    it(`empty gzip body via ${name} resolves as empty`, async () => {
      // end() rather than write(): FIN the connection after the response so
      // nothing is left parked in the keep-alive pool when the server closes.
      const raw = createNetServer(socket => void socket.end(write));
      await new Promise<void>(resolve => raw.listen(0, () => resolve()));
      const port = (raw.address() as { port: number }).port;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`);
        expect(await res.text()).toBe("");
      } finally {
        raw.close();
      }
    });
  }
});

describe("Content-Encoding: deflate, zlib-wrapped or raw", () => {
  const plain = Buffer.alloc(2000, "The quick brown fox jumps over the lazy dog. ");

  // The first byte of a zlib stream holds the window size. It is 0x78 only for a 15-bit window.
  it.each([9, 10, 11, 12, 13, 14, 15])("decodes a zlib stream with a %i-bit window", async windowBits => {
    const body = deflateSync(plain, { windowBits });
    using server = Bun.serve({
      port: 0,
      fetch: () => new Response(body, { headers: { "Content-Encoding": "deflate" } }),
    });
    const res = await fetch(server.url);
    expect(await res.text()).toBe(plain.toString());
  });

  // A stored block (RFC 1951 section 3.2.4). Bits 3 to 7 of its first byte are padding and its second
  // byte is the low byte of LEN, so a raw deflate stream can start with almost any two bytes.
  const stored = (first: number, data: Buffer) => {
    const header = Buffer.alloc(5);
    header[0] = first;
    header.writeUInt16LE(data.length, 1);
    header.writeUInt16LE(~data.length & 0xffff, 3);
    return Buffer.concat([header, data]);
  };
  const rawStartingWith = (first: number, len: number) =>
    Buffer.concat([stored(first, plain.subarray(0, len)), stored(0x01, plain.subarray(len))]);
  // A 32K-window zlib stream whose header declares a 512-byte window. Its matches reach back 600 bytes.
  const noise = Buffer.from(Array.from({ length: 600 }, (_, i) => Number(Bun.hash.crc32(`${i}`)) & 255));
  const lyingWindow = deflateSync(Buffer.concat([noise, noise]));
  lyingWindow.set([0x18, 0x19]);
  // One body that is valid as a zlib stream and as raw deflate, with different content. As zlib: the header
  // 78 9c, a fixed-Huffman block of three literals, a stored block, the Adler-32. As raw deflate: 78 opens a
  // stored block of 0x0a9c bytes, and the five bytes after that block open a stored block that ends the body.
  const zlibReading = Buffer.alloc(2753, "zlib, not raw deflate. ");
  zlibReading.set([0x56, 0x05, 0x48]);
  zlibReading.set(stored(0x01, Buffer.alloc(39)).subarray(0, 5), 2713);
  const twoReadings = Buffer.concat([
    Buffer.from([0x78, 0x9c, 0x0a, 0x63, 0xf5, 0x00]),
    stored(0x04, zlibReading.subarray(3)),
    Buffer.from(Bun.hash.adler32(zlibReading).toString(16).padStart(8, "0"), "hex"),
  ]);

  // zlib never writes a 256-byte window header, so wrap this stream by hand: 08 1d, the data, the Adler-32.
  // A deflater with a 512-byte window keeps every distance at 250 or less.
  const wb8 = Buffer.concat([
    Buffer.from([0x08, 0x1d]),
    deflateRawSync(plain, { windowBits: 9 }),
    deflateSync(plain).subarray(-4),
  ]);

  // syncFlushFirst, raw88 and raw78 each fail exactly one part of the zlib header check.
  const decodes: Record<string, Buffer> = {
    raw: deflateRawSync(plain),
    // 00 00: the empty stored block a flush writes before any data. A multiple of 31, but the method is 0.
    syncFlushFirst: Buffer.concat([stored(0x00, Buffer.alloc(0)), deflateRawSync(plain)]),
    raw88: rawStartingWith(0x88, 796), // 88 1c: method 8 and a multiple of 31, but the window size is not valid
    raw78: rawStartingWith(0x78, 1000), // 78 e8: method 8 and a 32K window, but not a multiple of 31
    wb8,
    wb9: deflateSync(plain, { windowBits: 9 }),
    wb15: deflateSync(plain),
    lyingWindow,
    twoReadings, // fetch() must return the zlib reading
    // Only gzip has members. Behind the others, one is stray bytes like any.
    rawThenMember: Buffer.concat([deflateRawSync(plain), gzipSync("more")]),
    wb15ThenMember: Buffer.concat([deflateSync(plain), gzipSync("more")]),
    oneByte: Buffer.from([0x78]), // the body ends while the decoder waits for the second header byte
  };
  // Node or curl accept each of these bodies: https://github.com/oven-sh/bun/issues/44428
  const fails: Record<string, Buffer> = {
    rawPassing1950: rawStartingWith(0x78, 769), // 78 01: raw deflate that starts with a valid zlib header
    oneInvalidByte: Buffer.from([0x07]), // the reserved block type
  };

  // One process is server and client. No timer: the server writes the head and the first `split` body
  // bytes in one write, and the rest only after the client's fetch() promise settled.
  const fixture = /* js */ `
    const input = JSON.parse(process.argv[1], (key, value) =>
      typeof value === "string" ? Buffer.from(value, "base64") : value,
    );
    const cells = new Map();
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        async data(socket, request) {
          const { framing, bytes, split, headersSeen } = cells.get(String(request).split(" ")[1]);
          const head = Buffer.from(
            "HTTP/1.1 200 OK\\r\\nContent-Encoding: deflate\\r\\nConnection: close\\r\\n" +
              (framing === "length" ? "Content-Length: " + bytes.length + "\\r\\n" : "") +
              (framing === "chunked" ? "Transfer-Encoding: chunked\\r\\n" : "") +
              "\\r\\n",
          );
          const piece = data =>
            framing !== "chunked" || data.length === 0
              ? data
              : Buffer.concat([Buffer.from(data.length.toString(16) + "\\r\\n"), data, Buffer.from("\\r\\n")]);
          const tail = Buffer.from(framing === "chunked" ? "0\\r\\n\\r\\n" : "");
          if (split === 0) return void socket.end(Buffer.concat([head, piece(bytes), tail]));
          socket.write(Buffer.concat([head, piece(bytes.subarray(0, split))]));
          await headersSeen;
          socket.end(Buffer.concat([piece(bytes.subarray(split)), tail]));
        },
        error() {},
      },
    });
    const results = {};
    await Promise.all(
      Object.entries(input.bodies).flatMap(([body, bytes]) =>
        ["length", "chunked", "close"].flatMap(framing =>
          [0, 1, 2].map(async (split, i) => {
            const { promise: headersSeen, resolve } = Promise.withResolvers();
            const path = "/" + body + "/" + framing + "/" + split;
            cells.set(path, { framing, bytes, split, headersSeen });
            const result = await fetch("http://127.0.0.1:" + server.port + path)
              .finally(resolve)
              .then(res => res.arrayBuffer())
              .then(
                decoded => (Buffer.from(decoded).equals(input.decoded[body] ?? input.plain) ? "ok" : "wrong bytes"),
                e => e.code,
              );
            ((results[body] ??= {})[framing] ??= [])[i] = result;
          }),
        ),
      ),
    );
    server.stop(true);
    console.log(JSON.stringify(results, (key, value) => (Array.isArray(value) ? value.join(" ") : value)));
  `;
  const base64 = (buffers: Record<string, Buffer>) =>
    Object.fromEntries(Object.entries(buffers).map(([name, bytes]) => [name, bytes.toString("base64")]));
  const input = JSON.stringify({
    plain: plain.toString("base64"),
    bodies: base64({ ...decodes, ...fails }),
    // The content that fetch() must return, for a body that does not hold `plain`.
    decoded: base64({ lyingWindow: Buffer.concat([noise, noise]), twoReadings: zlibReading, oneByte: Buffer.alloc(0) }),
  });
  // One word per split (0, 1, 2) in each framing.
  const everyCell = (result: string) => {
    const row = [result, result, result].join(" ");
    return { length: row, chunked: row, close: row };
  };

  it.concurrent("the read boundary and the framing do not change the result", async () => {
    // node:zlib reads `twoReadings` both ways.
    expect(inflateSync(twoReadings)).toEqual(zlibReading);
    expect(inflateRawSync(twoReadings)).not.toEqual(zlibReading);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture, input],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    let results: unknown = stdout;
    try {
      results = JSON.parse(stdout);
    } catch {}
    expect({ results, stderr, exitCode }).toEqual({
      results: {
        ...Object.fromEntries(Object.keys(decodes).map(body => [body, everyCell("ok")])),
        ...Object.fromEntries(Object.keys(fails).map(body => [body, everyCell("ZlibError")])),
      },
      stderr: "",
      exitCode: 0,
    });
  });
});

it.each([
  ["gzip", gzipSync],
  ["br", (it: Buffer) => brotliCompressSync(it, { params: { 1: 2 } })],
  ["zstd", zstdCompressSync],
] as const)("a long %s body whose start is unlike the rest", async (coding, compress) => {
  const [noise, zeros] = [randomBytes(1 << 20), Buffer.alloc(4 << 20)];
  for (const parts of [
    [noise, zeros],
    [zeros, noise],
  ]) {
    const body = Buffer.concat(parts);
    const compressed = compress(body);
    using server = Bun.serve({
      port: 0,
      fetch: () => new Response(compressed, { headers: { "Content-Encoding": coding } }),
    });
    expect(body.equals(await (await fetch(server.url)).bytes())).toBe(true);
  }
});
