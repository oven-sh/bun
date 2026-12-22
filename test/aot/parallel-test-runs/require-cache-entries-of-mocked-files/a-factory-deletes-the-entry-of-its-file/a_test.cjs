const { test, expect, jest, vi, mock } = require("bun:test");
const key = require.resolve("./well.cjs");
const shown = () => require.cache[key]?.exports.water ?? "no entry";
for (const [name, lay] of [
  ["mock.module", f => mock.module("./well.cjs", f)],
  ["vi.doMock", f => vi.doMock("./well.cjs", f)],
]) {
  test(name, () => {
    lay(() => {
      delete require.cache[key];
      return { water: name };
    });
    console.log(require("./well.cjs").water, shown());
    console.log(require("./well.cjs").water, shown());
    expect(key in require.cache).toBe(true);
  });
}
