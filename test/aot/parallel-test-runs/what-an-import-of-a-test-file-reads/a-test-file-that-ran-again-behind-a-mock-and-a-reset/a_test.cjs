const { test, vi } = require("bun:test");
exports.run = globalThis.runsOfA = (globalThis.runsOfA ?? 0) + 1;
console.log("a", exports.run, require("./library.mjs").kind);
test("a", () => {
  vi.doMock("./library.mjs", () => ({ kind: "a" }));
  console.log("a after the mock", exports.run, require("./library.mjs").kind);
});
