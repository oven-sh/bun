const { test, expect, vi, mock } = require("bun:test");
globalThis.made ??= 0;
const make = city => () => ({ city, made: ++globalThis.made });
test("second", () => {
  const isListed = require.resolve("./places.json") in require.cache;
  console.log("second", isListed);
  vi.doMock("./places.json", make("second"));
  const seen = require("./places.json");
  console.log(seen.city, seen.made, globalThis.made);
  expect(isListed).toBe(true);
});
