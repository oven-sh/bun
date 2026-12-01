/**
 * scripts/ask-bun.ts is how scripts/runner.node.ts asks an executable of Bun what it is: `--revision`, and
 * `--print process.argv[0]`. That can be the first start of the file. A bare macOS agent scans a new executable before
 * its first start, one at a time for the whole machine, so the Bun under test waits behind every executable that the
 * runner's early work has started. The runner gave that start 5 s, and took the Bun it had ended for another build.
 *
 * askBun() starts the executable without a limit and ends it only `grace` ms after the work beside it has ended. What
 * is not read is `{ error }`, and equals nothing.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, nodeExeAtLeast, tempDir } from "harness";
import { join } from "node:path";
import { sameAnswer, type Answer } from "../../scripts/ask-bun.ts";

const fixture = join(import.meta.dir, "runner-ask-bun-fixture.mts");
const revision = { stdout: "1.4.6-canary.1+abcdef123" };
const endedAfterTheWork = {
  error: "no answer 0.001 s after the work beside it ended",
  ranUntilTheWorkEnded: true,
  isGone: true,
};

// The runner runs under Node, so the cases run there too: the first Node that runs a .ts file as the runner's command does.
const runtimes = [
  ["bun", bunExe()],
  ["node", nodeExeAtLeast("24.0.0")],
] as const;

describe.concurrent.each(runtimes)("askBun() under %s", (_, runtime) => {
  test.skipIf(!runtime)("gives what the executable printed, or why there is no answer", async () => {
    using folder = tempDir("runner-ask-bun", {});
    await using proc = Bun.spawn({
      cmd: [runtime!, fixture, String(folder)],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      "it answers": revision,
      // Only an executable that ends well has answered.
      "it prints and exits with 3": { error: "exit code 3" },
      "it prints nothing": { error: "it printed nothing" },
      "a signal ends it": { error: isWindows ? expect.any(String) : "ended by SIGKILL" },
      // A start that fails is a reason too: askBun() never rejects.
      "the file is not there": { error: expect.stringContaining("ENOENT") },
      "the file is a folder": { error: isWindows ? expect.any(String) : expect.stringContaining("EACCES") },

      "no limit runs while the work beside it does": revision,
      "the limit counts from the end of the work beside it": endedAfterTheWork,
      "work that failed has ended too": endedAfterTheWork,
      "the limit counts from the call where no work is beside it": { error: "no answer 0.001 s after it was asked" },
    });
    expect(exitCode).toBe(0);
  });
});

test("sameAnswer(): what was not read equals nothing, not even another that was not read", () => {
  const other: Answer = { stdout: "1.4.6-canary.1+fedcba321" };
  const notRead: Answer = { error: "no answer 30 s after it was asked" };
  expect({
    "the same revision": sameAnswer(revision, { ...revision }),
    "another revision": sameAnswer(revision, other),
    "one was not read": [sameAnswer(revision, notRead), sameAnswer(notRead, revision)],
    "neither was read": [sameAnswer(notRead, { ...notRead }), sameAnswer(notRead, notRead)],
  }).toEqual({
    "the same revision": true,
    "another revision": false,
    "one was not read": [false, false],
    "neither was read": [false, false],
  });
});
