// Runs alone: it judges by the processor seconds of builds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { reads } from "./harness/reads";
import { test } from "./supported";

const few = isDebug || isASAN ? 1_000 : 15_000;
const many = 4 * few;

async function processorSecondsOfCheck(constantCount: number) {
  const lines = Array.from(
    { length: constantCount },
    (_, index) =>
      `export const c${index} = { p: ${index} };\nexport function f${index}(): number { return c${index}.p; }`,
  );
  using dir = tempDir("aot-many-constants", { "main.ts": lines.join("\n") + "\n" });
  await using checked = Bun.spawn({
    cmd: [bunExe(), "check", "--aot", "./main.ts"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([checked.stdout.text(), checked.stderr.text(), checked.exited]);
  expect({ output: exitCode ? stdout + stderr : "", exitCode }).toEqual({ output: "", exitCode: 0 });
  return Number(checked.resourceUsage()!.cpuTime.user) / 1e6;
}

// Four times the constants take four times as long where the time is linear, and sixteen times as long where it is quadratic.
test("build time is linear in the number of object literals held by constants of one module", async () => {
  const withFew = await processorSecondsOfCheck(few);
  const withMany = await processorSecondsOfCheck(many);
  reads("four times the constants", withMany / withFew, 8, "times the processor seconds");
  expect(withMany / withFew).toBeLessThan(8);
}, 240_000);

async function processorSecondsOfDefinedPaths(useCount: number) {
  const uses = Array.from({ length: useCount }, () => "LEVEL").join(",\n");
  using dir = tempDir("aot-many-defined-paths", {
    "main.ts": `declare const LEVEL: number;\nexport const f = (config: { level: number }) => [${uses}];\n`,
  });
  await using built = Bun.spawn({
    cmd: [bunExe(), "build", "--compile", "--aot", "--define=LEVEL=config.level", "./main.ts"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([built.stdout.text(), built.stderr.text(), built.exited]);
  expect({ output: exitCode ? stdout + stderr : "", exitCode }).toEqual({ output: "", exitCode: 0 });
  return Number(built.resourceUsage()!.cpuTime.user) / 1e6;
}

test("build time is linear in the number of uses of a name that is defined as a path", async () => {
  const withFew = await processorSecondsOfDefinedPaths(3 * few);
  const withMany = await processorSecondsOfDefinedPaths(3 * many);
  reads("four times the uses", withMany / withFew, 8, "times the processor seconds");
  expect(withMany / withFew).toBeLessThan(8);
});
