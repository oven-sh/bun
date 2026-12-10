import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./bindings-fixture";

const fixture = join(import.meta.dir, "bindings-fixture.ts");
const addon = await Bun.file(join(import.meta.dir, "bindings-fixture.c")).text();

async function run(cmd: string[]) {
  using dir = tempDir("threads-bindings", { "addon.c": addon });
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, STEPS: isDebug ? "30" : "300" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testEachCase(names: string[], command: () => string[]) {
  for (const name of names) {
    // Windows has no SIGUSR2, and cc() cannot use Node-API there or under ASAN.
    const skip = (isWindows && name.includes("signal")) || ((isWindows || isASAN) && name.includes("Node-API"));
    test.concurrent.skipIf(skip)(name, async () => {
      expect(await run([...command(), name])).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
    });
  }
}

describe("bun --useJSThreads", () => {
  testEachCase(names, () => [bunExe(), "--useJSThreads", fixture]);
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-bindings-compiled", {});
    executable = join(String(dir), isWindows ? "bindings.exe" : "bindings");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // A compiled program cannot use cc().
  testEachCase(
    names.filter(name => !name.includes("Node-API")),
    () => [executable],
  );
});
