// A server with little memory collects between its events. None of its clients waits for that memory, or has to go.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";
import http2 from "node:http2";
import net from "node:net";
import { join } from "node:path";
import tls from "node:tls";
import { bunEnv, bunExe, isASAN, tls as keys, tempDir } from "../../../test/harness";
import { spawnWatched } from "./shortage";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const times = <T>(count: number, make: () => T) => Promise.all(Array.from({ length: count }, make));
const [MB, PAUSE] = [2 ** 20, 400];
async function waits(ask: () => Promise<string>) {
  const start = performance.now();
  return (expect(await ask()).toBe("ok"), performance.now() - start >= PAUSE);
}

describe.skipIf(!hasTier || isASAN).each(["inference", "parts", "parts,closed"])("relief, --without %s", without => {
  let directory: ReturnType<typeof tempDir>;
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: bunEnv });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }
  beforeAll(async () => {
    directory = tempDir("bun-static-waiting", {});
    const here = (path: string) => join(import.meta.dir, path);
    await run(bunExe(), here("../cli.ts"), here("scarcity/waiting.mjs"), "-o", "server", "--without", without);
    if (Bun.which("cc")) await run("cc", "-shared", "-fPIC", here("scarcity/group.c"), "-o", "group.so");
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  async function start(kind: string, timeout = 0, env: object = { BUN_STATIC_MEMORY_MB: "400" }) {
    const proc = spawnWatched(["./server", kind, `${timeout}`], String(directory), { ...bunEnv, ...env });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    /** Unlike fetch, it never tries another connection. */
    function connect() {
      const link: any = kind === "http2" ? http2.connect("http://127.0.0.1:" + port) : net.connect(port, "127.0.0.1");
      const closed = new Promise<string>(resolve => link.on("error", () => {}).on("close", () => resolve("closed")));
      const answerOf = (from: any) =>
        Promise.race([closed, new Promise<string>(resolve => from.once("data", x => resolve(`${x}`.slice(-2))))]);
      const send = (text: string) => (link.write(text), answerOf(link));
      const ask = (path: string, body = "", next = "") =>
        kind === "http2"
          ? answerOf(link.request({ ":path": path }).on("error", () => {}))
          : send(`POST ${path} HTTP/1.1\r\nHost: a\r\nContent-Length: ${body.length}\r\n\r\n${body}${next}`);
      return { ask, send, closed };
    }
    const first = connect();
    for (const size of [100, 200, 280, 335]) await first.ask("/fill/" + size);
    return { ...first, connect, shortages: proc.shortages, [Symbol.dispose]: () => proc.kill() };
  }

  test.each(["net", "listen", "http2", "keepAliveTimeout"])(
    "%s goes on at once, and still notices silence",
    async kind => {
      using server = await start(kind, 350);
      await server.ask("/fill/370");
      expect(await waits(() => server.ask("/"))).toBe(false);
      expect(server.shortages()).toBeGreaterThan(0);
      expect(await server.closed).toBe("closed");
    },
    60_000,
  );
  test.each(["headersTimeout", "requestTimeout"])(
    "a request goes on at once, and %s still ends the next",
    async kind => {
      using server = await start(kind, 350);
      await server.ask("/fill/370", "", "GET / HTTP/1.1\r\n");
      expect(await waits(() => server.send("Host: a\r\n\r\nGET / HTTP/1.1\r\n"))).toBe(false);
      expect(server.shortages()).toBeGreaterThan(0);
      expect(await server.closed).toBe("closed");
    },
    60_000,
  );

  describe.each(["serve", "http"])("a server of %s", kind => {
    test("keeps the clients that it has answered", async () => {
      using server = await start(kind, 0, { BUN_STATIC_MEMORY_MB: "600" });
      const clients = await times(16, server.connect);
      const askAll = async (body = "") => new Set(await Promise.all(clients.map(client => client.ask("/", body))));
      await askAll(Buffer.alloc(3e4, "a").toString());
      for (const size of [570, 594]) await server.ask("/fill/" + size);
      expect(await askAll()).toEqual(new Set(["ok"]));
    }, 60_000);
    test("does not wait for itself", async () => {
      using server = await start(kind, 0, { BUN_STATIC_MEMORY_MB: "1000" });
      await server.ask("/fill/870");
      // A busy machine may take as long as a pause.
      let quick = 0;
      for (let n = 0; n < 60 && quick < 3; n++) quick = (await waits(() => server.ask("/nest/22"))) ? 0 : quick + 1;
      expect(quick).toBe(3);
    }, 120_000);
    test("collects without going past the limit", async () => {
      using server = await start(kind, 0, { BUN_STATIC_MEMORY_MB: "1600" });
      for (const path of ["/fill/1582", "/nest/1", "/nest/1"]) await server.ask(path);
      expect(await server.ask("/within/1600")).toBe("ok");
    }, 60_000);
    test("lets no modest upload overtake the others again and again", async () => {
      using server = await start(kind, 0, { BUN_STATIC_MEMORY_MB: "800" });
      const clients = await times(64, server.connect);
      await Promise.all(clients.map(client => client.ask("/")));
      await server.ask("/fill/720");
      const body = Buffer.alloc(6e4, "a").toString();
      let [unserved, repeats] = [clients.length, 0];
      async function upload({ ask }) {
        for (await ask("/", body), unserved--; unserved; repeats++) await ask("/", body);
      }
      await Promise.all(clients.map(upload));
      expect(repeats).toBeLessThan(4 * clients.length);
    }, 60_000);
  });

  describe.skipIf(!Bun.which("cc") || without !== "inference")("in a control group", () => {
    const lines = (sizes: object) =>
      Object.entries({ first: 0, ...sizes }).reduce((text, [name, size]) => `${text}${name} ${size * MB}\n`, "");
    const group = (limit: number, sizes = {}) => ({
      "proc/self/cgroup": "0::/outer/inner\n",
      "sys/fs/cgroup/outer/inner/memory.max": "max\n",
      "sys/fs/cgroup/outer/memory.max": limit * MB + "\n",
      "sys/fs/cgroup/outer/memory.stat": lines(sizes),
    });
    const older = (limit: number, sizes = {}) => ({
      "proc/self/cgroup": "5:cpu:/\n4:memory:/of/the/host\n0::/\n",
      "sys/fs/cgroup/memory/memory.limit_in_bytes": limit * MB + "\n",
      "sys/fs/cgroup/memory/memory.stat": lines(sizes),
    });
    const startIn = (root: object) => start("serve", 0, { LD_PRELOAD: "./group.so", ROOT: String(root) });
    function change(root: object, sizes: object) {
      writeFileSync(root + "/next", lines(sizes));
      renameSync(root + "/next", root + "/sys/fs/cgroup/outer/memory.stat");
    }
    test.each([
      ["the limit of an outer group", true, group(400)],
      ["a soft limit", true, { ...group(9000), "sys/fs/cgroup/outer/inner/memory.high": 400 * MB + "\n" }],
      ["the limit of an older kind of container", true, older(400)],
      ["a group that cannot be read", false, { "proc/self/cgroup": "0::/outer\n" }],
      ["a limit that is nonsense", false, { ...group(400), "sys/fs/cgroup/outer/memory.max": "-1" }],
      ["cached files", false, group(600, { file: 590, active_file: 590 })],
      ["a limit that swap has outgrown", false, { ...group(400), "proc/self/status": "\nVmSwap:\t  500000 kB\n" }],
    ])(
      "memory is short with %s: %p",
      async (_, expected, files) => {
        using root = tempDir("bun-static-group", files);
        using server = await startIn(root);
        // Swap is read at most every 50 ms, and a fast machine gets this far in less.
        await Bun.sleep(70);
        await server.ask("/fill/370");
        expect(await waits(() => server.ask("/"))).toBe(false);
        // It takes one collection to learn that a limit is none.
        expect(server.shortages() > +("proc/self/status" in files)).toBe(expected);
      },
      60_000,
    );
    /** The group is read at most every 50 ms, and less often with much room. */
    async function someWait(ask: () => Promise<string>) {
      for (let n = 0; n < 10; n++) if ((await Bun.sleep(30), await waits(ask))) return true;
      return false;
    }
    test.each([
      ["uses", true, { anon: 580, active_anon: 580 }],
      ["has freed lazily", false, { anon: 580, inactive_file: 245 }],
      ["has left of huge pages", false, { anon: 335, shmem: 0, inactive_anon: 580 }],
      ["has written to files in memory", true, { anon: 335, shmem: 245, inactive_anon: 580 }],
    ])(
      "memory is short because of what another process %s: %p",
      async (_, expected, sizes) => {
        using root = tempDir("bun-static-group", group(600));
        using server = await startIn(root);
        let size = (change(root, sizes), 335);
        expect(await someWait(() => server.ask("/fill/" + (size += 2)))).toBe(false);
        expect(server.shortages() > 0).toBe(expected);
      },
      60_000,
    );
    test("light clients do not wait for another process", async () => {
      using root = tempDir("bun-static-group", group(600));
      using server = await startIn(root);
      for (let n = 0; n < 20000; n++) await server.ask("/");
      change(root, { anon: 580, active_anon: 580 });
      expect(await someWait(() => server.ask("/"))).toBe(false);
    }, 60_000);
    test("nor do any if the buffers of sockets fill the memory", async () => {
      using root = tempDir("bun-static-group", group(400));
      using server = await startIn(root);
      await server.ask("/fill/365");
      change(root, { anon: 365, active_anon: 365, sock: 20 });
      expect(await someWait(() => server.ask("/"))).toBe(false);
    }, 60_000);
  });
});

