// See hibernation.h.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  env = { ...bunEnv, BUN_STATIC_STATS: "attic", ...env };
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, stderr };
}
const CLI = join(import.meta.dir, "../cli.ts");
const [ABSENCE, GRAPH] = ["absence.mjs", "graph.mjs"].map(name => join(import.meta.dir, "attic", name));
const build = (cwd: string, ...args: string[]) =>
  run(cwd, [bunExe(), CLI, "-o", "main", "--without=inference", "--with=hibernation", ...args]);

describe.concurrent.skipIf(!hasTier)("hibernation", () => {
  test.each([[[]], [["--sealed"]]])("empties the attic in slices %j", async flags => {
    using cwd = tempDir("bun-static-hibernation", {});
    await build(cwd, GRAPH, "--check", ...flags);
    for (const seed of ["1", "2", "3"]) {
      const { stdout, stderr } = await run(cwd, ["./main", seed, "1000"], { BUN_STATIC_STRESS: seed + "x20" });
      expect(stdout).toBe((await run(cwd, [bunExe(), GRAPH, seed, "1000"])).stdout);
      expect(stderr).toMatch(/\d{3} fetched/);
    }
  });

  test.skipIf(isASAN)("spares what a letter needs, and ends after a key", async () => {
    using cwd = tempDir("bun-static-hibernation", {});
    async function session(...cmd: string[]) {
      const result = Promise.withResolvers<string>();
      let output = "";
      await using proc = Bun.spawn({
        cmd,
        cwd: String(cwd),
        env: bunEnv,
        terminal: {
          data(terminal, bytes) {
            output += Buffer.from(bytes);
            output = output.replace(/press (\w+)\r?\n/, (_, key) => (terminal.write(key.replace("enter", "\r")), ""));
            if (output.includes("}")) result.resolve(output);
          },
          exit: () => result.resolve(output),
        },
      });
      expect(await proc.exited).toBe(0);
      return JSON.parse(await result.promise);
    }
    await build(cwd, ABSENCE);
    const { sums, byKey, afterKey, byReading } = await session("./main", "keys", "40");
    expect(sums).toEqual((await session(bunExe(), ABSENCE, "keys", "0")).sums);
    expect(afterKey).toBeGreaterThan(8);
    expect(byKey).toBeLessThan(2);
    expect(byReading).toBeLessThan(4);
  });

  test.skipIf(isASAN)("comes again and again without a terminal", async () => {
    using cwd = tempDir("bun-static-hibernation", {});
    await build(cwd, ABSENCE);
    const { sums, byReading } = JSON.parse((await run(cwd, ["./main", "2", "120"])).stdout);
    expect(sums).toEqual(JSON.parse((await run(cwd, [bunExe(), ABSENCE, "2", "0"])).stdout).sums);
    expect(Math.min(...byReading)).toBeGreaterThan(8);
  });

  test.skipIf(isASAN)("is not followed by a full collection when the cells come back", async () => {
    using cwd = tempDir("bun-static-hibernation", {});
    await build(cwd, ABSENCE);
    expect((await run(cwd, ["./main", "1", "40"])).stderr).toMatch(/\d{6} fetched, 0 readings/);
  });
});

describe.concurrent.skipIf(!hasTier || isASAN)("hibernation does no harm", () => {
  let cwd: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    cwd = tempDir("bun-static-hibernation", {});
    await build(cwd, join(import.meta.dir, "attic/aftermath.mjs"));
  }, 600_000);
  afterAll(() => cwd[Symbol.dispose]());
  async function growthOf(args: string[], env = {}) {
    const { stdout, stderr } = await run(cwd, ["./main", ...args], env);
    expect(stderr).toMatch(/attic: [1-9]\d* rounds/);
    return JSON.parse(stdout).growth;
  }

  test("near the limit of memory", async () => {
    expect((await run(cwd, ["./main", "waits"], { BUN_STATIC_MEMORY_MB: "40" })).stderr).toContain(" 0 sleeps");
  });

  test("when the limit comes nearer afterwards", async () => {
    expect(await growthOf(["grows", "240"], { BUN_STATIC_MEMORY_MB: "256" })).toBeLessThan(2);
  });

  test("to the rest, which releases streams", async () => {
    expect(JSON.parse((await run(cwd, ["./main", "drops"])).stdout).growth).toBeLessThan(2);
  });

  test("if all is fetched", async () => {
    expect(await growthOf(["reads"])).toBeLessThan(2);
  });

  test("if little can be stowed", async () => {
    expect(await growthOf(["indexes"])).toBeLessThan(2);
  });

  test("if it is interrupted", async () => {
    const result = Promise.withResolvers<string>();
    let output = "";
    await using proc = Bun.spawn({
      cmd: ["./main", "interrupts"],
      cwd: String(cwd),
      env: { ...bunEnv, BUN_STATIC_STATS: "attic" },
      terminal: {
        data: (_, bytes) => void ((output += Buffer.from(bytes)).includes("rounds") && result.resolve(output)),
        exit: () => result.resolve(output),
      },
    });
    expect(await proc.exited).toBe(0);
    expect(await result.promise).toMatch(/attic: [1-9]\d* rounds/);
    expect(JSON.parse(/{.*}/.exec(output)![0]).growth).toBeLessThan(2);
  });

  test("to the clients of Bun.serve", async () => {
    expect((await run(cwd, ["./main", "serves"])).stderr).toContain(" 0 sleeps");
  });

  test("when the program has just come back from a long wait", async () => {
    expect((await run(cwd, ["./main", "blocks"])).stderr).toContain(" 0 sleeps");
  });
});
