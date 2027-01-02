// What Bun looks up when it starts must be the same when a static program looks it up later. See "lookUpMachine" in static_tier/natives/StaticMemory.h.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { truncateSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const FILES = {
  // A control group with 2 GB and one processor.
  "group.c": String.raw`#include <fcntl.h>
    #include <stdlib.h>
    #include <string.h>
    #include <sys/syscall.h>
    #include <unistd.h>
    int setrlimit(int kind, const void* limits) {
      return getenv("FIXED_LIMITS") ? -1 : syscall(SYS_prlimit64, 0, kind, limits, NULL);
    }
    int feigned_open(const char* path, int flags, int mode) __asm__("open");
    int feigned_open(const char* path, int flags, int mode) {
      if (!strcmp(path, "/proc/self/cgroup") || !strncmp(path, "/sys/fs/cgroup/", 15))
        path = strrchr(path, '/') + 1, write(2, "group\n", 6);
      return syscall(SYS_openat, AT_FDCWD, path, flags, mode);
    }`,
  "cgroup": "0::/\n",
  "memory.max": "2000000000\n",
  "cpu.max": "100000 100000\n",
  "large": "",
  "system.mjs": `import { Database } from "bun:sqlite";
    import { pbkdf2 } from "node:crypto";
    import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
    import { open, readFile, writeFile } from "node:fs/promises";
    import { connect, createServer } from "node:net";
    const [taker, asker] = process.argv.slice(2);
    const large = openSync("large", "r"), files = [], others = [];
    const listen = () => new Promise((resolve, reject) => {
      const server = createServer(socket => others.push(socket.on("error", () => {})));
      server.on("error", reject).listen(0, "127.0.0.1", () => resolve(server));
    });
    async function ask() {
      if (asker === "program") others.push(process.constrainedMemory(), navigator.hardwareConcurrency);
      if (asker === "loop") readFileSync(large);
      if (asker === "thread") await readFile(large);
      if (asker === "hash") await new Promise(resolve => pbkdf2("a", "b", 1, 8, "sha1", resolve));
      if (asker === "helper") {
        // From its second call on, that thread stays on the core of the loop.
        await writeFile("/dev/null", "a"), await Bun.sleep(20), await readFile("large", "latin1");
      }
    }
    try {
      if (taker === "jobs") others.push(await Promise.allSettled(Array.from({ length: 1000 }, () => open("/dev/null"))));
      if (taker === "listeners") for (;;) others.push(await listen());
      if (taker === "sinks") for (;;) others.push(Bun.file("/dev/null").writer());
      if (taker === "clients") {
        const { port } = (await listen()).address();
        for (;;) await new Promise((resolve, reject) => others.push(connect(port, "127.0.0.1", resolve).on("error", reject)));
      }
      if (taker === "databases")
        for (const folder = mkdtempSync("databases"); ; ) {
          others.push(new Database(folder + "/" + others.length));
          others.at(-1).exec("PRAGMA synchronous = OFF; PRAGMA journal_mode = WAL; CREATE TABLE a (b)");
        }
    } catch {}
    try {
      if (taker !== "nothing") for (;;) files.push(openSync("/dev/null", "r"));
    } catch {}
    await ask();
    for (const file of [large, ...files]) closeSync(file);
    console.log(process.constrainedMemory(), navigator.hardwareConcurrency);
    process.exit();`,
  // This needs no system library, and runs before Bun's own start.
  "bare.mjs": `import { closeSync, openSync } from "node:fs";
    import { gzip } from "node:zlib";
    const files = [];
    try {
      for (;;) files.push(openSync("/dev/null", "r"));
    } catch {}
    let text = "";
    for (let n = 0; n < 40_000; n++) text += String(n).padEnd(1000, "x");
    gzip(Buffer.alloc(text.length / 40), () => {
      for (const file of files) closeSync(file);
      console.log(process.constrainedMemory(), navigator.hardwareConcurrency);
    });`,
  "short.mjs": `import { lookup } from "node:dns/promises";
    import { writeFile } from "node:fs/promises";
    await writeFile("/dev/null", (await lookup("127.0.0.1")).address);`,
};

describe.skipIf(!hasTier || isASAN || !Bun.which("cc"))("the size of memory and the number of processors", () => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: `${directory}`, stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return { stdout, stderr };
  }
  const builds: Record<string, Promise<unknown>> = {};
  async function build(name: string, flags: string) {
    const exe = `./${name}${flags.replace(/\W/g, "-")}`;
    const cli = join(import.meta.dir, "../cli.ts");
    await (builds[exe] ??= run([bunExe(), cli, name + ".mjs", "-o", exe, ...flags.split(" ")]));
    return exe;
  }
  const inGroup = (setup: string, ...cmd: string[]) =>
    run(["bash", "-c", `${setup} && LD_PRELOAD=./group.so exec "$@"`, "bash", ...cmd]);
  const IN_GROUP = { stdout: "2000000000 1\n" };

  beforeAll(async () => {
    directory = tempDir("bun-static-lookups", FILES);
    truncateSync(`${directory}/large`, 70e6);
    await run(["cc", "-shared", "-fPIC", "group.c", "-o", "group.so"]);
  }, 60_000);
  afterAll(() => directory[Symbol.dispose](), 60_000);

  describe.each(["--without=inference", "--without=inference --sealed --check"])("%s", flags => {
    test.each([
      ...["program", "loop", "thread", "hash"].flatMap(asker => [20, 100, 1000].map(limit => [asker, "files", limit])),
      ...["jobs", "listeners", "sinks", "clients", "databases"].map(taker => ["program", taker, 1000]),
    ])(
      "if the %s asks when %s have taken all %d descriptors",
      async (asker, taker, limit) => {
        const exe = await build("system", flags);
        expect(await inGroup(`ulimit -n ${limit}`, exe, `${taker}`, `${asker}`)).toMatchObject(IN_GROUP);
      },
      300_000,
    );

    test("if most descriptors are inherited", async () => {
      const setup = 'ulimit -n 1000 && for fd in {4..960}; do eval "exec $fd< /dev/null"; done';
      expect(await inGroup(setup, await build("system", flags), "files", "program")).toMatchObject(IN_GROUP);
    }, 300_000);

    test("if the limit cannot be raised", async () => {
      const setup = "ulimit -Sn 100 && export FIXED_LIMITS=1";
      expect(await inGroup(setup, await build("system", flags), "files", "program")).toMatchObject(IN_GROUP);
    }, 300_000);

    test("if a thread asks that is bound to one core", async () => {
      const { stdout } = await run([await build("system", flags), "nothing", "helper"]);
      expect(stdout).toBe(`${process.constrainedMemory()} ${navigator.hardwareConcurrency}\n`);
    }, 300_000);
  });

  describe.each(["--without=parts", "--without=closed,parts"])("%s", flags => {
    test.each(["-n 20", "-n 1000", "-Sn 1000"])(
      "if a text grows and a job starts at ulimit %s",
      async limit => {
        expect(await inGroup(`ulimit ${limit}`, await build("bare", flags))).toMatchObject(IN_GROUP);
      },
      300_000,
    );
  });

  test("are not looked up for a short run", async () => {
    const exe = await build("short", "--without=inference");
    // With that variable, it does not look for a limit of its own either.
    const setup = "ulimit -n 1000 && export BUN_STATIC_MEMORY_MB=1000";
    expect(await inGroup(setup, exe)).toEqual({ stdout: "", stderr: "" });
  }, 300_000);
});
