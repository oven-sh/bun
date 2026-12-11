const { mock, test, vi } = require("bun:test");
vi.unmock("./lib.cjs");

test("b", async () => {
  const lib = await import("./lib.cjs");
  console.log("b", lib.say(), lib.tag);
  mock.module("./lib.cjs", () => ({ say: () => "patch", tag: "patch" }));
  console.log("b", require("./lib.cjs").say());
});
