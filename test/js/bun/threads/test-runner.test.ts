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

test.concurrent(
  "in a compiled run, import() waits for the factory of a mock that takes the original",
  async () => {
    using dir = tempDir("threads-test-runner", {
      "value.js": `export const value = 1;`,
      "user.js": `export { value } from "./value.js";`,
      "mock.test.js": `
      import { expect, test, vi } from "bun:test";
      test("mock", async () => {
        vi.doMock("./value.js", async original => ({ value: (await original()).value + 1 }));
        const user = await import("./user.js");
        expect(new Thread(() => user.value).join()).toBe(2);
      });
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--aot", "./mock.test.js"],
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
