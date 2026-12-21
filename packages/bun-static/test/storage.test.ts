// Databases, files and data formats without the engine. The programs are like those of system.test.ts.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "storage");

/** In an empty directory. What it leaves there is part of the result. */
async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-storage", {});
  const env = { ...bunEnv, ...variables };
  const stdin = Buffer.from("a\r\n\nstop\né\n");
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stdin,
    stderr: "pipe",
    env,
    cwd: `${cwd}`,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: stderr.replace(/^collections.*\n/gm, ""), exitCode, files: readdirSync(`${cwd}`).sort() };
}
async function build(source: string, output: string, ...flags: string[]) {
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run([bunExe(), cli, source, "-o", output, "--without", "inference", ...flags])).toMatchObject({
    exitCode: 0,
  });
}

describe.concurrent.skipIf(!hasTier)("storage", () => {
  test.each(readdirSync(PROGRAMS).filter(name => /(?<!^common|^huge)\.js$/.test(name)))("%s", async name => {
    using directory = tempDir("bun-static-storage", {});
    const [source, output] = [join(PROGRAMS, name), `${directory}/main`];
    const checkpoints = readFileSync(source, "utf8").match(/\bcheckpoint\b/g)?.length ?? 1;
    const expected = await run([bunExe(), source]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    // Only the second reuses memory.
    for (const flags of [["--check"], []]) {
      await build(source, output, ...flags);
      for (let at = 0; at <= checkpoints; at++) {
        const variables = at ? { ENGINE_AT: `${at}` } : { BUN_STATIC_STATS: "requests" };
        expect({ at, ...(await run([output], variables)) }).toEqual({ at, ...expected });
      }
      if (flags.length) expect(await run([output], { BUN_STATIC_STRESS: "1" })).toEqual(expected);
    }
  });

  test("an idle program gives up the lock of a dropped statement", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import { Database } from "bun:sqlite";
        const db = new Database(process.argv[2]);
        db.run("create table t (a); insert into t values (1), (2)");
        setImmediate(() => console.log(db.prepare("select a from t").iterate().next().done));
        setTimeout(() => db.close(), 1e6);`,
    });
    const [output, file] = [`${directory}/main`, `${directory}/data`];
    await build(`${output}.mjs`, output);
    await using idle = Bun.spawn([...(isASAN ? ["setarch", "-R"] : []), output, file], { env: bunEnv });
    await idle.stdout.getReader().read();
    const write = `new (require("bun:sqlite").Database)(process.argv[1]).run("pragma busy_timeout = 30000; delete from t")`;
    expect(await run([bunExe(), "-e", write, file])).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test.skipIf(isASAN || !Bun.which("cc"))("calls on a slow disk go to threads", async () => {
    using directory = tempDir("bun-static-storage", {
      // Only the main thread asks this, before each call that it might make itself.
      "slow.c": `#define _GNU_SOURCE
        #include <dlfcn.h>
        #include <stdio.h>
        #include <sys/syscall.h>
        #include <time.h>
        enum { DONT_SYNC = 0x4000 };
        long syscall(long n, long a, long b, long c, long d, long e, long f) {
          static long (*real)(long, ...);
          if (!real) real = dlsym(RTLD_NEXT, "syscall");
          if (n == SYS_statx && c & DONT_SYNC) fputc('.', stderr), nanosleep(&(struct timespec) { 0, 1000000 }, 0);
          return real(n, a, b, c, d, e, f);
        }`,
      "main.mjs": `import { readFile, writeFile } from "node:fs/promises";
        await writeFile("file", Buffer.alloc(+process.argv[2]));
        async function read() {
          for (let n = 0; n < 100; n++) await readFile("file");
        }
        await Promise.all([read(), read(), read(), read()]);`,
    });
    const [output, LD_PRELOAD] = [`${directory}/main`, `${directory}/slow.so`];
    expect(await run(["cc", "-shared", "-fPIC", `${directory}/slow.c`, "-o", LD_PRELOAD, "-ldl"])).toMatchObject({
      exitCode: 0,
    });
    await build(`${output}.mjs`, output);
    for (const size of [10, 2 ** 20 + 1]) {
      const { stderr, exitCode } = await run([output, `${size}`], { LD_PRELOAD });
      expect(stderr.length).toBeWithin(1, 200);
      expect(exitCode).toBe(0);
    }
  });

  test.skipIf(totalmem() < 12 * 2 ** 30)("huge.js", async () => {
    using directory = tempDir("bun-static-storage", {});
    const [source, output] = [join(PROGRAMS, "huge.js"), `${directory}/main`];
    const expected = await run([bunExe(), source]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    await build(source, output);
    expect(await run([output])).toEqual(expected);
  });
});
