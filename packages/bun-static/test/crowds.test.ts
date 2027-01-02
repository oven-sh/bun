// Servers with little memory, and many streams or connections.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { connect as connectTLS } from "node:tls";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";
import { spawnWatched } from "./shortage";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const hasDescriptors = hasTier && !(+Bun.spawnSync(["sh", "-c", "ulimit -Hn"]).stdout.toString() < 20000);
const times = <T>(count: number, make: () => T) => Promise.all(Array.from({ length: count }, make));
const [MB, PAUSE] = [2 ** 20, 400];
async function waits(work: () => Promise<unknown>) {
  const start = performance.now();
  return (await work(), performance.now() - start >= PAUSE);
}

const [DATA, HEADERS, SETTINGS, PING, WINDOW_UPDATE] = [0, 1, 4, 6, 8];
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
    const [flags, method] = path.endsWith("/post") ? [4, 0x83] : [5, 0x82];
    return frame(HEADERS, flags, lastId, [method, 0x86, 1, 1, 97, 4, path.length, ...Buffer.from(path)]);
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

/** Its end() does not end the socket. */
function secure(below: net.Socket) {
  const socket = new Duplex({ read() {}, write: (chunk, _, done) => void below.write(chunk, () => done()) });
  below.on("data", chunk => socket.push(chunk));
  return connectTLS({ socket, servername: "localhost", ca: tls.cert, ALPNProtocols: ["h2"] }).on("error", () => {});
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

  async function start(kind: string, env: object = { BUN_STATIC_MEMORY_MB: "400" }, program = ["./server"]) {
    const proc = spawnWatched([...program, kind], String(directory), { ...bunEnv, ...env });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const connect = () => net.connect({ port, host: "127.0.0.1", noDelay: true }).on("error", () => {});
    async function askOn(socket: net.Socket, path: string) {
      socket.write("GET " + path + " HTTP/1.1\r\nHost: a\r\n\r\n");
      return parseInt(String(await once(socket, "data")).split("<")[1]);
    }
    async function askByQuic(path: string, more?: RequestInit) {
      const options = { ...more, protocol: "http3", tls: { ca: tls.cert } } as const;
      return parseInt((await (await fetch("https://127.0.0.1:" + port + path, options)).text()).slice(1));
    }
    const wrap = (socket: net.Socket) => ("KEYS" in env ? secure(socket) : socket);
    const ask =
      kind === "http3" ? askByQuic : kind === "http" ? askOn.bind(null, connect()) : sessionOn(wrap(connect()), MB).ask;
    async function fill(size: number) {
      for (const step of [100, 200, 280, 335, size]) await ask("/fill/" + step);
    }
    const idle: net.Socket[] = [];
    async function crowd(count: number) {
      while (idle.length < count)
        (await times(300, () => once((idle[idle.length] = connect()), "connect")), await ask("/"));
    }
    function stop() {
      // Without a reset, a firewall remembers them for minutes, and lets nobody connect once its table is full.
      for (const socket of idle) socket.resetAndDestroy();
      proc.kill(9);
    }
    return { proc, connect, wrap, ask, askByQuic, fill, crowd, [Symbol.dispose]: stop };
  }

  describe.each(["http2", "serve"])("HTTP/2 of %s", kind => {
    test("lets no request wait", async () => {
      using server = await start(kind);
      await server.fill(370);
      expect(await waits(() => server.ask("/"))).toBe(false);
    }, 60_000);
    test.each([1, 4])(
      "lets no upload wait, with %d of 4 frames to come",
      async left => {
        using server = await start(kind);
        const socket = server.connect();
        const client = sessionOn(socket, 1000);
        const id = client.send("/whole/post");
        const frames = [0, 0, 0, 1].map(flags => frame(DATA, flags, id, Array(12000).fill(1)));
        await (socket.write(Buffer.concat(frames.slice(0, -left))), client.ask("/"));
        await server.fill(370);
        expect(await waits(() => (socket.write(Buffer.concat(frames.slice(-left))), client.until(id, 1)))).toBe(false);
      },
      60_000,
    );
    test("lets an answer go on, and what its client asks for next", async () => {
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
      expect(await waits(askForMore)).toBe(false);
    }, 60_000);
    test("takes a message on an open stream at once", async () => {
      using server = await start(kind);
      const socket = server.connect();
      const client = sessionOn(socket, 1000);
      const id = client.send("/whole/post");
      await client.until(client.send("/bytes/1"), 1000);
      await server.fill(370);
      expect(await waits(() => (socket.write(frame(DATA, 1, id, [1])), client.until(id, 1)))).toBe(false);
    }, 60_000);
    async function startBehind(env?: object, filled = 370) {
      const server = await start(kind, env);
      const below = server.connect();
      const socket = server.wrap(below);
      const client = sessionOn(socket, 1000);
      const id = client.send("/bytes/1");
      await client.until(id, 1000);
      await server.fill(filled);
      const answers: number[] = [];
      async function keepAsking() {
        for (let size = 2000; size < 6000; size += 1000)
          await (answers.push(client.send("/count")), client.allow(id, 1000), client.until(id, size));
      }
      /** Another client may overtake them by a few turns. */
      async function countBegun() {
        for (let n = 0; n < 5; n++) await server.ask("/");
        return server.ask("/open");
      }
      return { ...server, below, socket, client, answers, keepAsking, countBegun };
    }
    test("takes windows and requests as they come", async () => {
      using server = await startBehind();
      expect(await waits(server.keepAsking)).toBe(false);
      const answers = await Promise.all(server.answers.map(id => server.client.until(id, 1)));
      expect(answers.join("")).toBe("<1><2><3><4>");
    }, 60_000);
    test.each(["end", "resetAndDestroy"] as const)(
      "loses none of those requests to the client's %s()",
      async method => {
        using server = await startBehind();
        await server.keepAsking();
        await once(server.socket[method](), "close");
        // After a reset, the first answer may end the session.
        expect(await server.countBegun()).toBeGreaterThanOrEqual(method === "end" ? 4 : 1);
      },
      60_000,
    );
    test.each(["end", "failure"])(
      "loses none of them to the %s of TLS",
      async how => {
        using server = await startBehind({ BUN_STATIC_MEMORY_MB: "400", KEYS: JSON.stringify(tls) });
        await server.keepAsking();
        how === "end" ? server.socket.end() : server.below.write("\x17\x03\x03\0\x20" + "a".repeat(32));
        await once(server.below, "data");
        expect(await server.countBegun()).toBe(4);
      },
      60_000,
    );
    test("lets one of them close a connection that has been reset", async () => {
      using server = await startBehind();
      (server.proc.kill("SIGSTOP"), server.client.send("/close"));
      await new Promise(resolve => server.socket.write("", resolve));
      await once(server.socket.resetAndDestroy(), "close");
      server.proc.kill("SIGCONT");
      expect(await Promise.race([server.ask("/").then(() => "answer"), server.proc.exited])).toBe("answer");
    }, 60_000);
    test("runs the jobs of each before the next, also after a reset", async () => {
      using server = await startBehind();
      await (server.client.send("/job", "/job", "/job"), server.keepAsking());
      await once(server.socket.resetAndDestroy(), "close");
      expect(await server.ask("/overlaps")).toBe(0);
    }, 60_000);
    test("begins all the requests of one read at once", async () => {
      using server = await startBehind();
      expect(await server.client.ask(...Array(60).fill("/together"))).toBe(60);
    }, 60_000);
    test("does not pace requests", async () => {
      using server = await startBehind(undefined, 360);
      await server.client.ask("/");
      const before = performance.now();
      for (let n = 0; n < 50; n++) await server.client.ask(...Array(30).fill("/"));
      expect(performance.now() - before).toBeLessThan(1600);
    }, 60_000);
    test("frees garbage for the requests of one read", async () => {
      using server = await start(kind);
      const client = sessionOn(server.connect(), 1000);
      for (const size of [100, 200, 280]) await server.ask("/fill/" + size);
      await server.ask("/drop");
      for (let id = 1, last = client.send(...Array(90).fill("/bytes/2")); id <= last; id += 2) {
        await client.until(id, 1000);
        await (client.allow(id, 2 * MB), client.until(id, 2 * MB));
      }
      expect(await server.ask("/peak")).toBeLessThanOrEqual(400);
    }, 60_000);
    test("lets each of many clients ask for more", async () => {
      using server = await start(kind);
      const clients = await times(8, () => sessionOn(server.connect(), 1000));
      for (const client of clients) await client.until(client.send("/bytes/1"), 1000);
      await server.fill(370);
      expect(await waits(() => Promise.all(clients.map(client => client.ask("/keep/2"))))).toBe(false);
    }, 60_000);
  });
  test.each(["nothing", "a request of a session", "an answer that is not read", "a request of HTTP/1"])(
    "with %s under way, a new client of Bun.serve does not wait",
    async what => {
      using server = await start("serve");
      const [session, socket] = [sessionOn(server.connect(), 1000), server.connect()];
      const next = what.includes("HTTP/1") ? "PUT / HTTP/1.1\r\nHost: a\r\nContent-Length: 1\r\n\r\n" : "";
      await (socket.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n" + next), once(socket, "data"));
      await session.ask(what.includes("session") ? "/whole/post" : what.includes("answer") ? "/bytes/1" : "/", "/");
      await server.fill(370);
      expect(await waits(() => sessionOn(server.connect(), 1000).ask("/"))).toBe(false);
    },
    60_000,
  );
  test("nor does it if the one before it has left much behind", async () => {
    using server = await start("serve");
    await server.fill(360);
    await sessionOn(server.connect(), 1000).ask("/fill/380");
    expect(await waits(() => sessionOn(server.connect(), 1000).ask("/"))).toBe(false);
  }, 60_000);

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
  test.each(["TCP", "a Unix socket"])(
    "node:http2 hears why the rest of an upload is refused, over %s",
    async kind => {
      const path = kind === "TCP" ? undefined : join(String(directory), "s");
      await using peer = net.createServer({ pauseOnConnect: true, noDelay: true });
      await once(peer.listen(path ? { path } : { port: 0, host: "127.0.0.1" }), "listening");
      const address = JSON.stringify(path ?? { port: (peer.address() as net.AddressInfo).port, host: "127.0.0.1" });
      await using proc = Bun.spawn(["./server", "upload", address], {
        cwd: String(directory),
        env: bunEnv,
        stdio: ["pipe", "pipe", "pipe"],
      });
      const [socket] = await once(peer, "connection");
      const windows = [frame(SETTINGS, 0, 0, [0, 4, ...word(2 ** 30)]), frame(WINDOW_UPDATE, 0, 0, word(2 ** 30))];
      socket.write(Buffer.concat([...windows, frame(PING, 0, 0, Array(8).fill(0))]));
      await proc.stderr.getReader().read();
      await new Promise(resolve => socket.write(frame(HEADERS, 5, 1, [0x8c]), resolve));
      await once(path ? socket.destroy() : socket.resetAndDestroy(), "close");
      await proc.stdin.end();
      expect(await proc.stdout.text()).toBe("400\n");
    },
    60_000,
  );

  test("a new client comes before hundreds of handshakes", async () => {
    await using proc = Bun.spawn(["./server", "tls", "400"], {
      cwd: String(directory),
      env: { ...bunEnv, KEYS: JSON.stringify(tls) },
      stdin: "pipe",
    });
    const output = proc.stdout.getReader();
    const next = async () => parseInt(Buffer.from((await output.read()).value!).toString());
    const port = await next();
    const connect = () => net.connect({ port, host: "127.0.0.1", noDelay: true }).on("error", () => {});
    const say = (socket: net.Socket, text: string) =>
      new Promise<net.Socket>(resolve => socket.write(text, () => resolve(socket)));
    const sockets = await times(400, () => say(connect(), "\x16"));
    await next();
    for (const socket of sockets) await say(socket, "not the rest of a record");
    await say(connect(), "\x16");
    await proc.stdin.end();
    expect(await next()).toBeLessThan(100);
  }, 60_000);
  test("garbage makes room for uploads over HTTP/3", async () => {
    using server = await start("http3", { BUN_STATIC_MEMORY_MB: "400", KEYS: JSON.stringify(tls) });
    const [mayBegin, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let unfinished = 40;
    async function* body() {
      yield Buffer.alloc(1);
      await mayBegin.promise;
      for (let n = 0; n < 64; n++) yield Buffer.alloc(MB / 16);
      await (--unfinished ? mayEnd.promise : mayEnd.resolve());
    }
    const sizes = times(40, () => server.askByQuic("/", { method: "POST", body: new Response(body()).body }));
    while ((await server.ask("/open")) < 40);
    for (const path of ["/fill/320", "/drop"]) await server.ask(path);
    mayBegin.resolve();
    expect(await sizes).toEqual(Array(40).fill(4 * MB + 1));
    expect(await server.ask("/peak")).toBeLessThanOrEqual(400);
  }, 60_000);
  test("and for a download", async () => {
    await using peer = net.createServer().listen(0, "127.0.0.1");
    await once(peer, "listening");
    const url = "http://127.0.0.1:" + (peer.address() as net.AddressInfo).port;
    const env = { ...bunEnv, BUN_STATIC_MEMORY_MB: "400" };
    await using proc = Bun.spawn(["./server", "download", url], { cwd: String(directory), env, stderr: "pipe" });
    const [socket] = await once(peer, "connection");
    await once(
      socket.on("error", () => {}),
      "data",
    );
    socket.write("HTTP/1.1 200 OK\r\nContent-Length: " + 120 * MB + "\r\n\r\n");
    await proc.stderr.getReader().read();
    // The thread that reads it does not wait for a collection.
    for (let n = 0; n < 120; n++) await (socket.write(Buffer.alloc(MB)), Bun.sleep(20));
    expect(await proc.stdout.text()).toBe("120 true\n");
  }, 60_000);

  async function askAfterBrokenUploads(path: string, program?: string[]) {
    using server = await start("http", undefined, program);
    const sockets = await times(400, server.connect);
    for (const socket of sockets) socket.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 99999\r\n\r\n");
    while ((await server.ask("/open")) < sockets.length);
    await server.fill(340);
    server.proc.kill("SIGSTOP");
    // On a busy machine, its last poll could still find uploads that have not broken yet.
    while (!readFileSync("/proc/" + server.proc.pid + "/stat", "utf8").includes(") T ")) await Bun.sleep(1);
    for (const socket of sockets) await new Promise(resolve => socket.write(Buffer.alloc(5e4), resolve));
    await Promise.all(sockets.map(socket => once(socket.resetAndDestroy(), "close")));
    server.proc.kill("SIGCONT");
    while (await server.ask("/open"));
    return await server.ask(path);
  }
  test("uploads that break together are only in memory together where they are in Bun", async () => {
    let most = 400;
    if (without !== "inference") {
      // The engine's node:http, which is Bun's, closes none of them before the end of the turn.
      const [plain, sent] = [[bunExe(), join(import.meta.dir, "scarcity/crowds.mjs")], 400 * 5e4];
      const held = await askAfterBrokenUploads("/held", plain);
      expect(held).toBe(8 * sent);
      // Half of the chunks may not have been collected yet. Bun has more of them left, but how many varies.
      most = 340 + (held + sent / 2) / MB;
    }
    expect(await askAfterBrokenUploads("/peak")).toBeLessThanOrEqual(most);
  }, 60_000);
  test.skipIf(!hasDescriptors)(
    "thousands of those cost little more than with enough memory",
    async () => {
      async function cost(limit: string) {
        using server = await start("http", { BUN_STATIC_MEMORY_MB: limit });
        const sockets: net.Socket[] = [];
        while (sockets.length < 4000) {
          for (const socket of await times(200, server.connect))
            (sockets.push(socket), socket.write("PUT / HTTP/1.1\r\nHost: a\r\nContent-Length: 99999\r\n\r\n"));
          while ((await server.ask("/open")) < sockets.length);
        }
        await server.fill(380);
        server.proc.kill("SIGSTOP");
        const bytes = Buffer.alloc(5e4);
        for (const socket of sockets) await new Promise(resolve => socket.write(bytes, resolve));
        await Promise.all(sockets.map(socket => once(socket.resetAndDestroy(), "close")));
        const fields = () => readFileSync("/proc/" + server.proc.pid + "/stat", "utf8").split(" ");
        const ticks = ([user, system] = fields().slice(13)) => +user + +system;
        const before = ticks();
        server.proc.kill("SIGCONT");
        while (await server.ask("/open"));
        return ticks() - before;
      }
      expect(await cost("400")).toBeLessThan(5 * (await cost("4000")) + 50);
    },
    120_000,
  );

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
  describe.skipIf(!Bun.which("cc") || !hasDescriptors).each(["newer", "older"])("in the %s kind of group", name => {
    test.each([
      [300, false],
      [15000, true],
    ])(
      "what the kernel has for %d connections makes memory short: %p",
      async (count, expected) => {
        using root = tempDir("bun-static-group", groups[name]);
        using server = await start("http", { LD_PRELOAD: "./group.so", ROOT: String(root) });
        await server.crowd(count);
        await server.fill(380);
        // The group is read at most every 50 ms.
        await Bun.sleep(70);
        await server.ask("/fill/414");
        expect(await waits(() => server.ask("/"))).toBe(false);
        expect(server.proc.shortages() > 0).toBe(expected);
      },
      60_000,
    );
    test("it does so however fast they come", async () => {
      using root = tempDir("bun-static-group", groups[name]);
      await run("cc", "-shared", "-fPIC", join(import.meta.dir, "scarcity/instant.c"), "-o", "instant.so");
      using server = await start("http", { LD_PRELOAD: "./group.so ./instant.so", ROOT: String(root) });
      await server.ask("/fill/100");
      await server.crowd(15000);
      await server.fill(380);
      await server.ask("/fill/414");
      await server.ask("/");
      expect(server.proc.shortages()).toBeGreaterThan(0);
    }, 60_000);
  });
});
