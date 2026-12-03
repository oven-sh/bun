import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./v.mjs", () => (console.log("mock of v.mjs"), { v: "mock" }));
  vi.doMock("./w.mjs", () => (console.log("mock of w.mjs"), {}));
  await import("./root.mjs");
});
