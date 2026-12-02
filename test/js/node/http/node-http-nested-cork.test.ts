import { runEventLoopUntil } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { isWindows, tempDir } from "harness";
import { once } from "node:events";
import { createServer } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";

// Security test: with two cork slots that can be stolen/evicted, a bug in slot
// bookkeeping could cause bytes meant for socket A to land in socket B's
// response. An attacker could receive another user's data.
//
// These tests are adversarial: they deliberately interleave writes across many
// concurrent requests using every yield primitive (microtask, macrotask, mixed)
// to maximize slot churn. Every chunk is tagged [reqId:chunkIdx] and responses
// are validated byte-for-byte so a single foreign byte fails the test.
//
// All cases run in-process and concurrently, so every server's sockets compete
// for the same two per-loop cork slots.

const N = 32;
const CHUNKS = 8;

// Chain-await barrier: each incoming request resolves the previous request's
// promise, so handlers resume via microtask while a newer request holds a cork
// slot. Returns a fresh barrier per server so concurrent tests don't interfere.
function makeChainAwait() {
  let pending: PromiseWithResolvers<void> | undefined;
  let count = 0;
  return async function chainAwait() {
    count++;
    if (pending) {
      const p = pending;
      pending = Promise.withResolvers();
      p.resolve();
    } else {
      pending = Promise.withResolvers();
    }
    if (count === N) pending.resolve();
    await pending.promise;
  };
}

// Mixed yield: alternates microtask and macrotask to hit both the
// drainMicrotasks path and the event loop tick path. Awaiting a non-thenable
// is a pure microtask; Bun.sleep(0) is a macrotask; the third arm doubles the
// microtask to widen the resume window.
async function yieldMixed(c: number) {
  if (c % 3 === 0) return await 42;
  if (c % 3 === 1) return await Bun.sleep(0);
  await 42;
  await 42;
}

function expectedBody(i: number, pad = "") {
  let s = "";
  for (let c = 0; c < CHUNKS; c++) s += `[${i}:${c}]${pad}`;
  return s + `[${i}:end]`;
}

type Result = { i: number; header: string | null; body: string };

async function validate(makeUrl: (i: number) => string, pad = "") {
  const results: Result[] = await Promise.all(
    Array.from({ length: N }, async (_, i) => {
      const r = await fetch(makeUrl(i));
      return { i, header: r.headers.get("x-id"), body: await r.text() };
    }),
  );
  // One structural assertion so a single foreign byte anywhere fails with a
  // diff that names the offending request.
  expect(results).toEqual(Array.from({ length: N }, (_, i) => ({ i, header: String(i), body: expectedBody(i, pad) })));
}

async function withNodeServer(
  handler: (req: import("http").IncomingMessage, res: import("http").ServerResponse) => void,
  fn: (port: number) => Promise<void>,
) {
  const server = createServer(handler);
  server.listen(0);
  await once(server, "listening");
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    server.close();
  }
}

