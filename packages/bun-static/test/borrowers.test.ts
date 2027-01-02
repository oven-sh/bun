// What it costs to pass many small things between the program and the engine. See static_tier/borrowers.h.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function build(name: string, without = "inference", ...flags: string[]) {
  const directory = tempDir("bun-static-borrowers", {});
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return { stdout, stderr };
  }
  const [cli, source] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "borrowers", name + ".mjs")];
  await run([bunExe(), cli, source, "-o", "main", "--without", without, ...flags]);
  return {
    async compare(args: string[], env = {}) {
      expect((await run(["./main", ...args], env)).stdout).toBe((await run([bunExe(), source, ...args])).stdout);
    },
    measure: async (...args: unknown[]) => JSON.parse((await run(["./main", ...args.map(String)])).stdout),
    countRequests: async (arg: string) =>
      (await run(["./main", arg], { BUN_STATIC_STATS: "requests" })).stderr.match(/^request:/gm)!.length,
    [Symbol.dispose]: () => directory[Symbol.dispose](),
  };
}

describe.concurrent.skipIf(!hasTier)("borrowers", () => {
  describe.each([
    ["in parts", "walk", "inference"],
    ["open", "walk", "parts"],
    ["closed", "queues", "parts"],
  ])("%s", (_, name, without) => {
    test("random steps with views", async () => {
      using program = await build(name, without);
      for (let seed = 81; seed <= 100; seed++) await program.compare([`${seed}`, "4000"]);
    }, 600_000);

    test("random steps with views, under stress", async () => {
      using program = await build(name, without, "--check");
      for (const seed of ["2", "3", "4", "28"]) await program.compare([seed, "2000"], { BUN_STATIC_STRESS: seed });
    }, 600_000);
  });

  test.each(["inference", "parts"])(
    "no script can tell that a view was parked, without %s",
    async without => {
      using program = await build("parked", without, "--check");
      for (const seed of ["2", "3"]) await program.compare([], { BUN_STATIC_STRESS: seed });
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "the engine's views are parked in a program with scripts too",
    async () => {
      using program = await build("crowd");
      expect((await program.measure("theirs", 2e6, 2e6)).bytes).toBeLessThan(220e6);
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "an inferred program puts off the wrapper of a buffer",
    async () => {
      using program = await build("crowd", "parts");
      expect((await program.measure("short", 1e6, 1e6)).bytes).toBeLessThan(550e6);
    },
    600_000,
  );

  test("a view that comes back is the same", async () => {
    using program = await build("corners");
    await program.compare([]);
  }, 600_000);

  test.skipIf(isASAN)(
    "a view that the engine keeps takes little memory, and none once it is dropped",
    async () => {
      using program = await build("crowd");
      expect((await program.measure("short", 1e6, 1e6)).bytes).toBeLessThan(220e6);
      expect((await program.measure("slice", 1e6, 1e6)).bytes).toBeLessThan(220e6);
      expect((await program.measure("long", 2e6, 20_000)).bytes).toBeLessThan(150e6);
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "those that the engine keeps do not slow down the next",
    async () => {
      using program = await build("crowd");
      const [kept, dropped] = [await program.measure("promise", 1e6, 1e6), await program.measure("promise", 1e6, 1)];
      expect(kept.time / dropped.time).toBeLessThan(4);
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "a chain of weak keys through both heaps takes no longer if they are views",
    async () => {
      using program = await build("chain");
      const [views, objects] = [await program.measure("views"), await program.measure("objects")];
      expect([views.length, objects.length]).toEqual([16_000, 16_000]);
      expect(views.time / objects.time).toBeLessThan(10);
    },
    600_000,
  );

  test("a body that the engine reads whole crosses at once", async () => {
    using program = await build("bodies");
    await program.compare([]);
    for (const name of ["text", "json", "bytes", "buffer"]) expect(await program.countRequests(name)).toBeLessThan(300);
  }, 600_000);

  test("an event only waits for the engine if that has something left to do", async () => {
    using program = await build("events");
    for (const seed of ["1", "2", "3"]) await program.compare([seed]);
    // One call for each chunk.
    expect(await program.countRequests("plain")).toBeLessThan(2300);
  }, 600_000);

  test("the rejections of an event come before those of the next", async () => {
    using program = await build("rejections");
    for (const when of ["event", "tick", "job"]) await program.compare([when]);
  }, 600_000);

  test.skipIf(isASAN)(
    "the strings that an event shows to the engine do not wait for the rest of its batch",
    async () => {
      using program = await build("batch");
      expect((await program.measure()).bytes).toBeLessThan(35e6);
    },
    600_000,
  );
});
