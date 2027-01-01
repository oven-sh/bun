import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "regexp-fixture.ts");

const cases = Object.entries({
  "RegExp": "[]",
  "URLPattern": "[]",
  "util.inspect": "[]",
  "Date": "[]",
  "Intl": "[]",
  "process.env.TZ": "[[12,12,12],[21,21,21],[7,7,7]]",
});

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(cases)("threads share %s", async (name, stdout) => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-regexp", {});
    executable = join(String(dir), isWindows ? "regexp.exe" : "regexp");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(cases)("threads share %s", async (name, stdout) => {
    expect(await run(executable, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});
