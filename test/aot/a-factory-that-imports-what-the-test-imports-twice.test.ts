import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "p" }`,
  "conf.toml": `a = "real"`,
  "other.toml": `b = 1`,
  "code.js": `export default "real";`,
  "uses-toml.js": `import conf from "./conf.toml" with { type: "toml" }; export const read = () => conf;`,
  "uses-toml-below.js": `export { read } from "./uses-toml.js";`,
  "uses-code.js": `import code from "./code.js"; export const read = () => code;`,
  "uses-both.js": `import other from "./other.toml" with { type: "toml" }; import { read as code } from "./uses-code.js"; export const read = () => [other, code()];`,
  "twice.test.js": `import { afterEach, expect, test, vi } from "bun:test";
afterEach(() => vi.resetModules());
const read = async imports => (await Promise.all(imports)).map(module => module.read());
test("the test imports the factory's file twice", async () => {
  using _ = vi.doMock("./conf.toml", async () => {
    await import("./uses-toml.js");
    return { default: "mocked" };
  });
  expect(await read([import("./uses-toml.js"), import("./uses-toml.js")])).toEqual(["mocked", "mocked"]);
});
test("the test imports a file above it, then the factory's file", async () => {
  using _ = vi.doMock("./conf.toml", async () => {
    await import("./uses-toml.js");
    return { default: "mocked" };
  });
  expect(await read([import("./uses-toml-below.js"), import("./uses-toml.js")])).toEqual(["mocked", "mocked"]);
});
test("the factory imports a file above", async () => {
  using _ = vi.doMock("./conf.toml", async () => {
    await import("./uses-toml-below.js");
    return { default: "mocked" };
  });
  expect(await read([import("./uses-toml.js"), import("./uses-toml.js")])).toEqual(["mocked", "mocked"]);
});
test("a mocked data file beside the mocked file", async () => {
  using _ = vi.doMock("./other.toml", () => ({ default: "other" }));
  using __ = vi.doMock("./code.js", async () => {
    await import("./uses-code.js");
    return { default: "mocked" };
  });
  expect(await read([import("./uses-both.js"), import("./uses-code.js")])).toEqual([["other", "mocked"], "mocked"]);
});
`,
};

test("a factory that imports what the test imports twice", async () => {
  using dir = tempDir("aot-mock-imports-twice", files);
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "twice.test.js"], String(dir), bunEnv);
  expect(stderr).toContain(" 4 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
}, 60_000);
