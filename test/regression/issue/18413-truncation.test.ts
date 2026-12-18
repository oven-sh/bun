import { serve } from "bun";
import { describe, expect, test } from "bun:test";
import { brotliCompressSync } from "node:zlib";

/**
 * Comprehensive truncation and edge case tests for all compression formats
 * Related to issue #18413 - Testing proper handling of truncated streams,
 * empty streams, and delayed chunks.
 */

// Helper to create a server that sends truncated compressed data
function createTruncatedServer(compression: "gzip" | "br" | "zstd" | "deflate", truncateBytes: number = 1) {
  return serve({
    port: 0,
    async fetch(req) {
      let compressed: Uint8Array;
      const data = Buffer.from("Hello World! This is a test message.");

      switch (compression) {
        case "gzip":
          compressed = Bun.gzipSync(data);
          break;
        case "br":
          compressed = Buffer.from("1b2300f88d946ed654ed82145626d942deba10451e5945d300cc3a20d9797bcbb23420", "hex");
          break;
        case "zstd":
          compressed = Bun.zstdCompressSync(data);
          break;
        case "deflate":
          compressed = Bun.deflateSync(data);
          break;
      }

      // Truncate the compressed data
      const truncated = compressed.slice(0, compressed.length - truncateBytes);

      return new Response(truncated, {
        headers: {
          "Content-Encoding": compression,
          "Content-Type": "text/plain",
          "Content-Length": truncated.length.toString(),
        },
      });
    },
  });
}

// Helper to create a server that sends data in delayed chunks
function createDelayedChunksServer(compression: "gzip" | "br" | "zstd" | "deflate", delayMs: number = 100) {
  return serve({
    port: 0,
    async fetch(req) {
      let compressed: Uint8Array;
      const data = Buffer.from("Hello World! This is a test message.");

      switch (compression) {
        case "gzip":
          compressed = Bun.gzipSync(data);
          break;
        case "br":
          compressed = brotliCompressSync(data);
          break;
        case "zstd":
          compressed = Bun.zstdCompressSync(data);
          break;
        case "deflate":
          compressed = Bun.deflateSync(data);
          break;
      }

      // Split compressed data into chunks
      const mid = Math.floor(compressed.length / 2);
      const chunk1 = compressed.slice(0, mid);
      const chunk2 = compressed.slice(mid);

      return new Response(
        new ReadableStream({
          async start(controller) {
            // Send first chunk
            controller.enqueue(chunk1);
            // Delay before sending second chunk
            await Bun.sleep(delayMs);
            controller.enqueue(chunk2);
            controller.close();
          },
        }),
        {
          headers: {
            "Content-Encoding": compression,
            "Transfer-Encoding": "chunked",
            "Content-Type": "text/plain",
          },
        },
      );
    },
  });
}

// The message is complete by its Content-Length, so the body is what the bytes decode to.
test.each([
  ["gzip", 5, "Hello World! This is a test message."],
  ["br", 5, "Hello"],
  ["deflate", 1, "Hello World! This is a test message."],
] as const)("truncated %s stream gives what it decodes to", async (compression, truncateBytes, expected) => {
  using server = createTruncatedServer(compression, truncateBytes);

  const response = await fetch(`http://localhost:${server.port}`);
  expect(await response.text()).toBe(expected);
});

// A zstd decoder gives nothing of a block that isn't whole, so the body would end early without notice.
describe("zstd bodies that end inside a frame", () => {
  const text = Array.from({ length: 4000 }, (_, i) => `line ${i} ${(i * 7919) % 1000}`).join("\n");
  const frame = Bun.zstdCompressSync(text);
  const twoFrames = Buffer.concat([frame, frame]);
  const bodies: [string, Uint8Array, string | null][] = [
    ["half a frame", frame.subarray(0, frame.length >> 1), null],
    ["all but the last byte", frame.subarray(0, -1), null],
    ["a frame and half of the next", twoFrames.subarray(0, frame.length + (frame.length >> 1)), null],
    ["one frame", frame, text],
    ["two frames", twoFrames, text + text],
    ["nothing", new Uint8Array(0), ""],
  ];
  const framings: Record<string, (body: Uint8Array) => Response> = {
    "Content-Length": body => new Response(body, { headers: { "Content-Encoding": "zstd" } }),
    chunked: body =>
      new Response(
        new ReadableStream({
          type: "direct",
          async pull(controller) {
            for (let at = 0; at < body.length; at += 2000) {
              controller.write(body.subarray(at, at + 2000));
              await controller.flush();
            }
            controller.close();
          },
        }),
        { headers: { "Content-Encoding": "zstd" } },
      ),
  };
  const readers: Record<string, (response: Response) => Promise<string>> = {
    "text()": response => response.text(),
    "arrayBuffer()": async response => new TextDecoder().decode(await response.arrayBuffer()),
    "a reader": async response => {
      const decoder = new TextDecoder();
      let read = "";
      for await (const chunk of response.body ?? []) read += decoder.decode(chunk, { stream: true });
      return read;
    },
  };

  describe.each(Object.keys(framings))("%s", framing => {
    test.each(bodies)("%s", async (_, body, expected) => {
      using origin = serve({ port: 0, fetch: () => framings[framing](body) });
      using proxy = serve({ port: 0, fetch: () => fetch(origin.url), error: () => new Response("", { status: 502 }) });
      for (const [name, read] of Object.entries(readers)) {
        const outcome = await read(await fetch(origin.url)).catch(error => error);
        if (expected === null) expect([name, outcome]).toEqual([name, expect.any(Error)]);
        else expect([name, outcome === expected]).toEqual([name, true]);
      }
      const proxied = await fetch(proxy.url)
        .then(async response => (response.ok ? await response.text() : null))
        .catch(() => null);
      expect(proxied === expected).toBe(true);
    });
  });

  test("a stream gives the frames that are whole, then fails", async () => {
    const firstFrameRead = Promise.withResolvers<void>();
    using origin = serve({
      port: 0,
      fetch: () =>
        new Response(
          async function* () {
            yield frame;
            await firstFrameRead.promise;
            yield frame.subarray(0, frame.length >> 1);
          },
          { headers: { "Content-Encoding": "zstd" } },
        ),
    });
    const response = await fetch(origin.url);
    const decoder = new TextDecoder();
    let read = "";
    const error = await (async () => {
      for await (const chunk of response.body!) {
        read += decoder.decode(chunk, { stream: true });
        if (read.length === text.length) firstFrameRead.resolve();
      }
    })().catch(error => error);
    expect(read === text).toBe(true);
    expect(error).toBeInstanceOf(Error);
  });
});

