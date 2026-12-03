import { jest, test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", () => ({ ...jest.requireActual("./w.mjs"), v: "mock" }));
  console.log((await import("./reads.mjs")).v, (await import("./reads.mjs")).v);
});
