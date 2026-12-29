// What test/fuzzers/system has found. Each program names its cases, and runs one at a time.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { expectSameAsBun } from "./comparing";

const FILLABLE = ["env", "BUN_STATIC_BYTES_INSIDE=1"];
const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
async function run(...cmd: string[]) {
  using cwd = tempDir("bun-static-found", {});
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: bunEnv,
    cwd: `${cwd}`,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("found in the system library", () => {
  test.each([
    ["library.js", ["--without", "inference", "--check"]],
    ["prelude.js", ["--without", "inference"]],
    ["prelude.js", ["--without", "parts"]],
    ["inherited.js", ["--without", "inference"]],
    ["inherited.js", ["--without", "parts"]],
    ["network.js", ["--without", "inference"]],
    ["connections.js", ["--without", "inference", "--check"]],
    ["emitted.js", ["--without", "inference", "--check"]],
    ["emitted.js", []],
    ["computed-modules.js", ["--without", "inference"]],
    ["other-ws.js", ["--without", "inference,sharing", "--allow-code-from-disk"]],
    ["full-stack.js", ["--without", "inference"]],
    ["stack-cycles.js", []],
    ["stack-timers.js", ["--without", "parts"]],
    ["promise-order.js", ["--without", "inference"]],
    ["promise-order.js", ["--without", "parts"]],
    ["promise-order-closed.js", ["--without", "system"]],
    ["slow-peers.js", ["--without", "inference"]],
    ["last-input.js", ["--without", "inference", "--check"]],
    ["child-output.js", ["--without", "inference", "--check"]],
    ["added-names.js", ["--without", "inference"]],
    ["established.js", ["--without", "inference"]],
    ["descriptors.js", ["--without", "inference"]],
    ["native-environment.js", ["--without", "inference"]],
    ["native-environment.js", ["--without", "parts"]],
    ["intervals.js", ["--without", "inference"]],
    ["intervals.js", ["--without", "parts"]],
    ["workers.js", ["--without", "inference"]],
    ["workers.js", ["--without", "parts"]],
    ["collections.js", ["--without", "inference"]],
    ["collections.js", ["--without", "parts"]],
  ])("%s %j", async (file, flags) => {
    using directory = tempDir("bun-static-found", {});
    const [source, output] = [join(import.meta.dir, "found/system", file), `${directory}/main`];
    expect(await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, ...flags)).toMatchObject({
      exitCode: 0,
    });
    for (const name of (await run(bunExe(), source)).stdout.trim().split(",")) {
      const expected = await run(bunExe(), source, name);
      expect({ name, ...expected }).toEqual({ name, stdout: expect.stringMatching(/./), stderr: "", exitCode: 0 });
      const setting = name === "moreThanTheHeapHolds" ? FILLABLE : [];
      expect({ name, ...(await run(...setting, output, name)) }).toEqual({ name, ...expected });
    }
  });

  test("a slow upload does not time out", () => expectSameAsBun("found/system/slow-uploads.js"), 600_000);

  test("a slow message does not time out", () => expectSameAsBun("found/system/slow-messages.js"), 600_000);

  async function printed(text: string, flags: string[], ...variables: string[]) {
    using directory = tempDir("bun-static-found", { "main.js": text });
    const [source, output] = [`${directory}/main.js`, `${directory}/main`];
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--check", ...flags);
    expect(built).toMatchObject({ exitCode: 0 });
    return await run("env", ...variables, output);
  }

  test.skipIf(isASAN)("a reload frees the bodies of the old routes", async () => {
    const text = `const routes = size => ({ "/": new Response(Buffer.alloc(size, 1)) });
      const server = Bun.serve({ port: 0, routes: routes(3e8) });
      await Bun.sleep(1);
      server.reload({ routes: routes(1) });
      const isFree = () => (Bun.gc(true), process.memoryUsage.rss() < 2e8);
      for (let n = 0; n < 100 && !isFree(); n++) await Bun.sleep(200);
      (console.log(isFree()), server.stop());`;
    expect(await printed(text, ["--without", "inference"])).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(isASAN)("the output that a child has left is in memory once", async () => {
    const text = `const child = Bun.spawn(["head", "-c", "200000000", "/dev/zero"], { timeout: 30_000 });
      if (process.env.HOW !== "untouched") child.stdout.locked;
      await child.exited;
      let size = 0;
      if (process.env.HOW === "write") size = await Bun.write("file", new Response(child.stdout));
      else if (process.env.HOW === "chunks") for await (const chunk of child.stdout) size += chunk.length;
      else size = (await child.stdout.text()).length;
      console.log(size, /VmHWM:\\s*(\\d+)/.exec(await Bun.file("/proc/self/status").text())[1] < 330_000);`;
    using directory = tempDir("bun-static-found", { "main.js": text });
    const [source, output] = [`${directory}/main.js`, `${directory}/main`];
    const cli = join(import.meta.dir, "../cli.ts");
    expect(await run(bunExe(), cli, source, "-o", output, "--without", "inference")).toMatchObject({ exitCode: 0 });
    for (const how of ["untouched", "text", "chunks", "write"]) {
      const result = await run("env", `HOW=${how}`, output);
      expect({ how, ...result }).toEqual({ how, stdout: "200000000 true\n", stderr: "", exitCode: 0 });
    }
  });

  test("an await that never ends does not wait for a cancelled download", async () => {
    const text = `const pull = controller => controller.enqueue(new Uint8Array(1e5));
      const server = Bun.serve({ port: 0, fetch: () => new Response(new ReadableStream({ pull })) });
      const reader = (await fetch(server.url)).body.getReader();
      (await reader.read(), await reader.cancel(), await server.stop(true));
      const start = performance.now();
      process.on("exit", () => console.log(performance.now() - start < 3000));
      await new Promise(() => {});`;
    expect(await printed(text, ["--without", "inference"])).toMatchObject({ stdout: "true\n", exitCode: 13 });
  });

  test("the statistics of another cache do not start the engine", async () => {
    const text = `const cache = { getCacheStats: () => 1 };
      using server = Bun.serve({ port: 0, fetch: () => Response.json(cache.getCacheStats()) });
      console.log(await (await fetch(server.url)).text());`;
    expect(await printed(text, ["--without", "inference"], "BUN_STATIC_STATS=1")).toEqual({
      stdout: "1\n",
      stderr: expect.not.stringContaining("starting the engine"),
      exitCode: 0,
    });
  });

  test.each([
    `import { setDefaultResultOrder } from "node:dns/promises";
    import http from "node:http";`,
    `const { setDefaultResultOrder } = await import("dns");
    const { default: http } = await import("http");`,
    `const { setDefaultResultOrder } = require("node:dns").promises;
    const http = (require("node:https"), require("node:_http_agent"));`,
  ])("a module from the disk sets defaults after %s", async imports => {
    using directory = tempDir("bun-static-found", {
      "other.js": `${imports} setDefaultResultOrder("ipv6first"); http.globalAgent = new http.Agent({ maxSockets: 7 });`,
    });
    const text = `import dns from "node:dns";
      import http from "node:http";
      await import(process.env.OTHER);
      console.log(dns.getDefaultResultOrder(), http.get({ port: 1 }).on("error", () => {}).agent.maxSockets);`;
    const flags = ["--without", "inference", "--allow-code-from-disk"];
    const result = await printed(text, flags, `OTHER=${directory}/other.js`);
    expect(result).toEqual({ stdout: "ipv6first 7\n", stderr: "", exitCode: 0 });
  });

  test("the answers to pings share a send if the client has only ended its output", async () => {
    const text = `import http2 from "node:http2";
      import net from "node:net";
      const frame = (type, size) => Buffer.from([0, 0, size, type, ...Buffer.alloc(5 + size)]);
      const start = [Buffer.from("PRI * HTTP/2.0\\r\\n\\r\\nSM\\r\\n\\r\\n"), frame(4, 0)];
      const input = Buffer.concat([...start, ...Array(100).fill(frame(6, 8))]);
      const server = http2.createServer().listen(0, () => net.connect(server.address().port).resume().end(input));
      server.on("session", session => {
        const sizes = [];
        session.on("ping", () => sizes.push(session.socket.bytesWritten));
        session.on("close", () => (console.log(sizes.length, new Set(sizes).size < 10), server.close()));
      });`;
    const result = await printed(text, ["--without", "inference"]);
    expect(result).toEqual({ stdout: "100 true\n", stderr: "", exitCode: 0 });
  });

  test("the statistics of Bun.dns count the lookups of fetch and of a WebSocket", async () => {
    const text = `const server = Bun.serve({ port: 0, fetch: () => new Response() });
      const count = () => console.log(Bun.dns.getCacheStats().totalCount);
      (await fetch(server.url, { keepalive: false }), count());
      (await new Promise(resolve => (new WebSocket(server.url).onerror = resolve)), count());
      server.stop(true);`;
    expect(await printed(text, ["--without", "inference"])).toEqual({ stdout: "1\n2\n", stderr: "", exitCode: 0 });
  });

  test.each([
    [`require("node:diagnostics_channel").subscribe("console.log", () => {});`, "publishes nothing"],
    [`require("node:diagnostics_channel").tracingChannel("module.require").subscribe({});`, "publishes nothing"],
    [`process.binding("http_parser").HTTPParser = class {};`, "a change to HTTPParser"],
    [`import tls from "node:tls"; tls.TLSSocket.prototype._final = null; require(process.argv[2]);`, "does not hold"],
  ])("the build warns of %s", async (text, warning) => {
    using directory = tempDir("bun-static-found", { "main.js": text });
    const flags = ["-o", "main", "--without", "inference", "--allow-code-from-disk"];
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${directory}/main.js`, ...flags);
    expect(built).toMatchObject({ stderr: expect.stringContaining(warning), exitCode: 0 });
  });

  test("an import waits for its first use in a program that may sync it", async () => {
    const text = `import { syncBuiltinESMExports } from "node:module";
      import fs, { existsSync, statSync } from "node:fs";
      import { Script } from "node:vm";
      import { SHARE_ENV } from "node:worker_threads";
      import { jscDescribe } from "bun:jsc";
      fs.existsSync = () => "synced";
      syncBuiltinESMExports();
      fs.existsSync = fs.statSync = () => "too late";
      console.log(existsSync("/"), statSync("/").isDirectory(), process.argv[2] && [Script, SHARE_ENV, jscDescribe]);`;
    const result = await printed(text, [], "BUN_STATIC_STATS=1");
    expect(result).toEqual({
      stdout: "synced true undefined\n",
      stderr: expect.not.stringContaining("engine"),
      exitCode: 0,
    });
  });

  test("large buffers count as external memory", async () => {
    const text = `import { getHeapStatistics } from "node:v8";
      const report = () => console.log(Math.round(process.memoryUsage().arrayBuffers / 1e7), getHeapStatistics().external_memory > 5e7);
      console.log(getHeapStatistics().external_memory > 0);
      report();
      const kept = [Buffer.alloc(3e7), new Float64Array(25e5), new ArrayBuffer(1e7), Array(2e6).fill(0.5), "x".repeat(2e7)];
      report();
      console.log(kept.length);`;
    const stdout = "true\n0 false\n6 true\n5\n";
    expect(await printed(text, ["--without", "inference"])).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.each(["inference", "parts"])(
    "a search of bytes that are being cleared finds no other place, without %s",
    async without => {
      const text = `import fs from "node:fs";
      const [fd, whole, places] = [fs.openSync("/dev/zero", "r"), new Uint8Array(1 << 20), new Set()];
      for (const bytes of [whole.subarray(-4096), Buffer.from(whole.buffer).subarray(-4096)])
        for (let round = 0; round < 2000; round++) {
          bytes[570] = 1;
          const read = new Promise(resolve => fs.read(fd, whole, 0, whole.length, 0, resolve));
          for (let n = 0, at; n < 1e5 && (at = bytes.indexOf(1)) >= 0; n++) if (at !== 570) places.add(at);
          await read;
        }
      console.log([...places]);`;
      // Its memchr for SSE2 reads twice.
      const result = await printed(
        text,
        ["--without", without],
        "GLIBC_TUNABLES=glibc.cpu.hwcaps=-AVX2,-AVX2_Usable,-BMI2",
      );
      expect(result).toEqual({ stdout: "[]\n", stderr: "", exitCode: 0 });
    },
  );

  test("files need no engine when Object.prototype has something that is no option", async () => {
    using directory = tempDir("bun-static-found", {
      "main.js": `import fs from "node:fs";
        Object.prototype.helper = () => {};
        fs.writeFileSync("a", "text");
        console.log(fs.existsSync("a"), fs.readFileSync("a", { encoding: "utf8" }));`,
    });
    const output = `${directory}/main`;
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${output}.js`, "-o", output);
    expect(built).toMatchObject({ exitCode: 0 });
    expect(await run("env", "BUN_STATIC_STATS=1", output)).toEqual({
      stdout: "true text\n",
      stderr: expect.not.stringContaining("starting the engine"),
      exitCode: 0,
    });
  });

  test.skipIf(isASAN)("a server keeps clients that need much, and those of a heap that is nearly full", async () => {
    using directory = tempDir("bun-static-found", {});
    const [source, output] = [join(import.meta.dir, "found/system/overload.js"), `${directory}/main`];
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without=inference");
    expect(built).toMatchObject({ exitCode: 0 });
    for (const name of (await run(output)).stdout.trim().split(","))
      expect({
        name,
        ...(await run(...(/steady|gaps|others|unframed/.test(name) ? FILLABLE : []), output, name)),
      }).toEqual({
        name,
        stdout: "goes on\n",
        stderr: "",
        exitCode: 0,
      });
  });

  test.skipIf(isASAN)("input that outgrows the heap", async () => {
    using directory = tempDir("bun-static-found", {});
    const [source, output] = [join(import.meta.dir, "found/system/floods.js"), `${directory}/main`];
    const built = await run(
      bunExe(),
      join(import.meta.dir, "../cli.ts"),
      source,
      "-o",
      output,
      "--without",
      "inference",
    );
    expect(built).toMatchObject({ exitCode: 0 });
    const names = ["response", "output", "unreadOutput"];
    const stdout = names.map(name => `${name} RangeError\n`).join("");
    expect(await run(output, "output")).toEqual({ stdout: "output RangeError\n", stderr: "", exitCode: 0 });
    expect(await run(...FILLABLE, output, ...names)).toEqual({
      stdout,
      stderr: "",
      exitCode: 0,
    });
  });
});

test.skipIf(!hasTier)(
  "a client of the engine's node:http2 gets no EPIPE for its own writes to the program's socket",
  async () => {
    using directory = tempDir("bun-static-lost", {
      "main.js": `
        import { once } from "node:events";
        import http2 from "node:http2";
        import net from "node:net";
        const server = net.createServer().listen(0, "127.0.0.1");
        await once(server, "listening");
        const socket = net.connect(server.address().port, "127.0.0.1");
        const session = http2.connect("http://a", { createConnection: () => socket });
        const stream = session.request({ ":method": "POST" });
        const given = Object.assign(new Error("of another stream"), { code: "EPIPE", syscall: "write" });
        const codes = {};
        for (const [name, o] of Object.entries({ session, stream }))
          o.on("error", error => (codes[name] = error === given ? "given" : error.code));
        process.on("exit", () => console.log(JSON.stringify(codes)));
        const [peer] = await once(server, "connection");
        stream.write("last");
        // With unread input, closing would be a reset.
        await new Promise(resolve => peer.on("data", bytes => bytes.includes("last") && resolve()));
        await new Promise(resolve => stream.write("", resolve));
        (peer.destroy(), server.close());
        // The first write is answered by a reset, which the next one finds.
        const writer = { stream, socket }[process.argv[2]];
        if (writer) (writer.write(Buffer.alloc(30000)), writer.write(Buffer.alloc(30000)));
        else socket.destroy(given);
      `,
    });
    const options = { cwd: String(directory), env: bunEnv, stderr: "pipe" } as const;
    const flags = ["-o", "main", "--without", "inference", "--allow-code-from-disk"];
    await using build = Bun.spawn([bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags], options);
    expect({ stderr: await build.stderr.text(), exitCode: await build.exited }).toMatchObject({ exitCode: 0 });
    for (const [cause, code] of Object.entries({ stream: "ECONNRESET", socket: "EPIPE", destroy: "given" })) {
      await using proc = Bun.spawn(["./main", cause], options);
      expect(await proc.stdout.json()).toEqual({ session: code, stream: code });
      expect(await proc.exited).toBe(0);
    }
  },
  600_000,
);

test.skipIf(!hasTier)(
  "jobs of a client of the engine's node:http2 run between its settings and what ends it in the same read",
  async () => {
    using directory = tempDir("bun-static-lost", {
      "main.js": `
        import { once } from "node:events";
        import http2 from "node:http2";
        import net from "node:net";
        const server = net.createServer({ noDelay: true }).listen(0, "127.0.0.1");
        await once(server, "listening");
        const socket = net.connect({ port: server.address().port, host: "127.0.0.1", noDelay: true });
        const [peer] = await once(server, "connection");
        const kind = process.argv[2];
        // So many bytes of the settings are in the socket before it has a session.
        const early = kind === "begun" ? 2 : 0;
        if (early) (peer.write(Buffer.alloc(early)), await once(socket, "readable"));
        const session = http2.connect("http://a", { createConnection: () => socket }).on("error", () => {});
        session.on("ping", () => console.log("ping"));
        if (kind === "readable") socket.on("readable", () => { while (socket.read()); });
        await once(peer, "data");
        const frame = (type, flags, stream, payload) => [0, 0, payload.length, type, flags, 0, 0, 0, stream, ...payload];
        const zeros = size => Array(size).fill(0);
        const next = {
          goaway: frame(7, 0, 0, zeros(8)),
          refusal: frame(7, 0, 0, [...zeros(7), 11]),
          invalid: frame(4, 0, 0, zeros(1)),
          reset: [],
          begun: frame(7, 0, 0, zeros(8)),
          readable: frame(6, 0, 0, zeros(8)),
          destroy: frame(6, 0, 0, zeros(8)),
          ping: frame(6, 0, 0, zeros(8)),
        };
        peer.on("error", () => {}).write(Buffer.from([...frame(4, 0, 0, []).slice(early), ...next[kind]]));
        // The client's answer to the settings then fails.
        if (kind === "reset" || kind === "ping") peer.resetAndDestroy();
        server.close();
        await new Promise(resolve => session.on("remoteSettings", resolve));
        for (let n = 0; n < 20; n++) await n;
        console.log(session.destroyed || session.closed ? "ended" : "open");
        session.on("close", () => console.log("closed"));
        if (kind === "destroy" || kind === "readable") socket.destroy();
      `,
    });
    const options = { cwd: String(directory), env: bunEnv, stderr: "pipe" } as const;
    const flags = ["-o", "main", "--without", "inference", "--allow-code-from-disk"];
    await using build = Bun.spawn([bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags], options);
    expect({ stderr: await build.stderr.text(), exitCode: await build.exited }).toMatchObject({ exitCode: 0 });
    for (const cmd of [[bunExe(), "main.js"], ["./main"]]) {
      const results = await Promise.all(
        ["goaway", "refusal", "invalid", "reset", "begun", "ping", "destroy", "readable"].map(async kind => {
          await using proc = Bun.spawn([...cmd, kind], options);
          return [kind, await proc.stdout.text(), await proc.exited];
        }),
      );
      expect(results).toEqual(
        results.map(([kind]) => [
          kind,
          /ping|destroy|readable/.test(String(kind)) ? "open\nping\nclosed\n" : "open\nclosed\n",
          0,
        ]),
      );
    }
  },
  600_000,
);

test.skipIf(!hasTier)(
  "a client of the engine's node:http2 ends if it cannot answer the settings of a peer that stays",
  async () => {
    using directory = tempDir("bun-static-lost", {
      "main.js": `
        import http2 from "node:http2";
        import net from "node:net";
        const session = http2.connect("http://a", { createConnection: () => net.connect("socket") });
        session.on("error", () => {}).on("close", () => console.log("closed"));
        await new Promise(resolve => session.on("remoteSettings", resolve));
        session.request().on("error", () => {}).resume();
      `,
    });
    const options = { cwd: String(directory), env: bunEnv, stderr: "pipe" } as const;
    const flags = ["-o", "main", "--without", "inference", "--allow-code-from-disk"];
    await using build = Bun.spawn([bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags], options);
    expect({ stderr: await build.stderr.text(), exitCode: await build.exited }).toMatchObject({ exitCode: 0 });
    const [settings, update] = ["000000040000000000", "00000408000000000000000001"];
    using _ = Bun.listen({
      unix: join(String(directory), "socket"),
      allowHalfOpen: true,
      // Only the reading side is shut down, so the client gets EPIPE and no end.
      socket: {
        data: peer => void (peer.pause(), peer.shutdown(true), peer.write(Buffer.from(settings + update, "hex"))),
        end() {},
      },
    });
    for (const cmd of [[bunExe(), "main.js"], ["./main"]]) {
      await using proc = Bun.spawn(cmd, { ...options, timeout: 60_000 });
      expect([await proc.stdout.text(), await proc.exited]).toEqual(["closed\n", 0]);
    }
  },
  600_000,
);
