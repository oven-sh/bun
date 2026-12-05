import { runEventLoopUntil, setSocketOptions, sweepSocketTimers } from "bun:internal-for-testing";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { randomBytes } from "crypto";
import { bunEnv, bunExe, isLinux, tempDir, tls as tlsCert } from "harness";
import { once } from "node:events";
import http2 from "node:http2";
import net from "node:net";
import { join } from "node:path";
import tls from "node:tls";
import {
  F,
  Fixture,
  PREFACE,
  RawH2,
  SharedSession,
  T,
  baseHeaders,
  connectH2,
  decodeStatus,
  frame,
  hpackFields,
  hpackLiteral,
  request,
  sha256,
  startFixture,
} from "./serve-http2-helpers";

/** One HTTP/1.1 request on the fixture's port, written byte-exact (no
 * client-side URL normalization), so HTTP/1.1 can serve as the oracle for what
 * the handler must see over h2. Resolves once `content-length` bytes of body
 * have arrived; rejects with whatever was received if the server closes first
 * (a 400, or a response without content-length). */
async function h1Request(port: number, secure: boolean, raw: string): Promise<{ status: number; body: string }> {
  const socket: net.Socket = secure
    ? tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] })
    : net.connect({ port, host: "127.0.0.1" });
  const { promise, resolve, reject } = Promise.withResolvers<{ status: number; body: string }>();
  let text = "";
  socket.on("error", reject);
  socket.on("close", () =>
    reject(new Error("HTTP/1.1 oracle: connection closed before a complete response: " + JSON.stringify(text))),
  );
  socket.on("data", (chunk: Buffer) => {
    text += chunk.toString("latin1");
    const sep = text.indexOf("\r\n\r\n");
    if (sep === -1) return;
    const head = text.slice(0, sep);
    const body = text.slice(sep + 4);
    const length = Number(/\r\ncontent-length: (\d+)/i.exec(head)?.[1] ?? NaN);
    if (body.length >= length) {
      socket.destroy();
      resolve({ status: Number(head.split(" ")[1]), body: body.slice(0, length) });
    }
  });
  socket.on(secure ? "secureConnect" : "connect", () => socket.write(raw, "latin1"));
  return promise;
}

