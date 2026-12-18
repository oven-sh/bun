import { test, vi } from "bun:test";
test("leaves an import pending and mocks the file", async () => {
  globalThis.imports = [import("./part.mjs")];
  // The file is read on another thread. Without this, the order of the read and of the next imports would be left to chance.
  while (!globalThis.evaluations) await new Promise(resolve => setTimeout(resolve, 1));
  await Promise.resolve();
  vi.doMock("./part.mjs", () => {
    globalThis.factoryCalls = (globalThis.factoryCalls ?? 0) + 1;
    return { name: "first mock", extra: 2 };
  });
  globalThis.imports.push(import("./part.mjs"), import("./part.mjs"));
});
