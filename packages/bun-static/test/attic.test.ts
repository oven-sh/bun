// See sleep.h, attic.h and stowing.h.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, fetched: Number(/(\d+) fetched/.exec(stderr)?.[1] ?? 0) };
}
const pathOf = (name: string) => join(import.meta.dir, "attic", name);
const CLI = join(import.meta.dir, "../cli.ts");
const build = (cwd: string, name: string, flags: string[], env = {}) =>
  run(cwd, [bunExe(), CLI, pathOf(name), "-o", "main", "--without=inference", ...flags], env);

describe.concurrent.skipIf(!hasTier)("the attic", () => {
  for (const [name, ...runs] of [
    ["uses.mjs", [], []],
    ["addresses.mjs", [], ["tables"]],
    ["queues.mjs", ["3000"], ["5000"]],
    ["calls.mjs", ["1", "2"], ["2", "1", "50000"]],
    ["graph.mjs", ["1", "1000"], ["2", "600", "engine"], ["3", "1000"]],
  ] as const)
    for (const [flags, env] of [
      [[], {}],
      [["--sealed"], {}],
      [["--sealed", "--profile", "profile"], { BUN_STATIC_PACK_ALL: "1" }],
    ] as [string[], object][])
      test([name, "does not notice it", ...flags].join(" "), async () => {
        using cwd = tempDir("bun-static-attic", {});
        if (flags.includes("--profile")) {
          await build(cwd, name, ["--sealed", "--record", "profile"]);
          await run(cwd, ["./main", ...runs[0]]);
        }
        await build(cwd, name, ["--check", "--with=attic", ...flags], env);
        for (const [n, args] of runs.entries()) {
          const stress = { BUN_STATIC_STRESS: n + 1 + "x20", BUN_STATIC_STATS: "attic" };
          const { stdout, fetched } = await run(cwd, ["./main", ...args], stress);
          expect(stdout).toBe((await run(cwd, [bunExe(), pathOf(name), ...args])).stdout);
          expect(fetched).toBeGreaterThan(100);
        }
      });

  test("has to be asked for", async () => {
    using cwd = tempDir("bun-static-attic", {});
    await build(cwd, "graph.mjs", ["--check"]);
    const stress = { BUN_STATIC_STRESS: "1x20", BUN_STATIC_STATS: "attic" };
    expect(await run(cwd, ["./main", "1", "300"], stress)).toMatchObject({ fetched: 0 });
  });

  test.skipIf(isASAN)("saves memory in a program that takes keys", async () => {
    using cwd = tempDir("bun-static-attic", {});
    async function session(goal: number) {
      const result = Promise.withResolvers<string>();
      let output = "";
      await using proc = Bun.spawn({
        cmd: ["./main", String(goal)],
        cwd: String(cwd),
        env: bunEnv,
        terminal: {
          data(terminal, bytes) {
            output += Buffer.from(bytes);
            output.includes("}") ? result.resolve(output) : terminal.write(" ");
          },
          exit: () => result.resolve(output),
        },
      });
      expect(await proc.exited).toBe(0);
      return JSON.parse(/{.*}/.exec(await result.promise)![0]);
    }
    await build(cwd, "session.mjs", []);
    const without = await session(0);
    await build(cwd, "session.mjs", ["--with=attic"]);
    const { size, growth, digest } = await session(without.size - 6);
    expect(digest).toBe(without.digest);
    expect(size).toBeLessThanOrEqual(without.size - 6);
    expect(growth).toBeLessThan(without.growth + 16);
  });
});
