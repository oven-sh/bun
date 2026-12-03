import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", () => ((globalThis.ofFactory = require("./through.mjs").default), { v: "mock" }));
  const { default: helper } = require("./root.mjs");
  console.log((await helper.promise).v, helper === ofFactory, (await import("./helper.cjs")).default === helper);
});
