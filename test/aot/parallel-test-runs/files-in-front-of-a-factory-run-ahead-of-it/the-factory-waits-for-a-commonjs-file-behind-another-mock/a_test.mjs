import { test, vi } from "bun:test";
test("t", async () => {
  globalThis.gate = Promise.withResolvers();
  vi.doMock("./v.mjs", () => (console.log("mock of v.mjs"), {}));
  vi.doMock("./w.mjs", async () => (console.log("mock of w.mjs"), await gate.promise, {}));
  await import("./root.mjs");
});
