import { file, spawn } from "bun";
import { expect, it } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";

it.concurrent("console.timeEnd with empty label emits exactly one trailing newline", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `console.time(""); console.timeEnd("");`],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toMatch(/^\[[\d.]+[mnµ]?s\]\n$/);
  expect(exitCode).toBe(0);
});

it.concurrent("console.timeEnd with non-empty label emits exactly one trailing newline", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `console.time("abc"); console.timeEnd("abc");`],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toMatch(/^\[[\d.]+[mnµ]?s\] abc\n$/);
  expect(exitCode).toBe(0);
});

it.concurrent("console.timeLog ends its line at an argument that fails to print", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const custom = Symbol.for("nodejs.util.inspect.custom");
      const throwsWhenPrinted = { [custom]() { throw new Error("boom"); } };
      const throwsWhenRead = { get [custom]() { throw new Error("boom"); } };
      const args = (function () { return arguments; })(1, 2);
      console.time("x");
      for (const values of [["before", { mid: 1 }, throwsWhenRead, "after"], ["before", throwsWhenPrinted, "after"], [throwsWhenPrinted, args]]) {
        try {
          console.timeLog("x", ...values);
          process.stderr.write("returned\\n");
        } catch (error) {
          process.stderr.write("[" + error.message + "]\\n");
        }
      }
      console.timeLog("x", "next");`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  // Nothing of a failed call is left for the next call to print.
  expect(stderr.replace(/\[[\d.]+[mnµ]?s\]/g, "[time]")).toBe(
    "[time] x before {\n  mid: 1,\n}\n[boom]\n" +
      "[time] x before \n[boom]\n" +
      "[time] x \n[boom]\n" +
      "[time] x next\n",
  );
  expect(exitCode).toBe(0);
});

it("should log to console correctly", async () => {
  const { stderr, exited } = spawn({
    cmd: [bunExe(), join(import.meta.dir, "console-timeLog.js")],
    stdin: null,
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  expect(await exited).toBe(0);
  const outText = await stderr.text();
  const expectedText = (await file(join(import.meta.dir, "console-timeLog.expected.txt")).text()).replaceAll(
    "\r\n",
    "\n",
  );

  expect(outText.replace(/^\[.+?s\] /gm, "")).toBe(expectedText.replace(/^\[.+?s\] /gm, ""));
});
