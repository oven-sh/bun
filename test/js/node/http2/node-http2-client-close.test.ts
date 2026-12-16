/**
 * Http2Stream.close(code) event contract, client and server, while the peer's half is still open:
 *   NO_ERROR / CANCEL  -> 'end', 'close'             (documented 'error' exemption)
 *   any other code     -> 'error', 'close'           (no 'end': the body was killed by RST_STREAM)
 * Once the peer's half has ended (END_STREAM on a HEADERS frame, or a server push, which has no
 * inbound half) the readable already has its EOF, so 'end' comes first for every code.
 * After close() or destroy(), a client stream ignores header blocks from the same socket read.
 *
 * When the readable side ends on a stream that stays open:
 *   END_STREAM on a HEADERS frame -> the readable gets its EOF, and 'end' waits for a consumer. On Bun an
 *                                    'end' listener that's already attached counts as one.
 *   END_STREAM on a DATA frame    -> the same, and an empty readable emits 'end' at once
 *   both halves closed            -> a server stream nobody read is dumped, any other stream is read
 *
 * A request made in the tick of connect(), on a transport that createConnection() returns connected, counts as
 * sent: close() waits for it. close() only rejects a request that waits for the socket to connect.
 *
 * Works with both:
 *   bun bd test test/js/node/http2/node-http2-client-close.test.ts
 *   node --test test/js/node/http2/node-http2-client-close.test.ts
 */
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import EventEmitter, { once } from "node:events";
import fs from "node:fs";
import http2 from "node:http2";
import net from "node:net";
import { Duplex, duplexPair, finished, pipeline, Readable, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { after, before, describe, test } from "node:test";
import tls from "node:tls";
import { promisify } from "node:util";

const { NGHTTP2_NO_ERROR, NGHTTP2_CANCEL, NGHTTP2_INTERNAL_ERROR, NGHTTP2_ENHANCE_YOUR_CALM } = http2.constants;

const F = { DATA: 0, HEADERS: 1, RST_STREAM: 3, SETTINGS: 4, PUSH_PROMISE: 5, PING: 6, GOAWAY: 7, CONTINUATION: 9 };
const END_STREAM = 0x1;
const ACK = 0x1;
const END_HEADERS = 0x4;
const PREFACE = Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
const frame = (t: number, fl: number, sid: number, p: Buffer = Buffer.alloc(0)) => {
  const b = Buffer.alloc(9 + p.length);
  b.writeUIntBE(p.length, 0, 3);
  b[3] = t;
  b[4] = fl;
  b.writeUInt32BE(sid >>> 0, 5);
  p.copy(b, 9);
  return b;
};
// A header block of literal fields that are never indexed.
const hp = (h: [string, string][]) =>
  Buffer.concat(
    h.map(([k, v]) =>
      Buffer.concat([Buffer.from([0x10, k.length]), Buffer.from(k), Buffer.from([v.length]), Buffer.from(v)]),
    ),
  );

// Raw h2c server. By default it replies 200 + one DATA frame and never sends END_STREAM, so the
// only way the stream ends is via the client's close(code). `onPingAck` fires for each PING ACK.
function rawH2Server(
  respond = (sid: number) => [
    frame(F.HEADERS, END_HEADERS, sid, hp([[":status", "200"]])),
    frame(F.DATA, 0, sid, Buffer.alloc(600, 0x2e)),
  ],
  onPingAck?: () => void,
): net.Server {
  return net.createServer(s => {
    let buf = Buffer.alloc(0);
    let pre = false;
    s.on("error", () => {});
    s.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (!pre) {
        if (buf.length < PREFACE.length) return;
        pre = true;
        buf = buf.slice(PREFACE.length);
        s.write(frame(F.SETTINGS, 0, 0));
      }
      while (buf.length >= 9) {
        const len = buf.readUIntBE(0, 3);
        if (buf.length < 9 + len) break;
        const t = buf[3];
        const fl = buf[4];
        const sid = buf.readUInt32BE(5) & 0x7fffffff;
        const pay = buf.slice(9, 9 + len);
        buf = buf.slice(9 + len);
        if (t === F.SETTINGS && !(fl & ACK)) s.write(frame(F.SETTINGS, ACK, 0));
        else if (t === F.PING && !(fl & ACK)) s.write(frame(F.PING, ACK, 0, pay));
        else if (t === F.PING) onPingAck?.();
        else if (t === F.HEADERS) for (const f of respond(sid)) s.write(f);
      }
    });
  });
}

function listen(server: net.Server): Promise<number> {
  return new Promise(resolve =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)),
  );
}

// Looks once in each turn of the event loop. A stream that is destroyed first fails the test at once.
async function until(stream: http2.Http2Stream, holds: () => boolean) {
  while (!holds()) {
    assert.ok(!stream.destroyed, `the stream was destroyed before this held: ${holds}`);
    await new Promise(setImmediate);
  }
}

// What reads a stream from a point after it closed. A stream is `closed` as soon as the peer's END_STREAM, a reset or
// close() closes it, and its 'close' waits for the reader.
const lateReaders: Record<string, (stream: http2.Http2Stream) => Promise<string>> = {
  "for await": async stream => {
    let body = "";
    for await (const chunk of stream) body += chunk;
    return body;
  },
  "finished(), then 'data'": stream =>
    new Promise((resolve, reject) => {
      let body = "";
      finished(stream, error => (error ? reject(error) : resolve(body)));
      stream.on("data", chunk => (body += chunk)).resume();
    }),
  "finished() of the readable side, then 'data'": stream =>
    new Promise((resolve, reject) => {
      let body = "";
      finished(stream, { writable: false }, error => (error ? reject(error) : resolve(body)));
      stream.on("data", chunk => (body += chunk)).resume();
    }),
  "pipeline()": stream =>
    new Promise((resolve, reject) => {
      let body = "";
      pipeline(
        stream,
        new Writable({
          write(chunk, _encoding, next) {
            body += chunk;
            next();
          },
        }),
        error => (error ? reject(error) : resolve(body)),
      );
    }),
  "text()": text,
  "Readable.toWeb()": stream => text(Readable.toWeb(stream)),
};
// Node.js reports a premature close for a whole body that is read late, from v24.20.0 and v26.3.0 on, until the
// release that has https://github.com/nodejs/node/pull/67553. Its pipeline() never did.
const skipsLateReader = (name: string) => !process.versions.bun && name !== "pipeline()";
// Readable.toWeb() reports a premature close as the cause of an AbortError.
const codeOfLateRead = (reading: Promise<string>) =>
  reading.then(
    body => `read ${JSON.stringify(body)}`,
    error => (error.cause ?? error).code,
  );

describe("ClientHttp2Stream.close(code) event sequence after data", () => {
  async function collectEvents(port: number, code: number): Promise<string[]> {
    const events: string[] = [];
    const { promise, resolve, reject } = Promise.withResolvers<string[]>();
    const ses = http2.connect(`http://127.0.0.1:${port}`);
    ses.on("error", reject);
    ses.on("close", () => resolve(events));
    ses.on("remoteSettings", () => {
      const st = ses.request({ ":path": "/" }, { endStream: true });
      let gotData = false;
      st.on("response", () => events.push("response"));
      st.on("data", () => {
        if (!gotData) {
          gotData = true;
          events.push("data");
          st.close(code);
        }
      });
      st.on("end", () => events.push("end"));
      st.on("error", e => events.push("error:" + (e as NodeJS.ErrnoException).code));
      st.on("close", () => {
        events.push("close:" + st.rstCode);
        ses.destroy();
      });
    });
    return promise;
  }

  for (const [code, expected] of [
    [NGHTTP2_NO_ERROR, ["response", "data", "end", "close:0"]],
    [NGHTTP2_CANCEL, ["response", "data", "end", "close:8"]],
    [NGHTTP2_INTERNAL_ERROR, ["response", "data", "error:ERR_HTTP2_STREAM_ERROR", "close:2"]],
    [NGHTTP2_ENHANCE_YOUR_CALM, ["response", "data", "error:ERR_HTTP2_STREAM_ERROR", "close:11"]],
  ] as const) {
    test(`close(${code})`, async () => {
      const srv = rawH2Server();
      const port = await listen(srv);
      try {
        assert.deepStrictEqual(await collectEvents(port, code), expected);
      } finally {
        srv.close();
      }
    });
  }
});

// close() leaves the end of the readable side to the reset that it sends, or to _destroy(). Both come behind 'finish',
// and _destroy() ends a readable that nothing has emptied without an 'end'.
describe("ClientHttp2Stream.close(code) event sequence for a reader that is there before it", () => {
  for (const [code, endStream, reader, expected] of [
    [NGHTTP2_NO_ERROR, true, "data", ["data", "end", "close"]],
    [NGHTTP2_NO_ERROR, true, "readable", ["read", "end", "close"]],
    [NGHTTP2_CANCEL, true, "data", ["data", "end", "close"]],
    [NGHTTP2_CANCEL, true, "readable", ["read", "close"]],
    [NGHTTP2_NO_ERROR, false, "data", ["aborted", "data", "finish", "end", "close"]],
    [NGHTTP2_NO_ERROR, false, "readable", ["aborted", "read", "finish", "end", "close"]],
    [NGHTTP2_CANCEL, false, "data", ["aborted", "data", "finish", "end", "close"]],
    [NGHTTP2_CANCEL, false, "readable", ["aborted", "read", "finish", "close"]],
  ] as const) {
    const title = `close(${code}) of a request whose writable side is ${endStream ? "finished" : "open"}, '${reader}' listener`;
    test(title, async () => {
      const srv = rawH2Server();
      const client = http2.connect(`http://127.0.0.1:${await listen(srv)}`);
      try {
        const req = client.request({ ":path": "/" }, { endStream });
        if (endStream) await once(req, "finish");
        await once(req, "response");
        await until(req, () => req.readableLength >= 600);
        const events: string[] = [];
        for (const event of ["aborted", "finish", "end", "error", "close"]) req.on(event, () => events.push(event));
        if (reader === "data") req.on("data", () => events.push("data"));
        else req.on("readable", () => void (req.read() !== null && events.push("read")));
        req.close(code);
        await once(req, "close");
        assert.deepStrictEqual(events, expected);
      } finally {
        client.destroy();
        srv.close();
      }
    });
  }
});

describe("a request that the server resets before it responds, and that nothing reads", () => {
  for (const [code, expected] of [
    [NGHTTP2_NO_ERROR, ["end", "close:0"]],
    [NGHTTP2_CANCEL, ["close:8"]],
    [NGHTTP2_INTERNAL_ERROR, ["error:ERR_HTTP2_STREAM_ERROR", "close:2"]],
  ] as const) {
    test(`RST_STREAM(${code})`, async () => {
      const payload = Buffer.alloc(4);
      payload.writeUInt32BE(code);
      const srv = rawH2Server(sid => [frame(F.RST_STREAM, 0, sid, payload)]);
      const client = http2.connect(`http://127.0.0.1:${await listen(srv)}`);
      try {
        const events: string[] = [];
        const { promise, resolve } = Promise.withResolvers<void>();
        const req = client.request({ ":path": "/" }, { endStream: true });
        req.on("response", () => events.push("response"));
        req.on("end", () => events.push("end"));
        req.on("error", e => events.push("error:" + (e as NodeJS.ErrnoException).code));
        req.on("close", () => {
          events.push("close:" + req.rstCode);
          resolve();
        });
        await promise;
        assert.deepStrictEqual(events, expected);
      } finally {
        client.destroy();
        srv.close();
      }
    });
  }
});

