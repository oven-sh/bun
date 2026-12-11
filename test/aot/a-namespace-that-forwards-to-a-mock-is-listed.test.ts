import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test("listing a namespace runs the getters of a mock behind it as often as plain Bun does", async () => {
  using dir = tempDir("aot-namespace-of-mock", {
    "leaf.mjs": `export const x = 0;`,
    "barrel.mjs": `export { x } from "./leaf.mjs";`,
    "list.mjs": `export const list = ns => [Object.values(ns), Object.entries(ns).map(([key, value]) => key + value)].join();`,
    "a.test.mjs": `import { expect, test, vi } from "bun:test";
import { list } from "./list.mjs";
test("getter", async () => {
  let calls = 0;
  vi.doMock("./leaf.mjs", () => ({ get x() { return ++calls; } }));
  expect(list(await import("./barrel.mjs"))).toBe("2,x4");
});`,
  });
  for (const flags of [[], ["--aot"]])
    expect(await run([bunExe(), "test", ...flags], String(dir))).toMatchObject({
      stderr: expect.stringContaining(" 1 pass"),
      exitCode: 0,
    });
});
