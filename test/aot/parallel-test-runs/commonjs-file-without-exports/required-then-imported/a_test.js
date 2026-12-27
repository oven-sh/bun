const { expect, test } = require("bun:test");

test("an import() doesn't run again what a require() has run", async () => {
  expect(Object.keys(require("./plain.cjs"))).toEqual([]);
  expect(globalThis.modes).toEqual(["sloppy"]);
  const imported = await import("./plain.cjs");
  expect(globalThis.modes).toEqual(["sloppy"]);
  expect(await import("./plain.cjs")).toBe(imported);
  require("./plain.cjs");
  expect(globalThis.modes).toEqual(["sloppy"]);
});
