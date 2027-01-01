// Garbage in the static heap must not stand in the way of memory that is taken elsewhere. See static_tier/budget.h.

import { describe, expect, test } from "bun:test";
import { release } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const START = String.raw`import { readFileSync } from "node:fs";
  const megabytes = name => readFileSync("/proc/self/status", "utf8").split(name)[1].match(/\d+/)[0] / 1024;
  // The text is not known until now, and its comment leaves it to the engine.
  const inEngine = text => new Function("/* bun:jsc " + process.pid + " */" + text);
  // The build makes the first list, so that is a root until it is found to be dead.
  const state = { table: Array.from({ length: 5000 }, (_, n) => ({ n })), held: [] };`;
async function outputOf(source: string, flags: string, env = {}, prefix: string[] = []) {
  using directory = tempDir("bun-static-budget", { "main.mjs": START + source });
  const exe = `${directory}/main`;
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".mjs", "-o", exe, ...flags.split(" ")]);
  return Number(await run([...prefix, exe], env));
}

const MODES = ["--without=parts", "--without=inference", "--without=inference --sealed"];
describe.concurrent.skipIf(!hasTier || isASAN).each(MODES)("%s", flags => {
  test.each([
    ["a script", 'inEngine("const all = []; while (all.length < 1000) all.push(new Uint8Array(65536).fill(1))")'],
    ["a library", '() => scryptSync("a", "b", 32, { N: 2 ** 16, r: 8, maxmem: 2 ** 30 })'],
    ["one buffer", "() => state.held.push(Buffer.alloc(64e6, 1))"],
    ["the program", "() => { while (state.held.length < 64_000) state.held.push(new Uint8Array(900).fill(1)); }"],
  ])(
    "what has been dropped goes while %s takes as much",
    async (_, take) => {
      const source = `import { scryptSync } from "node:crypto";
        const take = ${take};
        function fill() {
          for (let id = 0; id < 50_000; id++) {
            const row = { id, self: null, text: ("n" + id).padEnd(900, "x").toUpperCase() };
            state.held.push((row.self = row));
          }
          setImmediate(drop);
        }
        function drop() {
          if (state.held.some(row => row.self.text.charCodeAt(0) !== 78)) throw new Error("a row has changed");
          state.held = [];
          setImmediate(() => (take(), console.log(megabytes("VmHWM") - megabytes("RssFile"))));
        }
        setImmediate(fill);`;
      expect(await outputOf(source, flags, { BUN_STATIC_MEMORY_MB: "110" })).toBeLessThan(110);
    },
    300_000,
  );

  const hasCloseRange = release().localeCompare("5.9", "en", { numeric: true }) >= 0;
  test.if(hasCloseRange && !!Bun.which("cc"))(
    "threads take memory while no descriptor is free",
    async () => {
      // Only a thread with a table of its own gets descriptor 0. The path is on the stack of the thread that has to wait for it.
      using directory = tempDir("bun-static-budget", {
        "slow.c": `#include <fcntl.h>
        #include <stdlib.h>
        #include <string.h>
        #include <sys/syscall.h>
        #include <unistd.h>
        int slow_open(const char* path, int flags, int mode) __asm__("open");
        int slow_open(const char* path, int flags, int mode) {
          static _Atomic int count, inside;
          int fd = syscall(SYS_openat, AT_FDCWD, path, flags, mode);
          if (fd || strcmp(path, "/proc/self/statm")) return fd;
          if (inside++) unlink(getenv("ALONE"));
          usleep(count++ % 2 * 5000), inside--;
          if (strcmp(path, "/proc/self/statm")) _exit(9);
          return fd;
        }`,
        "alone": "",
      });
      await run(["cc", "-shared", "-fPIC", `${directory}/slow.c`, "-o", `${directory}/slow.so`]);
      const source = `import { openSync } from "node:fs";
      import { scrypt } from "node:crypto";
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
      const derive = () => new Promise(resolve => scrypt("a", "b", 8, { N: 4096 }, (_, key) => resolve(key.length)));
      await derive(), await fetch(server.url), await Bun.sleep(1100), await Bun.sleep(10);
      try {
        for (;;) openSync("/dev/null");
      } catch {}
      let sum = 0;
      for (let n = 0; n < 5; n++) {
        const all = Array.from({ length: 64 }, derive);
        Bun.sleepSync(50);
        for (const length of await Promise.all(all)) sum += length;
      }
      console.log(sum);
      process.exit();`;
      const env = {
        BUN_STATIC_MEMORY_MB: "40",
        UV_THREADPOOL_SIZE: "8",
        LD_PRELOAD: `${directory}/slow.so`,
        ALONE: `${directory}/alone`,
      };
      expect(await outputOf(source, flags, env, ["sh", "-c", 'ulimit -n 100 && exec "$0"'])).toBe(5 * 64 * 8);
      expect(await Bun.file(env.ALONE).exists()).toBe(false);
    },
    300_000,
  );

  // Each with its file, and how often a thread has read that before.
  const lookups = [
    ["memory in use", "statm", 0],
    ["size of memory", "cgroup", 0],
    ["number of processors", "cgroup", 1],
  ];
  // The engine looks up the last two when it starts, and a closed server has that.
  test.if(!!Bun.which("cc")).each(flags === "--without=parts" ? lookups.slice(0, 1) : lookups)(
    "the last descriptor is the program's while a thread looks up the %s",
    async (_, name, before) => {
      using directory = tempDir("bun-static-budget", {
        "slow.c": `#include <fcntl.h>
        #include <errno.h>
        #include <asm/resource.h>
        #include <stdlib.h>
        #include <string.h>
        #include <sys/syscall.h>
        #include <unistd.h>
        // As if the limit were lowered after the start. Otherwise the lookups would be made ahead of time.
        int getrlimit(int kind, unsigned long* limits) {
          static _Atomic int count;
          int result = syscall(SYS_prlimit64, 0, kind, NULL, limits);
          if (kind == RLIMIT_NOFILE && !count++) limits[0] = limits[1] = 1 << 30;
          return result;
        }
        int slow_open(const char* path, int flags, int mode) __asm__("open");
        int slow_open(const char* path, int flags, int mode) {
          int fd = syscall(SYS_openat, AT_FDCWD, path, flags, mode);
          if (syscall(SYS_gettid) == getpid() || strcmp(path, "/proc/self/${name}")) return fd;
          // The loop may be measuring too.
          while (fd < 0 && !access(getenv("WANTED"), F_OK)) fd = syscall(SYS_openat, AT_FDCWD, path, flags, mode);
          if (fd < 0) return errno = EMFILE, fd;
          static _Atomic int count;
          if (count++ >= ${before} && !rmdir(getenv("WANTED"))) usleep(100000);
          return fd;
        }`,
        "large": "",
      });
      await run(["cc", "-shared", "-fPIC", `${directory}/slow.c`, "-o", `${directory}/slow.so`]);
      const source = `import { closeSync, existsSync, mkdirSync, openSync, truncateSync } from "node:fs";
      import { readFile } from "node:fs/promises";
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
      await fetch(server.url), await Bun.sleep(10);
      truncateSync(process.env.LARGE, 60e6);
      const large = openSync(process.env.LARGE, "r");
      const all = [];
      try {
        for (;;) all.push(openSync("/dev/null", "r"));
      } catch {}
      closeSync(all.pop()), mkdirSync(process.env.WANTED);
      const read = readFile(large);
      for (const end = performance.now() + 30_000; existsSync(process.env.WANTED); )
        if (performance.now() > end) throw new Error("No thread has read it");
      openSync("/dev/null", "r");
      console.log((await read).length);
      process.exit();`;
      const env = {
        BUN_STATIC_MEMORY_MB: "60",
        LD_PRELOAD: `${directory}/slow.so`,
        WANTED: `${directory}/wanted`,
        LARGE: `${directory}/large`,
      };
      expect(await outputOf(source, flags, env, ["sh", "-c", 'ulimit -n 100 && exec "$0"'])).toBe(60e6);
    },
    300_000,
  );

  test("a server frees what it has dropped of the engine's within seconds, with no limit in sight", async () => {
    const source = `const make = inEngine("return { bytes: new Uint8Array(1 << 20).fill(1), get size() { return 1 } }");
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("" + state.held.length) });
      const fill = () => { while (state.held.length < 300) state.held.push(make()); };
      await Bun.sleep(1);
      fill();
      await (await fetch(server.url)).text();
      state.held = [];
      const end = performance.now() + 9000;
      while (megabytes("RssAnon") > 100 && performance.now() < end) await Bun.sleep(500);
      console.log(megabytes("RssAnon"));
      process.exit();`;
    expect(await outputOf(source, flags)).toBeLessThan(100);
  }, 300_000);

  test("a large block that is used again is not given back first", async () => {
    const source = `import { scrypt } from "node:crypto";
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
      const derive = () => new Promise(resolve => scrypt("a", "b", 8, { N: 2 ** 16, maxmem: 2 ** 30 }, resolve));
      await fetch(server.url), await Bun.sleep(1100), await Bun.sleep(10), await derive();
      let least, count = 0;
      setInterval(() => (least = Math.min(least, megabytes("RssAnon"))), 2);
      for (let n = 0; n < 20; n++) (least = 64), await derive(), (count += +(least < 48));
      console.log(count);
      process.exit();`;
    // Not in each round, that is. Free memory also goes back by the clock, so in more rounds on a busy machine.
    expect(await outputOf(source, flags, { BUN_STATIC_MEMORY_MB: "120" })).toBeLessThan(19);
  }, 300_000);
});

