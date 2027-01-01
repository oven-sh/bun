import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "system");

/** A program starts in an empty directory. It can run its peers, which are in system/peers, with plain Bun. */
async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-system", {});
  const env = { ...bunEnv, PLAIN_BUN: bunExe(), PEERS: join(PROGRAMS, "peers"), ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd: `${cwd}` });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: stderr.replace(/^collections.*\n/gm, ""), exitCode };
}

describe.concurrent.skipIf(!hasTier)("the system library", () => {
  test.each(readdirSync(PROGRAMS).filter(name => /(?<!^common)\.js$/.test(name)))("%s", async name => {
    using directory = tempDir("bun-static-system", {});
    const [source, output] = [join(PROGRAMS, name), `${directory}/main`];
    const checkpoints = readFileSync(source, "utf8").match(/\bcheckpoint\b/g)?.length ?? 1;
    // Only the second reuses memory.
    for (const flags of [["--check"], []]) {
      const cli = join(import.meta.dir, "../cli.ts");
      const built = await run([bunExe(), cli, source, "-o", output, "--without", "inference", ...flags]);
      expect(built).toMatchObject({ exitCode: 0 });
      for (let at = 0; at <= checkpoints; at++) {
        const variables = at ? { ENGINE_AT: `${at}` } : { BUN_STATIC_STATS: "requests" };
        const expected = await run([bunExe(), source], variables);
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        expect({ at, ...(await run([output], variables)) }).toEqual({ at, ...expected });
      }
    }
  });
});

