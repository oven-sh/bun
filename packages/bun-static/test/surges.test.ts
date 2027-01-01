// Much work that becomes ready in one turn of the loop.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

describe.skipIf(!hasTier || isASAN)("surges", () => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], more = {}) {
    const env = { ...bunEnv, KEYS: JSON.stringify(tls), ...more };
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return parseInt(stdout);
  }
  beforeAll(async () => {
    directory = tempDir("bun-static-surges", {});
    const [cli, source] = ["../cli.ts", "scarcity/surges.mjs"].map(name => join(import.meta.dir, name));
    await run([bunExe(), cli, source, "-o", "surges", "--without", "inference"]);
    for (const name of ["unfinished", "forgotten", "duplex"])
      await run([bunExe(), cli, join(source, "..", name + ".mjs"), "-o", name, "--without", "inference"]);
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  describe.each(["static", "engine"])("in the %s loop", tier => {
    test.each(["servers", "clients"])("the handshakes of %s take turns", async name => {
      expect(await run(["./surges", name, tier])).toBeLessThan(50);
    });
    test("handshakes keep up with a busy connection when timers are due", async () => {
      expect(await run(["./surges", "beside", tier])).toBeLessThan(250);
    }, 60_000);
    test("connections that leave during their handshakes hold up no other", async () => {
      expect(await run(["./surges", "leaving", tier])).toBe(100);
    }, 60_000);
    test.each(["whole", "chunked", "piped", "stalled", "events"])(
      "a download counts as a request while it is read: %s",
      async name => {
        expect(await run(["./surges", name, tier])).toBe(256);
      },
      60_000,
    );
    test.each(["unread", "released", "cancelled", "abandoned", "lagging", "wrapped"])(
      "no request waits for a body that has no reader, or is short: %s",
      async name => {
        expect(await run(["./surges", name, tier])).toBe(300);
      },
      60_000,
    );
    test.each(["sized", "chunked", "short"])(
      "stalled readers of up to 2 MB leave room for other requests: %s",
      async kind => {
        expect(await run(["./surges", "stalling " + kind, tier])).toBeLessThan(10_000);
      },
      60_000,
    );
    test("stalled readers do not use up the descriptors", async () => {
      expect(await run(["sh", "-c", 'ulimit -n 600 && exec ./surges "stalling short" ' + tier])).toBeLessThan(10_000);
    }, 60_000);
    test.each(["paced", "rush", "stalled-upload", "paused-upload"])(
      "dropped responses give their descriptors back: %s",
      async kind => {
        const waiting: Bun.Socket[] = [];
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data(socket, bytes) {
              const [method, path] = bytes.toString("latin1", 0, 40).split(" ");
              const body = Buffer.alloc(path === "/paused-upload" ? 300_000 : 1, "a");
              socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length + 1}\r\n\r\n${body}`);
              method === "GET" ? waiting.push(socket) : socket.pause();
              if (path === "/end") for (const other of waiting) other.write("b");
            },
          },
        });
        const command = `ulimit -n 900 && exec ./unfinished http://127.0.0.1:${server.port}/ ${kind} ${tier}`;
        expect(await run(["sh", "-c", command])).toBe(30);
      },
      60_000,
    );
    const slow = tier === "static" ? ["late"] : [];
    test.each(["large", "near", "high", "upload", "files", "burst", "timeout", "watched", "crossed", ...slow])(
      "forgotten requests go on unless they are in the way: %s",
      async kind => {
        /** Until when each has to last. */
        const waiting = new Map<Bun.Socket<unknown>, number>();
        const chunk = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`;
        let cuts = 0;
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data(socket, bytes) {
              if (waiting.has(socket)) return void (socket.pause(), setTimeout(() => socket.resume(), 30));
              const [method, path] = bytes.toString("latin1", 0, 40).split(/ \/?/);
              const begin = (text: unknown, rest = "") =>
                void socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n" + chunk(`${text}`) + rest);
              if (path === "end") (waiting.forEach((_, other) => other.write(chunk("b") + chunk(""))), waiting.clear());
              if (!["", "large", "spare"].includes(path))
                return begin(path === "cuts" ? cuts : path === "open" ? waiting.size : path, chunk(""));
              waiting.set(socket, method === "POST" ? Infinity : path === "spare" ? 0 : performance.now() + 900);
              begin(Buffer.alloc(path === "large" ? 100_000 : 1, "a"));
            },
            close(socket) {
              if (performance.now() < (waiting.get(socket) ?? 0)) cuts++;
              waiting.delete(socket);
            },
          },
        });
        const command = `ulimit -n 900 && exec ./forgotten http://127.0.0.1:${server.port}/ ${kind} ${tier}`;
        expect(await run(["sh", "-c", command])).toBe(0);
      },
      60_000,
    );
    test.each([
      "idle",
      "paused",
      "heavy",
      "crossed",
      "mixed",
      "starved",
      "touched",
      "full",
      "stalled",
      "stalled-end",
      "stalled-file",
      "late-use",
      "relayed",
      "relayed-text",
      "crossed-sent",
      "crossed-starved",
      "crossed-body",
      "crossed-text",
      "crossed-clone",
      "stalled-moved",
      "relayed-moved",
      "stalled-engine",
      "relayed-engine",
      "relayed-engine-text",
      "endless",
      "fitting",
      "few",
      "copies",
      "apart",
      "busy",
      "limited",
      "limited-later",
      "limited-few",
      "limited-after",
      "limited-given",
      "limited-together",
      "limited-gathered",
      "limited-again",
      "limited-light",
      "limited-brief",
      "limited-meanwhile",
      "limited-followed",
      "limited-among",
    ])(
      "a stream that is sent behind an early response: %s",
      async kind => {
        await using server = createServer((request, response) => {
          let size = 0;
          if (request.url === "/large") return void response.end(Buffer.alloc(2 ** 26));
          response.write(Buffer.alloc(request.url === "/paused" ? 300_000 : 1, " "));
          if (request.method === "GET") return;
          if (request.url === "/deaf" || request.url === "/late") request.pause();
          if (request.url === "/slow")
            request.on("data", () => (request.pause(), setTimeout(() => request.resume(), 2)));
          if (request.url === "/late") setTimeout(() => request.resume(), 10_000);
          request.on("data", bytes => (size += bytes.length)).on("end", () => response.end(String(size)));
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        using _ = { [Symbol.dispose]: () => server.closeAllConnections() };
        const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/";
        const limit = kind.startsWith("limited") ? "1500 && export BUN_STATIC_MEMORY_MB=128" : "500";
        expect(await run(["sh", "-c", ["ulimit -n", limit, "&& exec ./duplex", url, kind, tier].join(" ")])).toBe(0);
      },
      60_000,
    );
    test.each([1, 300_000])("a slow server gets the end of a relayed download behind %d unread bytes", async unread => {
      const received = Promise.withResolvers<number>();
      let download: ServerResponse;
      await using server = createServer(async (request, response) => {
        if (request.url === "/go") return void (download.end(Buffer.alloc(2 ** 21 - 1)), response.end());
        if (request.method === "GET") return void (download = response).write("a");
        response.write(Buffer.alloc(unread));
        let size = 0;
        try {
          for await (const bytes of request)
            ((size += bytes.length), response.write("a"), await Bun.sleep(bytes.length >> 15));
        } catch {}
        (response.end(), received.resolve(size));
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      using _ = { [Symbol.dispose]: () => server.closeAllConnections() };
      const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/";
      expect([await run(["./duplex", url, "tail", tier]), await received.promise]).toEqual([0, 2 ** 21]);
    });
    test("a new request does not pass those that wait", async () => {
      expect(await run(["./surges", "fair", tier])).toBe(300);
    }, 60_000);
    test.each(["files", "zlib", "crypto"])(
      "the results of %s are not all in the heap at once",
      async name => {
        expect(await run(["./surges", name, tier])).toBeLessThan(120);
      },
      60_000,
    );
  });
  test("idle clients of TLS keep no room for input", async () => {
    expect(await run(["./surges", "idle"])).toBeLessThan(22);
  }, 60_000);

  const little = { BUN_STATIC_MEMORY_MB: "250" };
  test("the threads of a server do not read more than fits", async () => {
    expect(await run(["./surges", "ahead"], little)).toBeLessThan(250);
  }, 60_000);
  test("a write does not wait for those reads", async () => {
    expect(await run(["./surges", "overtaking"], little)).toBeLessThan(250);
  }, 60_000);
  test.each(["removed", "rewritten"])(
    "they do not see that their file is %s later",
    async name => {
      expect(await run(["./surges", name], little)).toBeGreaterThan(0);
    },
    60_000,
  );
  test("they go on if the loop waits for a later call", async () => {
    expect(await run(["./surges", "behind"], little)).toBeGreaterThan(0);
  }, 60_000);
});
