import { file, spawn } from "bun";
import { expect, it } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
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

it.concurrent("count, timeLog and timeEnd do not wait for a Worker that is formatting a message", async () => {
  using dir = tempDir("console-time-worker", {
    "index.js": `
      const inspected = inspect => ({ [Symbol.for("nodejs.util.inspect.custom")]: () => (inspect(), "") });
      if (Bun.isMainThread) {
        new Worker(import.meta.url).onmessage = ({ data }) => {
          console.count("counted");
          console.time("timed");
          console.timeLog("timed");
          console.timeEnd("timed");
          Atomics.store(data, 0, 1);
          Atomics.notify(data, 0);
        };
      } else {
        const isDone = new Int32Array(new SharedArrayBuffer(4));
        console.log(inspected(() => console.error(inspected(() => (postMessage(isDone), Atomics.wait(isDone, 0, 0))))));
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr: stderr.replace(/\[.+\] /g, "").trim(), exitCode }).toEqual({
    stdout: "counted: 1",
    stderr: "timed\ntimed",
    exitCode: 0,
  });
  expect(proc.signalCode).toBeNull();
});

it.concurrent("console.error() without arguments does not wait for a Worker's console.log()", async () => {
  using dir = tempDir("console-empty-worker", {
    "index.js": `
      if (Bun.isMainThread) {
        new Worker(import.meta.url).onmessage = ({ data }) => {
          console.error();
          console.warn();
          Atomics.store(data, 0, 1);
          Atomics.notify(data, 0);
        };
      } else {
        const isDone = new Int32Array(new SharedArrayBuffer(4));
        console.log({ [Bun.inspect.custom]: () => (postMessage(isDone), Atomics.wait(isDone, 0, 0), "done") });
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "\n\ndone\n", stderr: "", exitCode: 0 });
  expect(proc.signalCode).toBeNull();
});

it.concurrent("nothing that is written while timeLog formats its arguments gets into its line", async () => {
  const script = `
    console.time("timed");
    console.timeLog("timed", { [Bun.inspect.custom]: () => (require("fs").writeSync(2, "other\\n"), "value") });`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ stderr: stderr.replace(/\[.+\] /, ""), exitCode }).toEqual({ stderr: "other\ntimed value\n", exitCode: 0 });
});
