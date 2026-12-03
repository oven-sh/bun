import { test, vi } from "bun:test";
test("t", async () => {
  const underWay = import("./w.json");
  vi.doMock("./w.json", async () => (console.log("factory"), { default: { v: "mock" }, v: "mock" }));
  console.log("under way", (await underWay).default.v);
  console.log("imported", (await import("./w.json")).default.v);
  console.log("required", require("./w.json").v);
  console.log("below", (await import("./reads.mjs")).default.v);
});
