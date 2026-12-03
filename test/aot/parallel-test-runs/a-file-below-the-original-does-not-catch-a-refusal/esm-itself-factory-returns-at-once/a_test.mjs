import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", original => ({ v: "mock" }));
  console.log((await import("./w.mjs")).v, (await import("./w.mjs")).v);
});