for (const secure of [true, false]) {
  describe(`Bun.serve http2 (${secure ? "TLS + ALPN" : "cleartext prior-knowledge"})`, () => {
    let fx: Fixture;
    let shared: SharedSession;
    let session: http2.ClientHttp2Session;

    beforeAll(async () => {
      fx = await startFixture({ tls: secure });
      shared = new SharedSession(fx.port, secure);
    });
    beforeEach(async () => {
      session = await shared.get();
    });
    afterAll(async () => {
      shared.close();
      await fx[Symbol.asyncDispose]();
      if (fx.proc.exitCode !== 0) console.error(fx.stderr());
      expect(fx.proc.signalCode).toBeNull();
      expect(fx.proc.exitCode).toBe(0);
    });

    if (secure) {
      test("ALPN negotiated h2", () => {
        expect((session.socket as tls.TLSSocket).alpnProtocol).toBe("h2");
      });
    }

    test("GET through fetch handler", async () => {
      const res = await request(session, { ":path": "/hello" });
      expect(res.status).toBe(200);
      expect(res.headers["x-proto"]).toBe("h2");
      expect(res.headers["content-type"]).toBe("text/plain");
      expect(res.headers["content-length"]).toBe("5");
      expect(res.headers["date"]).toBeString();
      expect(res.body.toString()).toBe("hello");
    });

    test("POST body is echoed with status and request headers", async () => {
      const res = await request(session, { ":path": "/echo", ":method": "POST", "x-echo": "abc" }, "payload-123");
      expect(res.status).toBe(201);
      expect(res.headers["x-method"]).toBe("POST");
      expect(res.headers["x-echo"]).toBe("abc");
      expect(res.headers["x-len"]).toBe("11");
      expect(res.body.toString()).toBe("payload-123");
    });

    test("POST with END_STREAM on HEADERS (no body) resolves req.text()", async () => {
      const res = await request(session, { ":path": "/echo", ":method": "POST" }, null, { endStream: true });
      expect(res.status).toBe(201);
      expect(res.headers["x-len"]).toBe("0");
    });

    test("204 has no body", async () => {
      const res = await request(session, { ":path": "/status/204" });
      expect(res.status).toBe(204);
      expect(res.headers["x-empty"]).toBe("1");
      expect(res.body.length).toBe(0);
    });

    test("HEAD returns content-length and no body", async () => {
      const res = await request(session, { ":path": "/big", ":method": "HEAD" });
      expect(res.status).toBe(200);
      expect(res.headers["content-length"]).toBe(String(5 * 1024 * 1024));
      expect(res.body.length).toBe(0);
    });

    // RFC 9110 8.6: a null body does not say what GET would send, so HEAD sends no content-length.
    test("HEAD of a null-body Response has no content-length", async () => {
      const res = await request(session, { ":path": "/null-body", ":method": "HEAD" });
      expect({
        status: res.status,
        marker: res.headers["x-null"],
        contentLength: res.headers["content-length"],
        body: res.body.length,
      }).toEqual({ status: 200, marker: "1", contentLength: undefined, body: 0 });
    });

    test("unknown route is 404 from fetch", async () => {
      const res = await request(session, { ":path": "/nope" });
      expect(res.status).toBe(404);
      expect(res.body.toString()).toBe("not found: /nope");
    });

    test("routes: params, per-method, static Response, file route", async () => {
      const api = await request(session, { ":path": "/api/42" });
      expect(api.status).toBe(200);
      expect(api.headers["x-route"]).toBe("api");
      expect(api.body.toString()).toBe("id=42");

      const wrongMethod = await request(session, { ":path": "/route-only" });
      expect(wrongMethod.status).toBe(404);
      const posted = await request(session, { ":path": "/route-only", ":method": "POST" }, "x");
      expect(posted.body.toString()).toBe("posted");

      const st = await request(session, { ":path": "/static" });
      expect(st.status).toBe(200);
      expect(st.headers["etag"]).toBe('"v1"');
      expect(st.body.toString()).toBe("from-static-route");

      const notModified = await request(session, { ":path": "/static", "if-none-match": '"v1"' });
      expect(notModified.status).toBe(304);
      expect(notModified.body.length).toBe(0);

      const file = await request(session, { ":path": "/file-route" });
      expect(file.status).toBe(200);
      expect(file.headers["content-length"]).toBe(String(3 * 1024 * 1024 + 17));
      expect(file.body.length).toBe(3 * 1024 * 1024 + 17);
      expect(sha256(file.body)).toBe(sha256(Buffer.alloc(3 * 1024 * 1024 + 17, "0123456789")));

      const ranged = await request(session, { ":path": "/file-route", range: "bytes=10-19" });
      expect(ranged.status).toBe(206);
      expect(ranged.body.toString()).toBe("0123456789");
    });

    test("request url and headers reach the handler; :authority becomes host", async () => {
      const res = await request(session, {
        ":path": "/headers?x=1",
        ":authority": "example.test:9",
        "x-a": "1",
        "x-long": Buffer.alloc(6000, "L").toString(),
        cookie: "k=v",
      });
      const json = JSON.parse(res.body.toString());
      expect(json.url).toBe(`${secure ? "https" : "http"}://example.test:9/headers?x=1`);
      expect(json.method).toBe("GET");
      expect(json.headers["x-a"]).toBe("1");
      expect(json.headers["x-long"]).toHaveLength(6000);
      expect(json.headers["host"]).toBe("example.test:9");
      expect(json.headers["cookie"]).toBe("k=v");
    });

    // The HTTP/1 path builds req.url through the WHATWG parser (dot segments
    // collapse, the path and query are percent-encoded). The h2 path used to
    // paste :path in verbatim, so a guard or cache keyed on req.url saw a
    // different string per transport for the same resource.
    test("req.url is normalized the same way HTTP/1.1 normalizes it on the same port", async () => {
      const scheme = secure ? "https" : "http";
      const raw = await RawH2.connect(fx.port, secure);
      let streamId = 1;
      for (const [path, expected] of [
        ["/a/../headers", "/headers"],
        ["/./headers", "/headers"],
        ["/%2e/headers", "/headers"],
        ['/headers?q=a"b<c>', "/headers?q=a%22b%3Cc%3E"],
      ]) {
        raw.headers(streamId, baseHeaders(path));
        const h2 = JSON.parse((await raw.body(streamId)).toString());
        expect([path, h2.url]).toEqual([path, `${scheme}://localhost${expected}`]);
        streamId += 2;
        const h1 = await h1Request(fx.port, secure, `GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
        expect([path, JSON.parse(h1.body).url]).toEqual([path, h2.url]);
      }
      raw.close();
    });

    // HTTP/1 gives req.body === null for a request that promises no body (no
    // Content-Length, no Transfer-Encoding, or content-length: 0). The h2
    // path used to hand every non-GET/HEAD request an empty stream instead, so
    // `if (req.body)` and `fetch(upstream, { body: req.body })` diverged.
    test.each(["GET", "POST", "DELETE", "OPTIONS", "PURGE"])(
      "req.body is null for a %s whose HEADERS frame carries END_STREAM",
      async method => {
        const res = await request(session, { ":path": "/body-null", ":method": method }, null, { endStream: true });
        expect([res.headers["x-method"], res.body.toString()]).toEqual([method, "true"]);
      },
    );

    test("req.body is null for content-length: 0 and a stream otherwise, as over HTTP/1.1", async () => {
      const withBody = await request(session, { ":path": "/body-null", ":method": "POST" }, "x");
      expect(withBody.body.toString()).toBe("false");

      const raw = await RawH2.connect(fx.port, secure);
      // content-length: 0 without END_STREAM: no byte can follow, the empty
      // DATA frame only completes the stream.
      raw.headers(1, [...baseHeaders("/body-null", "POST"), ["content-length", "0"]], F.END_HEADERS);
      raw.write(frame(T.DATA, F.END_STREAM, 1, Buffer.alloc(0)));
      expect((await raw.body(1)).toString()).toBe("true");
      // No content-length and no END_STREAM: bytes may still follow, so the
      // body is a stream (an empty one here).
      raw.headers(3, baseHeaders("/body-null", "POST"), F.END_HEADERS);
      raw.write(frame(T.DATA, F.END_STREAM, 3, Buffer.alloc(0)));
      expect((await raw.body(3)).toString()).toBe("false");
      raw.close();

      // The HTTP/1.1 oracle on the same port.
      const h1 = (headers: string, body = "") =>
        h1Request(fx.port, secure, `POST /body-null HTTP/1.1\r\nHost: localhost\r\n${headers}\r\n${body}`);
      expect((await h1("")).body).toBe("true");
      expect((await h1("Content-Length: 0\r\n")).body).toBe("true");
      expect((await h1("Content-Length: 1\r\n", "x")).body).toBe("false");
    });

    test("split cookie fields are joined with '; '", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      raw.headers(1, [...baseHeaders("/headers"), ["cookie", "a=1"], ["cookie", "b=2"]]);
      const data = await raw.waitFor(f => f.type === T.DATA && f.streamId === 1);
      expect(JSON.parse(data.payload.toString()).headers.cookie).toBe("a=1; b=2");
      raw.close();
    });

    test("multi-value response headers and set-cookie", async () => {
      const res = await request(session, { ":path": "/set-cookies" });
      expect(res.headers["set-cookie"]).toEqual(["a=1", "b=2"]);
      expect(res.headers["x-multi"]).toBe("1, 2");
      const viaCookieMap = await request(session, { ":path": "/cookies", cookie: "seen=xx" });
      expect(viaCookieMap.headers["set-cookie"]).toEqual(["seen=xxx; Path=/; SameSite=Lax"]);
    });

    test("latin-1 header values are one byte per code unit for 8-bit and 16-bit strings", async () => {
      // https://fetch.spec.whatwg.org/#concept-header-value
      // U+00E9 is the single byte 0xE9 on the wire, not UTF-8 0xC3 0xA9, whether JSC
      // stores the string as 8-bit or 16-bit. Both names are in the HPACK static table
      // (content-disposition = 25, set-cookie = 55), so the fields arrive as literals
      // with an indexed name. A fresh connection per request keeps the dynamic table
      // out of the picture.
      const expected = "63 61 66 e9 2d 80 ff";
      const hex = (b: Buffer) => [...b].map(c => c.toString(16).padStart(2, "0")).join(" ");
      for (const bits of ["8", "16"]) {
        const raw = await RawH2.connect(fx.port, secure);
        try {
          await raw.waitFor(f => f.type === T.SETTINGS);
          raw.headers(1, baseHeaders(`/latin1-headers?bits=${bits}`));
          const headers = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
          const fields = hpackFields(headers.payload);
          const literal = (index: number) => {
            const field = fields.find(f => f.index === index && f.value);
            if (!field?.value) throw new Error(`no literal for static name ${index} in ${JSON.stringify(fields)}`);
            // These bytes cost more Huffman-coded than raw, so the encoder sends them as is.
            expect(field.value.huffman).toBe(false);
            return hex(field.value.bytes);
          };
          expect({ bits, "content-disposition": literal(25), "set-cookie": literal(55) }).toEqual({
            bits,
            "content-disposition": expected,
            "set-cookie": "61 3d " + expected,
          });
        } finally {
          raw.close();
        }
      }
    });

    test("5 MB response body (flow control + socket backpressure)", async () => {
      const res = await request(session, { ":path": "/big" });
      expect(res.status).toBe(200);
      expect(res.body.length).toBe(5 * 1024 * 1024);
      expect(res.body.subarray(0, 16).toString()).toBe("abcdefghijklmnop");
      expect(sha256(res.body)).toBe(sha256(Buffer.alloc(5 * 1024 * 1024, "abcdefghijklmnop")));
    });

    test("2 MB request body streamed to the handler (WINDOW_UPDATE path)", async () => {
      const body = randomBytes(2 * 1024 * 1024);
      const res = await request(session, { ":path": "/digest", ":method": "POST" }, body);
      expect(res.status).toBe(200);
      expect(res.headers["x-len"]).toBe(String(body.length));
      expect(res.body.toString()).toBe(sha256(body));
    });

    test("request body without content-length", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      raw.headers(1, baseHeaders("/echo", "POST"), F.END_HEADERS);
      raw.write(frame(T.DATA, 0, 1, Buffer.from("part1-")));
      raw.write(frame(T.DATA, F.END_STREAM, 1, Buffer.from("part2")));
      const h = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
      expect(decodeStatus(h.payload)).toBe(201);
      const d = await raw.waitFor(f => f.type === T.DATA && f.streamId === 1 && f.payload.length > 0);
      expect(d.payload.toString()).toBe("part1-part2");
      raw.close();
    });

    test("pseudo-header in request trailers → RST_STREAM PROTOCOL_ERROR", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      raw.headers(1, baseHeaders("/echo", "POST"), F.END_HEADERS);
      raw.write(frame(T.DATA, 0, 1, Buffer.from("body")));
      raw.headers(1, [[":path", "/x"]], F.END_HEADERS | F.END_STREAM);
      expect(await raw.rst(1)).toBe(1);
      raw.close();
    });

    test("request trailers end the body", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      raw.headers(1, baseHeaders("/echo", "POST"), F.END_HEADERS);
      raw.write(frame(T.DATA, 0, 1, Buffer.from("body")));
      raw.headers(1, [["x-trailer", "t"]], F.END_HEADERS | F.END_STREAM);
      const d = await raw.waitFor(f => f.type === T.DATA && f.streamId === 1 && f.payload.length > 0);
      expect(d.payload.toString()).toBe("body");
      raw.close();
    });

    test("padded HEADERS and DATA, PRIORITY flag", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      const block = hpackLiteral(baseHeaders("/echo", "POST"));
      // PADDED + PRIORITY: [padLen][streamDep(4)][weight][block][padding]
      const hp = Buffer.concat([Buffer.from([3]), Buffer.from([0, 0, 0, 0, 15]), block, Buffer.alloc(3)]);
      raw.write(frame(T.HEADERS, F.END_HEADERS | F.PADDED | F.PRIORITY, 1, hp));
      const dp = Buffer.concat([Buffer.from([5]), Buffer.from("padded-body"), Buffer.alloc(5)]);
      raw.write(frame(T.DATA, F.END_STREAM | F.PADDED, 1, dp));
      const d = await raw.waitFor(f => f.type === T.DATA && f.streamId === 1 && f.payload.length > 0);
      expect(d.payload.toString()).toBe("padded-body");
      raw.close();
    });

    test("CONTINUATION frames are reassembled", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      // 12 KB header (under the 16 KB default list limit) split 4K/4K/rest.
      const block = hpackLiteral([...baseHeaders("/headers"), ["x-big", Buffer.alloc(12000, "B").toString()]]);
      raw.write(frame(T.HEADERS, 0, 1, block.subarray(0, 4000)));
      raw.write(frame(T.CONTINUATION, 0, 1, block.subarray(4000, 8000)));
      raw.write(frame(T.CONTINUATION, F.END_HEADERS, 1, block.subarray(8000)));
      // No END_STREAM on HEADERS; finish the (empty) body.
      raw.write(frame(T.DATA, F.END_STREAM, 1));
      expect(JSON.parse((await raw.body(1)).toString()).headers["x-big"]).toHaveLength(12000);
      raw.close();
    });

    test("ReadableStream response", async () => {
      const res = await request(session, { ":path": "/stream" });
      expect(res.status).toBe(200);
      // 64 chunks of "chunk" + i + 1019×";"
      expect(res.body.length).toBe(64 * 1024 + 9 * 1 + 55 * 2);
      expect(res.body.subarray(0, 7).toString()).toBe("chunk1;");
    });

    test("Bun.file response via fetch handler, and via .stream()", async () => {
      const expected = sha256(Buffer.alloc(3 * 1024 * 1024 + 17, "0123456789"));
      const a = await request(session, { ":path": "/file" });
      expect(a.headers["content-length"]).toBe(String(3 * 1024 * 1024 + 17));
      expect(sha256(a.body)).toBe(expected);
      const b = await request(session, { ":path": "/file-stream" });
      expect(sha256(b.body)).toBe(expected);
    });

    test("Response(req.body) passthrough", async () => {
      const body = randomBytes(300 * 1024);
      const res = await request(session, { ":path": "/passthrough", ":method": "POST" }, body);
      expect(res.headers["x-passthrough"]).toBe("1");
      expect(sha256(res.body)).toBe(sha256(body));
    });

    test("100 concurrent streams on one connection", async () => {
      const results = await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          request(session, { ":path": "/echo", ":method": "POST", "x-echo": String(i) }, "body-" + i),
        ),
      );
      for (let i = 0; i < 100; i++) {
        expect(results[i].headers["x-echo"]).toBe(String(i));
        expect(results[i].body.toString()).toBe("body-" + i);
      }
    });

    test("8 concurrent large downloads on one connection are byte-exact", async () => {
      const results = await Promise.all(Array.from({ length: 8 }, () => request(session, { ":path": "/big" })));
      const expected = sha256(Buffer.alloc(5 * 1024 * 1024, "abcdefghijklmnop"));
      for (const r of results) expect(sha256(r.body)).toBe(expected);
    }, 30000); // 40 MB through 64 KB client windows; slow on debug/ASAN

    test.each(["100-continue", "100-Continue"])("expect: %s gets an interim response", async expectation => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      raw.headers(1, [...baseHeaders("/echo", "POST"), ["expect", expectation]], F.END_HEADERS);
      const interim = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
      expect(decodeStatus(interim.payload)).toBe(100);
      expect(interim.flags & F.END_STREAM).toBe(0);
      raw.write(frame(T.DATA, F.END_STREAM, 1, Buffer.from("after-continue")));
      const d = await raw.waitFor(f => f.type === T.DATA && f.streamId === 1 && f.payload.length > 0);
      expect(d.payload.toString()).toBe("after-continue");
      raw.close();
    });

    // A 100 Continue would start an upload that the 413 behind it refuses. HTTP/1.1 and HTTP/3 do the same.
    test("answers 413 without an interim response when content-length exceeds maxRequestBodySize", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS);
      // The default limit is 128 MiB.
      const headers = [...baseHeaders("/echo", "POST"), ["expect", "100-continue"], ["content-length", "200000000"]];
      raw.headers(1, headers as [string, string][], F.END_HEADERS);
      const first = await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
      expect(decodeStatus(first.payload)).toBe(413);
      raw.close();
    });

    test("server.requestIP works", async () => {
      const res = await request(session, { ":path": "/ip" });
      const ip = JSON.parse(res.body.toString());
      expect(["127.0.0.1", "::ffff:127.0.0.1", "::1"]).toContain(ip.address);
      expect(ip.port).toBeGreaterThan(0);
    });

    test("server.upgrade() returns false", async () => {
      const res = await request(session, {
        ":path": "/upgrade",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
      });
      expect(res.status).toBe(200);
      expect(res.body.toString()).toBe("false");
    });

    test("client RST_STREAM fires req.signal and leaves the connection usable", async () => {
      const before = (fx.stderr().match(/ABORTED/g) ?? []).length;
      const req = session.request({ ":path": "/abort" });
      req.on("error", () => {});
      // A round trip on the same connection: HEADERS for /abort has reached the server.
      await request(session, { ":path": "/hello" });
      req.close(http2.constants.NGHTTP2_CANCEL);
      while ((fx.stderr().match(/ABORTED/g) ?? []).length === before) {
        await request(session, { ":path": "/hello" });
      }
      const ok = await request(session, { ":path": "/hello" });
      expect(ok.body.toString()).toBe("hello");
    });

    test("PING is answered", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      raw.write(frame(T.PING, 0, 0, Buffer.from("pingpong")));
      const pong = await raw.waitFor(f => f.type === T.PING && (f.flags & F.ACK) !== 0);
      expect(pong.payload.toString()).toBe("pingpong");
      raw.close();
    });

    test("server SETTINGS and SETTINGS ACK", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      const settings = await raw.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) === 0);
      const map = new Map<number, number>();
      for (let i = 0; i + 6 <= settings.payload.length; i += 6) {
        map.set(settings.payload.readUInt16BE(i), settings.payload.readUInt32BE(i + 2));
      }
      expect(map.get(3)).toBeGreaterThanOrEqual(100); // MAX_CONCURRENT_STREAMS
      expect(map.get(4)).toBeGreaterThanOrEqual(65535); // INITIAL_WINDOW_SIZE
      expect(map.get(5)).toBeGreaterThanOrEqual(16384); // MAX_FRAME_SIZE
      expect(map.get(6)).toBeGreaterThan(0); // MAX_HEADER_LIST_SIZE advertised
      expect(map.get(8) ?? 0).toBe(0); // no extended CONNECT
      await raw.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) !== 0);
      // The connection window is widened right after SETTINGS; a 1 MiB upload
      // in 16 KB frames needs no further connection-level credit.
      const wu = await raw.waitFor(f => f.type === T.WINDOW_UPDATE && f.streamId === 0);
      expect(65535 + wu.payload.readUInt32BE(0)).toBeGreaterThanOrEqual(1 << 20);
      raw.headers(1, baseHeaders("/digest", "POST"), F.END_HEADERS);
      const chunk = Buffer.alloc(16384, 7);
      for (let i = 0; i < 63; i++) raw.write(frame(T.DATA, 0, 1, chunk));
      raw.write(frame(T.DATA, F.END_STREAM, 1, chunk));
      expect((await raw.body(1)).toString()).toBe(
        new Bun.CryptoHasher("sha256").update(Buffer.alloc(1 << 20, 7)).digest("hex"),
      );
      raw.close();
    });

    test("request body: stream window stays at the initial 64 KB until the handler reads, then opens", async () => {
      const raw = await RawH2.connect(fx.port, secure);
      await raw.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) !== 0);
      raw.headers(1, [...baseHeaders("/late-read", "POST"), ["content-length", String(1 << 20)]], F.END_HEADERS);
      // Fill exactly the advertised 64 KB stream window.
      for (let i = 0; i < 4; i++) raw.write(frame(T.DATA, 0, 1, Buffer.alloc(16384, 1)));
      raw.write(frame(T.PING, 0, 0, Buffer.from("windowed")));
      await raw.waitFor(f => f.type === T.PING && f.payload.toString() === "windowed");
      // Handler hasn't touched req.body yet: no stream-level WINDOW_UPDATE.
      expect(raw.frames.some(f => f.type === T.WINDOW_UPDATE && f.streamId === 1)).toBe(false);
      // Let the handler start reading; the window opens and the rest of the body is accepted.
      raw.headers(3, baseHeaders("/release-late-read"));
      expect((await raw.body(3)).toString()).toBe("released");
      const wu = await raw.waitFor(f => f.type === T.WINDOW_UPDATE && f.streamId === 1);
      expect(wu.payload.readUInt32BE(0)).toBeGreaterThanOrEqual((1 << 20) - 65536);
      for (let sent = 65536; sent < 1 << 20; sent += 16384) {
        raw.write(frame(T.DATA, sent + 16384 >= 1 << 20 ? F.END_STREAM : 0, 1, Buffer.alloc(16384, 1)));
      }
      expect((await raw.body(1)).toString()).toBe(String(1 << 20));
      raw.close();
    });

    test("response respects a small peer INITIAL_WINDOW_SIZE", async () => {
      const settings = Buffer.alloc(6);
      settings.writeUInt16BE(4, 0);
      settings.writeUInt32BE(1024, 2);
      const raw = await RawH2.connect(fx.port, secure, { settings });
      await raw.waitFor(f => f.type === T.SETTINGS && (f.flags & F.ACK) !== 0);
      raw.headers(1, baseHeaders("/big"));
      await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
      // Give the server a chance to (wrongly) overrun the window.
      await raw.waitFor(f => f.type === T.DATA && f.streamId === 1);
      raw.write(frame(T.PING, 0, 0, Buffer.from("12345678")));
      await raw.waitFor(f => f.type === T.PING);
      const received = () =>
        raw.frames.filter(f => f.type === T.DATA && f.streamId === 1).reduce((a, f) => a + f.payload.length, 0);
      expect(received()).toBe(1024);
      // Open the stream window; the connection window (65535) becomes the limit.
      const inc = Buffer.alloc(4);
      inc.writeUInt32BE(10 * 1024 * 1024, 0);
      raw.write(frame(T.WINDOW_UPDATE, 0, 1, inc));
      raw.write(frame(T.PING, 0, 0, Buffer.from("abcdefgh")));
      await raw.waitFor(f => f.type === T.PING && f.payload.toString() === "abcdefgh");
      while (received() < 65535) await raw.waitFor(f => f.type === T.DATA && received() >= 65535);
      expect(received()).toBe(65535);
      // Now open the connection window and drain the rest.
      raw.write(frame(T.WINDOW_UPDATE, 0, 0, inc));
      await raw.waitFor(f => f.type === T.DATA && f.streamId === 1 && (f.flags & F.END_STREAM) !== 0);
      expect(received()).toBe(5 * 1024 * 1024);
      for (const f of raw.frames) if (f.type === T.DATA) expect(f.payload.length).toBeLessThanOrEqual(16384);
      raw.close();
    });
    if (secure) {
      test("fetch(protocol: 'http2') talks h2 to Bun.serve", async () => {
        const res = await fetch(`https://127.0.0.1:${fx.port}/echo`, {
          method: "POST",
          body: "via-fetch",
          protocol: "http2",
          tls: { rejectUnauthorized: false },
        } as RequestInit);
        expect(res.status).toBe(201);
        expect(await res.text()).toBe("via-fetch");
      });

      test("ALPN http/1.1-only client is served HTTP/1.1", async () => {
        const body = await new Promise<string>((resolve, reject) => {
          const s = tls.connect(
            { port: fx.port, host: "127.0.0.1", ALPNProtocols: ["http/1.1"], rejectUnauthorized: false },
            () => {
              expect(s.alpnProtocol).toBe("http/1.1");
              s.write("GET /hello HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
            },
          );
          let out = "";
          s.on("data", d => (out += d));
          s.on("end", () => resolve(out));
          s.on("error", reject);
        });
        expect(body).toStartWith("HTTP/1.1 200 OK\r\n");
        expect(body).toEndWith("hello");
      });
    }
  });
}

