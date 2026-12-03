import { jest, test, vi } from "bun:test";
test("t", async () => {
  const original = ["./w", "mjs"].join(".");
  vi.doMock("./w.mjs", () => (jest.requireActual(original), { v: "mock" }));
  const { helper } = require("./root.mjs");
  console.log((await import("./root.mjs")).helper === helper);
});
