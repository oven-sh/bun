const { expect, jest, test } = require("bun:test");
const { basename } = require("node:path");
const drawer = jest.requireActual("./drawer.cjs");
const tray = jest.requireActual("./tray.mjs");

test("the bound require() of this file is the parent", () => {
  const parentOf = path => basename(require.cache[require.resolve(path)].parent.id);
  console.log(parentOf("./drawer.cjs"), parentOf("./tray.mjs"), module.children.length);
  expect(drawer.keys() + tray.cups()).toBe(5);
  expect(parentOf("./drawer.cjs")).toBe("first_test.cjs");
  expect(module.children).toEqual([]);
  const keys = Object.keys(require.cache).map(path => basename(path));
  console.log(...keys);
  expect(keys[0]).toBe("first_test.cjs");
});
