import { describe, expect, test } from "bun:test";
import { basename, join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const FILLABLE = { BUN_STATIC_BYTES_INSIDE: "1" };
const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const command = cmd.map(word => basename(word)).join(" ");
  const [reason = ""] = /^(error|fatal|panic|\w*Error)\b.*/m.exec(stderr) ?? [];
  const summary = `"${command}" has ended with ${proc.signalCode ?? exitCode}. ${reason}`;
  expect({ stderr, exitCode }, summary).toMatchObject({ exitCode: 0 });
  return stdout;
}
const build = (cwd: string, name: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), pathOf(name), "-o", "main", ...flags]);
const pathOf = (name: string) => join(import.meta.dir, "moving", name);
// Four letters of any variable of the machine may spell a stale address.
const WITHOUT_OTHERS = Object.fromEntries(
  Object.keys(process.env)
    .filter(name => !/^(BUN_|ASAN_|PATH$|TZ$|NO_COLOR$)/.test(name))
    .map(name => [name, undefined]),
);

describe.concurrent.skipIf(!hasTier)("the collector", () => {
  for (const flags of [["--without", "inference"], ["--sealed"], ["--sealed", "--profile", "profile"]])
    test("moves cells unnoticed, with " + flags.join(" "), async () => {
      using cwd = tempDir("bun-static-moving", {});
      if (flags.includes("--profile")) {
        await build(cwd, "holders.mjs", "--sealed", "--record", "profile");
        await run(cwd, ["./main"]);
      }
      await build(cwd, "holders.mjs", "--check", ...flags);
      for (const args of [[], ["engine"]]) {
        const expected = await run(cwd, [bunExe(), pathOf("holders.mjs"), ...args]);
        const stale = join(cwd, "stale" + args);
        for (const seed of ["1", "2", "3"]) {
          // Lazy binding would save old addresses from vector registers. See "Stress" in DEVELOPING.md.
          const env = { ...WITHOUT_OTHERS, BUN_STATIC_STRESS: seed, BUN_STATIC_STALE: stale, LD_BIND_NOW: "1" };
          expect(await run(cwd, ["./main", ...args], env)).toBe(expected);
        }
        const lines = new Set((await Bun.file(stale).text()).split("\n"));
        const places = Map.groupBy(lines, line => line.split(" = ")[0]);
        const varying = [...places.values()].filter(values => values.length > 1);
        expect(varying, varying.join("; ")).toEqual([]);
      }
    });

  test("shelves and evicts strings unnoticed", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "shelved.mjs", "--check", "--sealed", "--without", "inference");
    for (const seed of ["3", "5", "7"])
      expect(await run(cwd, ["./main", seed, "600"], { BUN_STATIC_STRESS: seed })).toBe(
        await run(cwd, [bunExe(), pathOf("shelved.mjs"), seed, "600"]),
      );
  });

  test("still moves after full collections have freed the long texts", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "parts.mjs", "--without", "inference");
    expect(await run(cwd, ["./main"])).toBe("true 1 7\n");
  });

  // This only fails in a build with _FORTIFY_SOURCE that may drop checks for null. See "Scratch::free".
  test.skipIf(isASAN)("does not free null when a list gets its first buffer amid a move", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "first-buffer.mjs", "--sealed", "--without", "inference");
    expect(await run(cwd, ["./main"])).toBe("true\n");
  });

  test.skipIf(isASAN)("needs little memory for a move", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "places.mjs", "--sealed", "--without", "inference");
    const [kilobytes, isIntact] = (await run(cwd, ["./main"])).split(" ");
    expect(isIntact).toBe("true\n");
    expect(Number(kilobytes)).toBeLessThan(12_000);
  });

  test.skipIf(isASAN)("merges equal strings that lie far apart", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "namesakes.mjs", "--sealed", "--without", "inference");
    const [kilobytes, isIntact] = (await run(cwd, ["./main"])).split(" ");
    expect(isIntact).toBe("true\n");
    expect(Number(kilobytes)).toBeGreaterThan(60_000);
  });

  test.skipIf(isASAN)("does not keep a page for the text of each small integer", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "integers.mjs", "--sealed", "--without", "inference");
    const [amid, before] = await Promise.all(["amid", "before"].map(when => run(cwd, ["./main", when])));
    expect(amid).toEndWith(" true\n");
    expect(parseInt(amid) - parseInt(before)).toBeLessThan(4000);
  });

  test.skipIf(isASAN)("survives a full heap", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "full.mjs", "--sealed", "--without", "inference");
    for (const name of (await run(cwd, ["./main"])).trim().split("\n"))
      expect(await run(cwd, ["./main", name], FILLABLE), name).toBe("done\n");
  });

  for (const without of ["inference", "closed,parts"])
    test.skipIf(isASAN)("makes room for a string of the engine or throws, without " + without, async () => {
      using cwd = tempDir("bun-static-moving", {});
      await build(cwd, "crossing.mjs", "--without", without);
      for (const name of (await run(cwd, ["./main"])).trim().split("\n"))
        expect(await run(cwd, ["./main", name], FILLABLE), name).toBe("done\n");
    });

  test.skipIf(isASAN)("frees old garbage before an inferred program runs out of room", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "replaced.mjs", "--without", "parts");
    expect(await run(cwd, ["./main"], FILLABLE)).toBe("true\n");
  });

  test.skipIf(isASAN)("leaves a result in the engine if its copy might not fit", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "results.mjs", "--without", "parts");
    for (const name of (await run(cwd, ["./main"])).trim().split(","))
      expect(await run(cwd, ["./main", name], FILLABLE), name).toBe("done\n");
  });

  for (const without of ["parts", "closed,parts", "inference"])
    test.skipIf(isASAN)("throws if many small results do not fit, without " + without, async () => {
      using cwd = tempDir("bun-static-moving", {});
      await build(cwd, "many.mjs", "--without", without);
      for (const name of (await run(cwd, ["./main"])).trim().split(","))
        expect(await run(cwd, ["./main", name], FILLABLE), name).toEndWith("done\n");
    });

  for (const without of ["parts", "closed,parts", "inference"])
    test.skipIf(isASAN)("throws if a long sum of strings fits into no gap, without " + without, async () => {
      using cwd = tempDir("bun-static-moving", {});
      await build(cwd, "unread.mjs", "--without", without);
      for (const name of ["parse", "revive", "matches", "escape", "fitting"])
        expect(await run(cwd, ["./main", name], FILLABLE), name).toBe("done\n");
    });

  for (const without of ["parts", "closed,parts", "inference"])
    test.skipIf(isASAN)("sorts or throws, whatever room is left, without " + without, async () => {
      using cwd = tempDir("bun-static-moving", {});
      await build(cwd, "sorts.mjs", "--without", without);
      for (const name of ["default", "texts", "difference", "function", "typed", "typed-function"])
        expect(await run(cwd, ["./main", name], FILLABLE), name).toBe("done\n");
    });

  test.skipIf(isASAN)("looks for dead handles less often if that takes long", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "handles.mjs", "--without", "parts");
    expect(await run(cwd, ["./main"])).toBe("done\n");
  });

  test.skipIf(isASAN)("does not depend on the stack to free what has been outgrown", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "outgrown.mjs", "--without", "inference");
    for (const name of (await run(cwd, ["./main"])).trim().split(","))
      expect(await run(cwd, ["./main", name], FILLABLE), name).toBe("done\n");
  });

  test.skipIf(isASAN)("keeps little more than what is alive", async () => {
    using cwd = tempDir("bun-static-moving", {});
    await build(cwd, "sizes.mjs", "--sealed");
    const names = (await run(cwd, ["./main"])).trim().split(",");
    const results = await Promise.all(names.map(async name => name + ": " + (await run(cwd, ["./main", name]))));
    expect(results).toEqual(names.map(name => name + ": small\n"));
  });
});
