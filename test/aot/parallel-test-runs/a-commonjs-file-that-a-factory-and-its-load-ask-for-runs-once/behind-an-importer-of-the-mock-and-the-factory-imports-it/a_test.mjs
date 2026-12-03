import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", async () => ({ v: (await import("./helper.cjs")).default }));
  await import("./root.mjs");
});
