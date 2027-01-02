// Tests RFC 7692 negotiation and the dedicated compressor sizes of Bun.serve's
// `perMessageDeflate`. The client is a raw TCP socket that does its own framing.
import { serve } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, forEachLine, isASAN, tempDir } from "harness";
import path from "node:path";
import { constants, createInflateRaw, deflateRawSync, inflateRawSync } from "node:zlib";
import { Engine } from "../../node/zlib/zlib-golden/engine";
import { Bits, fixed, stored } from "../../node/zlib/zlib-golden/write";
import { type Frame, OP, RawClient, showFrame } from "../../web/websocket/raw-peer";

type Compress = "shared" | "dedicated" | `${3 | 4 | 8 | 16 | 32 | 64 | 128 | 256}KB`;

// Deterministic pseudo-random text: the same `n` always returns the same text.
// When it's sent twice, the second copy needs an LZ77 distance of `n` to back-reference the first.
function pseudoRandomText(n: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let state = 777;
  const out = Buffer.alloc(n);
  for (let i = 0; i < n; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = alphabet.charCodeAt(state >>> 26);
  }
  return out.toString("latin1");
}

// Inflates one permessage-deflate payload with no prior context. Throws if the
// payload back-references an earlier message.
function inflateWithoutContext(payload: Buffer): Buffer {
  return inflateRawSync(Buffer.concat([payload, Buffer.from([0x00, 0x00, 0xff, 0xff])]), {
    finishFlush: constants.Z_SYNC_FLUSH,
  });
}

// Inflates one payload and reports whether the deflate stream ended. Only a BFINAL=1 block ends it.
function inflateAndCheckEnd(payload: Buffer): { text: string; ended: boolean } {
  const input = Buffer.concat([payload, Buffer.from([0x00, 0x00, 0xff, 0xff])]);
  const { buffer, engine } = inflateRawSync(input, { finishFlush: constants.Z_SYNC_FLUSH, info: true });
  // zlib stops reading at the end of the stream, so it leaves the trailing bytes unread.
  return { text: buffer.toString(), ended: engine.bytesWritten < input.length };
}

interface Peer {
  extensions: string | undefined;
  // Asks the server to send pseudoRandomText(n) compressed and returns the frame.
  request(n: number): Promise<Frame>;
  // Same, but sends an already compressed request.
  requestCompressed(payload: Buffer): Promise<Frame>;
  // Asks the server to publish pseudoRandomText(n) compressed to every peer.
  publish(n: number): void;
  readFrame(): Promise<Frame>;
  close(): void;
}

// On the message "n" the server replies with pseudoRandomText(n), compressed.
// On "publish n" it publishes that text to every subscriber.
function startServer(perMessageDeflate: boolean | { compress: Compress; decompress: boolean | Compress }) {
  const server = serve({
    port: 0,
    fetch(req, server) {
      if (server.upgrade(req)) return;
      return new Response("upgrade failed", { status: 400 });
    },
    websocket: {
      perMessageDeflate,
      open(ws) {
        ws.subscribe("all");
      },
      message(ws, message) {
        const text = String(message);
        if (text.startsWith("publish ")) {
          server.publish("all", pseudoRandomText(Number(text.slice("publish ".length))), true);
          return;
        }
        ws.send(pseudoRandomText(Number(text)), true);
      },
    },
  });
  return server;
}

async function connect(server: ReturnType<typeof startServer>, offer: string): Promise<Peer> {
  const client = await RawClient.upgrade(server.port, { headers: { "Sec-WebSocket-Extensions": offer } });
  async function readFrame() {
    const frame = await client.nextFrame();
    if (!frame) throw new Error("the server closed the socket");
    return frame;
  }
  return {
    extensions: client.header("sec-websocket-extensions"),
    request(n) {
      client.text(String(n));
      return readFrame();
    },
    requestCompressed(payload) {
      client.text(payload, { rsv1: true });
      return readFrame();
    },
    publish(n) {
      client.text(`publish ${n}`);
    },
    readFrame,
    close: () => client.destroy(),
  };
}

// The second copy of an `n`-byte text only compresses well if the first copy is
// still in the compressor's window. That needs windowBits w where 2^w - 262 >= n.
async function secondCopySize(peer: Peer, n: number): Promise<number> {
  const first = await peer.request(n);
  expect(first.rsv).toBe(4);
  const second = await peer.request(n);
  expect(second.rsv).toBe(4);
  return second.payload.length;
}

