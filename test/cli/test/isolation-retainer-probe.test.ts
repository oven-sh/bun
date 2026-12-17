// Temporary: remove together with the fixture before merging. Outside CI, pass --timeout=90000.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isWindows } from "harness";
import { join } from "node:path";

// "--isolate collects a global that had an inspector frontend" times out only on Windows arm64.
test.skipIf(!isWindows || !isArm64)("nothing holds a global that had an inspector frontend", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "isolation-retainer-probe-fixture.ts")],
    env: bunEnv,
    stdout: "inherit",
    stderr: "inherit",
  });
  expect(await proc.exited).toBe(0);
});