// Test delayed chunks for gzip (should succeed)
test("gzip with delayed chunks should succeed", async () => {
  using server = createDelayedChunksServer("gzip", 50);

  const response = await fetch(`http://localhost:${server.port}`);
  const text = await response.text();
  expect(text).toBe("Hello World! This is a test message.");
});

// Test delayed chunks for brotli (should succeed)
test("brotli with delayed chunks should succeed", async () => {
  using server = createDelayedChunksServer("br", 50);

  const response = await fetch(`http://localhost:${server.port}`);
  const text = await response.text();
  expect(text).toBe("Hello World! This is a test message.");
});

// Test delayed chunks for zstd (should succeed)
test("zstd with delayed chunks should succeed", async () => {
  using server = createDelayedChunksServer("zstd", 50);

  const response = await fetch(`http://localhost:${server.port}`);
  const text = await response.text();
  expect(text).toBe("Hello World! This is a test message.");
});

// Test delayed chunks for deflate (should succeed)
test("deflate with delayed chunks should succeed", async () => {
  using server = createDelayedChunksServer("deflate", 50);

  const response = await fetch(`http://localhost:${server.port}`);
  const text = await response.text();
  expect(text).toBe("Hello World! This is a test message.");
});

// Test mismatched Content-Encoding
test("mismatched Content-Encoding should fail gracefully", async () => {
  using server = serve({
    port: 0,
    async fetch(req) {
      // Send gzip data but claim it's brotli
      const gzipped = Bun.gzipSync(Buffer.from("Hello World"));

      return new Response(gzipped, {
        headers: {
          "Content-Encoding": "br",
          "Content-Type": "text/plain",
        },
      });
    },
  });

  try {
    const response = await fetch(`http://localhost:${server.port}`);
    await response.text();
    expect.unreachable("Should have thrown decompression error");
  } catch (err: any) {
    expect(err.code || err.name || err.message).toMatch(/BrotliDecompressionError/);
  }
});

// Test sending zero-byte compressed body
test("zero-byte body with gzip Content-Encoding and Content-Length: 0", async () => {
  using server = serve({
    port: 0,
    async fetch(req) {
      return new Response(new Uint8Array(0), {
        headers: {
          "Content-Encoding": "gzip",
          "Content-Type": "text/plain",
          "Content-Length": "0",
        },
      });
    },
  });

  // When Content-Length is 0, the decompressor is not invoked, so this succeeds
  const response = await fetch(`http://localhost:${server.port}`);
  const text = await response.text();
  expect(text).toBe("");
});

// Test sending invalid compressed data
test("invalid gzip data should fail", async () => {
  using server = serve({
    port: 0,
    async fetch(req) {
      // Send random bytes claiming to be gzip
      const invalid = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff]);

      return new Response(invalid, {
        headers: {
          "Content-Encoding": "gzip",
          "Content-Type": "text/plain",
        },
      });
    },
  });

  try {
    const response = await fetch(`http://localhost:${server.port}`);
    await response.text();
    expect.unreachable("Should have thrown decompression error");
  } catch (err: any) {
    expect(err.code || err.name || err.message).toMatch(/ZlibError/);
  }
});

// Test sending first chunk delayed with empty initial chunk
test("empty first chunk followed by valid gzip should succeed", async () => {
  using server = serve({
    port: 0,
    async fetch(req) {
      const gzipped = Bun.gzipSync(Buffer.from("Hello World"));

      return new Response(
        new ReadableStream({
          async start(controller) {
            // Send empty chunk first
            controller.enqueue(new Uint8Array(0));
            await Bun.sleep(50);
            // Then send the actual compressed data
            controller.enqueue(gzipped);
            controller.close();
          },
        }),
        {
          headers: {
            "Content-Encoding": "gzip",
            "Transfer-Encoding": "chunked",
            "Content-Type": "text/plain",
          },
        },
      );
    },
  });

  const response = await fetch(`http://localhost:${server.port}`);
  const text = await response.text();
  expect(text).toBe("Hello World");
});
