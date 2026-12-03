import { test, vi } from "bun:test";
test("t", async () => {
  const underWay = import("./w.mjs");
  vi.doMock("./w.mjs", async () => (console.log("factory"), { default: { v: "mock" }, v: "mock" }));
  console.log("under way", (await underWay).default.v);
  console.log("imported", (await import("./w.mjs")).default.v);
  console.log("required", require("./w.mjs").v);
  console.log("below", (await import("./reads.mjs")).default.v);
});
