import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "p" }`,
  "other.toml": `b = 1`,
  "code.js": `export default "real";`,
  "uses-code.js": `import code from "./code.js"; export const read = () => code;`,
  "uses-both.js": `import other from "./other.toml" with { type: "toml" }; import { read as code } from "./uses-code.js"; export const read = () => [other, code()];`,
  "names.test.js": `import { afterEach, expect, test, vi } from "bun:test";
afterEach(() => vi.resetModules());
const read = async (...users) => (await Promise.all(users.map(user => import(user)))).map(module => module.read());
test("a file above it, then the factory's file", async () => {
  let original;
  using _ = vi.doMock("./other.toml", () => ({ default: "other" }));
  using __ = vi.doMock("./code.js", async () => {
    original = (await import("./uses-code.js")).read();
    return { default: "mocked" };
  });
  expect(await read("./uses-both.js", "./uses-code.js")).toEqual([["other", "mocked"], "mocked"]);
  expect(original).toBe("real");
}, 5_000);
`,
};

test("a factory that imports what an import with a run-time name imports", async () => {
  using dir = tempDir("aot-mock-run-time-names", files);
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "names.test.js"], String(dir), bunEnv);
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
}, 60_000);
