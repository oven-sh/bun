import { jest, test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.cjs", () => ({ ...jest.requireActual("./w.cjs"), v: "mock" }));
  console.log((await import("./w.cjs")).v, (await import("./w.cjs")).v);
});
