import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "p" }`,
  "code.js": `export default "real";`,
  "uses-code.js": `import code from "./code.js"; export const read = () => code;`,
  "uses-code-below.js": `import { read as code } from "./uses-code.js"; export const read = () => [code()];`,
  "names.test.js": `import { expect, test, vi } from "bun:test";
const names = (process.env.NAMES_THAT_NOBODY_SETS ?? "./uses-code.js ./uses-code-below.js").split(" ");
test("the factory has imported the file that both import", async () => {
  let original;
  vi.doMock("./code.js", async () => {
    original = (await import("./uses-code.js")).read();
    await Bun.sleep(60);
    return { default: "mocked" };
  });
  const [direct, below] = await Promise.all(names.map(name => import(name)));
  expect([direct.read(), below.read(), original]).toEqual(["mocked", ["mocked"], "real"]);
}, 5_000);
`,
  "original.cjs": `module.exports = "real";`,
  "other.js": `export default "other";`,
  "third.cjs": `module.exports = 3;`,
  "uses-all.js": `import other from "./other.js"; import original from "./original.cjs"; import third from "./third.cjs"; export const read = () => [other, original, third];`,
  "uses-original.js": `import original from "./original.cjs"; export const read = () => [original];`,
  "later.test.js": `import { beforeEach, expect, test, vi } from "bun:test";
beforeEach(() => vi.resetModules());
test("actual", async () => {
  await vi.importActual("./third.cjs");
});
test("a load that fails leaves the factory pending", async () => {
  vi.doMock("./original.cjs", async importOriginal => ({ default: [(await importOriginal()).default] }));
  vi.doMock("./other.js", () => {
    throw new Error("factory");
  });
  const results = await Promise.allSettled([import("./uses-all.js"), import("./uses-all.js")]);
  expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
});
test("the test's own import isn't the factory's", async () => {
  for (const name of ["./uses-original.js"]) expect((await import(name)).read()).toEqual([["real"]]);
});
`,
};

test("an import by a run-time name waits for a factory that has imported a file below it", async () => {
  using dir = tempDir("aot-mock-names-wait", files);
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "names.test.js"], String(dir), bunEnv);
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
}, 60_000);

test("an import of the test file isn't a call of the factory that the file holds", async () => {
  using dir = tempDir("aot-mock-later-import", files);
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "later.test.js"], String(dir), bunEnv);
  expect(stderr).toContain(" 3 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
}, 60_000);
