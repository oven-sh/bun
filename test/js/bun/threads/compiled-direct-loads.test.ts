import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./schedules";

const fixture = join(import.meta.dir, "compiled-direct-loads-fixture.ts");

describe.each([
  ["as analyzed", ["--aot-testing=AnalyzeSharing"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
  ["with proofs checked", ["--aot-harden=proof-checks"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-direct-loads", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run([bunExe(), "compile", ...flags, fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  // Not concurrent: the races need their cores.
  test.each([
    "for-in beside a deletion",
    "for-in beside a new getter",
    "for-in beside new attributes",
    "for-in beside a value of another type",
    "for-in over what all threads only read",
    "a loop sees an export change",
    "an export is read under two names",
    "a list is reached through a namespace",
    "lists are stored by helpers",
    "a view is detached between two reads",
  ])("%s", async name => {
    expect(await run([executable, name])).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});

// A program of its own, since the name `restrict` changes what the compiler takes to be shared.
test("for-in reads no value of an object that another thread has restricted meanwhile", async () => {
  using dir = tempDir("threads-compiled-direct-loads-restrict", {
    "program.js": `
      const step = new Int32Array(new SharedArrayBuffer(4));
      function valuesOf(object, waits) {
        const values = [];
        try {
          for (const key in object) {
            if (waits && key === "b") for (Atomics.store(step, 0, 1); Atomics.load(step, 0) !== 2; );
            values.push(object[key]);
          }
        } catch (error) {
          values.push(error.name);
        }
        return values.join();
      }
      const objects = [{ a: "1", b: "2" }, { a: "1", b: "2", c: "3" }];
      const thread = new Thread(() => [...objects.map(each => valuesOf(each, false)), valuesOf(objects[0], true), valuesOf(objects[0], false)]);
      while (!Atomics.load(step, 0));
      Thread.restrict(objects[0]);
      Atomics.store(step, 0, 2);
      console.log(...thread.join(), valuesOf(objects[0], false));`,
  });
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run([bunExe(), "compile", join(String(dir), "program.js"), "--outfile", executable])).toMatchObject({
    exitCode: 0,
  });
  expect(await run([executable])).toEqual({
    stdout: "1,2 1,2,3 1,ConcurrentAccessError ConcurrentAccessError 1,2\n",
    stderr: "",
    exitCode: 0,
  });
}, 120_000);
