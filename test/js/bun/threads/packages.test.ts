import { describe, expect, test } from "bun:test";
import { bunExe } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, interpreted, run } from "./schedules";

const fixture = "packages-fixture.mjs";
const packages = ["acorn", "devalue", "iconv-lite", "jws", "lodash", "semver"];

const references: Record<string, Promise<string>> = {};
async function runWithoutThreads(name: string) {
  const { stdout, stderr, exitCode } = await run([bunExe(), join(import.meta.dir, fixture), name, "0"]);
  const different = new Set(stdout.trim().split("\n")).size;
  expect({ different, stderr, exitCode }).toEqual({ different: 64, stderr: "", exitCode: 0 });
  return stdout;
}

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("%s", (_, way) => {
  const command = way(fixture);
  for (const [title, schedule] of Object.entries({ "in parallel": {}, ...badSchedules })) {
    test.concurrent.each(packages)(
      `four threads get from %s what a Bun without threads does, ${title}`,
      async name => {
        const stdout = await (references[name] ??= runWithoutThreads(name));
        expect(await run([...command(), name, "4"], schedule)).toEqual({ stdout, stderr: "", exitCode: 0 });
      },
      120_000,
    );
  }
});