test.skipIf(!hasTier || isASAN)(
  "the joint collection after a full one of a large heap does not delay the next",
  async () => {
    // The garbage is spread over all pages, so none that the heap has grown by becomes free again.
    const source = `const make = id => ({ id, large: BigInt(id) << 70n, list: Array.from({ length: id % 9 }, (_, n) => BigInt(id + n) << 40n) });
      setImmediate(() => {
        inEngine("")();
        while (state.held.length < 30_000) state.held.push([]);
        for (let id = 0; id % 1000 || megabytes("RssAnon") < 300; id++) state.held[(id * 7919) % 30_000].push({ id, data: make(id) });
        for (const rows of state.held) for (const row of rows) for (let n = 0; n < 2; n++) row.data = make(row.id);
        console.log(megabytes("VmHWM") - megabytes("RssFile"));
      });`;
    expect(await outputOf(source, "--without=closed,parts", { BUN_STATIC_MEMORY_MB: "440" })).toBeLessThan(420);
  },
  300_000,
);

test.skipIf(!hasTier || isASAN)(
  "a server finds a small limit once it has had a request",
  async () => {
    const source = `const { promise, resolve } = Promise.withResolvers();
      console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => (resolve(), new Response()) }).port);
      // The loop has to come round, and the first timer may be due before that.
      await promise, await Bun.sleep(1), await Bun.sleep(1);
      let most = 0;
      for (let n = 0; n < 100_000; n++) {
        const row = { self: null, text: ("n" + n).padEnd(900, "x").toUpperCase() };
        state.held[n % +process.argv[2]] = row.self = row;
        if (n % 100 === 0) most = Math.max(most, megabytes("RssAnon"));
      }
      console.error(state.held[0].self.text.length === 900 && most);
      process.exit();`;
    using directory = tempDir("bun-static-budget", { "main.mjs": START + source });
    const exe = `${directory}/main`;
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".mjs", "-o", exe, "--without=inference"]);
    // Every other run would find it in time by chance.
    for (const limit of [8, 9, 10].flatMap(limit => [limit, limit, limit])) {
      const env = { ...bunEnv, BUN_STATIC_MEMORY_MB: `${limit}` };
      await using server = Bun.spawn({ cmd: [exe, `${1000 * (limit - 5)}`], stderr: "pipe", env });
      const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
      await fetch(`http://127.0.0.1:${port}/`);
      expect(parseFloat(await server.stderr.text())).toBeLessThan(limit + 2);
    }
  },
  300_000,
);
