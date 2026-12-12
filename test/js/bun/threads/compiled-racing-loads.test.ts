import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;

beforeAll(async () => {
  dir = tempDir("threads-compiled-racing-loads", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-racing-loads-fixture.js");
  expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

async function expectToPass(name: string) {
  expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
}

test.each(["testIsRepeated", "testIsRepeatedBehindLoad", "testIsRepeatedBehindCall"])("%s", expectToPass);
test("loadIsUsedBehindNextLoad", () => expectToPass("loadIsUsedBehindNextLoad"));
