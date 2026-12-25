// Each import() asks the module's namespace for `then`, and a compiled namespace remembers that it has none.
// Each case is a run of its own, because any active mock turns that off.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endOfCompiledTestRun } from "../js/bun/threads/compiled-test-run";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "plain.mjs": `export const value = 1;`,
  "thenable.mjs": `export const then = resolve => resolve("resolved by the module");`,
  "changing.cjs": `exports.value = 1; if (globalThis.nextThen) exports.then = globalThis.nextThen;`,
  "star.mjs": `export * from "./changing.cjs";`,
  "node_modules/package/package.json": `{ "name": "package", "type": "module" }`,
  "node_modules/package/index.js": `export const value = 1;`,
};

const cases = {
  "another module has one": `
    globalThis.nextThen = 2;
    for (let i = 0; i < 3; i++) {
      expectThen(await import("./plain.mjs"), undefined);
      expectThen(await import("./star.mjs"), 2);
      expect(await import("./thenable.mjs")).toBe("resolved by the module");
    }`,
  "it is deleted from require.cache": `
    const first = await import("./changing.cjs");
    expectThen(first, undefined);
    globalThis.nextThen = 2;
    delete require.cache[require.resolve("./changing.cjs")];
    expectThen(await import("./changing.cjs"), 2);
    expectThen(first, undefined);`,
  "the modules are reset": `
    const first = await import("./changing.cjs");
    expectThen(first, undefined);
    globalThis.nextThen = 2;
    vi.resetModules();
    expectThen(await import("./changing.cjs"), 2);
    expectThen(first, undefined);`,
  "it is mocked and unmocked": `
    const load = async () => [await import("./plain.mjs"), await import("./changing.cjs")];
    const first = await load();
    vi.doMock("./plain.mjs", () => ({ then: 2 }));
    vi.doMock("./changing.cjs", () => ({ then: 2 }));
    for (const namespace of await load()) expectThen(namespace, 2);
    for (const namespace of first) expectThen(namespace, undefined);
    vi.doUnmock("./plain.mjs");
    vi.doUnmock("./changing.cjs");
    for (const namespace of await load()) expectThen(namespace, undefined);`,
  "its mock is replaced": `
    mock.module("./plain.mjs", () => ({ value: 2 }));
    const namespace = await import("./plain.mjs");
    expectThen(namespace, undefined);
    mock.module("./plain.mjs", () => ({ value: 2, then: 2 }));
    expectThen(namespace, 2);`,
  "a plugin replaces it": `
    const first = await import("package");
    expectThen(first, undefined);
    Bun.plugin({ name: "plugin", setup: build => void build.module("package", () => ({ exports: { then: 2 }, loader: "object" })) });
    expectThen(await import("package"), 2);
    expectThen(first, undefined);`,
};

test.concurrent.each(Object.entries(cases))("%s", async (_, body) => {
  using dir = tempDir("aot-module-without-then", {
    ...files,
    "a.test.mjs": `import { expect, mock, test, vi } from "bun:test";
      function expectThen(namespace, value) {
        const found = [namespace.then, "then" in namespace, Reflect.ownKeys(namespace).includes("then")];
        expect(found).toEqual([value, value !== undefined, value !== undefined]);
      }
      test("then", async () => { ${body} });`,
  });
  const runTests = (...flags: string[]) => run([bunExe(), "test", ...flags, "./a.test.mjs"], String(dir), bunEnv);
  expect(await runTests()).toMatchObject({ stderr: expect.stringContaining(" 1 pass\n 0 fail\n"), exitCode: 0 });
  expect(await runTests("--aot")).toMatchObject(endOfCompiledTestRun(1));
});
