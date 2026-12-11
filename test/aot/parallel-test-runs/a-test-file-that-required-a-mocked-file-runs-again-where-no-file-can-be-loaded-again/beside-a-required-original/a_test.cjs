const { mock, test, vi } = require("bun:test");

test("a", async () => {
  const lib = await import("./lib.cjs");
  console.log("a", lib.say(), lib.tag);
  vi.doUnmock("./lib.cjs");
  mock.module("./lib.cjs", () => ({ say: () => "patch", tag: "patch" }));
});
