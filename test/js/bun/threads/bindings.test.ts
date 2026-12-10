import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./bindings-fixture";

for (const name of names) {
  // Windows has no SIGUSR2, and cc() cannot use Node-API there or under ASAN.
  const skip = (isWindows && name.includes("signal")) || ((isWindows || isASAN) && name.includes("Node-API"));
  test.concurrent.skipIf(skip)(name, async () => {
    using dir = tempDir("threads-bindings", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "bindings-fixture.ts"), name],
      env: { ...bunEnv, STEPS: isDebug ? "30" : "300" },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
}