describe("RST_STREAM(NO_ERROR) on a stream whose data has not been read", () => {
  const frame = (type: number, flags: number, id: number, ...payload: number[]) =>
    Buffer.from([0, 0, payload.length, type, flags, 0, 0, 0, id, ...payload]);
  const settings = frame(4, 0, 0);
  const request = (method: number) => [method, 0x86, 0x84, 0x01, 1, 0x61];
  type Side = "server" | "client" | "pushed";

  // `use` gets the paused stream once the session has read the reset, and the events since just before it.
  async function afterReset(
    side: Side,
    prepare: (stream: any) => unknown,
    use: (stream: any, events: string[], session: http2.Http2Session) => unknown,
  ) {
    let onWrite: (chunk: Buffer) => void = () => {};
    const written = (type: number, flags: number, id: number) =>
      new Promise<void>(resolve => {
        onWrite = chunk => void (chunk.includes(frame(type, flags, id).subarray(3)) && resolve());
      });
    const transport = new Duplex({
      read() {},
      write(chunk, _, done) {
        onWrite(chunk);
        done();
      },
    });
    let session: http2.Http2Session, stream: http2.Http2Stream;
    if (side === "server") {
      const server = http2.createServer().on("stream", stream => stream.pause());
      const opened = once(server, "stream");
      server.emit("connection", transport);
      transport.push("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
      transport.push(Buffer.concat([settings, frame(1, 4, 1, ...request(0x83))]));
      [stream] = await opened;
      session = stream.session!;
    } else {
      const client = (session = http2.connect("http://a", { createConnection: () => transport }));
      const sent = written(1, 4, 1);
      stream = client.request({ ":method": "POST" }).pause();
      await sent;
      transport.push(settings);
      if (side === "pushed") {
        stream.on("error", () => {});
        client.on("stream", pushed => pushed.pause());
        const promised = once(client, "stream");
        transport.push(frame(5, 4, 1, 0, 0, 0, 2, ...request(0x82)));
        [stream] = await promised;
      }
      transport.push(frame(1, 4, stream.id!, 0x88));
    }
    try {
      await prepare(stream);
      // Out of the last read, so that each push below is a read of its own, in the same tick.
      await new Promise(setImmediate);
      const events: string[] = [];
      for (const event of ["aborted", "drain", "finish", "wantTrailers", "end", "close"]) {
        stream.on(event, () => events.push(event));
      }
      const acked = written(6, 1, 0);
      transport.push(Buffer.concat([frame(0, 0, stream.id!, 0x2e), frame(3, 0, stream.id!, 0, 0, 0, 0)]));
      transport.push(frame(6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
      await acked;
      await new Promise(setImmediate);
      await use(stream, events, session);
    } finally {
      session.destroy();
      transport.destroy();
    }
  }

  for (const [name, side, prepare, atReset] of [
    ["a request that has no response yet", "server", () => {}, ["aborted", "finish"]],
    ["a request whose response has begun", "server", stream => stream.respond(), ["aborted", "finish"]],
    [
      "a request whose response waits for trailers",
      "server",
      stream => stream.respond({}, { waitForTrailers: true }),
      ["aborted", "finish"],
    ],
    ["a request whose response is complete", "server", stream => (stream.respond(), once(stream.end(), "finish")), []],
    ["a response whose request is open", "client", () => {}, ["aborted", "finish"]],
    ["a response whose request is complete", "client", stream => once(stream.end(), "finish"), []],
    ["a pushed response", "pushed", () => {}, []],
  ] as [string, Side, (stream: any) => unknown, string[]][]) {
    test(`${name} is closed, and can still be read`, () =>
      afterReset(side, prepare, async (stream, events) => {
        assert.deepStrictEqual(
          { events, closed: stream.closed, destroyed: stream.destroyed },
          { events: atReset, closed: true, destroyed: false },
        );
        const [[chunk]] = await Promise.all([once(stream, "data"), once(stream.resume(), "close")]);
        assert.deepStrictEqual({ events, chunk: String(chunk) }, { events: [...atReset, "end", "close"], chunk: "." });
      }));
  }

  // Like Node.js up to v26, the reset ends the readable side as END_STREAM does.
  for (const [side, prepare] of [
    ["server", stream => (stream.respond(), once(stream.end(), "finish"))],
    ["client", stream => once(stream.end(), "finish")],
  ] as [Side, (stream: any) => unknown][]) {
    for (const [name, read] of Object.entries(lateReaders)) {
      test(`${name} reads what a ${side} got before it`, { skip: skipsLateReader(name) }, () =>
        afterReset(side, prepare, async stream => assert.strictEqual(await read(stream), ".")),
      );
    }
  }

  for (const side of ["server", "client"] as const) {
    test(`write() on a ${side} fails, and 'close' still follows`, () =>
      afterReset(
        side,
        () => {},
        async (stream, _, session) => {
          const closed = new Promise(resolve => stream.once("close", resolve));
          const [[emitted], passed] = await Promise.all([
            once(stream, "error"),
            new Promise<any>(resolve => stream.write("a", resolve)),
          ]);
          assert.deepStrictEqual([emitted.code, passed.code], Array(2).fill("ERR_STREAM_WRITE_AFTER_END"));
          session.destroy();
          await closed;
        },
      ));
  }

  for (const chunks of ["ab", "abc"]) {
    test(`${chunks.length - 1} write(s) behind one that has not called back are dropped`, () =>
      afterReset(
        "client",
        // In the same turn as the reset.
        stream => void setImmediate(() => [...chunks].forEach(chunk => stream.write(chunk))),
        async (stream, _, session) => {
          const closed = once(stream, "close");
          await once(stream.resume(), "end");
          session.destroy();
          await closed;
        },
      ));
  }

  test("a write that waits for the window is not followed by 'drain'", () =>
    afterReset(
      "client",
      stream => assert.strictEqual(stream.write(Buffer.alloc(70000)), false),
      async (stream, events) => {
        await once(stream.resume(), "end");
        assert.deepStrictEqual(
          events.filter(event => event !== "finish" && event !== "close"),
          ["aborted", "end"],
        );
      },
    ));

  test("'aborted' sees the stream closed", async () => {
    let seen: unknown;
    await afterReset(
      "server",
      stream => void stream.on("aborted", () => (seen = { closed: stream.closed, rstCode: stream.rstCode })),
      () => assert.deepStrictEqual(seen, { closed: true, rstCode: NGHTTP2_NO_ERROR }),
    );
  });

  test("respond() throws", () =>
    afterReset(
      "server",
      () => {},
      stream => assert.throws(() => stream.respond(), { code: "ERR_HTTP2_INVALID_STREAM" }),
    ));

  test("a response can still be read after session.close()", async () => {
    const server = net.createServer(socket => {
      socket.on("error", () => {}).write(settings);
      socket.on("data", chunk => {
        if (!chunk.includes(frame(1, 4, 1).subarray(3))) return;
        socket.write(Buffer.concat([frame(1, 4, 1, 0x88), frame(0, 0, 1, 0x2e), frame(3, 0, 1, 0, 0, 0, 0)]));
      });
    });
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    try {
      await once(client, "remoteSettings");
      const stream = client.request({ ":method": "POST" }).pause();
      client.close();
      await once(stream, "finish");
      const [[chunk]] = await Promise.all([once(stream, "data"), once(stream.resume(), "end")]);
      assert.strictEqual(String(chunk), ".");
    } finally {
      client.destroy();
      server.close();
    }
  });
});

test("session.destroy(NO_ERROR) passes the code to a request that has no 'error' listener", async () => {
  const server = rawH2Server();
  const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
  try {
    const stream = client.request({ ":method": "POST" });
    await once(stream, "response");
    const { promise, resolve } = Promise.withResolvers();
    // Not once(), which listens for 'error'.
    stream.on("close", resolve);
    client.destroy(NGHTTP2_NO_ERROR as any);
    await promise;
    assert.strictEqual(stream.rstCode, NGHTTP2_NO_ERROR);
  } finally {
    server.close();
  }
});

test("respond() throws after close()", async () => {
  const server = http2.createServer();
  const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
  try {
    client.request().on("error", () => {});
    const [stream] = await once(server, "stream");
    stream.close();
    assert.throws(() => stream.respond(), { code: "ERR_HTTP2_INVALID_STREAM" });
  } finally {
    client.destroy();
    server.close();
  }
});

test("close(code) on a request whose writable side is open sends one RST_STREAM", async () => {
  const srv = rawH2Server();
  const { promise: accepted, resolve: accept } = Promise.withResolvers<net.Socket>();
  let received = Buffer.alloc(0);
  srv.on("connection", socket => {
    socket.on("data", (chunk: Buffer) => (received = Buffer.concat([received, chunk])));
    accept(socket);
  });
  const client = http2.connect(`http://127.0.0.1:${await listen(srv)}`);
  try {
    const socket = await accepted;
    const { promise: closed, resolve } = Promise.withResolvers<void>();
    const req = client.request({ ":path": "/" }, { endStream: false });
    req.on("error", () => {});
    req.on("response", () => {
      req.close(NGHTTP2_CANCEL);
      // The client forgets a closed stream when it next reads from the socket. Make that happen before _destroy() runs.
      socket.write(Buffer.from([0, 0, 4, 8 /* WINDOW_UPDATE */, 0, 0, 0, 0, 0, 0, 0, 0, 1]));
    });
    // What _destroy() leaves for the next turn of the event loop is sent by then.
    req.on("close", () => setImmediate(resolve));
    await closed;
    // The server has read everything the client sent before this.
    await new Promise<void>((done, fail) => client.ping(error => (error ? fail(error) : done())));

    const resets: number[] = [];
    for (let at = 24 /* the preface */; at + 9 <= received.length; at += 9 + received.readUIntBE(at, 3)) {
      if (received[at + 3] === 3 /* RST_STREAM */) resets.push(received.readUInt32BE(at + 9));
    }
    assert.deepStrictEqual(resets, [NGHTTP2_CANCEL]);
  } finally {
    client.destroy();
    srv.close();
  }
});

// Closes a request against a real http2 server that never responds. With `whenConnected` the
// request is made after remoteSettings, so it has an id (not pending); without it the request is
// made before the session connects, so it is still pending (no id) when close() runs.
async function closeWithoutResponse(code: number, whenConnected: boolean): Promise<string[]> {
  const server = http2.createServer();
  server.on("stream", stream => {
    stream.on("error", () => {});
    stream.on("close", () => {});
  });
  const port = await listen(server);
  try {
    const events: string[] = [];
    const { promise, resolve, reject } = Promise.withResolvers<string[]>();
    const client = http2.connect(`http://127.0.0.1:${port}`);
    client.on("error", reject);
    const run = () => {
      const req = client.request({ ":path": "/" }, { endStream: true });
      assert.strictEqual(req.pending, !whenConnected);
      req.on("response", () => events.push("response"));
      req.on("data", () => events.push("data"));
      req.on("end", () => events.push("end"));
      req.on("error", e => events.push("error:" + (e as NodeJS.ErrnoException).code));
      req.on("close", () => {
        events.push("close:" + req.rstCode);
        client.close();
        resolve(events);
      });
      req.close(code);
    };
    if (whenConnected) client.on("remoteSettings", run);
    else run();
    return await promise;
  } finally {
    server.close();
  }
}

// Non-pending stream (id assigned) with no response yet: same contract as after data.
describe("ClientHttp2Stream.close(code) before response", () => {
  for (const [code, expected] of [
    [NGHTTP2_NO_ERROR, ["end", "close:0"]],
    [NGHTTP2_CANCEL, ["end", "close:8"]],
    [NGHTTP2_INTERNAL_ERROR, ["error:ERR_HTTP2_STREAM_ERROR", "close:2"]],
    [NGHTTP2_ENHANCE_YOUR_CALM, ["error:ERR_HTTP2_STREAM_ERROR", "close:11"]],
  ] as const) {
    test(`close(${code})`, async () => {
      assert.deepStrictEqual(await closeWithoutResponse(code, true), expected);
    });
  }
});

// Pending stream (no id yet): node's finishCloseStream ends the readable for every code, so 'end'
// precedes the synthesized 'error' here.
describe("ClientHttp2Stream.close(code) while pending", () => {
  for (const [code, expected] of [
    [NGHTTP2_NO_ERROR, ["end", "close:0"]],
    [NGHTTP2_CANCEL, ["end", "close:8"]],
    [NGHTTP2_INTERNAL_ERROR, ["end", "error:ERR_HTTP2_STREAM_ERROR", "close:2"]],
    [NGHTTP2_ENHANCE_YOUR_CALM, ["end", "error:ERR_HTTP2_STREAM_ERROR", "close:11"]],
  ] as const) {
    test(`close(${code})`, async () => {
      assert.deepStrictEqual(await closeWithoutResponse(code, false), expected);
    });
  }
});

// The listeners below call close(code) once the peer's half of the stream has ended. Each one is
// the event of a HEADERS frame that carried END_STREAM (or the pushStream() callback: a server push
// has no inbound half). "server 'stream', request open" is the contrast: no END_STREAM yet.
type Site =
  | "server 'stream'"
  | "server 'stream' after respond()"
  | "server 'stream', request open"
  | "server 'trailers'"
  | "pushStream() callback"
  | "client 'response'"
  | "client 'trailers'";

async function closeIn(site: Site, code: number, defer: boolean): Promise<string[]> {
  const events: string[] = [];
  const { promise, resolve, reject } = Promise.withResolvers<string[]>();
  const watch = (stream: http2.Http2Stream) => {
    stream.on("end", () => events.push("end"));
    stream.on("error", e => events.push("error:" + (e as NodeJS.ErrnoException).code));
    stream.on("close", () => {
      events.push("close:" + stream.rstCode);
      resolve(events);
    });
    stream.resume();
  };
  const close = (stream: http2.Http2Stream) => {
    if (defer) process.nextTick(() => stream.close(code));
    else stream.close(code);
  };
  const ignoreErrors = (stream: http2.Http2Stream) => stream.on("error", () => {});

  const server = http2.createServer();
  server.on("stream", (stream: http2.ServerHttp2Stream) => {
    switch (site) {
      case "server 'stream'":
      case "server 'stream', request open":
        watch(stream);
        close(stream);
        break;
      case "server 'stream' after respond()":
        watch(stream);
        stream.respond({ ":status": 200 }, { endStream: true });
        close(stream);
        break;
      case "server 'trailers'":
        watch(stream);
        stream.respond({ ":status": 200 });
        stream.on("trailers", () => close(stream));
        break;
      case "pushStream() callback":
        ignoreErrors(stream);
        stream.pushStream({ ":path": "/pushed" }, (err, pushed) => {
          if (err) return reject(err);
          watch(pushed);
          close(pushed);
        });
        stream.respond({ ":status": 200 });
        stream.end();
        break;
      case "client 'response'":
        ignoreErrors(stream);
        stream.respond({ ":status": 204 }, { endStream: true });
        break;
      case "client 'trailers'":
        ignoreErrors(stream);
        stream.respond({ ":status": 200 }, { waitForTrailers: true });
        stream.on("wantTrailers", () => stream.sendTrailers({ "x-trailer": "1" }));
        stream.end("body");
        break;
    }
  });
  const port = await listen(server);
  const client = http2.connect(`http://127.0.0.1:${port}`);
  client.on("error", reject);
  client.on("stream", pushed => ignoreErrors(pushed).resume());
  try {
    switch (site) {
      case "server 'trailers'": {
        const req = client.request({ ":path": "/", ":method": "POST" }, { waitForTrailers: true });
        req.on("wantTrailers", () => req.sendTrailers({ "x-trailer": "1" }));
        ignoreErrors(req).resume();
        req.end("body");
        break;
      }
      case "client 'response'":
      case "client 'trailers'": {
        // The request stays open, so nothing but close(code) can close the stream.
        const req = client.request({ ":path": "/", ":method": "POST" });
        watch(req);
        req.on(site === "client 'response'" ? "response" : "trailers", () => close(req));
        break;
      }
      case "server 'stream', request open":
        ignoreErrors(client.request({ ":path": "/", ":method": "POST" })).resume();
        break;
      default:
        ignoreErrors(client.request({ ":path": "/" }, { endStream: true })).resume();
    }
    return await promise;
  } finally {
    client.destroy();
    server.close();
  }
}

const endThenClose = [
  [NGHTTP2_NO_ERROR, ["end", "close:0"]],
  [NGHTTP2_CANCEL, ["end", "close:8"]],
  [NGHTTP2_INTERNAL_ERROR, ["end", "error:ERR_HTTP2_STREAM_ERROR", "close:2"]],
  [NGHTTP2_ENHANCE_YOUR_CALM, ["end", "error:ERR_HTTP2_STREAM_ERROR", "close:11"]],
] as const;
const noEndForErrorCodes = [
  [NGHTTP2_NO_ERROR, ["end", "close:0"]],
  [NGHTTP2_CANCEL, ["end", "close:8"]],
  [NGHTTP2_INTERNAL_ERROR, ["error:ERR_HTTP2_STREAM_ERROR", "close:2"]],
  [NGHTTP2_ENHANCE_YOUR_CALM, ["error:ERR_HTTP2_STREAM_ERROR", "close:11"]],
] as const;

for (const [site, table] of [
  ["server 'stream'", endThenClose],
  ["server 'stream' after respond()", endThenClose],
  ["server 'trailers'", endThenClose],
  ["pushStream() callback", endThenClose],
  ["client 'response'", endThenClose],
  ["client 'trailers'", endThenClose],
  ["server 'stream', request open", noEndForErrorCodes],
] as const) {
  for (const defer of [false, true]) {
    describe(`close(code) ${defer ? "a tick after" : "in"} ${site}`, () => {
      for (const [code, expected] of table) {
        test(`close(${code})`, async () => {
          assert.deepStrictEqual(await closeIn(site, code, defer), expected);
        });
      }
    });
  }
}

describe("session.destroy() with no close() before it", () => {
  const settings = Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0]);
  const listen = (server: net.Server) =>
    new Promise<number>(resolve =>
      server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)),
    );

  // The peer greets and then never closes its side, so only destroy() itself can close the socket.
  async function destroyed(session: http2.Http2Session, socket: net.Socket) {
    const seen: string[] = [];
    socket.on("close", () => seen.push("socket"));
    const closed = new Promise<void>(resolve => session.on("close", () => (seen.push("session"), resolve())));
    session.destroy();
    await new Promise<void>(resolve => process.nextTick(resolve));
    const atNextTick = [...seen];
    await closed;
    return { atNextTick, seen };
  }
  const expected = { atNextTick: [], seen: ["socket", "session"] };

  test("a client session's 'close' follows its socket's", async () => {
    const peer = net.createServer({ allowHalfOpen: true }, socket => {
      socket.on("error", () => {});
      socket.resume();
      socket.write(settings);
    });
    const port = await listen(peer);
    try {
      const socket = net.connect(port, "127.0.0.1");
      const session = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => socket });
      session.on("error", () => {});
      await new Promise(resolve => session.once("remoteSettings", resolve));
      assert.deepStrictEqual(await destroyed(session, socket), expected);
    } finally {
      peer.close();
    }
  });

  test("a server session's 'close' follows its socket's", async () => {
    const server = http2.createServer();
    const port = await listen(server);
    const peer = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
    try {
      peer.on("error", () => {});
      peer.resume();
      const socket = new Promise<net.Socket>(resolve => server.once("connection", resolve));
      const session = new Promise<http2.ServerHttp2Session>(resolve => server.once("session", resolve));
      peer.write(Buffer.concat([Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"), settings]));
      (await session).on("error", () => {});
      assert.deepStrictEqual(await destroyed(await session, await socket), expected);
    } finally {
      peer.destroy();
      server.close();
    }
  });

  test("a client session over a Duplex that never emits 'close' still emits its own", async () => {
    const peer = net.createServer({ allowHalfOpen: true }, socket => {
      socket.on("error", () => {});
      socket.resume();
      socket.write(settings);
    });
    const port = await listen(peer);
    const socket = net.connect(port, "127.0.0.1");
    try {
      const transport = new Duplex({
        emitClose: false,
        read() {},
        write: (chunk, encoding, callback) => void socket.write(chunk, encoding, callback),
        destroy: (error, callback) => (socket.destroy(), callback(error)),
      });
      socket.on("data", chunk => transport.push(chunk));
      socket.on("error", () => {});
      const session = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => transport });
      session.on("error", () => {});
      await new Promise(resolve => session.once("remoteSettings", resolve));
      const closed = new Promise<void>(resolve => session.on("close", resolve));
      session.destroy();
      await closed;
    } finally {
      socket.destroy();
      peer.close();
    }
  });
});

