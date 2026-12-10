import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";

test.concurrent.each([
  "statistics count the objects of every thread",
  "heap snapshots have the objects of every thread",
  "a thread that waits in its event loop frees its dead objects",
  "threads collect while the main thread waits in its event loop",
  "an error keeps its stack when its function has been collected",
  "the sampling profiler sees a function that another thread has made",
  "precise coverage has a script that only another thread has run",
  "Workers end while their threads collect",
])("%s", async name => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "gc-fixture.ts"), name],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});
