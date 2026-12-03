import { test, vi } from "bun:test";
test("t", async () => {
  globalThis.gate = Promise.withResolvers();
  vi.doMock("./w.mjs", async () => (console.log("mock of w.mjs"), await gate.promise, {}));
  await import("./root.mjs");
});
