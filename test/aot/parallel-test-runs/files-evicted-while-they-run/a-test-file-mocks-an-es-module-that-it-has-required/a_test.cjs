const { test, vi, mock } = require("bun:test");
exports.run = globalThis.runsOfA = (globalThis.runsOfA ?? 0) + 1;
exports.name = require("./lib.mjs").name;
vi.doMock("./lib.mjs", () => ({ name: "do" }));
console.log("SAID a asks", require("./lib.mjs").name);
console.log("SAID a ends", exports.run);
if (!globalThis.isInTest)
  test("a", () => {
    console.log("SAID a runs", exports.run);
  });
