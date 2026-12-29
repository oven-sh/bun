import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// https://github.com/oven-sh/bun/issues/51349
// mock.module() of a loaded module did not replace a name that the module re-exports from a module that was mocked before it was loaded.

const run = async (files: Record<string, string>, args: string[] = []) => {
  using dir = tempDir("issue-51349", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...args, "./repro.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
};

const source = `export const value = "real source";`;
const test1 = (mockSource: string) => `
  import { expect, mock, test } from "bun:test";
  ${mockSource}
  const reexport = await import("./reexport.ts");
  mock.module("./reexport.ts", () => ({ value: "replaced" }));
  test("re-mocking a loaded module", () => {
    expect(reexport.value).toBe("replaced");
  });
`;

test.concurrent.each([
  ["export { value } from", `export { value } from "./source.ts";`],
  ["export * from", `export * from "./source.ts";`],
])("mock.module() of a loaded module replaces a name of %s a mocked module", async (_, reexport) => {
  const { stderr, exitCode } = await run({
    "source.ts": source,
    "reexport.ts": reexport,
    "repro.test.ts": test1(`mock.module("./source.ts", () => ({ value: "mocked source" }));`),
  });
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

test.concurrent("with the source mocked in a preload", async () => {
  const { stderr, exitCode } = await run(
    {
      "source.ts": source,
      "reexport.ts": `export { value } from "./source.ts";`,
      "preload.ts": `import { mock } from "bun:test"; mock.module("./source.ts", () => ({ value: "mocked source" }));`,
      "repro.test.ts": test1(""),
    },
    ["--preload", "./preload.ts"],
  );
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

test.concurrent("a name that the loaded module declares itself", async () => {
  const { stderr, exitCode } = await run({
    "reexport.ts": `export const value = "local";`,
    "repro.test.ts": test1(""),
  });
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});