describe("Bun.serve http2 with SNI (serverName + tls[])", () => {
  // A named handshake goes through the per-name SSL_CTX that addServerName()
  // built, so ALPN has to be enabled on that context too.
  const sniFixture = (http1: boolean) => `
    const tls = ${JSON.stringify(tlsCert)};
    const server = Bun.serve({
      port: 0,
      http2: true,
      http1: ${http1},
      tls: [{ ...tls, serverName: "default.test" }, { ...tls, serverName: "named.test" }],
      fetch: () => new Response("sni"),
    });
    console.log(JSON.stringify({ port: server.port }));
    setInterval(() => {}, 1 << 30);
  `;
  async function start(http1: boolean) {
    const proc = Bun.spawn({
      cmd: [bunExe(), "-e", sniFixture(http1)],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const reader = proc.stdout.getReader();
    let line = "";
    while (!line.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("fixture exited");
      line += Buffer.from(value).toString();
    }
    reader.releaseLock();
    return { proc, port: JSON.parse(line).port as number };
  }
  // Resolves the negotiated ALPN protocol, or "refused" if the server aborts
  // the handshake (no_application_protocol). Never destroys from inside the
  // handshake callback.
  const alpnFor = (port: number, servername: string | undefined, protos: string[]) =>
    new Promise<string | false | null>(resolve => {
      let settled = false;
      const done = (v: string | false | null) => {
        if (settled) return;
        settled = true;
        resolve(v);
        setImmediate(() => s.destroy());
      };
      const s = tls.connect({ port, host: "127.0.0.1", servername, ALPNProtocols: protos, rejectUnauthorized: false });
      s.once("secureConnect", () => done(s.alpnProtocol));
      s.once("error", () => done("refused"));
      s.once("close", () => done("refused"));
    });

  test("h2 is negotiated for the default name, a matched serverName, and an unmatched one", async () => {
    const { proc, port } = await start(true);
    try {
      expect(await alpnFor(port, undefined, ["h2", "http/1.1"])).toBe("h2");
      expect(await alpnFor(port, "named.test", ["h2", "http/1.1"])).toBe("h2");
      expect(await alpnFor(port, "default.test", ["h2", "http/1.1"])).toBe("h2");
      expect(await alpnFor(port, "unknown.test", ["h2", "http/1.1"])).toBe("h2");
      expect(await alpnFor(port, "named.test", ["http/1.1"])).toBe("http/1.1");
    } finally {
      proc.kill();
      await proc.exited;
    }
  });

  test("http1: false refuses an http/1.1-only client through a named context too", async () => {
    const { proc, port } = await start(false);
    try {
      expect(await alpnFor(port, "named.test", ["h2"])).toBe("h2");
      expect(await alpnFor(port, "named.test", ["http/1.1"])).toBe("refused");
    } finally {
      proc.kill();
      await proc.exited;
    }
  });
});

describe("Bun.serve http2 with http1: false", () => {
  test("TLS: h2 works, http/1.1-only ALPN is refused, no-ALPN client gets 505", async () => {
    await using fx = await startFixture({ tls: true, http1: false });
    const session = await connectH2(fx.port, true);
    expect((await request(session, { ":path": "/hello" })).body.toString()).toBe("hello");
    session.close();

    const alpnError = await new Promise<Error | string>(resolve => {
      const s = tls.connect(
        { port: fx.port, host: "127.0.0.1", ALPNProtocols: ["http/1.1"], rejectUnauthorized: false },
        () => resolve("connected:" + s.alpnProtocol),
      );
      s.on("error", e => resolve(e));
    });
    expect(alpnError).toBeInstanceOf(Error);

    const noAlpn = await new Promise<string>((resolve, reject) => {
      const s = tls.connect({ port: fx.port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
        s.write("GET /hello HTTP/1.1\r\nHost: x\r\n\r\n");
      });
      let out = "";
      s.on("data", d => (out += d));
      s.on("close", () => resolve(out));
      s.on("error", reject);
    });
    expect(noAlpn).toStartWith("HTTP/1.1 505 ");
  });

  test("cleartext: preface trickled in 1-3 byte reads is still HTTP/2; a short HTTP/1 first read is replayed", async () => {
    await using fx = await startFixture({ tls: false });
    // h2: "PR", "I", " * H", rest — the first two reads are too short to decide.
    const sock = net.connect(fx.port, "127.0.0.1");
    await new Promise<void>(r => sock.once("connect", () => r()));
    const writeAndFlush = (b: Buffer | string) =>
      new Promise<void>((res, rej) => sock.write(b, e => (e ? rej(e) : setTimeout(res, 20))));
    await writeAndFlush(PREFACE.subarray(0, 2));
    await writeAndFlush(PREFACE.subarray(2, 3));
    await writeAndFlush(PREFACE.subarray(3, 7));
    sock.write(Buffer.concat([PREFACE.subarray(7), frame(T.SETTINGS, 0, 0)]));
    sock.write(frame(T.HEADERS, F.END_HEADERS | F.END_STREAM, 1, hpackLiteral(baseHeaders("/hello"))));
    const got = await new Promise<string>(resolve => {
      let buf = Buffer.alloc(0);
      sock.on("data", d => {
        buf = Buffer.concat([buf, d as Buffer]);
        for (let off = 0; off + 9 <= buf.length;) {
          const len = buf.readUIntBE(off, 3);
          if (off + 9 + len > buf.length) break;
          if (buf[off + 3] === T.DATA && (buf.readUInt32BE(off + 5) & 0x7fffffff) === 1)
            return resolve(buf.subarray(off + 9, off + 9 + len).toString());
          off += 9 + len;
        }
      });
    });
    expect(got).toBe("hello");
    sock.destroy();

    // HTTP/1: "PR" alone matches the preface prefix and is held; the next read
    // decides against HTTP/2 and both pieces reach the HTTP/1 parser.
    const h1 = net.connect(fx.port, "127.0.0.1");
    await new Promise<void>(r => h1.once("connect", () => r()));
    await new Promise<void>((res, rej) => h1.write("PR", e => (e ? rej(e) : setTimeout(res, 20))));
    h1.write("OPFIND /hello HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    const response = await new Promise<string>(resolve => {
      let out = "";
      h1.on("data", d => (out += d));
      h1.on("close", () => resolve(out));
    });
    expect(response).toStartWith("HTTP/1.1 200 OK\r\n");
    expect(response).toEndWith("hello");
  });

  test("cleartext: prior-knowledge works, HTTP/1.1 gets 505", async () => {
    await using fx = await startFixture({ tls: false, http1: false });
    const session = await connectH2(fx.port, false);
    expect((await request(session, { ":path": "/hello" })).body.toString()).toBe("hello");
    session.close();
    const res = await fetch(`http://127.0.0.1:${fx.port}/hello`);
    expect(res.status).toBe(505);
  });

  test("development server with HTML imports: http2 is ignored, and http1: false is rejected", async () => {
    using dir = tempDir("serve-http2-dev", {
      "index.html": "<!doctype html><script src='./a.js'></script>",
      "a.js": "console.log(1)",
      "serve.ts": `
        import index from "./index.html";
        try {
          Bun.serve({ port: 0, http2: true, http1: process.argv[2] !== "no-h1", development: true, routes: { "/": index }, fetch: () => new Response("x") }).stop();
          console.log("ok");
        } catch (e) { console.log("threw: " + e.message); }
      `,
    });
    for (const [arg, expected] of [
      ["", "ok"],
      [
        "no-h1",
        "threw: http1: false with http2: true is not supported while the development server (HTML imports with HMR) is active",
      ],
    ]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "serve.ts", arg],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout.trim()).toBe(expected);
      if (arg === "") expect(stderr).toContain("http2: true is ignored");
    }
  });

  test("validation: http1: false alone throws", () => {
    expect(() => Bun.serve({ port: 0, http1: false, fetch: () => new Response("x") })).toThrow(
      "Cannot disable http1 without enabling http2 or http3",
    );
  });
});

