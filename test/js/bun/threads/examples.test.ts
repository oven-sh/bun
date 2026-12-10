import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "examples-fixture.ts");

const examples = Object.entries({
  "call": [3, true, true, 0, true],
  "exception": true,
  "one realm": [true, true, true],
  "parallel map": [5008, 5000],
  "shared cache": [200, 200, 200],
  "cancellation": ["stopped", "stopped"],
  "live progress": ["1/3", "2/3", "3/3"],
  "blocking handoff": "processed mail",
  "async handoff": ["hello", 0],
  "thread local": [[true, 43], 42],
  "restrict": [true, "hello"],
  "event loop": ["tick", "microtask", "timeout"],
  "reactions run on the settling thread": [true, "registered"],
  "fetch from a thread": ["echo 0", "echo 1", "echo 2"],
});

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(examples)("%s", async (name, expected) => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual({
      stdout: JSON.stringify(expected),
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-examples", {});
    executable = join(String(dir), isWindows ? "examples.exe" : "examples");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(examples)("%s", async (name, expected) => {
    expect(await run(executable, name)).toEqual({ stdout: JSON.stringify(expected), stderr: "", exitCode: 0 });
  });
});
