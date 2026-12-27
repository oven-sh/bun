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
    const server = Bun.serve({
      port: 0,
      fetch: ({ url }) =>
        new HTMLRewriter().on("a", { element: e => void e.setAttribute("href", url) }).transform(new Response(page)),
    });
    console.log(server.port);
    if (process.argv[2]) (server.unref(), setInterval(() => {}, 1000));`,
  // It takes the pages of the executable while the process has more than so many KB of its own.
  "evict.c": `
    #include <fcntl.h>
    #include <pthread.h>
    #include <stdio.h>
    #include <stdlib.h>
    #include <sys/mman.h>
    #include <unistd.h>
    static void* evict(void* limit) {
      for (int fd = open("/proc/self/statm", O_RDONLY);; usleep(20000)) {
        char text[128] = "";
        long resident, shared;
        if (pread(fd, text, 127, 0) > 0 && sscanf(text, "%*d %ld %ld", &resident, &shared) == 2 && 4 * (resident - shared) > (long)limit)
          madvise(0, 1 << 28, MADV_PAGEOUT);
      }
    }
    __attribute__((constructor)) static void start(void) { pthread_t t; pthread_create(&t, 0, evict, (void*)atol(getenv("LIMIT"))); }`,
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
/** Starts it with nothing cached, and sends so many requests. */
async function serve(cwd: string, count: number, limit: number, ...args: string[]) {
  Bun.spawnSync(["dd", "of=main", "oflag=nocache", "conv=notrunc,fdatasync", "count=0"], { cwd });
  const env = { ...bunEnv, BUN_STATIC_STATS: "1", LD_PRELOAD: "./evict.so", LIMIT: `${limit}` };
  delete (env as Record<string, unknown>).BUN_GARBAGE_COLLECTOR_LEVEL;
  await using proc = Bun.spawn({ cmd: ["./main", ...args], cwd, env, stderr: "pipe" });
  const stderr = proc.stderr.text();
  const { value } = await proc.stdout.getReader().read();
  if (!value) throw new Error(await stderr);
  const port = parseInt(Buffer.from(value).toString());
  const report = (name: string) => readFileSync(`/proc/${proc.pid}/${name}`, "latin1");
  const sizes: number[] = [];
  async function client() {
    while (count-- > 0) {
      const url = `http://localhost:${port}/${count}`;
      if (count % 50 === 0) sizes.push(+/RssAnon:\s*(\d+)/.exec(report("status"))![1]);
      expect(await (await fetch(url)).text()).toBe(`<ul>${`<li><a href="${url}">a</a></li>`.repeat(10)}</ul>`);
    }
  }
  await Promise.all(Array.from({ length: 16 }, client));
  const [mappings, faults] = [report("maps").split("/main\n").length, +report("stat").split(" ")[11]];
  proc.kill();
  const collections = (await stderr).split("making room for code").length - 1;
  return { mappings, faults, collections, size: sizes.sort((a, b) => a - b)[(sizes.length * 0.75) | 0] };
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
      const roomy = await serve(cwd, 20000, 2 ** 30);
      expect(roomy.faults).toBeGreaterThan(32);
      expect(roomy.collections).toBe(0);
      expect(roomy.mappings).toBeLessThan(500);
      // Collecting does not help, and has to stay in proportion.
      const hopeless = await serve(cwd, 5000, 0);
      expect(hopeless.collections).toBeWithin(1, hopeless.faults / 4);
      expect(hopeless.mappings).toBeWithin(roomy.mappings + 200, 9000);
      expect(hopeless.size).toBeLessThan(roomy.size - 1000);
      // Not a server, although it listens.
      const other = await serve(cwd, 1000, 0, "unref");
      expect(other.faults).toBeGreaterThan(roomy.faults + 64);
      expect(other.collections).toBe(0);
      expect(other.mappings).toBeLessThan(500);
    },
    600_000,
  );

  test("not for a file that the program has mapped", async () => {
    using directory = tempDir("bun-static-ration", {
      "main.js": `
        const data = Bun.mmap("data");
        let sum = 0, at = 0;
        for (let n = 0; n < data.length; n += 4096) sum += data[n];
        setInterval(() => { for (let n = 0; n < 16; n++) sum += data[(at += 37 << 12) % (16 << 20)]; }, 1);
        ${FILES["main.js"]}`,
      "data": Buffer.alloc(128 << 20, 1),
      // Only the start of the file keeps being taken.
      "evict.c": `
        #include <pthread.h>
        #include <stdio.h>
        #include <stdlib.h>
        #include <string.h>
        #include <sys/mman.h>
        #include <unistd.h>
        static void* evict(void* data) {
          for (char line[4096]; !data; usleep(10000)) {
            FILE* maps = fopen("/proc/self/maps", "r");
            while (fgets(line, sizeof line, maps)) if (strstr(line, "/data\\n")) data = (void*)strtoul(line, 0, 16);
            fclose(maps);
          }
          for (madvise(data, 16 << 20, MADV_RANDOM);; usleep(20000)) madvise(data, 16 << 20, MADV_PAGEOUT);
        }
        __attribute__((constructor)) static void start(void) { pthread_t t; pthread_create(&t, 0, evict, 0); }`,
    });
    const cwd = `${directory}`;
    await build(cwd, ["--without", "inference"]);
    Bun.spawnSync(["sync", "data"], { cwd });
    const { faults, collections } = await serve(cwd, 10000, 0);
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
  expect(sizes.sort((a, b) => a - b)[sizes.length >> 1]).toBeWithin(500, 5000);
});
