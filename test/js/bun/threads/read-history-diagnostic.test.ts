// Temporary. Shows which rule of read-history.test.ts fails if the writer counts its steps with Atomics.store().
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { program } from "./read-history-generator.mjs";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}

const add = "Atomics.add(done, 0, 1)";

test.each(["Atomics.store(done, 0, step + 1)", add])(
  "%s",
  async count => {
    expect(program).toContain(add);
    using dir = tempDir("threads-read-history", { "program.mjs": program.replaceAll(add, count) });
    const source = join(String(dir), "program.mjs");
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    await run(bunExe(), "compile", "--aot-testing=ShareEverything", source, "--outfile", executable);
    const wrong: string[] = [];
    for (let i = 0; i < 20; i++) wrong.push(...(await run(executable, "objects", "33")).split("\n").slice(0, -2));
    const { early = [], other = [] } = Object.groupBy(wrong, line => (/which takes/.test(line) ? "early" : "other"));
    console.log(`read-history diagnostic, ${count}: ${early.length} early, ${other.length} other`);
    for (const line of early.slice(0, 5)) console.log(line);
    expect(count === add ? wrong : other).toEqual([]);
  },
  120_000,
);
