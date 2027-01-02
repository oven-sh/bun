// See static_tier/ration.h. A thread stands in for a kernel that is short of memory.
import { describe, expect, test } from "bun:test";
import { readFileSync, statfsSync } from "node:fs";
import { connect } from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";
import { hasTier } from "./tier";

const isOnDisk = statfsSync(tmpdir()).type !== 0x01021994;
const hasSmallPages = /^KernelPageSize: +4 kB/m.test(hasTier ? readFileSync("/proc/self/smaps", "latin1") : "");

const FILES = {
  "main.js": `
    const page = "<ul>" + '<li><a href="/a">a</a></li>'.repeat(10) + "</ul>";
    const answer = ({ url }) =>
      new HTMLRewriter().on("a", { element: e => void e.setAttribute("href", url) }).transform(new Response(page));
    const server = Bun.serve({ port: 0, fetch: answer });
    console.log(server.port);
    if (process.argv[2]) (server.unref(), setInterval(() => {}, 1000));`,
  // For each byte of input, it takes the pages of the executable, or the start of a file that the program has mapped.
  // It must not go by the clock: with a slow disk, it would take them faster than a single request can read them.
  "evict.c": `
    #include <pthread.h>
    #include <stdio.h>
    #include <stdlib.h>
    #include <string.h>
    #include <sys/mman.h>
    #include <unistd.h>
    static void* evict(void* data) {
      for (char byte, line[4096]; read(0, &byte, 1) == 1;) {
        FILE* maps = fopen("/proc/self/maps", "r");
        while (!data && fgets(line, sizeof line, maps)) if (strstr(line, "/data\\n")) data = (void*)strtoul(line, 0, 16);
        fclose(maps);
        if (data) madvise(data, 16 << 20, MADV_RANDOM);
        madvise(data, data ? 16 << 20 : 1 << 28, MADV_PAGEOUT);
        if (write(1, &byte, 1) != 1) break;
      }
      return 0;
    }
    __attribute__((constructor)) static void start(void) { pthread_t t; pthread_create(&t, 0, evict, 0); }`,
};

async function build(cwd: string, flags: readonly string[]) {
  for (const cmd of [
    [bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", ...flags],
    ["cc", "-shared", "-fPIC", "-pthread", "evict.c", "-o", "evict.so"],
  ]) {
    await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "ignore" });
    expect(await proc.exited).toBe(0);
  }
}
/** With nothing cached. */
async function start(cwd: string, ...args: string[]) {
  Bun.spawnSync(["dd", "of=main", "oflag=nocache", "conv=notrunc,fdatasync", "count=0"], { cwd });
  const env = { ...bunEnv, BUN_STATIC_STATS: "1", LD_PRELOAD: "./evict.so" };
  delete (env as Record<string, unknown>).BUN_GARBAGE_COLLECTOR_LEVEL;
  const proc = Bun.spawn({ cmd: ["./main", ...args], cwd, env, stdin: "pipe", stderr: "pipe" });
  const [stdout, stderr] = [proc.stdout.getReader(), proc.stderr.text()];
  async function read() {
    const { value } = await stdout.read();
    if (!value) throw new Error(await stderr);
    return Buffer.from(value).toString();
  }
  const port = parseInt(await read());
  const report = (name: string) => readFileSync(`/proc/${proc.pid}/${name}`, "latin1");
  const sizes: number[] = [];
  async function request(count: number) {
    async function client() {
      while (count-- > 0) {
        const url = `http://localhost:${port}/${count}`;
        if (count % 50 === 0) sizes.push(+/RssAnon:\s*(\d+)/.exec(report("status"))![1]);
        expect(await (await fetch(url)).text()).toBe(`<ul>${`<li><a href="${url}">a</a></li>`.repeat(10)}</ul>`);
      }
    }
    await Promise.all(Array.from({ length: 16 }, client));
  }
  return {
    request,
    /** Each round evicts once and then sends so many requests, so it reads no page twice. */
    async starve(rounds: number, count: number) {
      while (rounds--) {
        proc.stdin.write("e");
        await proc.stdin.flush();
        await read();
        await request(count);
      }
    },
    mappingsOfCode: () => report("maps").match(/ r-xp .*\/main$/gm)!.length,
    async end() {
      const [mappings, faults] = [report("maps").split("/main\n").length, +report("stat").split(" ")[11]];
      proc.kill();
      const collections = (await stderr).split("making room for code").length - 1;
      return { mappings, faults, collections, size: sizes.sort((a, b) => a - b)[(sizes.length * 0.75) | 0] };
    },
    [Symbol.asyncDispose]: () => proc[Symbol.asyncDispose](),
  };
}
async function serve(
  cwd: string,
  load: (server: Awaited<ReturnType<typeof start>>) => Promise<void>,
  ...args: string[]
) {
  await using server = await start(cwd, ...args);
  await load(server);
  return await server.end();
}

