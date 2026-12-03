import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.json", () => (console.log("factory"), require("./helper.cjs"), { v: "mock" }));
  vi.doMock("./v.mjs", () => ({}));
  const first = require("./outer.mjs").default;
  console.log(first.v, first.helper.v);
  const again = await import("./root.mjs");
  console.log(again.v, again.helper === first.helper);
});
