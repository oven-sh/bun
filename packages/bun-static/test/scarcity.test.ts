import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import { connect } from "node:net";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const times = <T>(count: number, make: () => T) => Promise.all(Array.from({ length: count }, make));
const within = (megabytes: number) => ({ ...bunEnv, BUN_STATIC_MEMORY_MB: `${megabytes}` });

describe.skipIf(!hasTier || isASAN).each(["inference", "parts", "parts,closed"])(
  "little memory, --without %s",
  without => {
    const isInParts = without === "inference";
    let directory: ReturnType<typeof tempDir>;
    async function run(cmd: string[], env = bunEnv) {
      await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
      return stdout;
    }
    function build(name: string, output = name, ...flags: string[]) {
      const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "scarcity", name + ".mjs")];
      return run([bunExe(), cli, source, "-o", output, "--without", without, ...flags]);
    }
    beforeAll(async () => {
      directory = tempDir("bun-static-scarcity", {});
      await Promise.all([build("holding"), build("holding", "checked", "--check"), build("server")]);
    }, 600_000);
    afterAll(() => directory[Symbol.dispose]());

    async function peakOf(name: string, limit = 0) {
      const [isIntact, peak] = (await run(["./holding", name], within(limit))).split(" ");
      return (expect(isIntact).toBe("true"), +peak);
    }
    test("garbage does not wait beyond the limit", async () => {
      const limit = Math.floor((await peakOf("cache")) * 0.9);
      expect(await peakOf("cache", limit)).toBeLessThanOrEqual(limit);
    }, 60_000);
    test("nor do bytes outside", async () => expect(await peakOf("buffers", 1080)).toBeLessThanOrEqual(1080), 60_000);
    test("a limit that is none does not stop a program", () => peakOf("cache", 30), 60_000);
    test("an array that grows is not there twice", async () => {
      expect(await peakOf("lists", 170)).toBeLessThanOrEqual(170);
    });
    test.each(["paths", "escapes", "numbers"])(
      "a long text of %s takes little more than its result",
      async name => {
        expect(await peakOf(name, 190)).toBeLessThanOrEqual(190);
      },
      60_000,
    );
    test.each(["4100-4500", "8200-9000"])("pieces of %s bytes waste little", async name => {
      expect(await peakOf(name, 150)).toBeLessThanOrEqual(150);
    });
    test("blank buffers stay untouched when they take the place of others", async () => {
      await build("untouched");
      const [isIntact, peak] = (await run(["./untouched"], within(100))).split(" ");
      expect(isIntact).toBe("true");
      expect(+peak).toBeLessThan(28);
    }, 600_000);
    describe("spans", () => {
      beforeAll(() => build("spans"), 600_000);
      const measure = async (name: string) => parseFloat(await run(["./spans", name]));
      test("do not make appending slow", async () => expect(await measure("appends")).toBeLessThan(2), 120_000);
      test("leave new buffers untouched", async () => expect(await measure("blanks")).toBeLessThan(120));
      test("are not kept by a few survivors", async () => expect(await measure("waves")).toBeLessThan(300));
      test("do not wait for a second collection", async () => expect(await measure("trough")).toBeLessThan(185));
      // The tables of a closed program keep the slices themselves.
      test.skipIf(without === "parts")("are not kept for a name", async () => {
        expect(await measure("names")).toBeLessThan(120);
      });
    });
    test.each(["pairs", "values", "rows", "results", "sums", "edits"])("many %s are compact", async name => {
      // The dynamic records of an open program keep their room.
      expect(await peakOf(name)).toBeLessThan(
        without === "parts,closed" && name[0] === "r" ? 480 : name === "results" ? 405 : 300,
      );
    });
    test.each(["1900-34000", "pairs", "values", "rows", "results", "sums", "edits", "paths"])(
      "%s under stress",
      async name => {
        for (const BUN_STATIC_STRESS of ["1", "7", "13"])
          expect(
            await run(["./checked", name, name.includes("-") ? "0.02" : "0.002"], { ...bunEnv, BUN_STATIC_STRESS }),
          ).toStartWith("true");
      },
      120_000,
    );

    async function start(kind: string, limit = 0) {
      const proc = Bun.spawn({ cmd: ["./server", kind], cwd: String(directory), stderr: "pipe", env: within(limit) });
      const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
      const ask = async (path: string, body?: Uint8Array | string) =>
        (await fetch("http://127.0.0.1:" + port + path, { method: body ? "POST" : "GET", body })).text();
      /** Sends all of an upload but its last byte. */
      async function begin(path: string, body: Uint8Array) {
        const socket = connect(port, "127.0.0.1").on("error", () => {});
        socket.write("POST " + path + " HTTP/1.1\r\nHost: a\r\nContent-Length: " + (body.length + 1) + "\r\n\r\n");
        return (await new Promise(resolve => socket.on("close", resolve).write(body, resolve)), socket);
      }
      async function finish(most: number) {
        expect(+(await ask("/peak"))).toBeLessThanOrEqual(most);
        return (proc.kill(), proc.stderr.text());
      }
      return { port, ask, begin, finish, [Symbol.dispose]: () => proc.kill() };
    }
    describe.each(["serve", "http", "net"])("a server of %s", kind => {
      test("frees the garbage of some clients for the next", async () => {
        using server = await start(kind, 300);
        for (let n = 0; n < 4; n++)
          expect(new Set(await times(50, () => server.ask("/work/500")))).toEqual(new Set(["ok"]));
        expect(await server.finish(300)).toBe("");
      }, 60_000);
      test("takes all clients at once, even beyond its limit", async () => {
        using server = await start(kind, 150);
        expect(new Set(await times(200, () => server.ask("/share/200", "x")))).toEqual(new Set(["ok"]));
        expect(await server.finish(300)).toBe("");
      }, 60_000);
      test("goes on if its clients wait for each other", async () => {
        using server = await start(kind, 400);
        await server.ask("/fill/310");
        expect(new Set(await times(60, () => server.ask("/share/60")))).toEqual(new Set(["ok"]));
        expect(await server.finish(400)).toBe("");
      }, 60_000);
      if (kind === "net") return;
      test("frees some uploads before it reads the next", async () => {
        using server = await start(kind, 300);
        const body = Buffer.alloc(6e6);
        for (let n = 0; n < 10; n++)
          expect(new Set(await times(15, () => server.ask("/upload", body)))).toEqual(new Set(["6000000"]));
        expect(await server.finish(300)).toBe("");
      }, 60_000);
      test("finishes the uploads of clients that stall", async () => {
        using server = await start(kind, 300);
        using _stalls = setInterval(() => Bun.sleepSync(20), 1);
        const body = Buffer.alloc(8e6);
        async function upload() {
          const socket = await server.begin("/upload", body);
          return socket.destroyed ? "reset" : (socket.write("."), String(await once(socket, "data")));
        }
        for (let n = 0; n < 10; n++) for (const answer of await times(10, upload)) expect(answer).toEndWith("8000001");
        expect(await server.finish(300)).toBe("");
      }, 60_000);
      test("resets no client, even beyond its limit", async () => {
        using server = await start(kind, 400);
        const body = Buffer.alloc(12e6);
        const sockets = await times(60, () => server.begin("/upload", body));
        expect(sockets.filter(socket => socket.destroyed).length).toBe(0);
        for (const socket of sockets)
          expect((socket.write("."), String(await once(socket, "data")))).toEndWith("12000001");
        expect(await server.finish(1200)).toBe("");
        sockets.forEach(socket => socket.destroy());
      }, 60_000);
    });

    test("a large result of the engine is not copied without room", async () => {
      using server = await start("serve", 200);
      const body = JSON.stringify(Array.from({ length: 5e5 }, (_, id) => ({ id, name: "user" + id, tags: [id] })));
      expect(await server.ask("/json", body)).toBe("500000");
      expect(await server.finish(200)).toBe("");
    }, 60_000);
    if (!isInParts) return;
    test("light clients are not reset for a cache that grows", async () => {
      using server = await start("serve", 200);
      await server.ask("/fill/178");
      await times(8, async () => {
        for (let n = 0; n < 7500; n++) await server.ask("/creep", "x");
      });
      expect(await server.finish(240)).toBe("");
    }, 120_000);
    test("pieces also waste little in half of the heap", async () => {
      const [isIntact, peak] = (await run(["./holding", "8200-9000", "14"], within(1750))).split(" ");
      expect([isIntact, +peak <= 1750]).toEqual(["true", true]);
    }, 120_000);
    test("the parts of a cookie are not listed", async () => {
      await build("cookies");
      expect(await run(["./cookies", "2e7"])).toBe("/x 2 true\n");
    }, 300_000);
    test("uploads that end together are not there twice", async () => {
      using server = await start("serve");
      const body = Buffer.alloc(7.5e6);
      const sockets = await times(40, () => server.begin("/keep/40", body));
      for (let n = 0; n < 1000 && +(await server.ask("/peak")) < 286; n++);
      await Promise.all(sockets.map(socket => (socket.write("."), once(socket, "data"))));
      expect(await server.finish(390)).toBe("");
    }, 60_000);
    test.each(["write", "post"])("many calls that %s one text share it", async name => {
      const text = Buffer.alloc(4e6, "abc").toString();
      const fetch = async (request: Request) => new Response((await request.text()) === text ? "ok" : "wrong");
      using peer = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
      using server = await start("serve");
      expect(await server.ask("/" + name + "/" + peer.port)).toBe("ok");
      expect(await server.finish(80)).toBe("");
      if (name === "write") expect((await Bun.file(join(String(directory), "written")).text()) === text).toBe(true);
    });
    test("any number of pipelined requests may wait while there is room", async () => {
      using server = await start("http");
      const [count, socket] = [140_000, connect(server.port, "127.0.0.1")];
      const head = "GET /meet/" + count + " HTTP/1.1\r\nHost: a\r\n";
      socket.write((head + "\r\n").repeat(count - 1) + head + "Connection: close\r\n\r\n");
      expect(
        Buffer.concat(await Array.fromAsync(socket))
          .toString()
          .split("200 OK").length - 1,
      ).toBe(count);
    }, 120_000);
  },
);
