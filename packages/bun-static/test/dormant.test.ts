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
    env: { ...bunEnv, BUN_STATIC_STATS: "dormancy", ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cmd, env, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  const [, pages = 0, woken = 0] = /pages compressed: (\d+), woken: (\d+)/.exec(stderr) ?? [];
  return { stdout, pages: +pages, woken: +woken };
}
const pathOf = (name: string) => join(import.meta.dir, "dormant", name);
const build = (cwd: string, name: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), pathOf(name), "-o", "main", ...flags]);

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

  test.skipIf(isMusl)("stay awake for a native library", async () => {
    using cwd = tempDir("bun-static-dormant", {});
    await build(cwd, "library.mjs", "--with=dormancy", "--without=inference");
    const [early, late] = await Promise.all(["early", "late"].map(when => run(cwd, ["./main", when])));
    expect(early).toEqual({ stdout: "done\n", pages: 0, woken: 0 });
    expect(late.stdout).toBe("done\n");
    expect(late.pages).toBeGreaterThan(1500);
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