describe.skipIf(!hasTier || isASAN)("relief comes before the engine's next read of a fast client", () => {
  let directory: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    directory = tempDir("bun-static-reads", {
      "loaded.cjs": `module.exports = (name, ...args) => require(name).createServer(...args);`,
      "main.cjs": `const createServer = require(process.cwd() + "/loaded.cjs");
        const kilobytes = () => +/RssAnon:\\s*(\\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1];
        const kept = [];
        const fill = megabytes => { while (kilobytes() < megabytes * 1024) kept.push(Buffer.alloc(1e6, 1)); };
        // A small process keeps a small reserve.
        fill(200);
        let [count, isFilled] = [0, false];
        function onData({ length }) {
          if (isFilled) (console.error("next", kept.every(bytes => bytes[0])), process.exit());
          // Only a full read is repeated. The kernel may never have that much.
          if (length < 500_000 && ++count < 1000) return Bun.sleepSync(1);
          fill(370), (isFilled = true);
          // What is known of the memory gets stale.
          Bun.sleepSync(100);
          console.error("filled");
        }
        const read = socket => socket.on("data", onData);
        const secure = process.argv[2] !== "accepted" && createServer("node:tls", ${JSON.stringify(keys)}, read);
        const serve = secure ? socket => secure.emit("connection", socket) : read;
        const server = process.argv[2] === "adopted" ? require("node:net").createServer(serve) : createServer("node:net", serve);
        server.listen(0, "127.0.0.1", () => console.log(String(server.address().port)));`,
    });
    const flags = ["-o", "main", "--without", "inference", "--allow-code-from-disk"];
    const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", ...flags];
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: bunEnv });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  test.each(["accepted", "adopted", "upgraded"])(
    "of a socket that it has %s",
    async kind => {
      await using proc = spawnWatched(["./main", kind], String(directory), { ...bunEnv, BUN_STATIC_MEMORY_MB: "400" });
      const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
      const socket =
        kind !== "accepted" ? tls.connect(port, "127.0.0.1", { ca: keys.cert }) : net.connect(port, "127.0.0.1");
      const bytes = Buffer.alloc(8 * MB);
      const send = () => socket.write(bytes, error => error || setImmediate(send));
      socket.on("error", () => {}).on("connect", send);
      await proc.exited;
      socket.destroy();
      expect(proc.errors()).toMatch(/filled\n[^]*memory is short\n[^]*next true\n/);
    },
    60_000,
  );
});

