const { test, expect, jest, vi, mock } = require("bun:test");
const key = require.resolve("./well.cjs");
const shown = () => require.cache[key]?.exports.water ?? "no entry";
test("the file that the factory required runs again", () => {
  mock.module("./well.cjs", () => ({ water: "mixed with " + require("./pump.cjs").pour() }));
  console.log(require("./well.cjs").water, globalThis.dug, globalThis.built);
  console.log(require("./pump.cjs").built, require("./pump.cjs").pour());
  expect(require("./pump.cjs").built).toBe(2);
});
