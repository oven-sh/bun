// What test/fuzzers/system has found. Each program names its cases, and runs one at a time.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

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
    ["computed-modules.js", ["--without", "inference"]],
    ["other-ws.js", ["--without", "inference,sharing", "--allow-code-from-disk"]],
    ["full-stack.js", ["--without", "inference"]],
    ["stack-cycles.js", []],
    ["stack-timers.js", ["--without", "parts"]],
    ["promise-order.js", ["--without", "inference"]],
    ["promise-order.js", ["--without", "parts"]],
    ["promise-order-closed.js", ["--without", "system"]],
    ["slow-peers.js", ["--without", "inference"]],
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