// request() rejects invalid headers one tick later, so the user's close() or destroy() runs first.
describe("closing a request before its invalid headers are rejected keeps rstCode 0 and doesn't emit 'error'", () => {
  const invalidHeaders = {
    "a :path with a space": { ":path": "/a b" },
    "content-length on a DELETE": { ":method": "DELETE", "content-length": "1" },
  };
  const nextTurn = () => new Promise(resolve => setImmediate(resolve));

  for (const [name, headers] of Object.entries(invalidHeaders)) {
    for (const call of ["close", "destroy"] as const) {
      test(`${call}() with ${name}`, async () => {
        const server = http2.createServer();
        const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
        try {
          await new Promise(resolve => client.on("connect", resolve));
          const events: string[] = [];
          const req = client.request(headers);
          req.on("close", () => events.push("close:" + req.rstCode));
          req[call]();
          // close() waits for 'ready' and then queues the RST_STREAM with setImmediate.
          await nextTurn();
          await nextTurn();
          assert.deepStrictEqual(events, ["close:0"]);
        } finally {
          client.destroy();
          server.close();
        }
      });
    }
  }
});

// close() and destroy() send their RST_STREAM on a later turn, so the parser still dispatches the
// rest of the read for that stream. nghttp2 ignores frames on a closing stream, so Node emits nothing.
describe("header blocks in the same read as a handler that closes the stream", () => {
  const status = (code: string) => hp([[":status", code]]);

  async function eventsWhen(
    listener: "headers" | "response" | "stream",
    act: "close" | "destroy",
    reply: Buffer[],
  ): Promise<string[]> {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const dispatched = Promise.withResolvers<void>();
    const watch = (stream: http2.ClientHttp2Stream) => {
      stream.on("continue", () => events.push("continue"));
      stream.on("headers", headers => events.push("headers:" + headers[":status"]));
      stream.on("response", headers => events.push("response:" + headers[":status"]));
      stream.on("push", headers => events.push("push:" + headers[":status"]));
      stream.on("trailers", () => events.push("trailers"));
      stream.on("data", () => events.push("data"));
      stream.on("error", e => events.push("error:" + (e as NodeJS.ErrnoException).code));
      stream.on("close", () => {
        events.push("close:" + stream.rstCode);
        closed.resolve();
      });
    };
    // One write, so one read delivers every frame. The PING ACK means the client dispatched them all.
    const srv = rawH2Server(
      () => [Buffer.concat([...reply, frame(F.PING, 0, 0, Buffer.alloc(8))])],
      dispatched.resolve,
    );
    const port = await listen(srv);
    const client = http2.connect(`http://127.0.0.1:${port}`);
    // Fail the test instead of hanging if the session dies before the PING ACK.
    const fail = (err: unknown) => {
      closed.reject(err);
      dispatched.reject(err);
    };
    client.on("error", fail);
    client.on("close", () => fail(new Error("the session closed before the PING ACK")));
    try {
      const req = client.request({ ":path": "/" }, { endStream: true });
      if (listener === "stream") {
        req.on("error", () => {});
        req.resume();
        client.on("stream", pushed => {
          watch(pushed);
          pushed[act]();
        });
      } else {
        watch(req);
        req.once(listener, () => req[act]());
      }
      await Promise.all([closed.promise, dispatched.promise]);
      return events;
    } finally {
      client.destroy();
      srv.close();
    }
  }

  for (const act of ["destroy", "close"] as const) {
    test(`doesn't emit 'response' after ${act}() in 'headers'`, async () => {
      const reply = [
        frame(F.HEADERS, END_HEADERS, 1, status("103")),
        frame(F.HEADERS, END_HEADERS, 1, status("100")),
        frame(F.HEADERS, END_HEADERS, 1, status("200")),
        frame(F.DATA, END_STREAM, 1, Buffer.from("body")),
      ];
      assert.deepStrictEqual(await eventsWhen("headers", act, reply), ["headers:103", "close:0"]);
    });

    test(`doesn't emit 'trailers' after ${act}() in 'response'`, async () => {
      const reply = [
        frame(F.HEADERS, END_HEADERS, 1, status("200")),
        frame(F.DATA, 0, 1, Buffer.from("body")),
        frame(F.HEADERS, END_HEADERS | END_STREAM, 1, hp([["x-trailer", "1"]])),
      ];
      assert.deepStrictEqual(await eventsWhen("response", act, reply), ["response:200", "close:0"]);
    });
  }

  // No close() case for a pushed stream yet: pushed.close() emits 'error' ("Invalid stream id") and
  // never 'close' on Bun, where node gives ["close:0"]. That is a separate defect.
  test("doesn't emit 'push' after destroy() in the session's 'stream'", async () => {
    const pushPromise = Buffer.concat([
      Buffer.from([0, 0, 0, 2]), // promised stream id
      hp([
        [":method", "GET"],
        [":scheme", "http"],
        [":path", "/pushed"],
        [":authority", "localhost"],
      ]),
    ]);
    const reply = [
      frame(F.PUSH_PROMISE, END_HEADERS, 1, pushPromise),
      frame(F.HEADERS, END_HEADERS, 2, status("200")),
      frame(F.DATA, END_STREAM, 2, Buffer.from("pushed")),
      frame(F.HEADERS, END_HEADERS, 1, status("200")),
      frame(F.DATA, END_STREAM, 1, Buffer.from("body")),
    ];
    assert.deepStrictEqual(await eventsWhen("stream", "destroy", reply), ["close:0"]);
  });
});