describe("Bun.serve http2 over a unix socket", () => {
  test("prior-knowledge h2c", async () => {
    using dir = tempDir("serve-http2-unix", {});
    const sock = join(String(dir), "h2.sock");
    await using server = Bun.serve({
      unix: sock,
      http2: true as any,
      fetch: req => new Response("unix:" + new URL(req.url).pathname),
    });
    const session = http2.connect("http://localhost", {
      createConnection: () => net.connect(sock) as any,
    });
    await new Promise<void>((resolve, reject) => {
      session.once("connect", () => resolve());
      session.once("error", reject);
    });
    const res = await request(session, { ":path": "/u" });
    expect(res.body.toString()).toBe("unix:/u");
    await new Promise<void>(r => session.close(() => r()));
  });
});

describe("Bun.serve http2 in-process", () => {
  test("routes + fetch, reload, stop", async () => {
    await using server = Bun.serve({
      port: 0,
      http2: true,
      routes: { "/r": new Response("route-v1") },
      fetch: () => new Response("fetch-v1"),
    });
    const session = await connectH2(server.port!, false);
    expect((await request(session, { ":path": "/r" })).body.toString()).toBe("route-v1");
    expect((await request(session, { ":path": "/x" })).body.toString()).toBe("fetch-v1");
    server.reload({ routes: { "/r": new Response("route-v2") }, fetch: () => new Response("fetch-v2") });
    expect((await request(session, { ":path": "/r" })).body.toString()).toBe("route-v2");
    expect((await request(session, { ":path": "/x" })).body.toString()).toBe("fetch-v2");
    const closed = new Promise<void>(r => session.once("close", () => r()));
    await server.stop();
    // Graceful stop sent GOAWAY; the idle session is closed by the server.
    await closed;
  });

  test("a route for each method, until reload() drops them", async () => {
    const methods = ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD", "TRACE"];
    const from = (name: string) => () => new Response(null, { headers: { "x-from": name } });
    await using server = Bun.serve({
      port: 0,
      http2: true,
      routes: { "/m": Object.fromEntries(methods.map(method => [method, from(method)])) },
      fetch: from("fetch"),
    });
    const session = await connectH2(server.port!, false);
    const ask = () =>
      Promise.all(
        methods.map(async method => (await request(session, { ":method": method, ":path": "/m" })).headers["x-from"]),
      );
    expect(await ask()).toEqual(methods);
    server.reload({ routes: {}, fetch: from("fetch") });
    expect(await ask()).toEqual(methods.map(() => "fetch"));
    session.destroy();
  });

  test("a Date header of the application is the only one", async () => {
    const init = { headers: { "date": "Thu, 01 Jan 1970 00:00:00 GMT", "content-length": "1" } };
    await using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      http2: true,
      routes: { "/static": new Response("x", init), "/file": new Response(Bun.file(import.meta.path), init) },
      fetch: () => new Response("x", init),
    });
    for (const path of ["/static", "/file", "/fetch"]) {
      const raw = await RawH2.connect(server.port!, false);
      raw.headers(1, baseHeaders(path));
      const { payload } = await raw.waitFor(f => f.type === T.HEADERS);
      // 33 is `date` in the static table.
      expect([path, hpackFields(payload).filter(field => field.index === 33).length]).toEqual([path, 1]);
      raw.close();
    }
  });

  test.each([false, true])(
    "a body that the socket cannot take at once goes on without a frame (tls: %p)",
    async secure => {
      const body = randomBytes(16 * 1024 * 1024);
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        http2: true,
        tls: secure ? tlsCert : undefined,
        fetch: () => new Response(body),
      });
      const raw = await RawH2.connect(server.port!, secure, { settings: Buffer.from([0, 4, 0x40, 0, 0, 0]) });
      raw.write(frame(T.WINDOW_UPDATE, 0, 0, Buffer.from([0x40, 0, 0, 0])));
      raw.headers(1, baseHeaders("/"));
      expect(sha256(await raw.body(1))).toBe(sha256(body));
      raw.close();
    },
  );

  test("handler throwing produces 500 over h2", async () => {
    await using server = Bun.serve({
      port: 0,
      http2: true,
      development: false,
      fetch() {
        throw new Error("boom");
      },
      error() {
        return new Response("handled", { status: 555 });
      },
    });
    const session = await connectH2(server.port!, false);
    const res = await request(session, { ":path": "/" });
    expect(res.status).toBe(555);
    expect(res.body.toString()).toBe("handled");
    await new Promise<void>(r => session.close(() => r()));
  });

  test("async handler that responds after the client reset the stream", async () => {
    const { promise: gotRequest, resolve: markRequest } = Promise.withResolvers<void>();
    const { promise: release, resolve: doRelease } = Promise.withResolvers<void>();
    let aborted = 0;
    await using server = Bun.serve({
      port: 0,
      http2: true,
      async fetch(req) {
        req.signal.addEventListener("abort", () => aborted++);
        markRequest();
        await release;
        return new Response("late");
      },
    });
    const session = await connectH2(server.port!, false);
    const req = session.request({ ":path": "/" });
    req.on("error", () => {});
    await gotRequest;
    req.close(http2.constants.NGHTTP2_CANCEL);
    // Round-trip a PING so the RST_STREAM has been processed.
    while (aborted === 0) {
      await new Promise<void>((resolve, reject) => session.ping((err: any) => (err ? reject(err) : resolve())));
    }
    doRelease();
    // The late Response lands on a dead stream; the connection must survive it.
    await new Promise<void>((resolve, reject) => session.ping((err: any) => (err ? reject(err) : resolve())));
    expect(aborted).toBe(1);
    await new Promise<void>(r => session.close(() => r()));
  });

  // A 4-byte stream window stalls the body after its first bytes. One
  // WINDOW_UPDATE then lets the writable callback send the rest and end the
  // response, and the same socket event frees the finished stream, before the
  // promise reaction of the body stream can run: the free has to end the request.
  test("a streamed response body that ends from the writable callback ends its request", async () => {
    await using server = Bun.serve({
      port: 0,
      http2: true,
      fetch: () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              controller.enqueue(new TextEncoder().encode("streamed-past-the-window"));
              controller.close();
            },
          }),
        ),
    });

    const SETTINGS_INITIAL_WINDOW_SIZE = 0x4;
    const settings = Buffer.alloc(6);
    settings.writeUInt16BE(SETTINGS_INITIAL_WINDOW_SIZE, 0);
    settings.writeUInt32BE(4, 2);
    const raw = await RawH2.connect(server.port!, false, { settings });
    raw.headers(1, baseHeaders("/"));
    const first = await raw.waitFor(f => f.type === T.DATA && f.streamId === 1);
    const increment = Buffer.alloc(4);
    increment.writeUInt32BE(1024);
    raw.write(frame(T.WINDOW_UPDATE, 0, 1, increment));
    const body = await raw.body(1);

    expect({ first: first.payload.toString(), body: body.toString(), pending: server.pendingRequests }).toEqual({
      first: "stre",
      body: "streamed-past-the-window",
      pending: 0,
    });
    raw.close();
    // A request that never ends keeps a graceful stop pending.
    await server.stop();
  });

  // The request hears the controller close, so it does not wait for a pull()
  // that never settles (the HTTP/1.1 cases are in
  // serve-direct-readable-stream.test.ts). The end has to come from a later
  // microtask: an end inside the first pull() leaves the response already
  // finished when the stream is attached, which takes a different path.
  test("a direct stream whose pull() never settles after it ended the response", async () => {
    await using server = Bun.serve({
      port: 0,
      http2: true,
      fetch: () =>
        new Response(
          new ReadableStream({
            type: "direct",
            async pull(controller) {
              controller.write("streamed");
              await Promise.resolve();
              controller.end();
              await new Promise<never>(() => {});
            },
          }),
        ),
    });

    const session = await connectH2(server.port!, false);
    const bodies: string[] = [];
    for (let i = 0; i < 3; i++) bodies.push((await request(session, { ":path": "/" })).body.toString());

    expect({ bodies, pendingRequests: server.pendingRequests }).toEqual({
      bodies: ["streamed", "streamed", "streamed"],
      pendingRequests: 0,
    });
    await new Promise<void>(r => session.close(() => r()));
    await server.stop();
  });

  // stop(true) inside pull() closes the socket at once, so the stream teardown
  // reports while the response is still being attached. The request then ends
  // from inside that attach, and the sink it leaves behind is cleaned up by the
  // caller. A late write on the controller must still fail cleanly.
  test("stop(true) inside pull() after the response ended", async () => {
    let lateWriteFailed = false;
    await using server = Bun.serve({
      port: 0,
      http2: true,
      fetch: () =>
        new Response(
          new ReadableStream({
            type: "direct",
            async pull(controller) {
              controller.write("streamed");
              controller.end();
              server.stop(true);
              try {
                controller.write("late");
                await controller.flush();
              } catch {
                lateWriteFailed = true;
              }
            },
          }),
        ),
    });

    const session = await connectH2(server.port!, false);
    // The abrupt stop races the response, so the client may or may not see it.
    await request(session, { ":path": "/" }).catch(() => {});
    session.destroy();

    expect({ lateWriteFailed, pendingRequests: server.pendingRequests }).toEqual({
      lateWriteFailed: true,
      pendingRequests: 0,
    });
  });

  // allowHalfOpen keeps the client's side open after the server's close_notify, so the client never answers it.
  describe("a TLS client that never answers close_notify", () => {
    async function pendingRequest(idleTimeout: number) {
      const started = Promise.withResolvers<void>();
      const aborted = Promise.withResolvers<void>();
      const server = Bun.serve({
        port: 0,
        tls: tlsCert,
        http2: true,
        idleTimeout,
        fetch(req) {
          req.signal.addEventListener("abort", () => aborted.resolve());
          started.resolve();
          return new Promise<Response>(() => {});
        },
      });
      const raw = await RawH2.connect(server.port!, true);
      raw.socket.allowHalfOpen = true;
      raw.socket.once("close", () => started.reject(new Error("closed before the request reached the handler")));
      raw.headers(1, baseHeaders("/"));
      await started.promise;
      return { server, raw, aborted: aborted.promise };
    }

    test("stop(true) aborts the open stream and resolves", async () => {
      const { server, raw, aborted } = await pendingRequest(0);
      try {
        await Promise.all([server.stop(true), aborted]);
      } finally {
        raw.close();
      }
    });

    test("the idle timeout aborts the open stream", async () => {
      const { server, raw, aborted } = await pendingRequest(1);
      try {
        sweepSocketTimers(2);
        await aborted;
      } finally {
        raw.close();
        await server.stop(true);
      }
    });
  });

  // The deadline is 8 s away or more.
  describe.each([
    ["cleartext", false],
    ["TLS", true],
  ] as const)("an idle client that never ends its side (%s)", (_name, secure) => {
    test.each([
      ["before", (server: Bun.Server) => (server.closeIdleConnections(), server.stop())],
      ["after", (server: Bun.Server) => Promise.all([server.stop(), server.closeIdleConnections()])],
    ])("doesn't hold stop() with closeIdleConnections() %s it", async (_label, stop) => {
      using server = Bun.serve({
        port: 0,
        tls: secure ? tlsCert : undefined,
        http2: true,
        fetch: () => new Response(),
      });
      const raw = await RawH2.connect(server.port!, secure);
      try {
        raw.socket.allowHalfOpen = true;
        raw.headers(1, baseHeaders("/"));
        await raw.waitFor(f => f.type === T.HEADERS && f.streamId === 1);
        const startedAt = performance.now();
        await Promise.all([stop(server), raw.waitFor(f => f.type === T.GOAWAY)]);
        expect(performance.now() - startedAt).toBeLessThan(5_000);
      } finally {
        raw.close();
      }
    });
  });

  // Linux only: macOS sends to a reader that freed less than a segment of its window only at the next persist probe, seconds later.
  test.skipIf(!isLinux).each([
    ["cleartext", false],
    ["TLS", true],
  ] as const)("a slow reader stays connected until it stalls (%s)", async (_name, secure) => {
    const onAbort = mock();
    await using server = Bun.serve({
      port: 0,
      tls: secure ? tlsCert : undefined,
      http2: true,
      // Two sweeps, so each timeout comes a whole read after the timer was armed.
      idleTimeout: 1,
      fetch(req) {
        req.signal.addEventListener("abort", onAbort);
        return new Response(new Uint8Array(16 * 1024 * 1024));
      },
    });
    // Both flow-control windows are wide open, so only the socket holds the response back.
    const maxWindow = 0x7fffffff;
    const streamWindow = Buffer.alloc(6);
    streamWindow.writeUInt16BE(0x4 /* SETTINGS_INITIAL_WINDOW_SIZE */, 0);
    streamWindow.writeUInt32BE(maxWindow, 2);
    const connectionWindow = Buffer.alloc(4);
    connectionWindow.writeUInt32BE(maxWindow - 65535);
    const raw = await RawH2.connect(server.port!, secure, { settings: streamWindow });
    // A small receive buffer makes every read open the window. The reads stay too small for a writable event on the server.
    setSocketOptions(raw.socket, 2 /* SO_RCVBUF */, 128 * 1024);
    let received = 0;
    let wake = Promise.withResolvers<void>();
    raw.socket.on("close", () => wake.resolve());
    raw.socket.on("data", chunk => {
      received += chunk.length;
      wake.resolve();
    });
    try {
      raw.write(frame(T.WINDOW_UPDATE, 0, 0, connectionWindow));
      raw.headers(1, baseHeaders("/"));
      for (let i = 0; i < 8; i++) {
        const target = received + 256 * 1024;
        raw.socket.resume();
        while (received < target && !raw.closed) {
          wake = Promise.withResolvers<void>();
          await wake.promise;
        }
        raw.socket.pause();
        sweepSocketTimers(1);
      }
      expect(onAbort).not.toHaveBeenCalled();

      for (let i = 0; i < 8 && onAbort.mock.calls.length === 0; i++) sweepSocketTimers(1);
      expect(onAbort).toHaveBeenCalledTimes(1);
    } finally {
      raw.close();
    }
  });
});

