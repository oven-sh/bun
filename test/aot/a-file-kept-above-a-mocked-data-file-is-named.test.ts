import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const usesBoth = (type: string) => `import conf from "./conf.json" with { type: "${type}" };
import code from "./code.js";
console.log("uses-both.js runs");
export const read = () => [conf, code];
`;
const testFile = (behindTheMocks: string) => `import { test, vi } from "bun:test";
test("before", async () => {
  (await import("./uses-both.js")).read();
});
test("behind the mocks", async () => {
  vi.doMock("./code.js", () => ({ default: "mocked" }));
  vi.doMock("./conf.json", () => ({ default: "mocked" }));
  ${behindTheMocks};
});
`;
const files = {
  "package.json": `{ "name": "p" }`,
  "conf.json": `{ "a": "real" }`,
  "code.js": `export default "real";`,
  "imports.test.js": testFile(`(await import("./uses-both.js")).read()`),
  "requires.test.js": testFile(`require("./uses-both.js").read()`),
  "unused.test.js": testFile(`await import("./code.js")`),
};

async function runsAndNotice(file: string, type: string, flags = ["--aot"]) {
  using dir = tempDir("aot-mock-kept-above-data", { ...files, "uses-both.js": usesBoth(type) });
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags, file], String(dir), bunEnv);
  expect(stderr).toContain(" 2 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
  return {
    runs: stdout.split("uses-both.js runs\n").length - 1,
    isNamed:
      stderr.includes("didn't run again during this run") && stderr.includes(`\n  uses-both.js, while ${file} ran`),
  };
}

for (const file of ["imports.test.js", "requires.test.js"]) {
  test(`a file that the mock of a data file below it makes run again: ${file}`, async () => {
    const { runs, isNamed } = await runsAndNotice(file, "text");
    expect(runs === 2 || isNamed).toBe(true);
  }, 60_000);

  test(`a file that names the type that the data file has anyway stays as it is: ${file}`, async () => {
    const stays = { runs: 1, isNamed: false };
    expect(await Promise.all([runsAndNotice(file, "json", []), runsAndNotice(file, "json")])).toEqual([stays, stays]);
  }, 60_000);
}

test("a file that nothing imports again", async () => {
  expect(await runsAndNotice("unused.test.js", "text")).toEqual({ runs: 1, isNamed: false });
}, 60_000);