// ---- When the readable side ends ----------------------------------------------------------------

const REQUEST = hp([
  [":method", "POST"],
  [":scheme", "http"],
  [":path", "/"],
  [":authority", "localhost"],
]);
const TRAILERS = hp([["x-trailer", "1"]]);

// The frames of a request on stream 1, named after the frame that carries its END_STREAM.
const requestThatEndsOn = {
  "HEADERS": [frame(F.HEADERS, END_HEADERS | END_STREAM, 1, REQUEST)],
  // A split block keeps END_STREAM on its HEADERS frame. The last CONTINUATION has END_HEADERS.
  "HEADERS before a CONTINUATION": [
    frame(F.HEADERS, END_STREAM, 1, REQUEST.subarray(0, 10)),
    frame(F.CONTINUATION, END_HEADERS, 1, REQUEST.subarray(10)),
  ],
  "trailers": [frame(F.HEADERS, END_HEADERS, 1, REQUEST), frame(F.HEADERS, END_HEADERS | END_STREAM, 1, TRAILERS)],
  "an empty DATA frame": [frame(F.HEADERS, END_HEADERS, 1, REQUEST), frame(F.DATA, END_STREAM, 1)],
  "a DATA frame": [frame(F.HEADERS, END_HEADERS, 1, REQUEST), frame(F.DATA, END_STREAM, 1, Buffer.from("hello"))],
} as const;

// What a 'stream' listener awaits before it reads the request.
const waits = {
  "a microtask": async () => {},
  "setImmediate": () => new Promise<void>(resolve => setImmediate(resolve)),
  "file I/O": async () => void (await fs.promises.stat(import.meta.filename)),
} as const;

// Ways to read the request. `done` is called with the body on 'end'.
type Consume = (stream: http2.ServerHttp2Stream, done: (body: string) => void) => void;
const consumers: Record<string, Consume> = {
  "on('data') + on('end')": (stream, done) => {
    let body = "";
    stream.on("data", chunk => (body += chunk));
    stream.on("end", () => done(body));
  },
  "on('end').resume()": (stream, done) => {
    stream.on("end", () => done("")).resume();
  },
  "on('readable') + read()": (stream, done) => {
    let body = "";
    stream.on("readable", () => {
      for (let chunk; (chunk = stream.read()) !== null;) body += chunk;
    });
    stream.on("end", () => done(body));
  },
};

const transports = ["TCP", "duplexPair"] as const;
type Transport = (typeof transports)[number];

// A raw HTTP/2 client.
//   send:    writes the client preface, the given frames and a PING
//   settled: resolves one event loop turn after the PING ACK, so the server has processed the frames
//            and run every tick they queued
//   answer:  resolves with the response body of stream 1 once the response ends
//   goaway:  resolves when the server sends GOAWAY
function rawPeer(socket: Duplex, fail: (error: Error) => void) {
  const answer = Promise.withResolvers<string>();
  const pong = Promise.withResolvers<void>();
  const goaway = Promise.withResolvers<void>();
  let buf = Buffer.alloc(0);
  let body = "";
  socket.on("error", fail);
  socket.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 9) {
      const len = buf.readUIntBE(0, 3);
      if (buf.length < 9 + len) break;
      const t = buf[3];
      const fl = buf[4];
      if (t === F.SETTINGS && !(fl & ACK)) socket.write(frame(F.SETTINGS, ACK, 0));
      else if (t === F.PING && fl & ACK) pong.resolve();
      else if (t === F.GOAWAY) goaway.resolve();
      else if (t === F.DATA) body += buf.toString("latin1", 9, 9 + len);
      if ((t === F.DATA || t === F.HEADERS) && fl & END_STREAM) answer.resolve(body);
      buf = buf.subarray(9 + len);
    }
  });
  return {
    answer: answer.promise,
    settled: pong.promise.then(() => new Promise<void>(resolve => setImmediate(resolve))),
    goaway: goaway.promise,
    write: (f: Buffer) => void socket.write(f),
    send: (frames: readonly Buffer[]) =>
      void socket.write(
        Buffer.concat([PREFACE, frame(F.SETTINGS, 0, 0), ...frames, frame(F.PING, 0, 0, Buffer.alloc(8))]),
      ),
  };
}
type RawPeer = ReturnType<typeof rawPeer>;

// Connects a raw client to a server session that calls `onStream` for each request. Over a
// duplexPair the session reads from a JS stream instead of a socket.
//   until: races a promise against a session or socket error
async function rawConnection(
  transport: Transport,
  onStream: (stream: http2.ServerHttp2Stream, peer: RawPeer) => void,
): Promise<{ peer: RawPeer; until: <T>(wait: Promise<T>) => Promise<T>; close: () => void }> {
  // Under `bun test` a test body can run outside a turn of the event loop. There the ticks run each time native code returns from a callback, between two frames of one write.
  await waits["setImmediate"]();
  const failed = Promise.withResolvers<never>();
  failed.promise.catch(() => {});
  const until = <T>(wait: Promise<T>) => Promise.race([wait, failed.promise]);
  if (transport === "duplexPair") {
    const [socket, serverSide] = duplexPair();
    const peer = rawPeer(socket, failed.reject);
    const session = http2.performServerHandshake(serverSide);
    session.on("stream", stream => onStream(stream, peer));
    session.on("error", failed.reject);
    return { peer, until, close: () => session.destroy() };
  }
  const server = http2.createServer();
  let peer!: RawPeer;
  server.on("stream", (stream: http2.ServerHttp2Stream) => onStream(stream, peer));
  server.on("sessionError", failed.reject);
  const socket = net.connect(await listen(server), "127.0.0.1");
  peer = rawPeer(socket, failed.reject);
  return {
    peer,
    until,
    close: () => {
      socket.destroy();
      server.close();
    },
  };
}

type Seen = { readableFlowing: boolean | null; readableEnded: boolean };
const seen = (stream: http2.Http2Stream): Seen => ({
  readableFlowing: stream.readableFlowing,
  readableEnded: stream.readableEnded,
});
const untouched: Seen = { readableFlowing: null, readableEnded: false };

const record = (stream: http2.Http2Stream, events: string[], names = ["aborted", "end", "finish", "close"]) => {
  for (const name of names) stream.on(name, () => events.push(name));
  stream.on("error", e => events.push("error:" + (e as NodeJS.ErrnoException).code));
};
// For streams that have to keep their EOF unread. On Bun an early 'end' listener reads it.
const withoutEnd = ["aborted", "finish", "close"];

// Sends one request. Its 'stream' listener awaits `wait`, reads the request with `consume` and
// answers with the body. Returns the stream's state after the wait, and the answer.
async function readLate(transport: Transport, frames: readonly Buffer[], wait: () => Promise<void>, consume: Consume) {
  const before = Promise.withResolvers<Seen>();
  const { peer, until, close } = await rawConnection(transport, async stream => {
    stream.on("error", before.reject);
    await wait();
    before.resolve(seen(stream));
    consume(stream, body => {
      stream.respond({ ":status": 200 });
      stream.end(`read ${JSON.stringify(body)}`);
    });
  });
  try {
    peer.send(frames);
    const state = await until(before.promise);
    // If 'end' already fired, the listeners missed it and no answer will come.
    const answer = state.readableEnded ? "none: 'end' came before the listeners" : await until(peer.answer);
    return { before: state, answer };
  } finally {
    close();
  }
}

// Returns a server stream's events up to 'close'. `scenario` handles the stream.
async function serverStreamEvents(
  transport: Transport,
  frames: readonly Buffer[],
  scenario: (stream: http2.ServerHttp2Stream, peer: RawPeer, events: string[]) => unknown,
  names?: string[],
) {
  const events: string[] = [];
  const closed = Promise.withResolvers<void>();
  const { peer, until, close } = await rawConnection(transport, (stream, peer) => {
    record(stream, events, names);
    stream.on("close", closed.resolve);
    scenario(stream, peer, events);
  });
  try {
    peer.send(frames);
    await until(closed.promise);
    return events;
  } finally {
    close();
  }
}

// Returns the events and state of a server stream that stays open, once the session has processed
// the client's frames and run every tick they queued.
async function afterFrames(
  transport: Transport,
  frames: readonly Buffer[],
  listen?: (stream: http2.ServerHttp2Stream, events: string[]) => void,
) {
  const delivered = Promise.withResolvers<http2.ServerHttp2Stream>();
  const events: string[] = [];
  const { peer, until, close } = await rawConnection(transport, stream => {
    record(stream, events);
    listen?.(stream, events);
    delivered.resolve(stream);
  });
  try {
    peer.send(frames);
    const stream = await until(delivered.promise);
    await until(peer.settled);
    return { events: [...events], ...seen(stream) };
  } finally {
    close();
  }
}

const answer = (stream: http2.ServerHttp2Stream) => {
  stream.respond({ ":status": 200 });
  stream.end("ok");
};
// 'end' and 'finish' can come in either order, on Node too. Only the set of events and the last one are compared.
const assertEvents = (events: string[], expected: string[], message: string) =>
  assert.deepStrictEqual(
    { last: events.at(-1), all: events.toSorted() },
    { last: expected.at(-1), all: expected.toSorted() },
    message,
  );

