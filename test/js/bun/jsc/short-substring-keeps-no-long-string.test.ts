import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import path from "node:path";

// A substring can be a view of the string it is cut from, and then it keeps that string alive. One of fewer than 13
// characters of a long string is a copy. The fixture keeps one piece of each of 200 texts of 8192 characters, by each
// way to cut a string, and prints which part of the bytes of the texts stays in use for the pieces: about 1 or about 0.
test("a short piece of a long string does not keep the long string alive", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), path.join(import.meta.dir, "short-substring-keeps-no-long-string-fixture.ts")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const partOfTextsKept: Record<string, number> = JSON.parse(stdout);
  expect(Object.keys(partOfTextsKept)).toHaveLength(34);
  const keepTheirTexts = Object.entries(partOfTextsKept)
    .filter(([, part]) => !(part < 0.25))
    .map(([name, part]) => `${name}: ${part > 0.75 && part < 1.25 ? "all" : part}`);
  expect(keepTheirTexts).toEqual(["slice of 13 of 8-bit: all", "slice of 13 of 16-bit: all"]);
  expect(exitCode).toBe(0);
});
