import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.json", () => ((globalThis.ofFactory = require("./through.mjs").default), { v: "mock" }));
  await import("./root.mjs");
  const { default: helper } = await import("./through.mjs");
  console.log(helper === ofFactory, helper.get());
});