for (const transport of transports) {
  describe(`${transport}: a request that ends on a HEADERS frame`, () => {
    for (const carrier of ["HEADERS", "HEADERS before a CONTINUATION", "trailers"] as const) {
      test(`keeps 'end' for a consumer that comes after an await (END_STREAM on ${carrier})`, async () => {
        const actual: Record<string, unknown> = {};
        const expected: Record<string, unknown> = {};
        for (const [waitName, wait] of Object.entries(waits)) {
          for (const [consumerName, consume] of Object.entries(consumers)) {
            const cell = `${consumerName} after ${waitName}`;
            actual[cell] = await readLate(transport, requestThatEndsOn[carrier], wait, consume);
            expected[cell] = { before: untouched, answer: 'read ""' };
          }
        }
        assert.deepStrictEqual(actual, expected);
      });
    }

    // Node holds 'end' back here too.
    test("emits 'end' for a listener the 'stream' event attached, even if nothing reads the stream", async () => {
      const expected = process.versions.bun
        ? { events: ["end"], readableFlowing: true, readableEnded: true }
        : { events: [], ...untouched };
      assert.deepStrictEqual(await afterFrames(transport, requestThatEndsOn["HEADERS"]), expected);
    });

    test("ends and closes once it's answered, even if nothing read it", async () => {
      for (const [waitName, wait] of Object.entries(waits)) {
        const events = await serverStreamEvents(transport, requestThatEndsOn["HEADERS"], async stream => {
          await wait();
          answer(stream);
        });
        assertEvents(events, ["end", "finish", "close"], waitName);
      }
    });

    // The stream closes inside respond() here.
    const endsInRespond: Record<string, (stream: http2.ServerHttp2Stream) => void> = {
      "a 204": stream => stream.respond({ ":status": 204 }),
      "a 304": stream => stream.respond({ ":status": 304 }),
      "respond({ endStream: true })": stream => stream.respond({ ":status": 200 }, { endStream: true }),
    };
    for (const [answerName, respond] of Object.entries(endsInRespond)) {
      test(`is not aborted when ${answerName} answers it after an await`, async () => {
        for (const [waitName, wait] of Object.entries(waits)) {
          const events = await serverStreamEvents(transport, requestThatEndsOn["HEADERS"], async stream => {
            await wait();
            respond(stream);
          });
          assertEvents(events, ["finish", "end", "close"], waitName);
        }
      });
    }

    test("ends for a late reader that calls close(code)", async () => {
      const actual: Record<string, string[]> = {};
      for (const code of [NGHTTP2_NO_ERROR, NGHTTP2_CANCEL, NGHTTP2_INTERNAL_ERROR]) {
        actual[code] = await serverStreamEvents(
          transport,
          requestThatEndsOn["HEADERS"],
          async (stream, _peer, events) => {
            await waits["setImmediate"]();
            stream.on("end", () => events.push("end")).resume();
            stream.close(code);
          },
          withoutEnd,
        );
      }
      assert.deepStrictEqual(actual, {
        [NGHTTP2_NO_ERROR]: ["aborted", "finish", "end", "close"],
        [NGHTTP2_CANCEL]: ["aborted", "finish", "end", "close"],
        [NGHTTP2_INTERNAL_ERROR]: ["aborted", "finish", "end", "error:ERR_HTTP2_STREAM_ERROR", "close"],
      });
    });

    test("ends when its trailers arrive after session.close()", async () => {
      const { peer, until, close } = await rawConnection(transport, stream => {
        consumers["on('data') + on('end')"](stream, () => answer(stream));
        stream.session!.close();
      });
      try {
        peer.send([frame(F.HEADERS, END_HEADERS, 1, REQUEST)]);
        await until(peer.goaway);
        peer.write(frame(F.HEADERS, END_HEADERS | END_STREAM, 1, TRAILERS));
        assert.strictEqual(await until(peer.answer), "ok");
      } finally {
        close();
      }
    });
  });

  describe(`${transport}: a request that ends on a DATA frame`, () => {
    test("keeps its data and 'end' for a consumer that comes after an await", async () => {
      const actual: Record<string, unknown> = {};
      const expected: Record<string, unknown> = {};
      for (const [waitName, wait] of Object.entries(waits)) {
        const consume = consumers["on('data') + on('end')"];
        actual[waitName] = await readLate(transport, requestThatEndsOn["a DATA frame"], wait, consume);
        expected[waitName] = { before: untouched, answer: 'read "hello"' };
      }
      assert.deepStrictEqual(actual, expected);
    });

    // Like node's onStreamClose, an unread request is dumped.
    test("is dumped and closes when it's answered before anything reads it", async () => {
      for (const [waitName, wait] of Object.entries(waits)) {
        const events = await serverStreamEvents(transport, requestThatEndsOn["a DATA frame"], async stream => {
          await wait();
          answer(stream);
        });
        assertEvents(events, ["end", "finish", "close"], waitName);
      }
    });

    // Like node's onStreamRead, EOF on a DATA frame ends an empty readable at once without making it flow.
    test("ends by itself when the frame is empty", async () => {
      assert.deepStrictEqual(await afterFrames(transport, requestThatEndsOn["an empty DATA frame"]), {
        events: ["end"],
        readableFlowing: null,
        readableEnded: true,
      });
    });

    // pause() holds back data, not the 'end' of a readable with nothing buffered.
    test("ends while its consumer has paused it, when no data is left", async () => {
      const hello = frame(F.DATA, 0, 1, Buffer.from("hello"));
      for (const frames of [
        requestThatEndsOn["a DATA frame"],
        [frame(F.HEADERS, END_HEADERS, 1, REQUEST), hello, frame(F.DATA, END_STREAM, 1)],
      ]) {
        const state = await afterFrames(transport, frames, (stream, events) => {
          stream.on("data", chunk => {
            events.push(`data: ${chunk}`);
            stream.pause();
          });
        });
        assert.deepStrictEqual(state, { events: ["data: hello", "end"], readableFlowing: false, readableEnded: true });
      }
    });
  });
}

describe("a respond() after an await whose HEADERS frame ends the stream leaves it open for the rest of the tick", () => {
  for (const [name, method, status, options] of [
    ["HEAD", "HEAD", 200, {}],
    ["204", "GET", 204, {}],
    ["endStream", "GET", 200, { endStream: true }],
  ] as const) {
    test(name, async () => {
      const server = http2.createServer();
      const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
      try {
        const opened = once(server, "stream");
        const req = client.request({ ":path": "/", ":method": method }).resume();
        const [stream] = (await opened) as [http2.ServerHttp2Stream];
        await waits["setImmediate"]();
        stream.respond({ ":status": status }, options);
        assert.strictEqual(stream.closed, false);
        const piped = new Promise(done => pipeline(Readable.from([]), stream, done));
        const [[headers]] = await Promise.all([once(req, "response"), piped]);
        assert.strictEqual(headers[":status"], status);
      } finally {
        client.destroy();
        server.close();
      }
    });
  }
});

describe("a session that ends in the tick in which a HEADERS frame ended a stream reaches that stream", () => {
  const request = [
    frame(
      F.HEADERS,
      END_HEADERS,
      1,
      hp([
        [":method", "POST"],
        [":scheme", "http"],
        [":path", "/"],
        [":authority", "a"],
      ]),
    ),
    frame(F.DATA, END_STREAM, 1, Buffer.from("body")),
  ];

  test("destroy() after sendTrailers()", async () => {
    const server = http2.createServer();
    const socket = net.connect(await listen(server), "127.0.0.1");
    try {
      const opened = once(server, "stream") as Promise<[http2.ServerHttp2Stream]>;
      const peer = rawPeer(socket, () => {});
      peer.send(request);
      const [[stream]] = await Promise.all([opened, peer.settled]);
      const outcome = once(stream, "close").catch(error => error.message);
      let destroyed = false;
      stream.on("wantTrailers", () => {
        stream.sendTrailers({ a: "b" });
        stream.session!.destroy(new Error("destroyed"));
        destroyed = stream.destroyed;
      });
      stream.respond({}, { waitForTrailers: true });
      stream.end();
      assert.deepStrictEqual([await outcome, destroyed], ["destroyed", true]);
    } finally {
      socket.destroy();
      server.close();
    }
  });

  test("a transport that is destroyed before respond()", async () => {
    const [socket, transport] = duplexPair();
    const session = http2.performServerHandshake(transport);
    const opened = once(session, "stream") as Promise<[http2.ServerHttp2Stream]>;
    const peer = rawPeer(socket, () => {});
    peer.send(request);
    const [[stream]] = await Promise.all([opened, peer.settled]);
    assert.strictEqual(String(stream.read(1)), "b");
    transport.destroy();
    stream.respond({}, { endStream: true });
    await Promise.all([once(stream, "close"), once(session, "close")]);
  });
});