describe.concurrent.skipIf(!hasTier)("a burst of calls to a codec", () => {
  async function runBurst(source: string, flags = ["--without", "inference"], prefix: string[] = []) {
    using directory = tempDir("bun-static-system", {
      "main.js": `import { promisify } from "node:util"; import zlib from "node:zlib";
        const burst = (length, start) => Promise.all(Array.from({ length }, () => start().then(bytes => bytes.length)));
        ${source}`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    const built = await run([bunExe(), cli, `${output}.js`, "-o", output, ...flags]);
    expect(built).toMatchObject({ exitCode: 0 });
    const result = await run([...prefix, output]);
    expect(result).toMatchObject({ stderr: "", exitCode: 0 });
    return JSON.parse(result.stdout);
  }

  test.each(["Bun.zstdCompress(text, { level: 22 })", "promisify(zlib.gunzip)(packed)"])(
    "leaves most of the work for later: %s",
    async call => {
      const share =
        await runBurst(`const text = Buffer.from(Array.from({ length: 999 }, (_, n) => n ** 3 % 997).join());
      const packed = zlib.gzipSync(Buffer.alloc(5e5, text));
      const start = process.threadCpuUsage(), all = burst(2000, () => ${call}), own = process.threadCpuUsage(start);
      await all;
      const total = process.cpuUsage();
      console.log((own.user + own.system) / (total.user + total.system));`);
      expect(share).toBeLessThan(0.6);
    },
  );

  test("makes a chunk only for a call that takes steps", async () => {
    const sizes = await runBurst(`const sizes = [], { push } = zlib.Gzip.prototype;
      zlib.Gzip.prototype.push = function (bytes) { return bytes && sizes.push(this._outBuffer.length), push.call(this, bytes); };
      for (const options of [{}, { maxOutputLength: 99 }, { info: true }]) await burst(1, () => promisify(zlib.gzip)("", options));
      try { zlib.gzip("", { level: 99 }, () => {}); } catch {}
      console.log([sizes.shift(), ...new Set(sizes), zlib.createGzip()._outBuffer.length]);`);
    expect(sizes).toEqual([0, 16384, 16384]);
  });

  test("does not keep all results at once", async () => {
    const [sizes, most] = await runBurst(`import { readFileSync } from "node:fs";
      const frames = [2e6, 1e5].map(size => Bun.zstdCompressSync(Buffer.alloc(size)));
      const resident = () => +/VmRSS:(.*)kB/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;
      let [count, most, sizes] = [0, 0, []];
      for (const expand of [Bun.zstdDecompress, promisify(zlib.zstdDecompress)]) {
        const before = resident(), all = burst(600, () => expand(frames[count++ % 2]));
        Bun.sleepSync(500);
        most = Math.max(most, resident() - before);
        sizes.push(...(await all));
      }
      console.log(JSON.stringify([sizes, most]));`);
    expect(sizes).toEqual(Array(600).fill([2e6, 1e5]).flat());
    if (!isASAN) expect(most).toBeLessThan(300);
  });

  test("does not compress short inputs far ahead of the loop", async () => {
    const share = await runBurst(`const text = Buffer.from(Array.from({ length: 999 }, (_, n) => n ** 3 % 997).join());
      const all = burst(4000, () => Bun.zstdCompress(text, { level: 22 }));
      Bun.sleepSync(500);
      const [early, own] = [process.cpuUsage(), process.threadCpuUsage()];
      await all;
      const sum = ({ user, system }) => user + system;
      console.log((sum(early) - sum(own)) / sum(process.cpuUsage()));`);
    expect(share).toBeLessThan(0.4);
  });

  test.skipIf(isASAN).each([
    [5e5, 1],
    [2e6, 0],
    [2e6, 1],
    [3e7, 0],
    [3e7, 1],
  ])("needs no engine to reject what has no room: %d bytes, with a size: %d", async (size, hasSize) => {
    const source = `const frame = zlib.zstdCompressSync(Buffer.alloc(${size}, "ab"), { params: { [zlib.constants.ZSTD_c_contentSizeFlag]: ${hasSize} } });
      const all = await Promise.allSettled(Array.from({ length: ${9e8 / size} }, () => Bun.zstdDecompress(frame)));
      console.log(JSON.stringify([...new Set(all.map(x => x.reason?.name ?? x.value.latin1Slice(${size - 2})))].sort()));`;
    const script = `ulimit -c 0 && ulimit -d 700000 && BUN_STATIC_STATS=requests "$0" 2>"$0.log" && ! grep "starting the engine" "$0.log" >&2`;
    expect(await runBurst(source, undefined, ["sh", "-c", script])).toEqual(["RangeError", "ab"]);
  });

  test.each(["parts", "closed,parts", "inference,system"])("keeps few results without %s", async without => {
    const source = `import { readFileSync } from "node:fs";
      const resident = () => +/VmRSS:(.*)kB/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;
      const [packed, before, events] = [zlib.gzipSync(Buffer.alloc(1e6, "ab")), resident(), []];
      let left = 0;
      function start(input, maxOutputLength) {
        const [scratch, options, n] = [Buffer.from(input), { maxOutputLength }, left++];
        zlib.gunzip(scratch, options, (error, bytes) => {
          events.push(error ? error.code : bytes[999999] === 98 && n);
          if (!--left) console.log(JSON.stringify([events, growth]));
        });
        scratch.fill(0), (options.maxOutputLength = 2e6 - maxOutputLength + 1);
      }
      for (let n = 0; n < 400; n++) start(packed, 2e6);
      const growth = resident() - before;
      start(packed, 99), start("damaged", 2e6);`;
    const [events, growth] = await runBurst(source, ["--without", without]);
    if (!isASAN) expect(growth).toBeLessThan(100);
    expect(events.slice(0, 400)).toEqual([...Array(400).keys()]);
    expect(events.slice(400).sort()).toEqual(["ERR_BUFFER_TOO_LARGE", "Z_DATA_ERROR"]);
  });

  test.skipIf(isASAN)("takes few threads under a limit on data", async () => {
    const source = `import { readdirSync } from "node:fs";
      const text = Array.from({ length: 2e5 + process.argv.length }, (_, n) => n ** 3 % 99991).join();
      const before = readdirSync("/proc/self/task").length;
      await burst(20, () => promisify(zlib.brotliCompress)(text));
      console.log(readdirSync("/proc/self/task").length - before);`;
    const prefix = ["sh", "-c", 'ulimit -c 0 && ulimit -d 700000 && exec "$0"'];
    expect(await runBurst(source, ["--without", "parts"], prefix)).toBeLessThan(4);
  });

  const PEAK = `import { readFileSync } from "node:fs";
    const peak = () => /VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;`;
  const underLimit = (size: number) => ["sh", "-c", `ulimit -c 0 && ulimit -d ${size * 1024} && exec timeout 60 "$0"`];

  test.skipIf(isASAN).each([3e4, 2e6])("does not keep all new inputs of %d bytes", async size => {
    const source = `${PEAK} await burst(${6e8 / size}, () => promisify(zlib.gzip)(Buffer.alloc(${size} + process.argv.length, "ab")));
      console.log(peak());`;
    expect(await runBurst(source, ["--without", "parts"])).toBeLessThan(200);
  });

  test.skipIf(isASAN).each([
    ["data", underLimit(230)],
    ["memory", ["env", "BUN_STATIC_MEMORY_MB=330"]],
  ])("has room for long outputs under a limit on %s", async (_, prefix) => {
    const packed = Buffer.from(Bun.deflateSync(Buffer.alloc(8e7, "ab"))).toBase64();
    const source = `${PEAK} const packed = Buffer.from("${packed}", "base64");
      const ends = await Promise.all(Array.from({ length: 8 }, () => new Promise(resolve =>
        zlib.inflateRaw(packed, (error, bytes) => resolve(bytes.toString("latin1", 8e7 - 2))))));
      console.log(JSON.stringify([ends.join(""), peak() < 330]));`;
    expect(await runBurst(source, ["--without", "parts"], prefix)).toEqual(["abababababababab", true]);
  });

  test("keeps inputs that a stream of bytes takes", async () => {
    const source = `const inputs = Array.from({ length: 60 }, (_, n) => new Uint8Array((n % 2 ? 2e6 : 2e4) + process.argv.length).fill(n));
      const outputs = Promise.all(inputs.map(input => new Promise(resolve => zlib.gzip(input, (error, bytes) => resolve(bytes)))));
      new ReadableStream({ type: "bytes", start(controller) { for (const input of inputs) controller.enqueue(input); } });
      console.log(JSON.stringify((await outputs).map(output => zlib.gunzipSync(output)[9])));`;
    expect(await runBurst(source, ["--without", "parts"])).toEqual([...Array(60).keys()]);
  });

  test("lets a callback transfer its input", async () => {
    const source = `const inputs = Array.from({ length: 60 }, (_, n) => new Uint8Array((n % 2 ? 6e5 : 3e4) + process.argv.length));
      const start = input => new Promise(resolve => zlib.gzip(input, () => (input.buffer.transfer(), resolve(input.length))));
      console.log(Math.max(...(await Promise.all(inputs.map(start)))));`;
    expect(await runBurst(source, ["--without", "closed,parts"])).toBe(0);
  });

  describe.each(["parts", "closed,parts", "inference,system"])("without %s", without => {
    test("lets the loop go on", async () => {
      const source = `const text = Array.from({ length: 2e5 + process.argv.length }, (_, n) => n ** 3 % 99991).join();
        const [medium, long] = [text.length, 20 * text.length].map(size => Buffer.alloc(size, text));
        const results = [];
        async function check(count, expected, start) {
          let [left, turns, areRight] = [count, 0, true];
          const take = (error, bytes) => void (left--, (areRight &&= !error && expected.equals(bytes)));
          for (let n = 0; n < count; n++) start(take);
          for (; left; turns++) await new Promise(resolve => setImmediate(resolve));
          results.push([turns > 3, areRight]);
        }
        const [few, many, raw] = [zlib.gzipSync(medium), zlib.gzipSync(long), zlib.deflateRawSync(long, { windowBits: 12 })];
        await check(3, many, take => zlib.gzip(long, take));
        await check(3, zlib.brotliCompressSync(text), take => zlib.brotliCompress(text, take));
        await check(40, zlib.gzipSync(text + "é"), take => zlib.gzip(text + "é", take));
        await check(100, medium, take => zlib.gunzip(few, take));
        await check(9, long, take => zlib.gunzip(many, take));
        await check(9, long, take => zlib.inflateRaw(raw, { windowBits: 12 }, take));
        for (const [input, maxOutputLength] of [[many.subarray(0, -9), 1e9], [many, long.length - 1]])
          results.push(await new Promise(resolve => zlib.gunzip(input, { maxOutputLength }, error => resolve(error.code))));
        console.log(JSON.stringify(results));`;
      expect(await runBurst(source, ["--without", without])).toEqual([
        ...Array(6).fill([true, true]),
        "Z_BUF_ERROR",
        "ERR_BUFFER_TOO_LARGE",
      ]);
    });

    if (without !== "parts")
      test("keeps the context and the input of each call", async () => {
        const source = `import { AsyncLocalStorage } from "node:async_hooks";
          const storage = new AsyncLocalStorage();
          const inputs = [3e6, 9e6].map(size => zlib.gzipSync(Buffer.alloc(size, "ab"), { level: 1 }));
          const start = n => new Promise(resolve => {
            const input = new Uint8Array(inputs[+(n % 7 === 6)]);
            zlib.gunzip(input, (error, bytes) => (resolve([storage.getStore() ?? -1, bytes.at(-1)]), storage.enterWith(-2)));
            new Uint8Array(input.buffer.transfer()).fill(0);
          });
          console.log(JSON.stringify(await Promise.all(Array.from({ length: 200 }, (_, n) => n < 150 ? start(n) : storage.run(n, start, n)))));`;
        const expected = Array.from({ length: 200 }, (_, n) => [n < 150 ? -1 : n, 98]);
        expect(await runBurst(source, ["--without", without])).toEqual(expected);
      });
  });
});

test.concurrent.skipIf(!hasTier)("a file that only the engine has room for is read as it was asked for", async () => {
  using directory = tempDir("bun-static-system", {
    "large": "",
    "main.js": `import fs from "node:fs";
      const url = Bun.pathToFileURL(process.argv[2]);
      fs.truncateSync(url, 2 ** 29 + 9);
      for (const change of [options => (options.encoding = "hex"), () => (url.href += "r")]) {
        const options = {};
        const read = new Promise(resolve => fs.readFile(url, options, (error, bytes) => resolve(error?.code ?? bytes.length)));
        change(options);
        console.log(await read);
        Bun.gc(true);
      }`,
  });
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const built = await run([bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"]);
  expect(built).toMatchObject({ exitCode: 0 });
  expect(await run([output, `${directory}/large`])).toMatchObject({ stdout: "536870921\n".repeat(2), exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("a query has as many pairs as Bun's limit on lists allows", async () => {
  using directory = tempDir("bun-static-system", {
    "main.js": `const query = new URLSearchParams(await new Response("a&".repeat(4096)).text());
      for (const grow of [() => query.append("a", ""), () => query.set("b", ""), () => new URLSearchParams(query + "&a")])
        await Promise.try(grow).then(() => console.log("grown"), error => console.log(error.name, query.size));`,
  });
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const built = await run([bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"]);
  expect(built).toMatchObject({ exitCode: 0 });
  const variables = { BUN_GARBAGE_COLLECTOR_LEVEL: "0", BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: "65536" };
  expect(await run([output], variables)).toMatchObject({ stdout: "RangeError 4096\n".repeat(3), exitCode: 0 });
  expect(await run([output])).toMatchObject({ stdout: "grown\n".repeat(3), exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("more files can wait to be uploaded than there are descriptors", async () => {
  using directory = tempDir("bun-static-system", {
    "main.js": `import fs from "node:fs";
      const post = (url, proxy) => fetch(url, { method: "POST", body: Bun.file("a"), proxy, tls: { rejectUnauthorized: false } });
      const outcome = sent => sent.then(response => response.text(), error => error.code);
      const isFile = fd => fs.statSync("/proc/self/fd/" + fd, { throwIfNoEntry: false })?.size === 11e5;
      const [secure, plain] = process.argv.slice(2);
      const directory = process.cwd();
      process.cwd = () => "/";
      for (const [url, proxy] of [[secure], [plain, plain]]) {
        for (const name of "ab") fs.writeFileSync(name, Buffer.alloc(11e5, name));
        const many = length => Promise.all(Array.from({ length }, (_, n) => outcome(post(url + (n % 50 ? "" : "moved"), proxy))));
        const waiting = many(720);
        (fs.mkdirSync("gone"), process.chdir("gone"), fs.rmdirSync("../gone"));
        console.log(...new Set(await waiting));
        process.chdir(directory);
        const replaced = many(100);
        fs.renameSync("b", "a");
        console.log((await replaced).every(text => text === "1100000 97" || text === "ESTALE"), (await replaced)[0]);
        const endless = await post(url + "endless", proxy);
        const count = () => fs.readdirSync("/proc/self/fd").filter(isFile).length;
        for (let n = 0; n < 500 && count(); n++) await Bun.sleep(10);
        console.log(count());
        await endless.body.cancel();
      }`,
  });
  async function fetch(request: Request) {
    let [size, last] = [0, 0];
    for await (const bytes of request.body!) [size, last] = [size + bytes.length, bytes.at(-1) ?? last];
    if (request.url.endsWith("moved")) return Response.redirect("/", 307);
    if (request.url.endsWith("endless")) return new Response(new ReadableStream({ start: it => it.enqueue("a") }));
    return new Response(`${size} ${last}`);
  }
  const options = { hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch };
  using secure = Bun.serve({ ...options, tls });
  using plain = Bun.serve(options);
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const built = await run([bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"]);
  expect(built).toMatchObject({ exitCode: 0 });
  const command = ["sh", "-c", 'ulimit -n 700; exec "$0" "$1" "$2"', output, secure.url.href, plain.url.href];
  expect(await run(command, { BUN_STATIC_STATS: "requests" })).toEqual({
    stdout: "1100000 97\ntrue 1100000 97\n0\n".repeat(2),
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent.skipIf(!hasTier)("an upload over TLS takes the rest of a descriptor", async () => {
  using directory = tempDir("bun-static-system", {
    "main.js": `import fs from "node:fs";
      fs.writeFileSync("file", new Uint32Array(1e6).map((_, n) => n));
      for (const route of ["", "moved"])
        for (const header of [0, 100, 3_999_000, 4e6]) {
          const fd = fs.openSync("file");
          fs.readSync(fd, Buffer.alloc(4e6), 0, header, null);
          const send = more =>
            fetch(process.argv[2] + route, { method: "POST", body: Bun.file(fd), tls: { rejectUnauthorized: false }, ...more });
          for (const refused of [{ signal: AbortSignal.abort() }, { method: "GET" }])
            console.log(await send(refused).then(String, error => error.name));
          const sent = send();
          console.log(header, fs.readFileSync(fd).length, fs.closeSync(fd), await (await sent).text());
        }`,
  });
  async function fetch(request: Request) {
    const bytes = await request.bytes();
    if (request.url.endsWith("moved")) return Response.redirect("/", 307);
    return new Response(`${bytes.length} ${Bun.hash.crc32(bytes)}`);
  }
  using server = Bun.serve({ hostname: "127.0.0.1", port: 0, tls, fetch });
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const built = await run([bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"]);
  expect(built).toMatchObject({ exitCode: 0 });
  const expected = await run([bunExe(), `${output}.js`, server.url.href]);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run([output, server.url.href], { BUN_STATIC_STATS: "requests" })).toEqual(expected);
});

test.concurrent.skipIf(!hasTier)("an old timeout fires after the numbers of timers have wrapped around", async () => {
  using directory = tempDir("bun-static-system", {
    "main.js": `import { stat } from "node:fs/promises";
      for (let n = 0; n < 60000; n++) clearImmediate(setImmediate(() => {}));
      let [hasFired, turns] = [false, 0];
      setTimeout(() => (hasFired = true), 1);
      for (let n = 0; n < 6000; n++) clearImmediate(setImmediate(() => {}));
      Bun.sleepSync(3);
      while (!hasFired && turns++ < 1000) await stat(".").then(() => new Promise(setImmediate));
      console.log(hasFired);`,
  });
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const build = [bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"];
  expect(await run(build, { BUN_STATIC_ID_BITS: "16" })).toMatchObject({ exitCode: 0 });
  expect(await run([output], { BUN_STATIC_STATS: "requests" })).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("fetch takes only another frame behind a frame of zstd", async () => {
  const [frame, bad] = ["\x28\xb5\x2f\xfd\x20\x01\x09\0\0a", "ZstdDecompressionError"];
  // What follows the frame, the outcome, and the outcome if the response lacks its last line.
  const cases = [
    ["", "a", "a"],
    [frame, "aa", "aa"],
    ["P*M\x18\0\0\0\0", "a", "a"],
    ["P", "a", "ECONNRESET"],
    [frame.slice(0, 3), "a", "ECONNRESET"],
    ["\0", bad, bad],
    ["\x28\xb5x", bad, bad],
    ["x" + frame, bad, bad],
  ];
  using directory = tempDir("bun-static-system", {
    "main.js": String.raw`import { spawn } from "node:child_process";
      import { once } from "node:events";
      const peer = spawn(process.env.PLAIN_BUN, [process.env.PEERS + "/web.js"]);
      const url = "http://127.0.0.1:" + JSON.parse(await once(peer.stdout, "data")).ports[0] + "/raw?";
      const head = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Encoding: zstd\r\n\r\n";
      const chunk = text => text && text.length.toString(16) + "\r\n" + text + "\r\n";
      for (const body of ${JSON.stringify(cases.map(([rest]) => frame + rest))})
        for (const end of ["0\r\n\r\n", "0\r\n"]) {
          const outcomes = new Set();
          for (let at = 0; at < body.length; at++) {
            const pieces = [head + chunk(body.slice(0, at)), chunk(body.slice(at)) + end, null];
            const response = fetch(url + encodeURIComponent(JSON.stringify(pieces)), { keepalive: false });
            outcomes.add(await response.then(it => it.text()).catch(error => error.code));
          }
          console.log(...outcomes);
        }
      peer.kill();`,
  });
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const build = [bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"];
  expect(await run(build)).toMatchObject({ exitCode: 0 });
  const stdout = cases.map(([, whole, cut]) => `${whole}\n${cut}\n`).join("");
  const variables = { BUN_STATIC_STATS: "requests", http_proxy: "", HTTP_PROXY: "" };
  expect(await run([bunExe(), `${output}.js`], variables)).toMatchObject({ stdout, exitCode: 0 });
  expect(await run([output], variables)).toEqual({ stdout, stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("a child gets what its stdin has enqueued before a pull fails", async () => {
  using directory = tempDir("bun-static-system", {
    "main.js": `function failing(size, type, n = 0) {
        function pull(controller) {
          controller.enqueue(Buffer.alloc(size, "ab"[n++]));
          if (n === 2) throw new Error("failed");
        }
        return new ReadableStream({ pull, type }, { highWaterMark: 1 });
      }
      for (const type of [undefined, "bytes"]) {
        console.log(await Bun.spawn(["cat"], { stdin: failing(1, type) }).stdout.text());
        // This one ends while a chunk is left.
        console.log(await Bun.spawn(["head", "-c1"], { stdin: failing(2e6, type) }).stdout.text());
      }`,
  });
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
  const built = await run([bunExe(), cli, `${output}.js`, "-o", output, "--without", "inference"]);
  expect(built).toMatchObject({ exitCode: 0 });
  for (const command of [[bunExe(), `${output}.js`], [output]])
    expect(await run(command)).toEqual({ stdout: "ab\na\nab\na\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("the classes of the web at their extremes", async () => {
  using directory = tempDir("bun-static-system", {});
  const [source, output] = [join(PROGRAMS, "peers/web-extremes.js"), `${directory}/main`];
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run([bunExe(), cli, source, "-o", output, "--without", "inference"])).toMatchObject({ exitCode: 0 });
  for (const [scene, line, variables] of [
    ["query", "RangeError,0,1", { BUN_STATIC_STATS: "requests" }],
    ["lists", "RangeError", { BUN_STATIC_STATS: "requests" }],
    ["deflate", "ZlibError,ZlibError,,", { BUN_STATIC_STATS: "requests" }],
    ["whole", "ZlibError,ZlibError,,", { BUN_STATIC_STATS: "requests" }],
    ["damage", "InvalidHTTPResponse,ZlibError", { BUN_STATIC_STATS: "requests" }],
    ["join", "RangeError", { BUN_STATIC_STATS: "requests" }],
    ["imported", "true,true", {}],
    ["decode", "3,RangeError", {}],
  ] as const)
    expect(await run([output, scene], { ...variables, BUN_STATIC_BYTES_INSIDE: "1" })).toEqual({
      stdout: `${line}\n`,
      stderr: "",
      exitCode: 0,
    });
});

test.concurrent.skipIf(!hasTier)("the options of Bun hold without the engine", async () => {
  using directory = tempDir("bun-static-system", {});
  const [source, ours, theirs] = [join(PROGRAMS, "peers/options.js"), `${directory}/ours`, `${directory}/theirs`];
  const options = ["--zero-fill-buffers", "--tls-min-v1.3", "--max-http-header-size=999"];
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", ours, "--without", "inference"];
  expect((await run([...build, "--exec-argv=--expose-gc"])).stderr).toBe(
    "error: static code would ignore --expose-gc\n",
  );
  for (const command of [
    [...build, ...options.map(word => `--exec-argv=${word}`)],
    [bunExe(), "build", "--compile", source, "--outfile", theirs, `--compile-exec-argv=${options.join(" ")}`],
  ])
    expect(await run(command)).toMatchObject({ exitCode: 0 });
  for (const variables of [
    { BUN_STATIC_STATS: "1" },
    { BUN_STATIC_STATS: "1", BUN_OPTIONS: "--use-openssl-ca", SSL_CERT_FILE: "/dev/null" },
    { ENGINE_AT: "1", BUN_OPTIONS: "--smol" },
    { BUN_OPTIONS: "--tls-max-v1.2" },
    { BUN_OPTIONS: "--max-http-header-size=99" },
    { BUN_OPTIONS: "--no-deprecation" },
  ])
    expect(await run([ours, "--version"], variables)).toEqual(await run([theirs, "--version"], variables));
  expect((await run([ours], { ENGINE_AT: "1", BUN_STATIC_STATS: "1" })).stderr).toContain("starting the engine");
  // Plain Bun heeds this one, but its executables do not.
  expect((await run([ours], { BUN_OPTIONS: "--dns-result-order=ipv4first" })).stdout).toContain(`999,"ipv4first"`);
});

test.concurrent.skipIf(!hasTier)("code from the disk shares channels, contexts, classes and defaults", async () => {
  using directory = tempDir("bun-static-system", {
    "agent.cjs": `const channels = require("node:diagnostics_channel");
      const hear = (message, name) => console.log("agent", name, typeof message);
      for (const name of ["own", "http.server.request.start", "net.client.socket"]) channels.subscribe(name, hear);
      channels.tracingChannel("work").subscribe({ start: hear, end: hear });
      require("node:tls").DEFAULT_MAX_VERSION = "TLSv1.2";
      exports.publish = message => channels.channel("own").publish(message);
      exports.context = options => require("node:tls").createSecureContext(options);
      exports.handle = (_, response) => Object.setPrototypeOf(response, require("node:http").ServerResponse.prototype).setHeader("a", "b").end();
      require("node:dns").setServers(["127.0.0.1:5"]);
      exports.stop = () => channels.unsubscribe("own", hear);`,
    "main.js": `import channels from "node:diagnostics_channel";
      import dns from "node:dns";
      import https from "node:https";
      import { key, leaf } from ${JSON.stringify(join(PROGRAMS, "peers/network.json"))};
      if (!process.argv[2]) process.exit();
      const agent = require(process.argv[2]);
      const [own, hear] = [channels.channel("own"), message => console.log("main", message)];
      own.publish(1), agent.publish("a"), own.subscribe(hear), own.publish(2), agent.publish("b"), own.unsubscribe(hear);
      console.log(own.hasSubscribers, agent.stop(), own.hasSubscribers, agent.stop());
      channels.tracingChannel("work").traceSync(() => own.publish(3));
      console.log(dns.getServers().join());
      const SNICallback = (_, callback) => callback(null, agent.context({ key, cert: leaf }));
      const server = https.createServer({ SNICallback }, agent.handle).listen(0, "127.0.0.1", () =>
        https.get({ ...server.address(), host: "127.0.0.1", servername: "a.test", rejectUnauthorized: false, agent: false }, response => {
          console.log(response.socket.getProtocol());
          response.resume(), server.close();
        }));`,
  });
  const [source, output, agent] = ["main.js", "main", "agent.cjs"].map(name => `${directory}/${name}`);
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without", "inference"];
  expect(await run([...build, "--allow-code-from-disk"])).toMatchObject({ exitCode: 0 });
  const expected = await run([bunExe(), source, agent]);
  expect(expected.stdout).toEndWith("agent http.server.request.start object\nTLSv1.2\n");
  expect(await run([output, agent])).toEqual(expected);
  expect(await run([output], { BUN_STATIC_STATS: "requests" })).toEqual({ stdout: "", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("Bun.serve with the engine's streams", async () => {
  using directory = tempDir("bun-static-system", {});
  const [source, output] = [join(PROGRAMS, "peers/served.js"), `${directory}/main`];
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without", "inference"];
  expect(await run([...build, "--check"])).toMatchObject({ exitCode: 0 });
  expect(await run([output])).toEqual({ ...(await run([bunExe(), source])), exitCode: 0 });
});

test.concurrent.skipIf(!hasTier || isASAN || !Bun.which("cc"))("fetch goes on when the clock is set back", async () => {
  using directory = tempDir("bun-static-system", {
    "main.js": `const { url } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("a") });
      setTimeout(() => process.exit(1), 20_000);
      for (let n = 0; n < 100; n++) await Promise.all(Array.from({ length: 32 }, async () => (await fetch(url)).text()));
      process.exit();`,
    // As if that happened after each reading.
    "clock.c": `#include <sys/syscall.h>
      #include <time.h>
      #include <unistd.h>
      int clock_gettime(clockid_t id, struct timespec* time) {
        int result = syscall(SYS_clock_gettime, id, time);
        if (id == CLOCK_REALTIME) time->tv_sec += 3600;
        return result;
      }`,
  });
  const [source, output, clock] = ["main.js", "main", "clock"].map(name => `${directory}/${name}`);
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without", "inference"];
  for (const command of [build, ["cc", "-shared", "-fPIC", clock + ".c", "-o", clock]])
    expect(await run(command)).toMatchObject({ exitCode: 0 });
  expect(await run([output], { LD_PRELOAD: clock, BUN_STATIC_STATS: "1" })).toEqual({
    stdout: "",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent.skipIf(!hasTier)("the static loop is a guest of the engine", async () => {
  using directory = tempDir("bun-static-system", {});
  const [source, output] = [join(import.meta.dir, "guest-loop.js"), `${directory}/main`];
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run([bunExe(), cli, source, "-o", output, "--without", "inference"])).toMatchObject({ exitCode: 0 });
  const places = ["input", "first", "early"].flatMap(name =>
    ["", " tick", " job", " late tick"].map(end => name + end),
  );
  for (const place of [...places, "throw"]) {
    const [ours, { stdout, exitCode }] = await Promise.all([run([output, place]), run([bunExe(), source, place])]);
    expect({ place, ...ours }).toMatchObject({ place, stdout, exitCode });
  }
  // There are 200 timeouts.
  const { stderr } = await run([output, "nowhere"], { BUN_STATIC_STATS: "requests" });
  expect(stderr).toContain("starting the engine");
  expect(stderr.split("request: startTimer").length).toBeLessThan(80);
});

test.skipIf(!hasTier || isASAN)("more bytes than a static array holds", async () => {
  using directory = tempDir("bun-static-system", {});
  const [source, output] = [join(PROGRAMS, "peers/huge.js"), `${directory}/main`];
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without", "inference"];
  expect(await run(build)).toMatchObject({ exitCode: 0 });
  for (const name of (await run([bunExe(), source])).stdout.trim().split(",")) {
    const expected = await run([bunExe(), source, name]);
    expect({ name, ...(await run([output, name])) }).toEqual({ name, ...expected, exitCode: 0 });
  }
});