describe.concurrent("cork buffer: no cross-socket data bleed", () => {
  // Attack 1: write, yield, write — slot held with data across yield.
  // Another request resumes during the yield and tries to steal/use our slot.
  test("node:http — write then mixed yield then write (slot held with data)", async () => {
    const chainAwait = makeChainAwait();
    await withNodeServer(
      async (req, res) => {
        const id = req.url!.slice(1);
        await chainAwait();
        res.writeHead(200, { "x-id": id });
        for (let c = 0; c < CHUNKS; c++) {
          res.write(`[${id}:${c}]`);
          await yieldMixed(c);
        }
        res.end(`[${id}:end]`);
      },
      port => validate(i => `http://127.0.0.1:${port}/${i}`),
    );
  });

  // Attack 2: yield BEFORE each write. Our slot is empty (stealable) at every
  // yield point, then we try to write after someone may have taken it.
  test("node:http — yield then write (empty slot stolen, must re-acquire)", async () => {
    const chainAwait = makeChainAwait();
    await withNodeServer(
      async (req, res) => {
        const id = req.url!.slice(1);
        await chainAwait();
        res.writeHead(200, { "x-id": id });
        for (let c = 0; c < CHUNKS; c++) {
          await yieldMixed(c);
          res.write(`[${id}:${c}]`);
        }
        res.end(`[${id}:end]`);
      },
      port => validate(i => `http://127.0.0.1:${port}/${i}`),
    );
  });

  // Attack 3: rapid microtask churn — every chunk yields twice via await 42.
  // Maximizes the number of slot-steal opportunities per request.
  test("node:http — double microtask between every chunk", async () => {
    const chainAwait = makeChainAwait();
    await withNodeServer(
      async (req, res) => {
        const id = req.url!.slice(1);
        await chainAwait();
        res.writeHead(200, { "x-id": id });
        for (let c = 0; c < CHUNKS; c++) {
          res.write(`[${id}:${c}]`);
          await 42;
          await 42;
        }
        res.end(`[${id}:end]`);
      },
      port => validate(i => `http://127.0.0.1:${port}/${i}`),
    );
  });

  // Attack 4: write several chunks, yield, write more. Tests that partial
  // buffered data survives slot eviction and doesn't leak into the evictor.
  test("node:http — burst write, yield, burst write", async () => {
    const chainAwait = makeChainAwait();
    await withNodeServer(
      async (req, res) => {
        const id = req.url!.slice(1);
        await chainAwait();
        res.writeHead(200, { "x-id": id });
        const half = CHUNKS >> 1;
        for (let c = 0; c < half; c++) res.write(`[${id}:${c}]`);
        await Bun.sleep(0);
        for (let c = half; c < CHUNKS; c++) res.write(`[${id}:${c}]`);
        res.end(`[${id}:end]`);
      },
      port => validate(i => `http://127.0.0.1:${port}/${i}`),
    );
  });

  // Attack 5: Bun.serve buffered Response — the whole body is one string,
  // but the interleaved awaits before returning stress slot allocation for
  // the headers + body write.
  test("Bun.serve — buffered Response with await before return", async () => {
    const chainAwait = makeChainAwait();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const id = new URL(req.url).pathname.slice(1);
        await chainAwait();
        await 42;
        await Bun.sleep(0);
        return new Response(expectedBody(+id), { headers: { "x-id": id } });
      },
    });
    await validate(i => `http://127.0.0.1:${server.port}/${i}`);
  });

  // Attack 6: type:"direct" with write+yield per chunk. Direct streams write
  // straight to the socket via the cork path.
  test('Bun.serve — type:"direct" write then mixed yield', async () => {
    const chainAwait = makeChainAwait();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const id = new URL(req.url).pathname.slice(1);
        await chainAwait();
        return new Response(
          new ReadableStream({
            type: "direct",
            async pull(ctrl) {
              for (let c = 0; c < CHUNKS; c++) {
                ctrl.write(`[${id}:${c}]`);
                await yieldMixed(c);
              }
              ctrl.write(`[${id}:end]`);
              await ctrl.end();
            },
          }),
          { headers: { "x-id": id } },
        );
      },
    });
    await validate(i => `http://127.0.0.1:${server.port}/${i}`);
  });

  // Attack 7: type:"direct" yield then write. Slot is empty at yield, we must
  // re-cork before each write.
  test('Bun.serve — type:"direct" yield then write', async () => {
    const chainAwait = makeChainAwait();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const id = new URL(req.url).pathname.slice(1);
        await chainAwait();
        return new Response(
          new ReadableStream({
            type: "direct",
            async pull(ctrl) {
              for (let c = 0; c < CHUNKS; c++) {
                await yieldMixed(c);
                ctrl.write(`[${id}:${c}]`);
              }
              ctrl.write(`[${id}:end]`);
              await ctrl.end();
            },
          }),
          { headers: { "x-id": id } },
        );
      },
    });
    await validate(i => `http://127.0.0.1:${server.port}/${i}`);
  });

  // Attack 8: type:"direct" burst + flush + yield + burst. Explicit flush
  // mid-stream exercises the uncork/recork path.
  test('Bun.serve — type:"direct" burst, flush, yield, burst', async () => {
    const chainAwait = makeChainAwait();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const id = new URL(req.url).pathname.slice(1);
        await chainAwait();
        return new Response(
          new ReadableStream({
            type: "direct",
            async pull(ctrl) {
              const half = CHUNKS >> 1;
              for (let c = 0; c < half; c++) ctrl.write(`[${id}:${c}]`);
              await ctrl.flush();
              await Bun.sleep(0);
              for (let c = half; c < CHUNKS; c++) ctrl.write(`[${id}:${c}]`);
              ctrl.write(`[${id}:end]`);
              await ctrl.end();
            },
          }),
          { headers: { "x-id": id } },
        );
      },
    });
    await validate(i => `http://127.0.0.1:${server.port}/${i}`);
  });

  // Attack 9: async generator with mixed yields — every other chunk uses a
  // different yield primitive.
  test("Bun.serve — async generator mixed yield per chunk", async () => {
    const chainAwait = makeChainAwait();
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        const id = new URL(req.url).pathname.slice(1);
        await chainAwait();
        async function* gen() {
          for (let c = 0; c < CHUNKS; c++) {
            yield `[${id}:${c}]`;
            await yieldMixed(c);
          }
          yield `[${id}:end]`;
        }
        return new Response(gen(), { headers: { "x-id": id } });
      },
    });
    await validate(i => `http://127.0.0.1:${server.port}/${i}`);
  });

  // Attack 10: node:http with large chunks near the 16KB cork buffer boundary.
  // If offset math is wrong, a large chunk could overflow into the adjacent
  // slot's buffer.
  test("node:http — large chunks near cork buffer boundary", async () => {
    // ~2KB per chunk * 8 chunks = ~16KB total, hovering at cork buffer size
    const pad = Buffer.alloc(2000, 0x2e).toString(); // "."
    const chainAwait = makeChainAwait();
    await withNodeServer(
      async (req, res) => {
        const id = req.url!.slice(1);
        await chainAwait();
        res.writeHead(200, { "x-id": id });
        for (let c = 0; c < CHUNKS; c++) {
          res.write(`[${id}:${c}]${pad}`);
          await 42;
        }
        res.end(`[${id}:end]`);
      },
      port => validate(i => `http://127.0.0.1:${port}/${i}`, pad),
    );
  });
});

