import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "p" }`,
  "conf.json": `{ "a": "real" }`,
  "code.js": `export default "real";`,
  "uses-both.js": `import conf from "./conf.json" with { type: "json" };
import code from "./code.js";
console.log("uses-both.js runs");
export const read = () => [conf, code];
`,
  "kept.test.js": `import { test, vi } from "bun:test";
test("before", async () => {
  (await import("./uses-both.js")).read();
});
test("behind the mocks", async () => {
  vi.doMock("./code.js", () => ({ default: "mocked" }));
  vi.doMock("./conf.json", () => ({ default: "mocked" }));
  (await import("./uses-both.js")).read();
});
`,
  "unused.test.js": `import { test, vi } from "bun:test";
test("before", async () => {
  (await import("./uses-both.js")).read();
});
test("behind the mocks", async () => {
  vi.doMock("./code.js", () => ({ default: "mocked" }));
  vi.doMock("./conf.json", () => ({ default: "mocked" }));
  await import("./code.js");
});
`,
};

async function runsAndNotice(file: string) {
  using dir = tempDir("aot-mock-kept-above-data", files);
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", "--aot", file], String(dir), bunEnv);
  expect(stderr).toContain(" 2 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
  return {
    runs: stdout.split("uses-both.js runs\n").length - 1,
    isNamed:
      stderr.includes("didn't run again during this run") && stderr.includes(`\n  uses-both.js, while ${file} ran`),
  };
}

test("a file that the mock of a data file below it makes run again", async () => {
  const { runs, isNamed } = await runsAndNotice("kept.test.js");
  expect(runs === 2 || isNamed).toBe(true);
}, 60_000);

test("a file that nothing imports again", async () => {
  expect(await runsAndNotice("unused.test.js")).toEqual({ runs: 1, isNamed: false });
}, 60_000);
