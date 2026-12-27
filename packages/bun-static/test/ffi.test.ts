import { describe, expect, test } from "bun:test";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isMusl, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const WITHOUT_ASLR = isASAN ? ["setarch", "-R"] : [];

async function run(cmd: string[], variables = {}) {
  await using proc = Bun.spawn({ cmd: [...WITHOUT_ASLR, ...cmd], stderr: "pipe", env: { ...bunEnv, ...variables } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(exitCode, stderr).toBe(0);
  return { stdout, startsEngine: stderr.includes("starting the engine") };
}

const local = (path: string) => join(import.meta.dir, path);
const build = (entry: string, exe: string, ...flags: string[]) =>
  run([bunExe(), local("../cli.ts"), entry, "-o", exe, ...flags]);
const STATS = { BUN_STATIC_STATS: "1" };

describe.concurrent.skipIf(!hasTier || isMusl)("bun:ffi", () => {
  for (const name of ["values", "objects", "callbacks", "engine"])
    test.each(["", "--check", "--sealed"])(`${name} %s`, async flag => {
      using directory = tempDir("bun-static-ffi", {});
      const [entry, exe] = [local(`ffi/${name}.mjs`), `${directory}/main`];
      await build(entry, exe, ...(flag ? [flag] : []));
      const startsEngine = name === "engine";
      for (const args of startsEngine ? [[], ["late"]] : [[]]) {
        const { stdout } = await run([bunExe(), entry, ...args]);
        expect(await run([exe, ...args], STATS)).toEqual({ stdout, startsEngine });
        // There is no room for the engine to start later.
        const onSmallStack = await run(["sh", "-c", 'ulimit -s 2048; exec "$@"', "sh", exe, ...args], STATS);
        expect(onSmallStack).toEqual({ stdout, startsEngine: true });
      }
    });

  test.each(["objects", "callbacks"])("%s are the engine's without the option", async name => {
    using directory = tempDir("bun-static-ffi", {});
    const [entry, exe] = [local(`ffi/${name}.mjs`), `${directory}/main`];
    await build(entry, exe, "--without", "ffi");
    expect(await run([exe], STATS)).toEqual({ ...(await run([bunExe(), entry])), startsEngine: true });
  });

  // AddressSanitizer has its shadow there.
  test
    .skipIf(isASAN || targetsASAN)
    .each([
      { BUN_STATIC_LOWER_HEAP: "6" },
      { BUN_STATIC_UPPER_HEAP: "always" },
      { BUN_STATIC_LOWER_HEAP: "6", BUN_STATIC_ACT_LARGE: "1" },
    ])("goes on in the upper heap %j", async variables => {
    using directory = tempDir("bun-static-ffi", {});
    const [entry, exe] = [local("ffi/upper.mjs"), `${directory}/main`];
    await run([bunExe(), local("../cli.ts"), entry, "-o", exe, "--without=inference"], variables);
    for (const args of [["30"], ["30", "engine"]]) {
      const { stdout } = await run([bunExe(), entry, ...args]);
      expect(await run([exe, ...args], STATS)).toEqual({ stdout, startsEngine: args.length > 1 });
    }
  });

  test("keeps signatures from the program", async () => {
    using directory = tempDir("bun-static-ffi", {});
    const [entry, exe] = [local("ffi/signatures.mjs"), `${directory}/main`];
    await build(entry, exe, "--without", "inference");
    expect(await run([exe], STATS)).toEqual({ ...(await run([bunExe(), entry])), startsEngine: false });
  });

  test("opens an embedded library, and is chosen for loops of calls", async () => {
    using directory = tempDir("bun-static-ffi", {
      "main.js": `
        import { dlopen } from "bun:ffi";
        import path from "./math.so" with { type: "file" };
        const { hypot } = dlopen(path, { hypot: { args: ["f64", "f64"], returns: "f64" } }).symbols;
        let sum = 0;
        for (let n = 0; n < 10; n++) sum += hypot(3 * n, 4 * n);
        for (let n = 0; n < 10; n++) sum += hypot(0, n);
        console.log(sum);`,
    });
    copyFileSync(/\/.*\/libm[.-].*/.exec(readFileSync("/proc/self/maps", "utf8"))![0], `${directory}/math.so`);
    await build(`${directory}/main.js`, `${directory}/main`);
    const result = await run([`${directory}/main`], { ...STATS, BUN_TMPDIR: `${directory}` });
    expect(result).toEqual({ stdout: "270\n", startsEngine: false });
  });

  test("does not make a program that computes dynamic", async () => {
    using directory = tempDir("bun-static-ffi", {
      "main.js": `
        import { dlopen } from "bun:ffi";
        const { puts } = dlopen("libc.so.6", { puts: { args: ["cstring"] } }).symbols;
        const fib = n => (n < 2 ? n : fib(n - 1) + fib(n - 2));
        for (let n = 0; n < 20; n++) puts("" + fib(n));`,
    });
    expect((await build(`${directory}/main.js`, `${directory}/main`)).stdout).not.toContain("in parts");
  });

  test("follows what a library does to the process", async () => {
    using directory = tempDir("bun-static-ffi", {});
    const [entry, exe, variables] = [local("ffi/process.mjs"), `${directory}/main`, { OF_PARENT: "0" }];
    await build(entry, exe, "--without", "inference");
    for (const name of ["setenv", "clearenv", "chdir", "signal", "lastCall", "lastCallInTimer"]) {
      const wanted = await run([bunExe(), entry, name], variables);
      for (const args of [[name], [name, "engine"]])
        expect(await run([exe, ...args], variables), `${args}`).toEqual(wanted);
    }
  });

  test("handles a signal as a task if it interrupts a native or the engine", async () => {
    using directory = tempDir("bun-static-ffi", {});
    await build(local("ffi/signals.mjs"), `${directory}/main`, "--without", "inference");
    for (const name of ["parsers", "requests", "collections"])
      expect((await run([`${directory}/main`, name])).stdout, name).toBe("as a task\n");
  });

  // A sanitizer defines sigaction() itself.
  test.skipIf(isASAN)("keeps the faults of the engine from a library's handler", async () => {
    using directory = tempDir("bun-static-ffi", {});
    await build(local("ffi/faults.mjs"), `${directory}/main`, "--without", "inference");
    for (const steps of ["start take trap restore trap", "take start restore trapInEngine trapInEngine"])
      expect((await run([`${directory}/main`, ...steps.split(" ")])).stdout).toBe("RuntimeError\n".repeat(2));
  });

  test("restores the modes that a library has given the terminal", async () => {
    using directory = tempDir("bun-static-ffi", {});
    await build(local("ffi/terminal.mjs"), `${directory}/main`);
    for (const args of [[], ["engine"], ["signal"], ["engine", "signal"]]) {
      await using terminal = new Bun.Terminal({});
      const { localFlags } = terminal;
      await using proc = Bun.spawn([...WITHOUT_ASLR, `${directory}/main`, ...args], { terminal, env: bunEnv });
      expect([await proc.exited, terminal.localFlags]).toEqual([args.includes("signal") ? 143 : 3, localFlags]);
    }
  });
});
