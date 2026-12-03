import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.json", async () => ((globalThis.ofFactory = (await import("./through.mjs")).default), { v: "mock" }));
  await import("./root.mjs");
  const { default: helper } = await import("./through.mjs");
  console.log(helper === ofFactory, helper.get());
});