test.concurrent.each([
  ["HTTP/2", "HTTP/1.1"],
  ["HTTP/1.1", "HTTP/2"],
])("development mode warns about the idle timeout once, whether %s or %s times out first", async (...order) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      import { sweepSocketTimers } from "bun:internal-for-testing";
      import http2 from "node:http2";
      import net from "node:net";
      let started = Promise.withResolvers();
      let aborted = Promise.withResolvers();
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        development: true,
        http2: true,
        fetch(req) {
          req.signal.addEventListener("abort", () => aborted.resolve());
          started.resolve();
          return new Promise(() => {});
        },
      });
      for (const protocol of ${JSON.stringify(order)}) {
        let client;
        if (protocol === "HTTP/2") {
          client = http2.connect("http://127.0.0.1:" + server.port);
          client.request({ ":path": "/" }).on("error", () => {}).end();
        } else {
          client = net.connect(server.port, "127.0.0.1");
          client.write("GET / HTTP/1.1\\r\\nHost: localhost\\r\\n\\r\\n");
        }
        client.on("error", () => {});
        await started.promise;
        // uWS arms the request's timer after the handler returns. The default 10 seconds are 4 sweeps.
        await new Promise(setImmediate);
        sweepSocketTimers(4);
        await aborted.promise;
        console.log(protocol, "timed out");
        client.destroy();
        started = Promise.withResolvers();
        aborted = Promise.withResolvers();
      }
      await server.stop(true);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("warn: Bun.serve() timed out a request after 10 seconds. Pass `idleTimeout` to configure.\n");
  expect(stdout).toBe(order.map(protocol => protocol + " timed out\n").join(""));
  expect(exitCode).toBe(0);
});

