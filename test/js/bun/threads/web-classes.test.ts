import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./web-classes-fixture.js";

const fixture = join(import.meta.dir, "web-classes-fixture.js");
const passed = { stdout: "done\n", stderr: "", exitCode: 0 };

const preempted = {
  BUN_JSC_jsThreadCarriers: "1",
  BUN_JSC_jsThreadSpareCarriers: "0",
  BUN_JSC_jsThreadTimeSlice: "50",
  BUN_JSC_jsThreadsPreemptAtPolls: "1000",
};

async function run(cmd: string[], env: Record<string, string> = {}) {
  using dir = tempDir("threads-web-classes", {});
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, ...env, STEPS: isDebug || isASAN ? "200" : "2000" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name])).toEqual(passed);
  });

  test.concurrent.each([
    ["a record is read under its lock", `new Headers({ a: "b" }), new URLSearchParams({ a: "b" })`],
    [
      "an invalid expires is printed without the lock of the cookie",
      `assert.throws(() => (new Bun.Cookie("a", "b").expires = new Blob()), { code: "ERR_INVALID_ARG_VALUE" })`,
    ],
  ])("%s", async (_, code) => {
    const cmd = [bunExe(), "--useJSThreads", "-e", `${code}; console.log("done")`];
    expect(await run(cmd, { BUN_JSC_validateCellLocks: "1" })).toEqual(passed);
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-web-classes-compiled", {});
    executable = join(String(dir), isWindows ? "web-classes.exe" : "web-classes");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run([executable, name])).toEqual(passed);
  });

  test.concurrent.each(names)("%s, preempted on one VM", async name => {
    expect(await run([executable, name], preempted)).toEqual(passed);
  });

  test.concurrent(
    "a list is locked although only its iterator is shared",
    async () => {
      using dir = tempDir("threads-web-classes-iterator", {
        "main.js": `
        function race(list) {
          for (let i = 0; i < 1000; i++) list.append("a", "a");
          const state = { isOver: false };
          const iterator = list.keys();
          const thread = new Thread(() => {
            for (let i = 0; i < 1000; i++) iterator.next();
            Atomics.store(state, "isOver", true);
          });
          while (!Atomics.load(state, "isOver")) list.set("b", "b");
          thread.join();
        }
        for (let i = 0; i < 3; i++) race(new URLSearchParams()), race(new FormData());
        console.log("done");
      `,
      });
      const outfile = join(String(dir), isWindows ? "main.exe" : "main");
      expect(await run([bunExe(), "compile", join(String(dir), "main.js"), "--outfile", outfile])).toMatchObject({
        exitCode: 0,
      });
      expect(await run([outfile])).toEqual(passed);
    },
    120_000,
  );
});
