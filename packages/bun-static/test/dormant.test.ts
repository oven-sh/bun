import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isMusl, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const hasSmallPages = hasTier && /KernelPageSize: +4 kB/.test(readFileSync("/proc/self/smaps", "latin1"));

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({
    cmd,
    cwd: String(cwd),
    stderr: "pipe",
    // No page sleeps with an upper heap.
    env: { ...bunEnv, BUN_STATIC_STATS: "dormancy", BUN_STATIC_UPPER_HEAP: undefined, ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cmd, env, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  const [, pages = 0, woken = 0] = /pages compressed: (\d+), woken: (\d+)/.exec(stderr) ?? [];
  return { stdout, pages: +pages, woken: +woken };
}
/** Types a key for each bell. */
async function runAtTerminal(cwd: string, cmd: string[]) {
  let screen = "";
  const shown = Promise.withResolvers<void>();
  await using proc = Bun.spawn({
    cmd,
    cwd: String(cwd),
    env: { ...bunEnv, BUN_STATIC_STATS: "dormancy", BUN_STATIC_UPPER_HEAP: undefined },
    terminal: {
      data(terminal, bytes) {
        screen += Buffer.from(bytes).toString().replaceAll("\x07", "");
        if (bytes.includes(7)) terminal.write("a");
      },
      exit: () => shown.resolve(),
    },
  });
  const [exitCode] = await Promise.all([proc.exited, shown.promise]);
  return { screen, exitCode };
}
const pathOf = (name: string) => join(import.meta.dir, "dormant", name);
const buildWith = (env: object, cwd: string, name: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), pathOf(name), "-o", "main", ...flags], env);
const build = buildWith.bind(null, {});

