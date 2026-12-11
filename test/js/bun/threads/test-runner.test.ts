import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

test.concurrent("the test runner waits for promises that other threads settle", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--useJSThreads", join(import.meta.dir, "test-runner-fixture.js")],
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 16 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

const compiledRuns: Record<string, Record<string, string>> = {
  "import() waits for the factory of a mock that takes the original": {
    "value.js": `export const value = 1;`,
    "user.js": `export { value } from "./value.js";`,
    "one.test.js": `
      import { expect, test, vi } from "bun:test";
      test("mock", async () => {
        vi.doMock("./value.js", async original => ({ value: (await original()).value + 1 }));
        const user = await import("./user.js");
        expect(new Thread(() => user.value).join()).toBe(2);
      });`,
  },
  "require.cache lists a module that has nothing to run": {
    "constant.js": `export const seven = 7;`,
    "functions.js": `export function three() { return 3; }`,
    "one.test.js": `
      import { expect, test } from "bun:test";
      import { seven } from "./constant.js";
      import { three } from "./functions.js";
      const listed = Object.keys(require.cache).filter(key => /(constant|functions).js$/.test(key));
      test("cache", () => {
        expect(new Thread(() => 10).join()).toBe(seven + three());
        expect(listed).toHaveLength(2);
      });`,
  },
  "threads that require a CommonJS file get one run, and run one that throws again": {
    "once.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1; exports.value = {};`,
    "throws.cjs": `throw new RangeError();`,
    "one.test.js": `
      import { expect, test } from "bun:test";
      const distinct = fn => new Set(Array.from({ length: 4 }, () => new Thread(fn)).map(thread => thread.join())).size;
      test("require", () => {
        expect([distinct(() => require("./once.cjs").value), globalThis.runs]).toEqual([1, 1]);
        expect(distinct(() => { try { require("./throws.cjs"); } catch (error) { return error; } })).toBe(4);
      });`,
  },
  "a function that was assigned to Date.now makes way for the fake clock": {
    "one.test.js": `
      import { expect, jest, test } from "bun:test";
      test("clock", () => {
        Date.now = () => 5;
        expect(new Thread(Date.now).join()).toBe(5);
        jest.useFakeTimers({ now: 50_000 });
        expect(Date.now()).toBe(50_000);
        jest.useRealTimers();
        expect(Date.now()).toBe(5);
      });`,
  },
};

test.concurrent.each(Object.entries(compiledRuns))(
  "in a compiled run, %s",
  async (_, files) => {
    using dir = tempDir("threads-test-runner", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--aot", "./one.test.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 1 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  },
  120_000,
);
