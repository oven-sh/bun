const { test, vi, mock } = require("bun:test");
exports.run = globalThis.runsOfA = (globalThis.runsOfA ?? 0) + 1;
exports.name = require("./lib.cjs").name;
mock.module("./lib.cjs", () => ({ name: "module" }));
console.log("SAID a asks", require("./lib.cjs").name);
console.log("SAID a ends", exports.run);
if (!globalThis.isInTest)
  test("a", () => {
    console.log("SAID a runs", exports.run);
  });
