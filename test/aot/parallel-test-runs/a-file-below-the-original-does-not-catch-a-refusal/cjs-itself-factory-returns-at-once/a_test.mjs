import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.cjs", original => ({ v: "mock" }));
  console.log((await import("./w.cjs")).v, (await import("./w.cjs")).v);
});
