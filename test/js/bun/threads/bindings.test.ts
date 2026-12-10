import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows } from "harness";
import { join } from "node:path";
import { names } from "./bindings-fixture";

for (const name of names) {
  test.concurrent.skipIf(isWindows && name.includes("signal"))(name, async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "bindings-fixture.ts"), name],
      env: { ...bunEnv, STEPS: isDebug ? "30" : "300" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
}
