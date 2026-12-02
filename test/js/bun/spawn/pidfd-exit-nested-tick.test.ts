// A poll callback can run the event loop again (`Bun.build()` with an async plugin `setup()` → `waitForPromise` →
// `autoTick`). The wait of that tick overwrites `loop->ready_polls`, where the outer tick has the rest of its events.
// The kernel does not report a one-shot or edge-triggered event a second time.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

test.concurrent
  .skipIf(isWindows)
  .each(["a pipe is readable", "a child exits", "a socket is connected", "a socket is writable"])(
  "a nested tick gets the event behind the one that started it: %s",
  async event => {
    using dir = tempDir("nested-tick", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "nested-tick-fixture.ts"), event],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "returned\n", stderr: "", exitCode: 0 });
  },
);

test.skipIf(isWindows)("the exits of subprocesses survive a nested tick", async () => {
  // Their exit is the only poll of each child. They exit about together, so one wait returns most of the events.
  const N = 20;
  const exits: Array<Promise<void>> = [];
  let nested = false;

  for (let i = 0; i < N; i++) {
    const { promise, resolve } = Promise.withResolvers<void>();
    exits.push(promise);
    Bun.spawn({
      cmd: ["true"],
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      onExit() {
        // Timers run behind the wait, so the sleep takes a tick.
        if (!nested) {
          nested = true;
          Bun.build({
            entrypoints: ["./none.js"],
            plugins: [{ name: "nested tick", setup: () => Bun.sleep(1) }],
          }).catch(() => {});
        }
        resolve();
      },
    });
  }

  await Promise.all(exits);
});
