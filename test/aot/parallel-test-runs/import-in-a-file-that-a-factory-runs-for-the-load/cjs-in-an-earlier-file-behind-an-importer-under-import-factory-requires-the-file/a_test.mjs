import { test, vi } from "bun:test";
test("t", async () => {
  require("./earlier.cjs");
  vi.doMock("./w.cjs", () => ((globalThis.ofFactory = require("./helper.cjs")), { v: "mock" }));
  const { default: helper } = await import("./root.mjs");
  console.log((await helper.promise).v, helper === ofFactory, (await import("./helper.cjs")).default === helper);
});
