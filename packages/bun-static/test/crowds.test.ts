// Servers with little memory, and many streams or connections.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const times = <T>(count: number, make: () => T) => Promise.all(Array.from({ length: count }, make));
const [MB, PAUSE] = [2 ** 20, 400];
async function waits(work: () => Promise<unknown>) {
  const start = performance.now();
  return (await work(), performance.now() - start >= PAUSE);
}

const [DATA, HEADERS, SETTINGS, WINDOW_UPDATE] = [0, 1, 4, 8];
const word = (n: number) => [24, 16, 8, 0].map(shift => (n >> shift) & 255);
const frame = (type: number, flags: number, id: number, payload: number[]) =>
  Buffer.from([...word((payload.length << 8) | type), flags, ...word(id), ...payload]);

/** A client of HTTP/2 that opens no window by itself. */
function sessionOn(socket: net.Socket, window: number) {
  const streams: { size: number; tail: Buffer }[] = [];
  let [input, lastId] = [Buffer.alloc(0), -1];
  const allow = (id: number, size: number) => socket.write(frame(WINDOW_UPDATE, 0, id, word(size)));
  socket.write("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
  (socket.write(frame(SETTINGS, 0, 0, [0, 4, ...word(window)])), allow(0, 2 ** 30));
  socket.on("data", (chunk: Buffer) => {
    input = Buffer.concat([input, chunk]);
    for (
      let end;
      input.length >= 9 && input.length >= (end = 9 + input.readUIntBE(0, 3));
      input = input.subarray(end)
    ) {
      const stream = streams[input.readUInt32BE(5)];
      if (input[3] === DATA && end > 9) [stream.size, stream.tail] = [stream.size + end - 9, input.subarray(9, end)];
    }
  });
  function head(path: string) {
    streams[(lastId += 2)] = { size: 0, tail: input };
    return frame(HEADERS, 5, lastId, [0x82, 0x86, 1, 1, 97, 4, path.length, ...Buffer.from(path)]);
  }
  /** Returns the number of the last stream. */
  const send = (...paths: string[]) => (socket.write(Buffer.concat(paths.map(head))), lastId);
  async function until(id: number, size: number) {
    while (streams[id].size < size) await once(socket, "data");
    return streams[id].tail;
  }
  const ask = async (...paths: string[]) => parseInt(String(await until(send(...paths), 1)).slice(1));
  return { allow, send, until, ask };
}

describe.skipIf(!hasTier || isASAN).each(["inference", "parts", "parts,closed"])("crowds, --without %s", without => {
  let directory: ReturnType<typeof tempDir>;
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: bunEnv });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }
  beforeAll(async () => {
    directory = tempDir("bun-static-crowds", {});
    const here = (path: string) => join(import.meta.dir, path);
    await run(bunExe(), here("../cli.ts"), here("scarcity/crowds.mjs"), "-o", "server", "--without", without);
    if (Bun.which("cc")) await run("cc", "-shared", "-fPIC", here("scarcity/group.c"), "-o", "group.so");
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  async function start(kind: string, env: object = { BUN_STATIC_MEMORY_MB: "400" }) {
    const proc = Bun.spawn(["./server", kind], { cwd: String(directory), env: { ...bunEnv, ...env } });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const connect = () => net.connect({ port, host: "127.0.0.1", noDelay: true }).on("error", () => {});
    async function askOn(socket: net.Socket, path: string) {
      socket.write("GET " + path + " HTTP/1.1\r\nHost: a\r\n\r\n");
      return parseInt(String(await once(socket, "data")).split("<")[1]);
    }
    const ask = kind === "http" ? askOn.bind(null, connect()) : sessionOn(connect(), MB).ask;
    async function fill(size: number) {
      for (const step of [100, 200, 280, 335, size]) await ask("/fill/" + step);
    }
    return { proc, connect, ask, fill, [Symbol.dispose]: () => proc.kill(9) };
  }

  describe.each(["http2", "serve"])("HTTP/2 of %s", kind => {
    test("lets requests wait", async () => {
      using server = await start(kind);
      await server.fill(370);
      expect(await waits(() => server.ask("/"))).toBe(true);
    }, 60_000);
    test("lets an answer go on during a pause, until its client asks for more", async () => {
      using server = await start(kind);
      const client = sessionOn(server.connect(), 1000);
      const id = client.send("/bytes/1");
      await client.until(id, 1000);
      await server.fill(370);
      async function download() {
        for (let size = 2000; size < 9000; size += 1000) await (client.allow(id, 1000), client.until(id, size));
      }
      async function askForMore() {
        expect(await waits(download)).toBe(false);
        for (let n = 0; n < 2; n++) await client.ask("/");
      }
      expect(await waits(askForMore)).toBe(true);
    }, 60_000);
  });
  test("node:http2 frees what it has sent of an answer", async () => {
    using server = await start("http2", { BUN_STATIC_MEMORY_MB: "200" });
    const client = sessionOn(server.connect(), 1000);
    for (let n = 0; n < 40; n++) {
      const id = client.send("/bytes/6");
      await client.until(id, 1000);
      await (client.allow(id, 5 * MB), client.until(id, 5 * MB));
    }
    expect(await server.ask("/peak")).toBeLessThanOrEqual(200);
  }, 60_000);
  test("node:http2 goes on sending between the requests of one read", async () => {
    using server = await start("http2");
    const client = sessionOn(server.connect(), 64 * MB);
    expect(await client.ask("/bytes/32", ...Array(80).fill("/work/20"))).toBe(32);
  }, 60_000);

  test("uploads that break together are not in memory together", async () => {
    using server = await start("http");
    const sockets = await times(400, server.connect);
    for (const socket of sockets) socket.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 99999\r\n\r\n");
    while ((await server.ask("/open")) < sockets.length);
    await server.fill(340);
    server.proc.kill("SIGSTOP");
    for (const socket of sockets) await new Promise(resolve => socket.write(Buffer.alloc(5e4), resolve));
    await Promise.all(sockets.map(socket => once(socket.resetAndDestroy(), "close")));
    server.proc.kill("SIGCONT");
    while (await server.ask("/open"));
    expect(await server.ask("/peak")).toBeLessThanOrEqual(400);
  }, 60_000);

  const limit = 480 * MB + "\n";
  const groups = {
    newer: {
      "proc/self/cgroup": "0::/inner\n",
      "sys/fs/cgroup/inner/memory.max": limit,
      "sys/fs/cgroup/inner/memory.stat": "anon 0\nslab_reclaimable " + 40 * MB + "\n",
    },
    older: {
      "proc/self/cgroup": "4:memory:/\n",
      "sys/fs/cgroup/memory/memory.limit_in_bytes": limit,
      "sys/fs/cgroup/memory/memory.stat": "cache 0\n",
      "sys/fs/cgroup/memory/memory.kmem.usage_in_bytes": 40 * MB + "\n",
    },
  };
  const hasDescriptors = !(+Bun.spawnSync(["sh", "-c", "ulimit -Hn"]).stdout.toString() < 20000);
  describe.skipIf(!Bun.which("cc") || !hasDescriptors).each(["newer", "older"])("in the %s kind of group", name => {
    test.each([
      [300, false],
      [15000, true],
    ])(
      "what the kernel has for %d connections makes clients wait: %p",
      async (count, expected) => {
        using root = tempDir("bun-static-group", groups[name]);
        using server = await start("http", { LD_PRELOAD: "./group.so", ROOT: String(root) });
        for (let n = 0; n < count; n += 300)
          (await times(300, () => once(server.connect(), "connect")), await server.ask("/"));
        await server.fill(380);
        // The group is read at most every 50 ms.
        await Bun.sleep(70);
        await server.ask("/fill/414");
        expect(await waits(() => server.ask("/"))).toBe(expected);
      },
      60_000,
    );
  });
});
