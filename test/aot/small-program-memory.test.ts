// Runs alone: it judges by the memory that a program holds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { reads } from "./harness/reads";
import { run } from "./harness/run";
import { test } from "./supported";

test("compiling and running a one-line program takes little memory", async () => {
  using folder = tempDir("aot-memory-of-small-programs", { "program.ts": `console.log("one line");\n` });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "--debug-aot", "program.ts"],
    cwd: String(folder),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "one line\n", exitCode: 0 });
  const [resident, most] = [proc.resourceUsage()!.maxRSS, (isDebug || isASAN ? 1500 : 300) * 1024 * 1024];
  reads("the most that a program of one line holds", resident / 2 ** 20, most / 2 ** 20, "MB");
  expect(resident).toBeLessThan(most);
});

// Windows charges what is committed, touched or not. The rows of the Structures alone are 256 MB where they are committed whole.
test.skipIf(!isWindows)("a compiled program commits its tables as it uses them", async () => {
  using folder = tempDir("aot-commit-of-small-programs", {
    "program.ts": `import { memoryUsage } from "bun:jsc";
const atStart = memoryUsage().currentCommit;
const kept: Record<string, number>[] = [];
for (let n = 0; n < 50_000; n++) kept.push({ ["name" + n]: n });
Bun.gc(true);
let sum = 0;
for (let n = 0; n < kept.length; n++) sum += kept[n]["name" + n];
console.log(JSON.stringify({ atStart, sum }));
`,
  });
  const commitAtStart = async (name: string, ...flags: string[]) => {
    const executable = join(String(folder), name);
    const built = await run(
      [bunExe(), "build", "--compile", ...flags, "program.ts", "--outfile", executable],
      String(folder),
    );
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    const { stdout, stderr, exitCode } = await run([executable], String(folder));
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const { atStart, sum } = JSON.parse(stdout);
    expect(sum).toBe(1_249_975_000);
    return atStart / 2 ** 20;
  };
  const more = (await commitAtStart("compiled.exe", "--aot")) - (await commitAtStart("plain.exe"));
  reads("what a compiled program commits at its start beyond a plain one", more, 100, "MB");
  expect(more).toBeLessThan(100);
});
