const { test, mock } = require("bun:test");
exports.run = globalThis.runsOfA = (globalThis.runsOfA ?? 0) + 1;
test("a", () => {
  console.log("a", exports.run, require("./library.cjs").kind);
  mock.module("./library.cjs", () => ({ kind: "mock of a" }));
  console.log("a after the mock", require("./library.cjs").kind);
});
