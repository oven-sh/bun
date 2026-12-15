import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";

async function expectOutput(program: string, expectedOutput: string) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, program)],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const expected = await Bun.file(join(import.meta.dir, expectedOutput)).text();
  expect(stdout.split("\n")).toEqual(expected.split("\n"));
  expect(exitCode).toBe(0);
}

test("req.headers is what Node.js makes it, also for names that it was made for before", () =>
  expectOutput(
    "../../../aot/parallel/node-http/request-headers-with-the-same-names.cjs",
    "request-headers-with-the-same-names.expected.txt",
  ));

test("req.headers notices that Object.prototype has changed", () =>
  expectOutput(
    "request-headers-and-object-prototype-fixture.cjs",
    "request-headers-and-object-prototype.expected.txt",
  ));
