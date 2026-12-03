import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", async () => ({ v: (await import("./through.mjs")).default }));
  await import("./root.mjs");
});
