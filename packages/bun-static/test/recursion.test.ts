import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const isSanitized = isASAN || !!process.env.BUN_STATIC_TARGET;
const MODES = ["parts", "closed,parts", "inference", "inference --sealed"];

describe.skipIf(!hasTier).each(MODES)("a deep recursion, --without %s", mode => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout.split(/\s/);
  }
  async function recurse(args: string, limit = 8000) {
    const env = { BUN_STATIC_MEMORY_MB: String(limit) };
    const [outcome, calls, peak] = await run(["./main", ...args.split(" ")], env);
    return { outcome, calls: +calls, peak: +peak };
  }
  beforeAll(async () => {
    directory = tempDir("bun-static-recursion", {});
    const [cli, entry] = [join(import.meta.dir, "../cli.ts"), join(import.meta.dir, "scarcity/recursion.mjs")];
    await run([bunExe(), cli, entry, "-o", "main", "--without", ...mode.split(" ")]);
  }, 300_000);
  afterAll(() => directory[Symbol.dispose]());

  // AOT gets to 303,000 and 606,000. Only parts can tell the two kinds apart.
  test.each([
    ["holds 40", 310_000, 350_000],
    ["ignores 40", 310_000, 350_000],
    ["gathers 20", 310_000, 700_000],
  ])("ends about where it does in AOT: %s", async (args, least, most) => {
    const { outcome, calls } = await recurse(args);
    expect(outcome).toBe("RangeError");
    expect(calls).toBeWithin(least, isSanitized || mode.endsWith("parts") ? 700_000 : most);
  });

  test.skipIf(isSanitized).each(["holds 200", "maps 500", "endsInMap 500", "ignores 200", "gathers 200", "wraps 500"])(
    "ends before the memory does: %s",
    async args => {
      const { outcome, peak } = await recurse(args, 200);
      expect(outcome).toBe("RangeError");
      expect(peak).toBeLessThan(200);
    },
  );

  test.each(["holds 40 300000", "gathers 40 400000", "walks 40 400000", "lends 40 400000", "loops 10 1000000"])(
    "goes on while AOT would: %s",
    async args => {
      expect(await recurse(args)).toMatchObject({ outcome: "returned" });
    },
  );

  test.each(["divesAfterHolds 40", "divesAfterIgnores 40"])("is not taken for an earlier one: %s", async args => {
    expect(await recurse(args)).toMatchObject({ outcome: "returned" });
  });

  test.each([
    ["is asked on the way", "yield depthOf(process.argv.length);", "ask(); return dive() + 1;"],
    ["is part of it", "yield dive();", "ask();"],
  ])(
    "leaves no async generator busy that %s",
    async (_, items, dive) => {
      await Bun.write(
        join(String(directory), "generators.mjs"),
        `const depthOf = n => (n ? depthOf(n - 1) + 1 : 0);
        async function* items() { ${items} }
        const all = [];
        let unanswered = 0;
        function ask() { const g = items(); all.push(g); g.next().catch(() => {}); }
        function dive() { ${dive} }
        for (let n = 0; n < 12; n++) {
          try { dive(); } catch {}
          for (const g of all.splice(0).slice(-3)) unanswered++, g.return().finally(() => unanswered--);
          await new Promise(resolve => setImmediate(resolve));
        }
        console.log(unanswered);`,
      );
      const cli = join(import.meta.dir, "../cli.ts");
      await run([bunExe(), cli, "generators.mjs", "-o", "generators", "--without", ...mode.split(" ")]);
      expect(await run(["./generators"])).toEqual(["0", ""]);
    },
    300_000,
  );

  test.skipIf(isSanitized)(
    "of nothing but async generators ends before the memory does",
    async () => {
      await Bun.write(
        join(String(directory), "delegates.mjs"),
        `let calls = 0;
      async function* items() { const held = new Array(200).fill(calls++ + 0.5); yield* items(); yield held; }
      try { for await (const item of items()); } catch (error) { console.log(error.name, calls < 50000); }`,
      );
      const cli = join(import.meta.dir, "../cli.ts");
      await run([bunExe(), cli, "delegates.mjs", "-o", "delegates", "--without", ...mode.split(" ")]);
      expect(await run(["./delegates"], { BUN_STATIC_MEMORY_MB: "100" })).toEqual(["RangeError", "true", ""]);
    },
    300_000,
  );

  test.skipIf(isSanitized)("may use most of the memory", async () => {
    expect(await recurse("holds 1000 21000", 200)).toMatchObject({ outcome: "returned" });
  });

  test.skipIf(isSanitized)("does not keep what its frames are done with", async () => {
    const { outcome, peak } = await recurse("drops 300");
    expect(outcome).toBe("RangeError");
    expect(peak).toBeLessThan(200);
  });
});