test.each([
  [false, "one read"],
  [false, "two reads"],
  [true, "one read"],
  [true, "two reads"],
])("frames that arrive while a handler runs the event loop wait their turn (tls: %p, %s)", async (secure, reads) => {
  const late = Buffer.alloc(16384, "b");
  let ranLoop = false;
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    http2: true,
    tls: secure ? tlsCert : undefined,
    async fetch(req) {
      if (req.method === "GET") return new Response("fence");
      client.write(Buffer.concat([frame(T.DATA, 0, 1, late), frame(T.DATA, F.END_STREAM, 1, late)]));
      let waited = false;
      runEventLoopUntil(fence().then(() => void (waited = true)));
      ranLoop = waited;
      return new Response(sha256(await req.bytes()));
    },
  });
  // The server polls its sockets.
  const fence = () => fetch(server.url, { tls: { rejectUnauthorized: false } }).then(res => res.text());
  const client = await RawH2.connect(server.port!, secure);
  try {
    await client.waitFor(f => f.type === T.SETTINGS && f.flags === F.ACK);
    let frames = Buffer.concat([
      frame(T.HEADERS, F.END_HEADERS, 1, hpackLiteral(baseHeaders("/", "POST"))),
      frame(T.DATA, 0, 1, Buffer.from("first")),
    ]);
    if (reads === "two reads") {
      client.write(frames.subarray(0, 5));
      frames = frames.subarray(5);
      await fence();
    }
    client.write(frames);
    const answer = await client.waitFor(
      f => f.type === T.GOAWAY || (f.streamId === 1 && f.type !== T.HEADERS && f.type !== T.WINDOW_UPDATE),
    );
    expect(answer.payload.toString()).toBe(sha256(Buffer.concat([Buffer.from("first"), late, late])));
    expect(ranLoop).toBe(true);
  } finally {
    client.socket.destroy();
  }
});