describe("a request body that the peer's FIN cuts short is not taken for whole", () => {
  const codeOf = (error?: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;
  const sink = (write: Writable["_write"]) => new Writable({ highWaterMark: 1, write });
  const readers: Record<string, (stream: http2.ServerHttp2Stream) => Promise<unknown>> = {
    "pipeline()": stream =>
      new Promise(done =>
        pipeline(
          stream,
          sink((_chunk, _encoding, next) => next()),
          error => done(codeOf(error)),
        ),
      ),
    "pipeline() into a sink that stalls": stream =>
      new Promise(done =>
        pipeline(
          stream,
          sink(() => {}),
          error => done(codeOf(error)),
        ),
      ),
    "finished()": stream =>
      new Promise(done => finished(stream.resume(), { writable: false }, error => done(codeOf(error)))),
    "text()": stream => text(stream).catch(codeOf),
  };
  for (const [name, read] of Object.entries(readers)) {
    test(name, async () => {
      const server = http2.createServer();
      const socket = net.connect(await listen(server), "127.0.0.1");
      try {
        const opened = once(server, "stream");
        const peer = rawPeer(socket, () => {});
        peer.send([
          frame(
            F.HEADERS,
            END_HEADERS,
            1,
            hp([
              [":method", "POST"],
              [":scheme", "http"],
              [":path", "/"],
              [":authority", "a"],
            ]),
          ),
          frame(F.DATA, 0, 1, Buffer.from("partial")),
          frame(F.DATA, 0, 1, Buffer.from("more")),
        ]);
        const result = read((await opened)[0]);
        await peer.settled;
        socket.end();
        assert.strictEqual(await result, "ERR_STREAM_PREMATURE_CLOSE");
      } finally {
        socket.destroy();
        server.close();
      }
    });
  }
});

describe("a whole body in the buffer of a stream that closed without an error is read without one", () => {
  for (const [name, read] of Object.entries(lateReaders)) {
    test(`a response: ${name}`, { skip: skipsLateReader(name) }, async () => {
      const server = http2.createServer();
      server.on("stream", stream => {
        stream.resume();
        stream.respond({ ":status": 200 });
        stream.end("whole response");
      });
      const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
      try {
        const req = client.request({ ":method": "POST" });
        req.end("request");
        await once(req, "response");
        await until(req, () => req.closed);
        assert.deepStrictEqual(
          { rstCode: req.rstCode, destroyed: req.destroyed, buffered: req.readableLength },
          { rstCode: NGHTTP2_NO_ERROR, destroyed: false, buffered: "whole response".length },
        );
        assert.strictEqual(await read(req), "whole response");
      } finally {
        client.destroy();
        server.close();
      }
    });

    test(`a request: ${name}`, { skip: skipsLateReader(name) }, async () => {
      const server = http2.createServer();
      const { promise: result, resolve, reject } = Promise.withResolvers<string>();
      server.on("stream", async stream => {
        try {
          stream.pause();
          await until(stream, () => stream.readableLength >= "whole request".length);
          stream.respond({ ":status": 200 });
          stream.end();
          await until(stream, () => stream.closed);
          assert.deepStrictEqual(
            { rstCode: stream.rstCode, destroyed: stream.destroyed, buffered: stream.readableLength },
            { rstCode: NGHTTP2_NO_ERROR, destroyed: false, buffered: "whole request".length },
          );
          resolve(await read(stream));
        } catch (error) {
          reject(error);
        }
      });
      const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
      try {
        client.request({ ":method": "POST" }).end("whole request").resume();
        assert.strictEqual(await result, "whole request");
      } finally {
        client.destroy();
        server.close();
      }
    });
  }
});

// close() does not end the readable side of a stream that has an id: its reset does, or _destroy(). So the stream holds
// no end when close() returns. All but pipeline() read a premature close before end-of-stream waited for a buffered
// end as well: these hold the two together.
describe("a response body that close(code) cuts short is not taken for whole by a reader that comes after it", () => {
  for (const code of [NGHTTP2_NO_ERROR, NGHTTP2_CANCEL]) {
    for (const endStream of [true, false]) {
      for (const [name, read] of Object.entries(lateReaders)) {
        const title = `close(${code}) of a request whose writable side is ${endStream ? "finished" : "open"}, then ${name}`;
        // The 'finish' of the end() that close() makes resets this stream in the next tick, and that ends its readable
        // side before pipeline() looks at what end-of-stream told it. Node.js has reset the stream by then.
        const isTakenForWhole =
          !!process.versions.bun && code === NGHTTP2_NO_ERROR && !endStream && name === "pipeline()";
        test(title, { expectFailure: isTakenForWhole }, async () => {
          const srv = rawH2Server();
          const client = http2.connect(`http://127.0.0.1:${await listen(srv)}`);
          try {
            const req = client.request({ ":path": "/" }, { endStream });
            if (endStream) await once(req, "finish");
            await once(req, "response");
            await until(req, () => req.readableLength >= 600);
            req.close(code);
            assert.strictEqual(await codeOfLateRead(read(req)), "ERR_STREAM_PREMATURE_CLOSE");
          } finally {
            client.destroy();
            srv.close();
          }
        });
      }
    }
  }
});

// The reset of close() waits for 'finish' here. Node.js resets such a request at once, and drops what it has not sent.
describe("close() of a request whose write waits for the peer's window still ends the response for its reader", () => {
  const readers: Record<string, (stream: http2.ClientHttp2Stream) => Promise<unknown>> = {
    "'data' and 'end' listeners": stream =>
      once(
        stream.on("data", () => {}),
        "end",
      ),
    "pipe()": stream => once(stream.pipe(new Writable({ write: (_chunk, _encoding, next) => next() })), "finish"),
  };
  for (const [name, read] of Object.entries(readers)) {
    test(name, async () => {
      const server = http2.createServer();
      // Nothing reads the request, so the stream's window stays shut once the client has filled it.
      server.on("stream", stream => {
        stream.on("error", () => {});
        stream.respond({ ":status": 200 });
        stream.write("partial");
      });
      const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
      try {
        const req = client.request({ ":method": "POST" });
        req.on("error", () => {});
        req.write(Buffer.alloc(256 * 1024));
        await once(req, "response");
        const ended = read(req);
        await until(req, () => req.writableLength > 0);
        req.close();
        await ended;
      } finally {
        client.destroy();
        server.close();
      }
    });
  }
});

describe("a compat request", () => {
  test("is not aborted when a 204 answers it after an await", async () => {
    const aborted = Promise.withResolvers<boolean>();
    const server = http2.createServer(async (req, res) => {
      await waits["setImmediate"]();
      res.on("close", () => aborted.resolve(req.aborted));
      res.writeHead(204);
      res.end();
    });
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    try {
      client.request({ ":path": "/" }).resume();
      assert.strictEqual(await aborted.promise, false);
    } finally {
      client.destroy();
      server.close();
    }
  });
});

// Runs in a child process. A session created inside a test inherits the test runner's async context,
// which hides the caller's store from the stream's handlers.
test("a server stream's 'end' doesn't run in the AsyncLocalStorage store of the call that answered", async () => {
  const script = `
    const http2 = require("node:http2");
    const storage = new (require("node:async_hooks").AsyncLocalStorage)();
    const stores = {};
    const server = http2.createServer();
    server.on("stream", async stream => {
      stream.on("end", () => (stores.end = storage.getStore() ?? "none"));
      stream.on("finish", () => (stores.finish = storage.getStore() ?? "none"));
      stream.on("close", () => {
        console.log(JSON.stringify(stores));
        process.exit(0);
      });
      await new Promise(setImmediate);
      storage.run("answer", () => {
        stream.respond({ ":status": 200 });
        stream.end("ok");
      });
    });
    server.listen(0, "127.0.0.1", () => {
      http2.connect("http://127.0.0.1:" + server.address().port).request({ ":path": "/" }).resume();
    });
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ["-e", script]);
  assert.deepStrictEqual(JSON.parse(stdout), { end: "none", finish: "answer" });
});

// Over a duplexPair the trailers are dispatched before close(code) takes effect, on Node too.
for (const transport of transports) {
  test(`${transport}: a server stream that close(code) closed ignores trailers in the same write`, async () => {
    const upload = [
      frame(F.HEADERS, END_HEADERS, 1, REQUEST),
      frame(F.DATA, 0, 1, Buffer.from("hello")),
      frame(F.HEADERS, END_HEADERS | END_STREAM, 1, TRAILERS),
    ];
    const events = await serverStreamEvents(transport, upload, stream => {
      stream.on("data", () => stream.close(NGHTTP2_INTERNAL_ERROR));
    });
    assert.deepStrictEqual(events, [
      "aborted",
      ...(transport === "TCP" ? [] : ["end"]),
      "finish",
      "error:ERR_HTTP2_STREAM_ERROR",
      "close",
    ]);
  });
}

describe("a stream that errors after both halves have closed", () => {
  // write() after end() errors the stream, so it never emits 'end'.
  for (const [waitName, wait] of Object.entries(waits)) {
    test(`server: respond(), end() after ${waitName}, then write()`, async () => {
      const events = await serverStreamEvents(
        "TCP",
        requestThatEndsOn["HEADERS"],
        async stream => {
          await wait();
          stream.respond({ ":status": 200 });
          stream.end();
          stream.write("late");
        },
        withoutEnd,
      );
      assert.deepStrictEqual(events, ["finish", "error:ERR_STREAM_WRITE_AFTER_END", "close"]);
    });
  }

  test("client: end(), then write(), after a response that ended on HEADERS", async () => {
    const server = rawH2Server(sid => [frame(F.HEADERS, END_HEADERS | END_STREAM, sid, hp([[":status", "204"]]))]);
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    try {
      const req = client.request({ ":method": "POST", ":path": "/" });
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      record(req, events, withoutEnd);
      req.on("close", closed.resolve);
      await EventEmitter.once(req, "response");
      await waits["setImmediate"]();
      req.end();
      req.write("late");
      await closed.promise;
      assert.deepStrictEqual(events, ["finish", "error:ERR_STREAM_WRITE_AFTER_END", "close"]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  // request() ends a GET itself. The errored writable side never emits 'finish', so 'close' can't wait for it.
  test("client: write() on a GET that was made before 'connect'", async () => {
    const server = rawH2Server(sid => [frame(F.HEADERS, END_HEADERS | END_STREAM, sid, hp([[":status", "204"]]))]);
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    try {
      const req = client.request({ ":path": "/" });
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      record(req, events, withoutEnd);
      req.on("close", closed.resolve);
      req.resume();
      req.write("late");
      await closed.promise;
      assert.deepStrictEqual(events, ["error:ERR_STREAM_WRITE_AFTER_END", "close"]);
      assert.strictEqual(req.rstCode, NGHTTP2_NO_ERROR);
    } finally {
      client.destroy();
      server.close();
    }
  });
});

// respond() ends these responses itself, so the handler's write() comes after the end. Node emits 'error' for it.
test(
  "write() after respond() ended a HEAD, 204 or 304 response is dropped",
  { skip: !process.versions.bun },
  async () => {
    const script = `
    const http2 = require("node:http2");
    const waits = { none: fn => fn(), queueMicrotask, nextTick: process.nextTick, setImmediate };
    const server = http2.createServer();
    server.on("stream", (stream, headers) => {
      const [, wait, status] = headers[":path"].split("/");
      waits[wait](() => {
        stream.respond({ ":status": Number(status) });
        stream.write("body");
        stream.end();
      });
    });
    server.listen(0, "127.0.0.1", async () => {
      const client = http2.connect("http://127.0.0.1:" + server.address().port);
      const results = [];
      for (const wait of Object.keys(waits)) {
        for (const [method, status] of [["HEAD", 200], ["GET", 204], ["GET", 304], ["GET", 200]]) {
          const req = client.request({ ":method": method, ":path": "/" + wait + "/" + status });
          let line = wait + " " + method;
          req.on("response", headers => (line += " " + headers[":status"]));
          req.on("data", chunk => (line += " " + chunk));
          await new Promise(resolve => req.on("close", resolve));
          results.push(line + " rstCode " + req.rstCode);
        }
      }
      console.log(JSON.stringify(results));
      client.close();
      server.close();
    });
  `;
    const { stdout } = await promisify(execFile)(process.execPath, ["-e", script]);
    assert.deepStrictEqual(
      JSON.parse(stdout),
      ["none", "queueMicrotask", "nextTick", "setImmediate"].flatMap(wait => [
        `${wait} HEAD 200 rstCode 0`,
        `${wait} GET 204 rstCode 0`,
        `${wait} GET 304 rstCode 0`,
        `${wait} GET 200 body rstCode 0`,
      ]),
    );
  },
);

describe("a client stream whose response ends on a HEADERS frame", () => {
  const NO_CONTENT = hp([[":status", "204"]]);
  const responses = {
    "HEADERS": (sid: number) => [frame(F.HEADERS, END_HEADERS | END_STREAM, sid, NO_CONTENT)],
    "HEADERS before a CONTINUATION": (sid: number) => [
      frame(F.HEADERS, END_STREAM, sid, NO_CONTENT.subarray(0, 5)),
      frame(F.CONTINUATION, END_HEADERS, sid, NO_CONTENT.subarray(5)),
    ],
  };
  // The request stays open, so the stream is only half closed when the response ends.
  for (const [waitName, wait] of Object.entries(waits)) {
    test(`keeps 'end' for listeners that come after ${waitName}`, async () => {
      for (const [carrier, respond] of Object.entries(responses)) {
        const server = rawH2Server(respond);
        const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
        try {
          const req = client.request({ ":method": "POST", ":path": "/" });
          await EventEmitter.once(req, "response");
          await wait();
          const before = seen(req);
          if (!before.readableEnded) {
            const ended = EventEmitter.once(req, "end");
            req.resume();
            await ended;
          }
          assert.deepStrictEqual(before, untouched, `END_STREAM on ${carrier}`);
        } finally {
          client.destroy();
          server.close();
        }
      }
    });
  }

  test("emits no 'end' after close(code) when the closing HEADERS frame follows in the same write", async () => {
    const server = rawH2Server(sid => [
      Buffer.concat([
        frame(F.HEADERS, END_HEADERS, sid, hp([[":status", "200"]])),
        frame(F.DATA, 0, sid, Buffer.from("hello")),
        frame(F.HEADERS, END_HEADERS | END_STREAM, sid, hp([["x-trailer", "1"]])),
      ]),
    ]);
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    try {
      const req = client.request({ ":method": "POST", ":path": "/" });
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      record(req, events);
      req.on("close", closed.resolve);
      req.on("data", () => req.close(NGHTTP2_INTERNAL_ERROR));
      await closed.promise;
      assert.deepStrictEqual(events, ["aborted", "finish", "error:ERR_HTTP2_STREAM_ERROR", "close"]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  test("still ends and closes a pushed stream", async () => {
    const server = http2.createServer();
    server.on("stream", (stream: http2.ServerHttp2Stream) => {
      stream.on("error", () => {});
      stream.pushStream({ ":path": "/pushed" }, (err, pushed) => {
        assert.ifError(err);
        pushed.on("error", () => {});
        pushed.respond({ ":status": 204 }, { endStream: true });
      });
      answer(stream);
    });
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    try {
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      client.on("stream", pushed => {
        record(pushed, events);
        pushed.on("push", () => events.push("push"));
        pushed.on("close", closed.resolve);
        pushed.resume();
      });
      client
        .request({ ":path": "/" })
        .on("error", () => {})
        .resume();
      await closed.promise;
      assert.deepStrictEqual(events, ["push", "end", "close"]);
    } finally {
      client.destroy();
      server.close();
    }
  });
});

// Raw h2c server that sends `settings` as its SETTINGS payload and records the client's HEADERS, DATA
// and RST_STREAM frames by name. It answers every request but the first with 200 and END_STREAM.
// `finishFirst()` answers the first one.
function recordingServer(settings: Buffer, onRstStream?: (code: number) => void) {
  const PREFACE_LENGTH = 24;
  const RST_STREAM = 3;
  const names: Record<number, string> = { [F.DATA]: "DATA", [F.HEADERS]: "HEADERS", [RST_STREAM]: "RST_STREAM" };
  const frames: string[] = [];
  const ok = (id: number) => frame(F.HEADERS, END_HEADERS | END_STREAM, id, hp([[":status", "200"]]));
  let socket: net.Socket;
  const server = net.createServer(s => {
    socket = s;
    let buf = Buffer.alloc(0);
    let pre = false;
    s.on("error", () => {});
    s.write(frame(F.SETTINGS, 0, 0, settings));
    s.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (!pre) {
        if (buf.length < PREFACE_LENGTH) return;
        pre = true;
        buf = buf.subarray(PREFACE_LENGTH);
      }
      while (buf.length >= 9) {
        const len = buf.readUIntBE(0, 3);
        if (buf.length < 9 + len) break;
        const [t, fl] = [buf[3], buf[4]];
        const sid = buf.readUInt32BE(5) & 0x7fffffff;
        const pay = buf.subarray(9, 9 + len);
        buf = buf.subarray(9 + len);
        if (names[t]) frames.push(names[t]);
        if (t === F.SETTINGS && !(fl & 1)) s.write(frame(F.SETTINGS, 1, 0, Buffer.alloc(0)));
        else if (t === F.PING && !(fl & 1)) s.write(frame(F.PING, 1, 0, pay));
        else if (t === RST_STREAM) onRstStream?.(pay.readUInt32BE(0));
        else if ((t === F.HEADERS || t === F.DATA) && fl & END_STREAM && sid !== 1) s.write(ok(sid));
      }
    });
  });
  return { server, frames, finishFirst: () => socket.write(ok(1)) };
}
const maxConcurrentStreams = (n: number) => Buffer.from([0, 3, 0, 0, 0, n]);
const nextEvent = (emitter: NodeJS.EventEmitter, event: string) =>
  new Promise<void>(resolve => emitter.once(event, resolve));
const ping = (session: http2.ClientHttp2Session) =>
  new Promise<void>((resolve, reject) => session.ping(err => (err ? reject(err) : resolve())));

describe("close(code) on a request that waits for a stream slot", () => {
  const sent = ["HEADERS", "HEADERS", "DATA", "HEADERS"];
  const dropped = ["HEADERS", "HEADERS"];
  for (const [name, act, code, expected] of [
    ["close()", req => req.close(), NGHTTP2_NO_ERROR, dropped],
    ["close(CANCEL)", req => req.close(NGHTTP2_CANCEL), NGHTTP2_CANCEL, dropped],
    ["close(INTERNAL_ERROR)", req => req.close(NGHTTP2_INTERNAL_ERROR), NGHTTP2_INTERNAL_ERROR, dropped],
    ["write(body), close(CANCEL)", req => void (req.write("body"), req.close(NGHTTP2_CANCEL)), NGHTTP2_CANCEL, dropped],
    ["end(body), close(CANCEL)", req => void (req.end("body"), req.close(NGHTTP2_CANCEL)), NGHTTP2_CANCEL, dropped],
    ["end(), close()", req => void (req.end(), req.close()), NGHTTP2_NO_ERROR, dropped],
    // The reset waits for 'finish', so the request goes out first.
    ["end(body), close()", req => void (req.end("body"), req.close()), NGHTTP2_NO_ERROR, sent],
  ] as [string, (req: http2.ClientHttp2Stream) => void, number, string[]][]) {
    test(`${name} ${expected === sent ? "sends" : "doesn't send"} the request`, async () => {
      const { server, frames, finishFirst } = recordingServer(maxConcurrentStreams(1));
      const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
      try {
        await nextEvent(client, "remoteSettings");
        client.request({ ":path": "/first" }).resume();
        const req = client.request({ ":path": "/closed", ":method": "POST" });
        req.on("error", () => {});
        const closed = nextEvent(req, "close");
        act(req);
        const last = client.request({ ":path": "/last" }).resume();
        // The requests behind the first one must not move before its slot is free.
        await ping(client);
        finishFirst();
        await Promise.all([closed, nextEvent(last, "close")]);
        await ping(client);
        assert.deepStrictEqual(
          { rstCode: req.rstCode, frames: frames.filter(f => f !== "RST_STREAM") },
          { rstCode: code, frames: expected },
        );
        if (expected === dropped) assert.deepStrictEqual(frames, dropped);
      } finally {
        client.destroy();
        server.close();
      }
    });
  }
});

test("session.close() doesn't wait for a request that was destroyed while it waited for a stream slot", async () => {
  // No slot ever frees, so only the request leaving the queue can finish the close.
  const { server, frames } = recordingServer(maxConcurrentStreams(0));
  const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
  try {
    // An unacknowledged SETTINGS frame would finish the close on its own when the ACK arrives.
    await Promise.all([nextEvent(client, "remoteSettings"), nextEvent(client, "localSettings")]);
    const req = client.request({ ":path": "/" });
    const closed = Promise.all([nextEvent(req, "close"), nextEvent(client, "close")]);
    req.destroy();
    client.close();
    await closed;
    assert.deepStrictEqual(frames, []);
  } finally {
    client.destroy();
    server.close();
  }
});

test("a request that waited for a stream slot runs in its request() caller's async context", async () => {
  const als = new AsyncLocalStorage<string>();
  const server = http2.createServer({ settings: { maxConcurrentStreams: 1 } });
  server.on("stream", (stream: http2.ServerHttp2Stream) => {
    stream.resume();
    stream.on("end", () => {
      stream.respond({ ":status": 200 });
      stream.end("ok");
    });
  });
  const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
  try {
    await nextEvent(client, "remoteSettings");
    const stores: Record<string, (string | undefined)[]> = {};
    await Promise.all(
      ["alice", "bob", "carol"].map(user =>
        als.run(user, () => {
          const seen: (string | undefined)[] = (stores[user] = []);
          const req = client.request({ ":path": "/", ":method": "POST" });
          req.write("chunk", () => seen.push(als.getStore()));
          req.on("finish", () => seen.push(als.getStore()));
          req.on("response", () => seen.push(als.getStore()));
          req.end();
          return nextEvent(req.resume(), "close");
        }),
      ),
    );
    assert.deepStrictEqual(stores, {
      alice: ["alice", "alice", "alice"],
      bob: ["bob", "bob", "bob"],
      carol: ["carol", "carol", "carol"],
    });
  } finally {
    client.destroy();
    server.close();
  }
});

describe("close(code) with a reader that destroys the stream from 'aborted'", () => {
  const sink = () => new Writable({ write: (_chunk, _encoding, callback) => callback() });
  for (const [name, read] of [
    ["pipeline(stream, sink)", req => void pipeline(req, sink(), () => {})],
    ["on('aborted', () => stream.destroy())", req => void req.on("aborted", () => req.destroy())],
  ] as [string, (req: http2.ClientHttp2Stream) => void][]) {
    for (const code of [NGHTTP2_CANCEL, NGHTTP2_ENHANCE_YOUR_CALM]) {
      test(`${name}, close(${code})`, async () => {
        const { promise: rstStream, resolve: onRstStream } = Promise.withResolvers<number>();
        const { server } = recordingServer(Buffer.alloc(0), onRstStream);
        const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
        try {
          await nextEvent(client, "remoteSettings");
          const req = client.request({ ":path": "/", ":method": "POST" });
          req.on("error", () => {});
          let inAborted: number | undefined;
          req.on("aborted", () => (inAborted = req.rstCode));
          read(req);
          const closed = nextEvent(req, "close");
          req.close(code);
          await closed;
          assert.deepStrictEqual({ inAborted, atClose: req.rstCode }, { inAborted: code, atClose: code });
          // Node before nodejs/node#66314 writes no RST_STREAM at all here.
          if (process.versions.bun) assert.strictEqual(await rstStream, code);
        } finally {
          client.destroy();
          server.close();
        }
      });
    }
  }
});

// Both sessions run in this process, so the server answers close()'s END_STREAM inside the write of
// that frame and the client parses the response before close() returns.
describe("close(code) on a duplexPair() whose server answers END_STREAM right away", () => {
  for (const code of [NGHTTP2_NO_ERROR, NGHTTP2_CANCEL]) {
    test(`close(${code}) doesn't emit 'error'`, async () => {
      const [clientSide, serverSide] = duplexPair();
      const server = http2.createServer();
      server.on("stream", (stream: http2.ServerHttp2Stream) => {
        stream.on("error", () => {});
        // The request has no DATA, so the first 'readable' is its EOF.
        stream.on("readable", () => {
          while (stream.read() !== null);
          if (stream.headersSent) return;
          stream.respond({ ":status": 200 });
          stream.end("ok");
        });
      });
      server.emit("connection", serverSide);
      const client = http2.connect("http://localhost", { createConnection: () => clientSide });
      try {
        const events: string[] = [];
        const { promise: settled, resolve, reject } = Promise.withResolvers<void>();
        client.on("error", reject);
        const opened = nextEvent(server, "stream");
        const req = client.request({ ":method": "POST", ":path": "/" });
        await opened;
        req.on("error", err => {
          events.push("error:" + (err as NodeJS.ErrnoException).code);
          // This error can leave the stream open, with no 'close'.
          resolve();
        });
        req.on("close", () => {
          events.push("close:" + req.rstCode);
          resolve();
        });
        req.resume();
        req.close(code);
        await settled;
        assert.deepStrictEqual(events, ["close:" + code]);
      } finally {
        client.destroy();
        server.close();
      }
    });
  }
});

