import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import path from "node:path";

// A substring can be a view of the string it is cut from, and then it keeps that string alive. One of fewer than 13
// characters of a long string is a copy. The fixture keeps one piece of each of 1000 texts of 8192 characters, by each
// way to cut a string, and prints the megabytes outside the heap that stay in use: 7.8 or 15.6 where the texts do.
test("a short piece of a long string does not keep the long string alive", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), path.join(import.meta.dir, "short-substring-keeps-no-long-string-fixture.ts")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const megabytesKept: Record<string, number> = JSON.parse(stdout);
  expect(Object.keys(megabytesKept)).toHaveLength(34);
  const keepTheirTexts = Object.entries(megabytesKept)
    .filter(([, megabytes]) => megabytes > 1)
    .map(([name, megabytes]) => `${name}: ${Math.round(megabytes)} MB`);
  expect(keepTheirTexts).toEqual(["slice of 13 of 8-bit: 8 MB", "slice of 13 of 16-bit: 16 MB"]);
  expect(exitCode).toBe(0);
});
