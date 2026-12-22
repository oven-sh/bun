import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./dep.mjs", async () => ({ ...(await import("./dep.mjs")), extra: 1 }));
  const d = await import("./dep.mjs");
  console.log("| " + d.get() + " " + typeof new d.Bus().on + " " + d.extra);
});