// A raw HTTP/2 peer on one end of a transport. It sends its SETTINGS at once (`settingsFirst`) or one turn of
// the loop after the client preface, and it answers each request with a 200 that ends the stream. It holds the
// answers until it has the client's GOAWAY, so when a request has its response, the returned array has every
// frame up to both: "SETTINGS", "GOAWAY", "HEADERS#1", "DATA#1:hello" (a whole body). With `oneStreamAtATime`
// it announces that limit, and refuses a request that comes while another one is open.
function answeringPeer(socket: Duplex, { settingsFirst = false, oneStreamAtATime = false } = {}): string[] {
  const frames: string[] = [];
  const bodies = new Map<number, string>();
  const waiting: number[] = [];
  const settings = frame(F.SETTINGS, 0, 0, oneStreamAtATime ? Buffer.from([0, 3, 0, 0, 0, 1]) : undefined);
  let buf = Buffer.alloc(0);
  let preface = false;
  let sentSettings = false;
  let goaway = false;
  let open = 0;
  const sendSettings = () => {
    socket.write(settings);
    sentSettings = true;
    readFrames();
  };
  const answer = (id: number) => {
    if (oneStreamAtATime && open > 0) return void socket.write(frame(F.RST_STREAM, 0, id, Buffer.from([0, 0, 0, 7])));
    open++;
    // In the next turn of the loop, so the requests of one read count as open together.
    setImmediate(() => {
      open--;
      socket.write(frame(F.HEADERS, END_STREAM | END_HEADERS, id, Buffer.from([0x88])));
    });
  };
  // An answer to a client that's gone fails with EPIPE.
  socket.on("error", () => {});
  socket.on("end", () => socket.end());
  socket.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    if (!preface) {
      if (buf.length < PREFACE.length) return;
      preface = true;
      buf = buf.subarray(PREFACE.length);
      if (!settingsFirst) setImmediate(sendSettings);
    }
    readFrames();
  });
  function readFrames() {
    // SETTINGS has to be the peer's first frame.
    while (preface && sentSettings && buf.length >= 9) {
      const len = buf.readUIntBE(0, 3);
      if (buf.length < 9 + len) break;
      const type = buf[3];
      // Flag 0x1 is END_STREAM on DATA and HEADERS, and ACK on SETTINGS.
      const flagged = (buf[4] & 0x1) !== 0;
      const id = buf.readUInt32BE(5) & 0x7fffffff;
      const payload = buf.subarray(9, 9 + len);
      buf = buf.subarray(9 + len);
      if (type === F.DATA) {
        bodies.set(id, (bodies.get(id) ?? "") + payload.toString("latin1"));
        if (flagged) frames.push(`DATA#${id}:${bodies.get(id)}`);
      } else if (type === F.HEADERS) frames.push(`HEADERS#${id}`);
      else if (type === F.SETTINGS && !flagged) {
        frames.push("SETTINGS");
        socket.write(frame(F.SETTINGS, ACK, 0));
      } else if (type === F.GOAWAY) {
        frames.push("GOAWAY");
        goaway = true;
        for (const held of waiting.splice(0)) answer(held);
      }
      if ((type === F.DATA || type === F.HEADERS) && flagged) {
        if (goaway) answer(id);
        else waiting.push(id);
      }
    }
  }
  if (settingsFirst) sendSettings();
  return frames;
}
// The first GOAWAY and the stream frames, in the order of the wire. node sends a second GOAWAY when its session ends.
const fromClose = (frames: string[]) => frames.filter((f, i) => f.includes("#") || i === frames.indexOf("GOAWAY"));

