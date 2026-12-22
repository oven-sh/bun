import { spawnSync } from "bun";
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import path from "path";

test.each(["stdin", "stdout", "stderr", "openStdin"])(
  "process.%s lazy init near stack limit does not assert",
  which => {
    const { stderr, signalCode } = spawnSync({
      cmd: [bunExe(), path.join(import.meta.dir, "process-stdio-stack-overflow-fixture.js"), which],
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
      stdin: "pipe",
    });
    expect({ signalCode, stderr: stderr.toString() }).toEqual({ signalCode: undefined, stderr: expect.any(String) });
  },
);

// The frames read the property from the deepest one on, until a read doesn't throw.
test.concurrent.each([
  ["nextTick", "function"],
  ["stdin", "object"],
  ["stdout", "object"],
  ["stderr", "object"],
  ["allowedNodeEnvironmentFlags", "object"],
  ["finalization", "object"],
])("a read of process.%s that overflows the stack throws, and the next one makes the value", async (name, type) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const name = process.argv[1];
      let wasRead = false, first;
      (function dive() {
        try { dive(); } catch {}
        if (wasRead) return;
        try { first = typeof process[name]; wasRead = true; } catch {}
      })();
      console.log(first, typeof process[name]);
      process.exit();
      `,
      name,
    ],
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${type} ${type}\n`, stderr: "", exitCode: 0 });
});
