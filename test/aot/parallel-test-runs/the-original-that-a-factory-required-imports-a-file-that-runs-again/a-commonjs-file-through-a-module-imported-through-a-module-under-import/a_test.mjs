import { jest, test, vi } from "bun:test";
test("t", async () => {
  const original = ["./w", "cjs"].join(".");
  vi.doMock("./w.cjs", () => (jest.requireActual(original), { v: "mock" }));
  const { helper } = await import("./root.mjs");
  console.log((await import("./root.mjs")).helper === helper);
});
