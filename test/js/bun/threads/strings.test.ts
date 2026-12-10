import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug } from "harness";
import { join } from "node:path";
import { names } from "./strings-fixture";

test.concurrent.each(names)("%s", async name => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "strings-fixture.ts"), name],
    env: { ...bunEnv, STEPS: isDebug ? "100" : "1000" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
});