// The server is a process of its own with nothing else on its event loop: once the body has started,
// the process lives only while the loop has work. A body parks when the transport holds 256 KiB, and
// the deferred drain that flushes them resumes it. What the resumed script queues (the chunk of a
// pull(), the code after an awaited write(), the end of the response) has to run in that turn of the
// loop: nothing else wakes the loop for it, and nothing else keeps the process alive for it.
// Linux only: the loopback socket has to take each 256 KiB flush whole. A kernel that takes a part
// resumes the body from the socket's writable event, which these tests are not about.
describe.skipIf(!isLinux)("Bun.serve http2 with nothing else on the event loop", () => {
  const chunkSize = 64 * 1024;
  // SETTINGS_INITIAL_WINDOW_SIZE and the connection window at 2^31-1: the client never has to send a WINDOW_UPDATE for the body.
  const streamWindow = Buffer.from([0x00, 0x04, 0x7f, 0xff, 0xff, 0xff]);
  const connectionWindow = Buffer.alloc(4);
  connectionWindow.writeUInt32BE(0x7fffffff - 65535);

  async function connect(port: number, path: string) {
    const raw = await RawH2.connect(port, false, { settings: streamWindow });
    raw.write(frame(T.WINDOW_UPDATE, 0, 0, connectionWindow));
    raw.headers(1, baseHeaders(path));
    return raw;
  }

  /** The response on stream 1, as far as it came before the server closed the connection. */
  async function received(raw: RawH2, chunkTail = 0) {
    await raw.waitForClose();
    const data = raw.frames.filter(f => f.type === T.DATA && f.streamId === 1);
    const reset = raw.frames.find(f => f.type === T.RST_STREAM && f.streamId === 1);
    return {
      bytes: data.reduce((sum, f) => sum + f.payload.length, 0),
      endStream: data.some(f => (f.flags & F.END_STREAM) !== 0),
      reset: reset ? reset.payload.readUInt32BE(0) : null,
      // The body parked this often: each time, the transport cut the 16 KiB frame that crossed its mark in two.
      parks: data.filter(f => ![0, 16384, chunkTail].includes(f.payload.length)).length / 2,
    };
  }

  /** Starts the fixture, runs `client` against its port, and waits for the process to exit by itself. */
  async function serveOnce<T>(args: string[], client: (port: number) => Promise<T>) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "serve-http2-idle-loop-fixture.ts"), ...args],
      // bun test does not kill the child of a concurrent test that times out.
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let stdout = "";
    const readLine = async () => {
      while (!stdout.includes("\n")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("fixture exited early: " + stdout + (await proc.stderr.text()));
        stdout += decoder.decode(value, { stream: true });
      }
      const line = stdout.slice(0, stdout.indexOf("\n"));
      stdout = stdout.slice(line.length + 1);
      return JSON.parse(line);
    };
    const { port } = await readLine();
    const response = await client(port);
    const { pulls, order } = (await readLine()) as { pulls: number; order: string[] };
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    return { response, pulls, order, stderr, exitCode };
  }

  describe.concurrent.each([
    ["a byte stream", "bytes", 16, 16 * chunkSize, 0],
    // The 4th chunk fills the transport and closes the stream: the resume has only the end of the response to run.
    ["a stream that closes as the transport fills", "bytes", 4, 4 * chunkSize, 0],
    ["a default stream", "default", 16, 16 * chunkSize, 0],
    ["a direct stream that awaits each write()", "direct", 16, 16 * chunkSize, 0],
    // Each chunk has one <b>, and the rewriter gives it an attribute of 6 bytes.
    ["a stream that an HTMLRewriter transforms", "rewriter", 16, 16 * (chunkSize + 6), 6],
  ] as const)("%s", (_name, body, chunks, bytes, chunkTail) => {
    test("reaches the client whole", async () => {
      const result = await serveOnce(["--body", body, "--chunks", String(chunks)], async port =>
        received(await connect(port, "/"), chunkTail),
      );
      expect(result).toEqual({
        response: { bytes, endStream: true, reset: null, parks: chunks / 4 },
        pulls: chunks,
        order: [],
        stderr: "",
        exitCode: 0,
      });
    });
  });

  test.concurrent.each(["bytes", "default"])(
    "the ticks and microtasks of a pull() run before a timer that it arms (%s)",
    async body => {
      const { response, order, stderr, exitCode } = await serveOnce(
        ["--body", body, "--chunks", "16", "--probe"],
        async port => received(await connect(port, "/")),
      );
      // What ran between a pull() and the later of its tick and its microtask.
      const between = (n: number) =>
        order.slice(order.indexOf("pull" + n) + 1, Math.max(order.indexOf("tick" + n), order.indexOf("microtask" + n)));
      const timersFirst = Array.from({ length: 16 }, (_, i) => i + 1)
        .map(n => ({ pull: n, timers: between(n).filter(entry => entry.startsWith("timer")) }))
        .filter(({ timers }) => timers.length > 0);
      expect({ timersFirst, entries: order.length, parks: response.parks, stderr, exitCode }).toEqual({
        timersFirst: [],
        entries: 16 * 4,
        parks: 4,
        stderr: "",
        exitCode: 0,
      });
    },
  );

  // The 5th pull() is the first that the drain resumes. It returns a promise that is rejected already,
  // and the stream takes it one microtask later. That microtask has to run before the loop looks for
  // unhandled rejections: the failure belongs to the response, not to the process. After a task of
  // the thread pool, the loop looks for them in the same turn.
  test.concurrent.each([
    ["an immediate", "immediate"],
    ["a task of the thread pool", "task"],
  ])(
    "a pull() that the drain resumes and that fails resets its response (body started from %s)",
    async (_name, start) => {
      const { response, pulls, stderr, exitCode } = await serveOnce(
        ["--body", "rejects", "--reject-at", "5", "--start", start],
        async port => received(await connect(port, "/")),
      );
      // The server prints the error of a body that fails. After an uncaught error, the version of Bun follows it.
      const printed = { error: /^error: .*$/m.exec(stderr)?.[0], version: /^Bun v/m.test(stderr) };
      expect({ response, pulls, printed, exitCode }).toEqual({
        response: { bytes: 4 * chunkSize, endStream: false, reset: 2, parks: 1 },
        pulls: 5,
        printed: { error: "error: pull 5 failed", version: false },
        exitCode: 0,
      });
    },
  );

  // The drain keeps its place in the deferred queue for the other connection, and posts nothing new.
  test.concurrent("a pull() that the drain resumes can write to a response on another connection", async () => {
    const result = await serveOnce(["--body", "bytes", "--chunks", "16", "--cross"], async port => {
      const other = await connect(port, "/other");
      await other.waitFor(f => f.type === T.DATA && f.streamId === 1);
      const body = await received(await connect(port, "/"));
      const { bytes, endStream } = await received(other);
      return { body, other: { bytes, endStream } };
    });
    expect(result).toEqual({
      response: {
        body: { bytes: 16 * chunkSize, endStream: true, reset: null, parks: 4 },
        // "open", then 4 KiB from each pull().
        other: { bytes: 4 + 16 * 4096, endStream: false },
      },
      pulls: 16,
      order: [],
      stderr: "",
      exitCode: 0,
    });
  });

  // Each flush posts the drain. The pass ends before it, or runs it in place of a flush that was posted earlier.
  test.concurrent.each([1, 64])("one write to each open response reaches all of them (%d)", async streams => {
    const ids = Array.from({ length: streams }, (_, i) => 2 * i + 1);
    const { response, stderr, exitCode } = await serveOnce(["--body", "publish"], async port => {
      const events = await connect(port, "/events");
      for (const id of ids.slice(1)) events.headers(id, baseHeaders("/events"));
      await Promise.all(ids.map(id => events.waitFor(f => f.type === T.DATA && f.streamId === id)));
      await connect(port, "/");
      await events.waitForClose();
      const data = events.frames.filter(f => f.type === T.DATA);
      return ids.map(id => Buffer.concat(data.filter(f => f.streamId === id).map(f => f.payload)).toString());
    });
    expect({ response, stderr, exitCode }).toEqual({ response: ids.map(() => "openevent"), stderr: "", exitCode: 137 });
  });

  const text = (raw: RawH2) =>
    Buffer.concat(raw.frames.filter(f => f.type === T.DATA && f.streamId === 1).map(f => f.payload)).toString();

  // The queue holds the Redis client, a session and the flush. The removal of the first moves the last into its place.
  test.concurrent("a write leaves when script removes a deferred task that ran before it", async () => {
    const redis = net.createServer(socket => {
      socket.on("error", () => {});
      socket.once("data", () => socket.write("%1\r\n+proto\r\n:3\r\n"));
    });
    await once(redis.listen(0, "127.0.0.1"), "listening");
    try {
      const args = ["--body", "publish", "--redis", String((redis.address() as net.AddressInfo).port)];
      const { response, order, stderr, exitCode } = await serveOnce(args, async port => {
        const events = await connect(port, "/events");
        await events.waitFor(f => f.type === T.DATA);
        await connect(port, "/");
        await events.waitForClose();
        return text(events);
      });
      expect({ response, order, stderr, exitCode }).toEqual({
        response: "openevent",
        order: ["ping", "close"],
        stderr: "",
        exitCode: 137,
      });
    } finally {
      redis.close();
    }
  });

  // This loop blocks in its poll, so a write that a pass left is late and not lost: each round then waits for the timer.
  // Not concurrent: the client has to answer before that timer.
  test("a write does not wait for a timer when the server keeps the loop alive", async () => {
    const rounds = 16;
    const args = ["--body", "publish", "--rounds", String(rounds)];
    const { response, order, stderr, exitCode } = await serveOnce(args, async port => {
      const events = await connect(port, "/events");
      await events.waitFor(f => f.type === T.DATA);
      const publisher = await connect(port, "/");
      for (let round = 1; round <= rounds; round++) {
        await events.waitFor(() => text(events).length === "open".length + round * "event".length);
        publisher.headers(2 * round + 1, baseHeaders("/"));
      }
      return text(events);
    });
    expect({ response, stderr, exitCode }).toEqual({
      response: "open" + Buffer.alloc(rounds * "event".length, "event").toString(),
      stderr: "",
      exitCode: 0,
    });
    expect(order.length).toBeLessThan(rounds / 2);
  });
});