describe.concurrent.skipIf(!hasSmallPages || isASAN)("pages", () => {
  for (const flags of [
    ["--with=dormancy", "--without=inference"],
    ["--with=dormancy", "--sealed", "--profile=profile"],
    ["--without=inference"],
  ])
    test("sleep and wake unnoticed " + flags.join(" "), async () => {
      using cwd = tempDir("bun-static-dormant", {});
      if (flags.includes("--sealed")) {
        await build(cwd, "shuffle.mjs", "--sealed", "--record=profile");
        await run(cwd, ["./main", "20000"]);
      }
      await build(cwd, "shuffle.mjs", "--check", ...flags);
      let total = 0;
      for (const seed of ["1", "2", "3", "4"]) {
        const { stdout, pages } = await run(cwd, ["./main", "400", seed], { BUN_STATIC_STRESS: seed + "x100" });
        expect(stdout).toBe((await run(cwd, [bunExe(), pathOf("shuffle.mjs"), "400", seed])).stdout);
        total += pages;
      }
      if (!flags.includes("--with=dormancy")) expect(total).toBe(0);
      else expect(total).toBeGreaterThan(500);
    });

  test("are reviewed after a move if they hold much", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    await build(cwd, "holders.mjs", "--check", "--with=dormancy", "--without=inference");
    const expected = await run(cwd, [bunExe(), pathOf("holders.mjs"), "4000"]);
    let total = 0;
    for (const BUN_STATIC_PRESSURE of [undefined, "1"])
      for (const seed of ["1", "2", "3", "4"]) {
        const env = { BUN_STATIC_STRESS: seed + "x100", BUN_STATIC_PRESSURE };
        const { stdout, pages } = await run(cwd, ["./main", "4000"], env);
        expect(stdout).toBe(expected.stdout);
        total += pages;
      }
    expect(total).toBeGreaterThan(100);
  });

  test("wake for good when an upper heap starts, and never sleep under a limit", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    const flags = ["--check", "--with=dormancy", "--without=inference"];
    await buildWith({ BUN_STATIC_UPPER_HEAP: "soon" }, cwd, "shuffle.mjs", ...flags);
    const expected = await run(cwd, [bunExe(), pathOf("shuffle.mjs"), "400", "1", "grows"]);
    async function pagesWith(start: number, limit = "") {
      const env = { BUN_STATIC_STRESS: "1x100", BUN_STATIC_UPPER_SEED: String(start) };
      const { stdout, pages } = await run(cwd, ["sh", "-c", limit + "exec ./main 400 1 grows"], env);
      expect(stdout).toBe(expected.stdout);
      return pages;
    }
    const [LOWER, UPPER, BETWEEN] = [0, 1, 0xfe000000 - 16 * 2 ** 20];
    expect(await pagesWith(BETWEEN)).toBeGreaterThan(50);
    expect(await pagesWith(UPPER)).toBe(0);
    for (const kind of "vd") expect(await pagesWith(LOWER, `ulimit -${kind} 2000000; `)).toBe(0);
  });

  for (const [name, env] of Object.entries({
    "keep their bytes outside": { BUN_STATIC_ACT_LARGE: "1" },
    "give up the bytes outside of dead holders": { BUN_STATIC_ACT_LARGE: "1" },
    "keep their cells in spans": {},
    "wake at the end of the lower heap": { BUN_STATIC_LOWER_HEAP: "64" },
    "wake when the gap is closed": { BUN_STATIC_BYTES_INSIDE: "1" },
    "count against the memory": { BUN_STATIC_MEMORY_MB: "300" },
    "count against the memory of other threads": { BUN_STATIC_MEMORY_MB: "300" },
    "wake in a collection that malloc starts": { BUN_STATIC_MEMORY_MB: "300" },
    "stay asleep in a lull": { BUN_STATIC_MEMORY_MB: "120" },
    "give up the bytes of dead holders in a lull": { BUN_STATIC_MEMORY_MB: "500" },
  }))
    test(name, async () => {
      using cwd = tempDir("bun-static-dormant", {});
      const { BUN_STATIC_MEMORY_MB, BUN_STATIC_BYTES_INSIDE, ...ofBuild } = env as Record<string, string>;
      await buildWith(ofBuild, cwd, "large.mjs", "--with=dormancy", "--without=inference");
      const { stdout, pages } = await run(cwd, ["./main", name], env);
      expect(stdout).toBe("done\n");
      expect(pages).toBeGreaterThan(1500);
    });

  test.skipIf(isMusl)("stay awake for a native library", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    await build(cwd, "library.mjs", "--with=dormancy", "--without=inference");
    const [early, late] = await Promise.all(["early", "late"].map(when => run(cwd, ["./main", when])));
    expect(early).toEqual({ stdout: "done\n", pages: 0, woken: 0 });
    expect(late.stdout).toBe("done\n");
    expect(late.pages).toBeGreaterThan(1500);
  });

  test("stay awake for the next key at a terminal", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    await build(cwd, "keys.mjs", "--with=dormancy", "--without=inference");
    const [piped, { screen, exitCode }] = await Promise.all([run(cwd, ["./main"]), runAtTerminal(cwd, ["./main"])]);
    expect(screen).toStartWith("done");
    const [, pages, woken] = /pages compressed: (\d+), woken: (\d+)/.exec(screen)!;
    expect(+pages).toBeGreaterThan(1500);
    expect(+woken).toBeLessThan(piped.woken / 4);
    expect(exitCode).toBe(0);
  });

  for (const name of ["stay awake once a first key has woken them"])
    test(name + " at a terminal", async () => {
      using cwd = tempDir("bun-static-dormant", {});
      await build(cwd, "terminal.mjs", "--with=dormancy", "--without=inference");
      const { screen, exitCode } = await runAtTerminal(cwd, ["./main", name]);
      expect(screen).toStartWith("done");
      expect(exitCode).toBe(0);
    });

  test("sleep in static workers", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    await build(cwd, "workers.mjs", "--with=dormancy,workers", "--without=inference");
    const { stdout, pages } = await run(cwd, ["./main"]);
    expect(stdout).toBe("done\n");
    expect(pages).toBeGreaterThan(1500);
  });

  test("are compressed while a program waits", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    await build(cwd, "cases.mjs", "--with=dormancy", "--without=inference");
    const names = (await run(cwd, ["./main"])).stdout.trim().split("\n");
    for (const [n, { stdout, pages, woken }] of (
      await Promise.all(names.map(name => run(cwd, ["./main", name])))
    ).entries()) {
      expect(stdout).toBe("done\n");
      // The engine ends the process without statistics.
      if (names[n] !== "starts the engine") expect(pages).toBeGreaterThan(1500);
      if (/^(frees dead pages|stays asleep)/.test(names[n])) expect(woken).toBeLessThan(pages / 5);
    }
  });
});