describe.if(hasTier && !isASAN && isOnDisk && hasSmallPages && !!Bun.which("cc"))("garbage makes room for code", () => {
  test.each([
    ["in parts", ["--without", "inference"]],
    ["sealed", ["--sealed"]],
  ] as const)(
    "%s",
    async (_, flags) => {
      using directory = tempDir("bun-static-ration", FILES);
      const cwd = `${directory}`;
      await build(cwd, flags);
      // Reading a page for the first time is no sign of that.
      const roomy = await serve(cwd, server => server.request(20000));
      expect(roomy.faults).toBeGreaterThan(32);
      expect(roomy.collections).toBe(0);
      expect(roomy.mappings).toBeLessThan(500);
      // Collecting does not help, and has to stay in proportion.
      const hopeless = await serve(cwd, server => server.starve(10, 50).then(() => server.starve(18, 250)));
      expect(hopeless.collections).toBeWithin(1, hopeless.faults / 4);
      expect(hopeless.mappings).toBeWithin(roomy.mappings + 200, 9000);
      expect(hopeless.size).toBeLessThan(roomy.size - 3000);
      // Not a server, although it listens.
      const other = await serve(cwd, server => server.starve(10, 100), "unref");
      expect(other.faults).toBeGreaterThan(roomy.faults + 64);
      expect(other.collections).toBe(0);
      expect(other.mappings).toBeLessThan(500);
    },
    120_000,
  );

  test("code is only read by page if it keeps being evicted", async () => {
    using directory = tempDir("bun-static-ration", FILES);
    const cwd = `${directory}`;
    await build(cwd, ["--without", "inference"]);
    await using server = await start(cwd);
    await server.request(250);
    const whole = server.mappingsOfCode();
    for (let n = 0; n < 6; n++) {
      await server.starve(1, 50);
      // What this tests is a break of more than END_OF_SPELL.
      await Bun.sleep(1500);
      expect(server.mappingsOfCode()).toBe(whole);
    }
    await server.starve(20, 50);
    expect(server.mappingsOfCode()).toBeGreaterThan(whole + 200);
  }, 120_000);

  test("not for a file that the program has mapped", async () => {
    using directory = tempDir("bun-static-ration", {
      ...FILES,
      "main.js": `
        const data = Bun.mmap("data");
        let sum = 0, at = 0;
        for (let n = 0; n < data.length; n += 4096) sum += data[n];
        const readAndAnswer = request => (sum += data[(at += 37 << 12) % (16 << 20)]) && answer(request);
        ${FILES["main.js"].replace("fetch: answer", "fetch: readAndAnswer")}`,
      "data": Buffer.alloc(128 << 20, 1),
    });
    const cwd = `${directory}`;
    await build(cwd, ["--without", "inference"]);
    Bun.spawnSync(["sync", "data"], { cwd });
    const { faults, collections } = await serve(cwd, server => server.starve(40, 250));
    expect(faults).toBeGreaterThan(1000);
    expect(collections).toBe(0);
  }, 120_000);
});

/** In KB, with its marks. Bun's own data lies below that, and the engine's heap far above. */
function sizeOfHeap(pid: number) {
  const all = readFileSync(`/proc/${pid}/smaps`, "latin1").matchAll(/^[4-9a-f]\w{7}-.*?^Anonymous: *(\d+)/gms);
  return all.reduce((sum, [, size]) => sum + +size, 0);
}
test.if(hasTier && !isASAN && hasSmallPages)("the time for garbage does not earn room for more of it", async () => {
  using directory = tempDir("bun-static-ration", {
    "main.js": `
      const { port } = Bun.serve({
        port: 0,
        http2: true,
        tls: ${JSON.stringify(tls)},
        fetch: async request => Response.json(await request.json(), { headers: { "cache-control": "no-store" } }),
      });
      console.log(port);`,
  });
  const cwd = `${directory}`;
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", "--without", "inference"];
  expect(await Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "ignore" }).exited).toBe(0);
  async function measure() {
    await using proc = Bun.spawn({ cmd: ["./main"], cwd, env: bunEnv });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const session = connect(`https://localhost:${port}`, { ca: tls.cert });
    using _ = { [Symbol.dispose]: () => session.destroy() };
    const rows = Array.from({ length: 30 }, (_, id) => ({ id, name: `the name of row ${id}`, tags: ["a", "b"] }));
    const sizes: number[] = [];
    let count = 15000;
    async function client() {
      while (count-- > 0) {
        if (count % 500 === 0) sizes.push(sizeOfHeap(proc.pid));
        expect(await json(session.request({ ":method": "POST" }).end(JSON.stringify(rows)))).toEqual(rows);
      }
    }
    await Promise.all(Array.from({ length: 32 }, client));
    return sizes.sort((a, b) => a - b)[sizes.length >> 1];
  }
  // The allowance depends on times. On a busy machine, one run in ten has more.
  let size = Infinity;
  for (let n = 0; n < 3 && size >= 5000; n++) size = await measure();
  expect(size).toBeWithin(500, 5000);
});
