import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-libraries", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    const fixture = join(import.meta.dir, "compiled-libraries-fixture.js");
    expect(await run([bunExe(), "compile", ...flags, fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    ["deleteFromUnknownObject", 0],
    ["otherTypeInGuessedField", 0],
    ["detach", 1],
  ])("%s stops the other threads %d times", async (name, stops) => {
    const { stdout, stderr, exitCode } = await run([executable, name], { BUN_JSC_logGC: "1" });
    expect({
      stdout,
      error: stderr.match(/error: .*/i)?.[0],
      stops: stderr.split("one stopped the others").length - 1,
      exitCode,
    }).toEqual({ stdout: name + "\n", error: undefined, stops, exitCode: 0 });
  });
});