describe.concurrent("Bun.serve perMessageDeflate", () => {
  test.each([
    ["15.3", "at once", false],
    ["15.3", "later", false],
    ["15.4", "at once", true],
    ["15.4", "later", true],
  ])("Safari %s, upgraded %s, compresses: %p", async (version, when, compresses) => {
    let offer: string | null = null;
    await using server = serve({
      port: 0,
      async fetch(req, server) {
        if (when === "later") await new Promise(setImmediate);
        server.upgrade(req);
        offer = req.headers.get("sec-websocket-extensions");
      },
      websocket: { perMessageDeflate: true, message() {} },
    });
    using client = await RawClient.upgrade(server.port, {
      headers: {
        "Sec-WebSocket-Extensions": "permessage-deflate",
        "User-Agent": `Mozilla/5.0 Version/${version} Safari/605.1.15`,
      },
    });
    expect(!!client.header("sec-websocket-extensions")).toBe(compresses);
    expect(offer).toBe(compresses ? "permessage-deflate" : "");
  });

  describe("dedicated compressor sizes", () => {
    test.each([
      // [compress option, window header, n that fits in the window, n that doesn't]
      ["dedicated", undefined, 5000, 40000],
      ["256KB", undefined, 5000, 40000],
      ["32KB", "server_max_window_bits=12", 3000, 5000],
      ["3KB", "server_max_window_bits=9", 200, 300],
    ] as const)("compress: %p uses the window size it negotiates", async (compress, window, fits, tooFar) => {
      await using server = startServer({ compress, decompress: true });
      const peer = await connect(server, "permessage-deflate");
      try {
        expect(peer.extensions).toBe(
          ["permessage-deflate", "client_no_context_takeover", window].filter(Boolean).join("; "),
        );
        expect(await secondCopySize(peer, fits)).toBeLessThan(fits / 10);
        expect(await secondCopySize(peer, tooFar)).toBeGreaterThan(tooFar / 2);
      } finally {
        peer.close();
      }
    });

    test.each([
      ["3KB", 9, 1],
      ["4KB", 9, 2],
      ["8KB", 10, 3],
      ["16KB", 11, 4],
      ["32KB", 12, 5],
      ["64KB", 13, 6],
      ["128KB", 14, 7],
      ["256KB", 15, 8],
      ["shared", 15, 8],
    ] as const)("compress: %p writes what windowBits %d and memLevel %d do", async (compress, windowBits, memLevel) => {
      await using server = startServer({ compress, decompress: true });
      const peer = await connect(server, "permessage-deflate");
      try {
        using expected = new Engine("DeflateRaw", { windowBits, memLevel });
        // All start alike, so each short one repeats what is as far back as the one before it is long.
        const reach = (1 << windowBits) - 262;
        for (const n of [20000, reach, 100, reach + 1, 100]) {
          if (compress === "shared") expected.reset();
          const start = expected.written;
          expected.write(Buffer.from(pseudoRandomText(n)), constants.Z_SYNC_FLUSH);
          const { payload } = await peer.request(n);
          expect([n, payload.equals(expected.output.subarray(start, -4))]).toEqual([n, true]);
        }
      } finally {
        peer.close();
      }
    });

    test.each([4096, 4097])(
      'decompress: "4KB" and a client that refers to what it sent %d bytes ago',
      async distance => {
        await using server = startServer({ compress: "shared", decompress: "4KB" });
        const peer = await connect(server, "permessage-deflate; client_max_window_bits");
        try {
          expect(peer.extensions).toBe("permessage-deflate; client_max_window_bits=12; server_no_context_takeover");
          const textOf = (frame: Frame) => inflateWithoutContext(frame.payload).toString();
          // No other three bytes of it are that number.
          const first = deflateRawSync("123.".padEnd(distance, "0"), { finishFlush: constants.Z_SYNC_FLUSH });
          expect(textOf(await peer.requestCompressed(first.subarray(0, -4)))).toBe(pseudoRandomText(123));
          const again = stored(fixed(new Bits(), [{ length: 3, distance }], false), Buffer.alloc(0), false);
          const reply = await peer.requestCompressed(again.end().subarray(0, -4));
          if (distance === 4096) expect(textOf(reply)).toBe(pseudoRandomText(123));
          else expect(showFrame(reply)).toStartWith("close 1007");
        } finally {
          peer.close();
        }
      },
    );

    // In a process of its own, as what a message is inflated into is shared, and as large as it has had to be.
    test('decompress: "4KB" lets the first message refer to its own start', async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const server = Bun.serve({
            port: 0,
            fetch: (req, server) => void server.upgrade(req),
            websocket: {
              perMessageDeflate: { compress: "shared", decompress: "4KB" },
              message: (ws, message) => void ws.send(String(Bun.hash.crc32(message))),
            },
          });
          console.log(server.port);`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const { value: port } = await forEachLine(proc.stdout).next();
      using client = await RawClient.upgrade(Number(port), {
        headers: { "Sec-WebSocket-Extensions": "permessage-deflate; client_max_window_bits" },
      });
      expect(client.header("sec-websocket-extensions")).toBe(
        "permessage-deflate; client_max_window_bits=12; server_no_context_takeover",
      );
      const twice = pseudoRandomText(5000) + pseudoRandomText(5000);
      client.text(deflateRawSync(twice, { finishFlush: constants.Z_SYNC_FLUSH }).subarray(0, -4), { rsv1: true });
      expect(showFrame((await client.nextFrame())!)).toBe(`text "${Bun.hash.crc32(twice)}"`);
    });

    test('compress: "3KB" keeps context takeover in both directions with a dedicated decompressor', async () => {
      await using server = startServer({ compress: "3KB", decompress: "dedicated" });
      const peer = await connect(server, "permessage-deflate");
      try {
        expect(peer.extensions).toBe("permessage-deflate; server_max_window_bits=9");
        // The server's Number() ignores the padding. It makes the second request long enough to be compressed as a
        // back-reference to the first. A preset dictionary primes the window the way the first request would.
        const request = Buffer.from("200".padStart(64, " \t\n\r"));
        const options = { finishFlush: constants.Z_SYNC_FLUSH };
        const first = deflateRawSync(request, options).subarray(0, -4);
        const second = deflateRawSync(request, { ...options, dictionary: request }).subarray(0, -4);
        expect(() => inflateWithoutContext(second)).toThrow("invalid distance too far back");

        const firstReply = await peer.requestCompressed(first);
        expect(inflateWithoutContext(firstReply.payload).toString()).toBe(pseudoRandomText(200));
        const secondReply = await peer.requestCompressed(second);
        expect(secondReply.rsv).toBe(4);
        expect(secondReply.payload.length).toBeLessThan(20);
      } finally {
        peer.close();
      }
    });
  });

  describe("negotiation with a dedicated compressor", () => {
    test("echoes and honors server_no_context_takeover", async () => {
      await using server = startServer({ compress: "dedicated", decompress: true });
      const peer = await connect(server, "permessage-deflate; server_no_context_takeover");
      try {
        expect(peer.extensions).toBe("permessage-deflate; client_no_context_takeover; server_no_context_takeover");
        const first = await peer.request(600);
        const second = await peer.request(600);
        expect(inflateWithoutContext(first.payload).toString()).toBe(pseudoRandomText(600));
        expect(inflateWithoutContext(second.payload).toString()).toBe(pseudoRandomText(600));
      } finally {
        peer.close();
      }
    });

    test("echoes server_max_window_bits and shrinks the window", async () => {
      await using server = startServer({ compress: "dedicated", decompress: true });
      const peer = await connect(server, "permessage-deflate; server_max_window_bits=10");
      try {
        expect(peer.extensions).toBe("permessage-deflate; client_no_context_takeover; server_max_window_bits=10");
        expect(await secondCopySize(peer, 600)).toBeLessThan(60);
        expect(await secondCopySize(peer, 1000)).toBeGreaterThan(500);
      } finally {
        peer.close();
      }
    });

    // zlib can't deflate with an 8-bit window and uses 9 bits, but its matches never reach back more than 250 bytes.
    test("accepts server_max_window_bits=8 and sends messages that inflate with an 8-bit window", async () => {
      await using server = startServer({ compress: "dedicated", decompress: true });
      const peer = await connect(server, "permessage-deflate; server_max_window_bits=8");
      try {
        expect(peer.extensions).toBe("permessage-deflate; client_no_context_takeover; server_max_window_bits=8");
        const inflate = createInflateRaw({ windowBits: 8 });
        const inflated: Buffer[] = [];
        inflate.on("data", chunk => inflated.push(chunk));
        for (const size of [200, 200, 600, 5000]) {
          const frame = await peer.request(size);
          expect(frame.rsv).toBe(4);
          inflated.length = 0;
          inflate.write(frame.payload);
          inflate.write(Buffer.from([0x00, 0x00, 0xff, 0xff]));
          await new Promise<void>((resolve, reject) => {
            inflate.once("error", reject);
            inflate.flush(() => resolve());
          });
          expect(Buffer.concat(inflated).toString()).toBe(pseudoRandomText(size));
        }
      } finally {
        peer.close();
      }
    });

    test("echoes server_max_window_bits=15", async () => {
      await using server = startServer({ compress: "dedicated", decompress: true });
      const peer = await connect(server, "permessage-deflate; server_max_window_bits=15");
      try {
        expect(peer.extensions).toBe("permessage-deflate; client_no_context_takeover; server_max_window_bits=15");
      } finally {
        peer.close();
      }
    });

    test("ignores another extension's parameters after the comma", async () => {
      await using server = startServer({ compress: "dedicated", decompress: true });
      const peer = await connect(server, "permessage-deflate; client_max_window_bits, x-other; foo=1");
      try {
        expect(peer.extensions).toBe("permessage-deflate; client_no_context_takeover");
      } finally {
        peer.close();
      }
    });

    test.each([
      "server_max_window_bits=16",
      "server_max_window_bits",
      "server_max_window_bits=10; server_max_window_bits=12",
      "server_no_context_takeover; server_no_context_takeover",
      "server_no_context_takeover; server_max_window_bits=10",
      "client_max_window_bits=16",
      "client_max_window_bits=7",
      "client_max_window_bits=1",
      "client_max_window_bits=0",
      "client_max_window_bits=0; bogus",
      "server_max_window_bits=0",
      "client_no_context_takeover=1",
      "foo=1",
      "no_context_takeover",
    ])("declines the offer %p", async params => {
      await using server = startServer({ compress: "dedicated", decompress: true });
      const peer = await connect(server, `permessage-deflate; ${params}`);
      try {
        expect(peer.extensions).toBeUndefined();
        const frame = await peer.request(600);
        expect(frame.rsv).toBe(0);
        expect(frame.payload.toString()).toBe(pseudoRandomText(600));
      } finally {
        peer.close();
      }
    });
  });

  describe("negotiation with the shared compressor", () => {
    test("echoes server_max_window_bits=15 alongside server_no_context_takeover", async () => {
      await using server = startServer(true);
      const peer = await connect(server, "permessage-deflate; server_max_window_bits=15");
      try {
        expect(peer.extensions).toBe(
          "permessage-deflate; client_no_context_takeover; server_no_context_takeover; server_max_window_bits=15",
        );
        expect(inflateWithoutContext((await peer.request(5000)).payload).toString()).toBe(pseudoRandomText(5000));
      } finally {
        peer.close();
      }
    });

    test("declines a lower server_max_window_bits", async () => {
      await using server = startServer(true);
      const peer = await connect(server, "permessage-deflate; server_max_window_bits=10");
      try {
        expect(peer.extensions).toBeUndefined();
      } finally {
        peer.close();
      }
    });
  });

  describe("multiple offers", () => {
    test.each([
      // [compress, offers, response]
      [
        "dedicated",
        "permessage-deflate; server_max_window_bits=8, permessage-deflate",
        "permessage-deflate; client_no_context_takeover; server_max_window_bits=8",
      ],
      [
        "dedicated",
        "permessage-deflate; bogus, permessage-deflate; server_max_window_bits=12",
        "permessage-deflate; client_no_context_takeover; server_max_window_bits=12",
      ],
      [
        "shared",
        "permessage-deflate; server_max_window_bits=10, permessage-deflate; client_max_window_bits",
        "permessage-deflate; client_no_context_takeover; server_no_context_takeover",
      ],
      [
        "dedicated",
        "x-other; foo=1, permessage-deflate; server_max_window_bits=11",
        "permessage-deflate; client_no_context_takeover; server_max_window_bits=11",
      ],
      // The first valid offer wins, not the last.
      [
        "dedicated",
        "permessage-deflate; server_max_window_bits=10, permessage-deflate",
        "permessage-deflate; client_no_context_takeover; server_max_window_bits=10",
      ],
    ] as const)("compress: %p accepts the first valid offer in %p", async (compress, offers, response) => {
      await using server = startServer({ compress, decompress: true });
      const peer = await connect(server, offers);
      try {
        expect(peer.extensions).toBe(response);
        const frame = await peer.request(600);
        expect(frame.rsv).toBe(4);
        expect(inflateWithoutContext(frame.payload).toString()).toBe(pseudoRandomText(600));
      } finally {
        peer.close();
      }
    });
  });

  test.each([
    // Same characters in a different order.
    "deflate-permessage",
    "permessage-deflate; takeover_context_no_server",
    "permessage-deflate; server_max_bits_window=10",
    "Permessage-Deflate",
    "permessage-deflate-x",
    "permessage-deflate; server_max_window_bits=010",
    "permessage-deflate; server_max_window_bits=1 0",
    "permessage-deflate; server_max_window_bits =10",
    "permessage-deflate; server_max_window_bits=",
    "permessage-deflate; client_max_window_bits=",
    "permessage-deflate;",
    "permessage-deflate; ; client_max_window_bits",
    // Old Safari's per-frame extension, which isn't permessage-deflate.
    "x-webkit-deflate-frame",
    "x-webkit-deflate-frame; no_context_takeover",
  ])("declines the offer %p", async offer => {
    await using server = startServer(true);
    const peer = await connect(server, offer);
    try {
      expect(peer.extensions).toBeUndefined();
      const frame = await peer.request(600);
      expect(frame.rsv).toBe(0);
      expect(frame.payload.toString()).toBe(pseudoRandomText(600));
    } finally {
      peer.close();
    }
  });

  test("accepts whitespace around separators and a quoted value", async () => {
    await using server = startServer({ compress: "dedicated", decompress: true });
    const peer = await connect(
      server,
      'x-other ,\tpermessage-deflate ;  server_max_window_bits="10" ; client_max_window_bits',
    );
    try {
      expect(peer.extensions).toBe("permessage-deflate; client_no_context_takeover; server_max_window_bits=10");
    } finally {
      peer.close();
    }
  });

  // If a message ends in a BFINAL=1 block, Safari fails the connection on the next message.
  describe.each([true, { compress: "dedicated", decompress: true }] as const)(
    "perMessageDeflate: %j never sets BFINAL",
    perMessageDeflate => {
      test.each([1, 20, 600, 4000, 5000, 40000])("in a %d-byte message", async n => {
        await using server = startServer(perMessageDeflate);
        for (const send of [(peer: Peer) => peer.request(n), (peer: Peer) => (peer.publish(n), peer.readFrame())]) {
          // Use a new peer each time. inflateAndCheckEnd() has no context from earlier messages.
          const peer = await connect(server, "permessage-deflate");
          try {
            const frame = await send(peer);
            expect(frame.rsv).toBe(4);
            expect(inflateAndCheckEnd(frame.payload)).toEqual({ text: pseudoRandomText(n), ended: false });
          } finally {
            peer.close();
          }
        }
      });
    },
  );

  test("publish() compresses with each subscriber's own negotiated parameters", async () => {
    await using server = startServer({ compress: "dedicated", decompress: true });
    const peers: Peer[] = [];
    try {
      const withTakeover = await connect(server, "permessage-deflate");
      peers.push(withTakeover);
      const withoutTakeover = await connect(server, "permessage-deflate; server_no_context_takeover");
      peers.push(withoutTakeover);
      expect(withTakeover.extensions).toBe("permessage-deflate; client_no_context_takeover");
      expect(withoutTakeover.extensions).toBe(
        "permessage-deflate; client_no_context_takeover; server_no_context_takeover",
      );
      const text = pseudoRandomText(600);
      for (let i = 0; i < 2; i++) {
        withTakeover.publish(600);
        const [a, b] = await Promise.all([withTakeover.readFrame(), withoutTakeover.readFrame()]);
        expect(inflateWithoutContext(b.payload).toString()).toBe(text);
        if (i === 0) {
          expect(inflateWithoutContext(a.payload).toString()).toBe(text);
        } else {
          // The dedicated compressor back-references the first publish.
          expect(a.payload.length).toBeLessThan(60);
        }
      }
    } finally {
      for (const peer of peers) peer.close();
    }
  });

  test("the shared decompressor keeps nothing of a long message for the next connection", async () => {
    await using server = serve({
      port: 0,
      fetch: (req, server) => void server.upgrade(req),
      websocket: { perMessageDeflate: true, message: (ws, message) => void ws.send(String(message.length)) },
    });
    const text = Buffer.from(pseudoRandomText(20000));
    const deflate = (dictionary?: Buffer) => deflateRawSync(text, { dictionary, finishFlush: constants.Z_SYNC_FLUSH });
    const answers: string[] = [];
    for (const payload of [
      deflate().subarray(0, -4),
      deflate(text).subarray(0, -4),
      Buffer.concat([deflate(), Buffer.of(7)]),
      deflate().subarray(0, -4),
    ]) {
      using client = await RawClient.upgrade(server.port!, {
        headers: { "Sec-WebSocket-Extensions": "permessage-deflate" },
      });
      client.binary(payload, { rsv1: true });
      answers.push(await client.next());
    }
    const invalid = 'close 1007 "Received invalid compressed data"';
    expect(answers).toEqual(['text "20000"', invalid, invalid, 'text "20000"']);
  });

  test.each(["shared", "dedicated"] as const)(
    "compresses outgoing messages while an incoming compressed message is in flight (%s)",
    async mode => {
      const incoming = pseudoRandomText(600);
      const outgoing = pseudoRandomText(700);
      const received = Promise.withResolvers<string>();
      await using server = serve({
        port: 0,
        fetch: (req, server) => void server.upgrade(req),
        websocket: {
          perMessageDeflate: { compress: mode, decompress: mode },
          pong(ws) {
            ws.send(outgoing, true);
          },
          message(_ws, message) {
            received.resolve(String(message));
          },
          close(_ws, code, reason) {
            received.resolve(`closed: ${code} ${reason}`);
          },
        },
      });
      using client = await RawClient.upgrade(server.port!, {
        headers: { "Sec-WebSocket-Extensions": "permessage-deflate" },
      });
      expect(client.header("sec-websocket-extensions")).toStartWith("permessage-deflate");

      const compressed = deflateRawSync(incoming, { finishFlush: constants.Z_SYNC_FLUSH }).subarray(0, -4);
      const split = compressed.length >> 1;
      client.write(
        Buffer.concat([
          client.frame(OP.text, compressed.subarray(0, split), { fin: false, rsv1: true }),
          client.frame(OP.pong),
        ]),
      );

      const reply = await client.nextFrame();
      expect(reply).toBeDefined();
      expect(reply!.opcode).toBe(OP.text);
      expect(reply!.rsv).toBe(4);
      expect(inflateWithoutContext(reply!.payload).toString()).toBe(outgoing);

      client.send(OP.continuation, compressed.subarray(split));
      expect(await received.promise).toBe(incoming);
    },
  );

  test.skipIf(isASAN)("the servers of a thread share one compressor", async () => {
    const script = `
      import { heapStats } from "bun:jsc";
      const allocated = () => (Bun.gc(true), heapStats().mimalloc.allocated.current);
      const serve = () => Bun.serve({ port: 0, fetch() {}, websocket: { perMessageDeflate: true, message() {} } });
      const servers = [serve()];
      const before = allocated();
      for (let i = 0; i < 50; i++) servers.push(serve());
      console.log((allocated() - before) / 50 / 1024);
      for (const server of servers) server.stop(true);
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    // A server takes about 25 KB, a compressor 400 KB.
    expect(Number(stdout)).toBeLessThan(150);
    expect(exitCode).toBe(0);
  });
});

// See the fixture for how the race works. Only a sanitizer catches the out-of-bounds write.
// "mmap" is a plain Uint8Array over a MAP_SHARED region, so a SharedArrayBuffer isn't the only
// input another thread can modify.
describe.concurrent.each(["sab", "mmap"])("ws.send() of %s memory while another thread writes to it", mode => {
  test.skipIf(!isASAN)(
    "doesn't overrun the deflate buffer",
    async () => {
      using dir = tempDir("ws-deflate-race", { "bytes.bin": Buffer.alloc(4000) });
      await using proc = Bun.spawn({
        cmd: [bunExe(), path.join(import.meta.dir, "websocket-server-deflate-race-fixture.ts")],
        env: {
          ...bunEnv,
          BUN_INTERNAL_CHECK_COMPRESSION: "0",
          MODE: mode,
          FILE: path.join(String(dir), "bytes.bin"),
          // symbolize=0: symbolizing a sanitizer report takes longer than the test timeout.
          ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "symbolize=0"].filter(Boolean).join(":"),
        },
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "done", stderr: "", exitCode: 0 });
    },
    // A debug ASAN build takes about 3s just to start the worker.
    20_000,
  );
});