test.skipIf(!hasTier || isASAN)(
  "the chunks of an adopted descriptor do not pile up",
  async () => {
    using directory = tempDir("bun-static-chunks", {
      "loaded.cjs": `module.exports = (...args) => require("node:tls").createServer(...args);`,
      "main.cjs": `const kilobytes = () => +/RssAnon:\\s*(\\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1];
      const secure = require(process.cwd() + "/loaded.cjs")(${JSON.stringify(keys)}, socket => {
        const [first, growths] = [kilobytes(), []];
        let bytes = 0;
        socket.on("data", ({ length }) => (bytes += length) > 4e6 * growths.length && growths.push(kilobytes() - first));
        socket.on("end", () => console.error(bytes + " " + growths.sort((a, b) => a - b)[growths.length >> 1]));
      });
      const server = require("node:net").createServer(socket => (server.close(), secure.emit("connection", socket)));
      server.listen(0, "127.0.0.1", () => console.log(String(server.address().port)));`,
    });
    const options = { cwd: String(directory), stderr: "pipe", env: bunEnv } as const;
    const flags = ["-o", "main", "--without", "inference", "--allow-code-from-disk"];
    await using build = Bun.spawn([bunExe(), join(import.meta.dir, "../cli.ts"), "main.cjs", ...flags], options);
    expect({ stderr: await build.stderr.text(), exitCode: await build.exited }).toMatchObject({ exitCode: 0 });
    await using proc = Bun.spawn(["./main"], options);
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const socket = tls.connect(port, "127.0.0.1", { ca: keys.cert });
    const bytes = Buffer.alloc(4 * MB);
    for (let n = 0; n < 100; n++) await new Promise(resolve => socket.write(bytes, resolve));
    socket.resume().end();
    const [length, growth] = (await proc.stderr.text()).split(" ").map(Number);
    expect(length).toBe(400 * MB);
    // It is about 20 MB, and would be 50 to 80.
    expect(growth).toBeLessThan(35_000);
    expect(await proc.exited).toBe(0);
  },
  600_000,
);