// Records what a request emits: "response:200", "end", "error:ERR_...", "close:<rstCode>".
function watchRequest(req: http2.ClientHttp2Stream): string[] {
  const events: string[] = [];
  req.on("response", headers => events.push(`response:${headers[":status"]}`));
  req.on("end", () => events.push("end"));
  req.on("error", e => events.push(`error:${(e as NodeJS.ErrnoException).code}`));
  req.on("close", () => events.push(`close:${req.rstCode}`));
  req.resume();
  return events;
}
const answered = ["response:200", "end", "close:0"];

const connectedTransports = ["net.Socket", "tls.TLSSocket", "TLSSocket over duplexPair"] as const;
const keys = new URL("../test/fixtures/keys/", import.meta.url);
const tlsPeerOptions = () => ({
  key: fs.readFileSync(new URL("agent1-key.pem", keys)),
  cert: fs.readFileSync(new URL("agent1-cert.pem", keys)),
  ALPNProtocols: ["h2"],
});
const tlsClientOptions = { ALPNProtocols: ["h2"], rejectUnauthorized: false };

// Gives the client end of a transport that's connected already. An answeringPeer has the other end.
async function connectedTransport(
  transport: (typeof connectedTransports)[number],
  peerOptions: Parameters<typeof answeringPeer>[1],
): Promise<{ socket: Duplex; frames: Promise<string[]>; close: () => void }> {
  if (transport === "TLSSocket over duplexPair") {
    const [clientSide, peerSide] = duplexPair();
    const frames = answeringPeer(new tls.TLSSocket(peerSide, { isServer: true, ...tlsPeerOptions() }), peerOptions);
    const socket = tls.connect({ socket: clientSide, ...tlsClientOptions });
    await EventEmitter.once(socket, "secureConnect");
    return { socket, frames: Promise.resolve(frames), close() {} };
  }
  const peer = Promise.withResolvers<string[]>();
  const onConnection = (peerSide: Duplex) => peer.resolve(answeringPeer(peerSide, peerOptions));
  const server =
    transport === "net.Socket" ? net.createServer(onConnection) : tls.createServer(tlsPeerOptions(), onConnection);
  const port = await listen(server);
  const socket =
    transport === "net.Socket"
      ? net.connect(port, "127.0.0.1")
      : tls.connect({ port, host: "127.0.0.1", ...tlsClientOptions });
  await EventEmitter.once(socket, transport === "net.Socket" ? "connect" : "secureConnect");
  return { socket, frames: peer.promise, close: () => void server.close() };
}

// Makes a client session on a connected transport and runs `act` in the tick of connect(). Resolves when the
// session has closed, with what `act` returned and with the frames that the answeringPeer got.
async function inTheTickOfConnect<T>(
  transport: (typeof connectedTransports)[number],
  act: (session: http2.ClientHttp2Session) => T,
  peerOptions: Parameters<typeof answeringPeer>[1] = {},
): Promise<{ result: T; frames: string[] }> {
  const { socket, frames, close } = await connectedTransport(transport, peerOptions);
  try {
    // With `settingsFirst`, the peer's SETTINGS is in the socket's read buffer when connect() runs.
    while (peerOptions.settingsFirst && socket.readableLength === 0) await new Promise(setImmediate);
    const closed = Promise.withResolvers<void>();
    const session = http2.connect("http://localhost", { createConnection: () => socket });
    session.on("error", closed.reject);
    session.on("close", closed.resolve);
    const result = act(session);
    await closed.promise;
    return { result, frames: await frames };
  } finally {
    close();
  }
}

// The peer sends its SETTINGS after it has the client preface, so the client hasn't read it when the session connects.
for (const transport of connectedTransports) {
  describe(`a request made in the tick of connect() on a connected ${transport}`, () => {
    test("is answered when close() follows it", async () => {
      const { result: events, frames } = await inTheTickOfConnect(transport, session => {
        const events = watchRequest(session.request({ ":path": "/" }));
        session.close();
        return events;
      });
      assert.deepStrictEqual({ events, sent: fromClose(frames) }, { events: answered, sent: ["GOAWAY", "HEADERS#1"] });
    });

    test("sends its body when close() follows it", async () => {
      const { result: events, frames } = await inTheTickOfConnect(transport, session => {
        const req = session.request({ ":path": "/", ":method": "POST" });
        const events = watchRequest(req);
        req.end("hello");
        session.close();
        return events;
      });
      assert.deepStrictEqual(
        { events, sent: fromClose(frames) },
        { events: answered, sent: ["GOAWAY", "HEADERS#1", "DATA#1:hello"] },
      );
    });

    test("is answered along with a second one when close() follows them", async () => {
      const { result, frames } = await inTheTickOfConnect(transport, session => {
        const first = watchRequest(session.request({ ":path": "/first" }));
        const second = watchRequest(session.request({ ":path": "/second" }));
        session.close();
        return { first, second };
      });
      assert.deepStrictEqual(
        { ...result, sent: fromClose(frames) },
        { first: answered, second: answered, sent: ["GOAWAY", "HEADERS#1", "HEADERS#3"] },
      );
    });

    test("is sent before the 'connect' listeners run, so close() in one waits for it", async () => {
      const { result, frames } = await inTheTickOfConnect(transport, session => {
        const req = session.request({ ":path": "/" });
        const result = { events: watchRequest(req), pendingAtConnect: true, idAtConnect: 0 };
        session.on("connect", () => {
          result.pendingAtConnect = req.pending;
          result.idAtConnect = req.id!;
          session.close();
        });
        return result;
      });
      assert.deepStrictEqual(
        { ...result, sent: fromClose(frames) },
        {
          events: answered,
          pendingAtConnect: false,
          idAtConnect: 1,
          // node's GOAWAY overtakes the HEADERS frame that it has queued.
          sent: process.versions.bun ? ["HEADERS#1", "GOAWAY"] : ["GOAWAY", "HEADERS#1"],
        },
      );
    });

    test("keeps the code of its own close(code) when close() follows it", async () => {
      const { result: events } = await inTheTickOfConnect(transport, session => {
        const req = session.request({ ":path": "/" });
        const events = watchRequest(req);
        req.close(NGHTTP2_CANCEL);
        session.close();
        return events;
      });
      // node only emits 'end' when it read the peer's SETTINGS before the reset.
      assert.deepStrictEqual(
        events.filter(event => event !== "end"),
        [`close:${NGHTTP2_CANCEL}`],
      );
    });
  });
}

test("requests made in the tick of connect() keep to a stream limit that was read before it, when close() follows them", async () => {
  const { result, frames } = await inTheTickOfConnect(
    "net.Socket",
    session => {
      const requests = ["/first", "/second", "/third"].map(path => watchRequest(session.request({ ":path": path })));
      session.close();
      return requests;
    },
    { settingsFirst: true, oneStreamAtATime: true },
  );
  assert.deepStrictEqual(
    { result, sent: fromClose(frames) },
    { result: [answered, answered, answered], sent: ["GOAWAY", "HEADERS#1", "HEADERS#3", "HEADERS#5"] },
  );
});

// http2.createServer() refuses a stream that opens after the client's GOAWAY, which is the order node sends them in.
test(
  "http2.createServer() answers a request made in the tick of connect() when the connect() listener calls close()",
  { skip: !process.versions.bun },
  async () => {
    const server = http2.createServer((req, res) => res.end("ok"));
    const port = await listen(server as unknown as net.Server);
    try {
      const socket = net.connect(port, "127.0.0.1");
      await EventEmitter.once(socket, "connect");
      const closed = Promise.withResolvers<void>();
      const session = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => socket }, () =>
        session.close(),
      );
      session.on("error", closed.reject);
      session.on("close", closed.resolve);
      const events = watchRequest(session.request({ ":path": "/" }));
      await closed.promise;
      assert.deepStrictEqual(events, answered);
    } finally {
      server.close();
    }
  },
);

// The contrast: this request waits for the socket to connect, so close() rejects it.
test("close() rejects a request made while the socket of createConnection() is still connecting", async () => {
  const peer = Promise.withResolvers<string[]>();
  const server = net.createServer(peerSide => peer.resolve(answeringPeer(peerSide)));
  const port = await listen(server);
  try {
    const closed = Promise.withResolvers<void>();
    const session = http2.connect("http://localhost", { createConnection: () => net.connect(port, "127.0.0.1") });
    session.on("error", closed.reject);
    session.on("close", closed.resolve);
    const req = session.request({ ":path": "/" });
    const state = { connecting: session.connecting, pending: req.pending };
    const events = watchRequest(req);
    session.close();
    await closed.promise;
    assert.deepStrictEqual(
      { state, events, sent: (await peer.promise).filter(f => f.includes("#")) },
      {
        state: { connecting: true, pending: true },
        // node resets the stream with INTERNAL_ERROR, Bun with REFUSED_STREAM.
        events: ["error:ERR_HTTP2_GOAWAY_SESSION", process.versions.bun ? "close:7" : "close:2"],
        sent: [],
      },
    );
  } finally {
    server.close();
  }
});

if (typeof Bun !== "undefined") {
  const node = Bun.which("node");
  // Alpine's node segfaults at a random point of this file (alpine 3.23 aarch64, on main too), and
  // the CI runner fails a file for any new core dump, whichever process wrote it. The glibc, macOS
  // and Windows lanes keep the cross-check.
  const isMusl =
    process.platform === "linux" &&
    !(process.report.getReport() as { header: { glibcVersionRuntime?: string } }).header.glibcVersionRuntime;
  // Node runs this file in parallel with Bun, so the test only waits for the result.
  const runOnNode = () =>
    Bun.spawn({
      cmd: [node as string, "--test", import.meta.filename],
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
  let run: ReturnType<typeof runOnNode> | undefined;
  let output: Promise<string[]> | undefined;
  before(() => {
    if (!node || isMusl) return;
    run = runOnNode();
    output = Promise.all([run.stdout.text(), run.stderr.text()]);
  });
  after(() => run?.kill());
  describe("Node.js compatibility", () => {
    test("tests should run on node.js", { skip: !node || isMusl }, async () => {
      const [stdout, stderr] = await output!;
      assert.strictEqual(await run!.exited, 0, stdout + stderr);
    });
  });
}