describe.each(["tcp", ...(isWindows ? [] : ["unix"])])(
  "keeps the order of the wire while a listener runs the event loop (%s)",
  transport => {
    const get = (path: string, headers = "") => `GET ${path} HTTP/1.1\r\nHost: x\r\n${headers}\r\n`;
    const post = (path: string, framing: string) => `POST ${path} HTTP/1.1\r\nHost: x\r\n${framing}\r\n\r\n`;
    const chunked = "Transfer-Encoding: chunked";
    const length = "Content-Length: 4";
    const upgrade = get("/upgrade", "Connection: Upgrade\r\nUpgrade: x\r\n");

    const dispatched: string[] = [];

    /** What the server got, once that is `count` things or its socket has closed. */
    async function run(
      first: string,
      meanwhile: (client: Socket, other: Socket) => Promise<unknown> | void,
      count: number,
    ) {
      using dir = tempDir("node-http-wire-order", {});
      const seen: string[] = [];
      dispatched.length = 0;
      const done = Promise.withResolvers<void>();
      const waited = Promise.withResolvers<void>();
      const note = (what: string) => void (seen.push(what) === count && done.resolve());
      await using server = createServer((req, res) => {
        if (req.url === "/probe") return void req.resume().on("end", () => res.end());
        dispatched.push(req.url!);
        if (req.url === "/waits") {
          req.socket.on("close", () => setImmediate(done.resolve));
          if (!meanwhile(client, other)) other.write(get("/probe"));
          // A round trip on another connection. The server has been through everything the client sent before it.
          runEventLoopUntil(Promise.race([once(other, "data"), once(other, "close")]));
          waited.resolve();
        }
        let body = "";
        req.on("data", chunk => (body += chunk)).on("error", () => {});
        req.on("end", () => (res.end(), note(req.method + req.url! + body)));
      });
      server.on("upgrade", (_, socket, head) => {
        note("head " + head);
        socket.on("data", data => (note("data " + data), socket.destroy()));
      });
      server.on("clientError", (error: NodeJS.ErrnoException, socket) => {
        if (error.code !== "ECONNRESET") note(error.code!);
        socket.destroy();
      });
      const unix = join(String(dir), "s.sock");
      await once(transport === "unix" ? server.listen(unix) : server.listen(0, "127.0.0.1"), "listening");
      const open = () =>
        transport === "unix" ? connect(unix) : connect((server.address() as AddressInfo).port, "127.0.0.1");
      const [client, other] = [open().on("error", () => {}), open().on("error", done.reject)];
      try {
        await Promise.all([once(client.resume(), "connect"), once(other, "connect")]);
        client.write(first);
        await Promise.all([done.promise, waited.promise]);
        return seen;
      } finally {
        client.destroy();
        other.destroy();
        server.closeAllConnections();
      }
    }

    test.each([
      ["a request", get("/waits") + get("/2"), get("/3"), ["GET/waits", "GET/2", "GET/3"]],
      ["the rest of a head", get("/waits") + get("/2").slice(0, 9), get("/2").slice(9), ["GET/waits", "GET/2"]],
      ["the rest of the body", post("/waits", length) + "12", "34" + get("/2"), ["POST/waits1234", "GET/2"]],
      ["a chunked body", post("/waits", chunked), "4\r\n1234\r\n0\r\n\r\n", ["POST/waits1234"]],
      ["bytes for an upgrade", get("/waits") + upgrade + "a", "b", ["GET/waits", "data b", "head a"]],
    ])("and gets %s", async (_, first, later, expected) => {
      const seen = await run(first, client => void client.write(later), expected.length);
      expect(first.includes(upgrade) ? seen.sort() : seen).toEqual(expected);
    });

    test.each([
      ["end()", post("/waits", length) + "1234", (client: Socket) => void client.end()],
      [
        "the body and destroy()",
        post("/waits", length),
        (client: Socket) => (client.write("1234"), void client.destroy()),
      ],
    ])("and gets %s", async (_, first, meanwhile) => {
      expect(await run(first, meanwhile, 1)).toEqual(["POST/waits1234"]);
    });

    test.skipIf(transport === "unix")("and gets a request and a reset", async () => {
      const reset = (client: Socket) => (client.write(get("/3")), void client.resetAndDestroy());
      await run(get("/waits") + get("/2"), reset, 3);
      expect(["/waits", "/waits,/2", "/waits,/2,/3"]).toContain(dispatched.join());
    });

    test.each(["0\r\n\r\n", "0\r\na: b\r\n\r\n"])("and another connection ends a chunked request: %j", async end => {
      const first = get("/waits") + "UNLOCK /2 HTTP/1.1\r\nHost: x\r\n\r\n";
      const seen = await run(first, async (_, other) => void other.write(post("/probe", chunked) + end), 2);
      expect(seen).toEqual(["GET/waits", "UNLOCK/2"]);
    });
  },
);
