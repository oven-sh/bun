const { test, vi, mock } = require("bun:test");
exports.run = globalThis.runsOfA = (globalThis.runsOfA ?? 0) + 1;
vi.doMock("./lib.cjs", () => ({ name: "do" }));
exports.name = require("./lib.cjs").name;
vi.doMock("./lib.cjs", () => ({ name: "do" }));
console.log("SAID a ends", exports.run);
if (!globalThis.isInTest)
  test("a", () => {
    console.log("SAID a runs", exports.run);
  });
