import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";

async function run(scenario: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "promises-fixture.ts"), scenario],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function expectResult(scenario: string, result: unknown) {
  expect(await run(scenario)).toEqual({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });
}

describe.concurrent("a rejection is reported by the thread that made the promise", () => {
  const events = ["unhandledRejection late here", "rejectionHandled here"];
  test.each(
    Object.entries({
      "handled in the same turn": ["direct", "derived", "call"],
      "handled in the same turn of a thread": ["direct", "derived", "call"],
      "handled late": events,
      "handled late on a thread": events,
      "handlers race with reports": [],
    }),
  )("%s", expectResult);

  test.each(["made by the main thread", "made by a thread that has ended"])("never handled, %s", async scenario => {
    expect(await run(scenario)).toEqual({
      stdout: "",
      stderr: expect.stringContaining("error: nobody handles this"),
      exitCode: 1,
    });
  });
});

describe.concurrent("shared promises", () => {
  test.each(
    Object.entries({
      "a pool that settles its callers' promises": { fulfilled: 200, rejected: 200, wrongStore: 0 },
      "an I/O error while other threads add reactions": ["ENOENT", 0],
      "threads that share an async generator with timers": [200, 200],
    }),
  )("%s", expectResult);
});
