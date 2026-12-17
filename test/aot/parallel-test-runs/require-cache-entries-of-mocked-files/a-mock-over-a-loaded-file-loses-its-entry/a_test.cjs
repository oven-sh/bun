const { test, expect, jest, vi, mock } = require("bun:test");
const key = require.resolve("./well.cjs");
const shown = () => require.cache[key]?.exports.water ?? "no entry";
test("the entry of the mock is deleted", () => {
  console.log(require("./well.cjs").water);
  vi.doMock("./well.cjs", () => ({ water: "salt" }));
  console.log(require("./well.cjs").water, shown());
  delete require.cache[key];
  console.log(shown(), key in require.cache);
  console.log(require("./well.cjs").water, shown());
  expect(key in require.cache).toBe(true);
});
