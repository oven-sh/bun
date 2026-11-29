import { expect } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDir } from "harness";
import { spawned } from "./harness/commands";
import { test } from "./supported";

// Where a load has no fetch to wait for, the module mocks that wait are ranked again from the next microtask. For that, rerankAfter() in
// src/jsc/bindings/BunPlugin.cpp makes a fulfilled promise, and then allocates a countdown and a function. The promise has to outlive a collection in
// either allocation. It did not: only a list that the collector does not read referred to it.
//
// A compiled run gets there where the first module of a load is fetched but not in the registry: the first test leaves such a load behind, and the
// second one ranks. test/js/bun/test/mock/mock-module.test.ts holds the way that a plain run takes.
const files = {
  "data.json": `{ "a": "real" }`,
  "note.txt": `real`,
  "uses-json.js": `import data from "./data.json" with { type: "json" }; export const read = () => data;`,
  "uses-text.js": `import text from "./note.txt" with { type: "text" }; export const read = () => text;`,
  "rank.test.js": `
    import { expect, test, vi } from "bun:test";
    test("a factory takes the original below a compiled file, and the modules are reset", async () => {
      using _ = vi.doMock("./data.json", async importOriginal => ({ default: [(await importOriginal()).default] }));
      expect((await import("./uses-json.js")).read()).toEqual([{ a: "real" }]);
      vi.resetModules();
    });
    // The build must not know which file this test imports: a file that it has compiled takes another way.
    test.each(["./uses-text.js"])("a mock waits below a file that is loaded from source: %s", async user => {
      using _ = vi.doMock("./note.txt", async () => ({ default: "mock" }));
      expect((await import(user)).read()).toEqual("mock");
    });
  `,
};

// An unoptimized Bun keeps a copy of the promise's address on the stack: there the test passes whatever rerankAfter() does.
test.skipIf(isDebug)(
  "the promise that ranks module mocks again from the next microtask outlives a collection",
  async () => {
    using dir = tempDir("aot-rank-again-after-a-collection", files);
    // A collection at every allocation that leaves the fast path, as the two in rerankAfter() do, and a sweep that overwrites dead cells.
    const env = { ...bunEnv, BUN_JSC_slowPathAllocsBetweenGCs: "1", BUN_JSC_useZombieMode: "1" };
    const { stderr, exitCode } = await spawned([bunExe(), "test", "--aot", "./rank.test.js"], String(dir), env);
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  },
);
