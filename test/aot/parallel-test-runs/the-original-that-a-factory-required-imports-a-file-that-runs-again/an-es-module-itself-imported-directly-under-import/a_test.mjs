import { jest, test, vi } from "bun:test";
test("t", async () => {
  const original = ["./w", "mjs"].join(".");
  vi.doMock("./w.mjs", () => (jest.requireActual(original), { v: "mock" }));
  const { helper } = await import("./root.mjs");
  console.log((await import("./root.mjs")).helper === helper);
});
