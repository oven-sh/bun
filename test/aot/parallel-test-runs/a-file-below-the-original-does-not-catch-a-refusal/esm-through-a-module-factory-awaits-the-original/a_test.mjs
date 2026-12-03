import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", async original => ({ ...(await original()), v: "mock" }));
  console.log((await import("./reads.mjs")).v, (await import("./reads.mjs")).v);
});
