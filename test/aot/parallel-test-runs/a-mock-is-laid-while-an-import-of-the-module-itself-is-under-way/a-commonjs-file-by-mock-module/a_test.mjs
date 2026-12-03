import { mock, test } from "bun:test";
test("t", async () => {
  const underWay = import("./w.cjs");
  mock.module("./w.cjs", () => (console.log("factory"), { default: { v: "mock" }, v: "mock" }));
  console.log("under way", (await underWay).default.v);
  console.log("imported", (await import("./w.cjs")).default.v);
  console.log("required", require("./w.cjs").v);
  console.log("below", (await import("./reads.mjs")).default.v);
});
