import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, libcPathForDlopen, tempDir } from "harness";
import { join } from "node:path";
import { cases } from "./buffers-fixture";

for (const name of Object.keys(cases)) {
  const needsPosix = name.startsWith("ffi:");
  test.concurrent.skipIf(isWindows && needsPosix)(name, async () => {
    using dir = tempDir("threads-buffers", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "buffers-fixture.ts"), name],
      env: { ...bunEnv, LIBC: needsPosix ? libcPathForDlopen() : undefined },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
}
