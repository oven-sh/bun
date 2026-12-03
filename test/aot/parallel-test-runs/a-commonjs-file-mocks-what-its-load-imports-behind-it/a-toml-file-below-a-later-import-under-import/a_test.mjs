import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./v.mjs", () => (console.log("other factory"), {}));
  console.log((await import("./root.mjs")).default.v);
});
