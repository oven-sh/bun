import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "p" }`,
  "data.json": `{ "a": "real", "b": 1 }`,
  "note.txt": `real`,
  "conf.toml": `a = "real"`,
  "uses-json.js": `import data from "./data.json" with { type: "json" }; export const read = () => data;`,
  "uses-text.js": `import text from "./note.txt" with { type: "text" }; export const read = () => text;`,
  "uses-toml.js": `import conf from "./conf.toml" with { type: "toml" }; export const read = () => conf;`,
  "uses-js-as-text.js": `import text from "./uses-text.js" with { type: "text" }; export const read = () => text.slice(0, 11);`,
  "type.test.js": `import { afterEach, expect, test, vi } from "bun:test";
afterEach(() => vi.resetModules());
test.each([
  ["./data.json", "./uses-json.js", { a: "real", b: 1 }],
  ["./note.txt", "./uses-text.js", "real"],
])("%s", async (path, user, real) => {
  using _ = vi.doMock(path, async importOriginal => ({ default: [(await importOriginal()).default] }));
  const [original] = (await import(user)).read();
  expect(path === "./uses-text.js" ? original.slice(0, 11) : original).toEqual(real);
});
test("without a factory", async () => {
  using _ = vi.doMock("./data.json");
  expect((await import("./uses-json.js")).read()).toEqual({ a: "real", b: 1 });
});
`,
};

test("a mock whose ranking waits for no load", async () => {
  using dir = tempDir("aot-mock-ranking", files);
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot", "type.test.js"], String(dir), {
    ...bunEnv,
    BUN_JSC_slowPathAllocsBetweenGCs: "1",
    BUN_JSC_useZombieMode: "1",
  });
  expect(stderr).toContain(" 3 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
}, 60_000);
