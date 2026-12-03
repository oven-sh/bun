import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("node:os", () => (console.log("mock of node:os"), {}));
  await import("./root.mjs");
});
