import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug } from "harness";
import { join } from "node:path";

test("Workers that share property names send them on and exit", async () => {
  const rounds = isDebug || isASAN ? 1 : 15;
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "worker-shared-names-fixture.js"), String(rounds)],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ exitCodes: [0, 0, 0], received: (1 + 2 + 3) * rounds }),
    stderr: "",
    exitCode: 0,
  });
});
