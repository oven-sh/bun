import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", original => ({ v: "mock" }));
  console.log((await import("./reads.mjs")).v, (await import("./reads.mjs")).v);
});
