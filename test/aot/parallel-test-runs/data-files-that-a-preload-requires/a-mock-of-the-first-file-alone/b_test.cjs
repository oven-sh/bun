const { test, expect, vi, mock } = require("bun:test");
globalThis.made ??= 0;
const make = city => () => ({ city, made: ++globalThis.made });
test("last", () => {
  console.log("last", require.resolve("./places.json") in require.cache, require("./places.json").city);
});
