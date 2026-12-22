const { expect, jest, test } = require("bun:test");
const { basename } = require("node:path");
const keys = () =>
  Object.keys(require.cache)
    .map(path => basename(path))
    .join(" ");
const parentOf = path => {
  const { parent } = require.cache[require.resolve(path)];
  return parent && basename(parent.id);
};

test("a refused require leaves no parent", async () => {
  const loading = import("./slow.mjs");
  expect(() => jest.requireActual("./slow.mjs")).toThrow();
  await loading;
  expect(parentOf("./slow.mjs")).toBeUndefined();
  expect(jest.requireActual("./slow.mjs").pace()).toBe("slow");
  console.log(keys(), parentOf("./slow.mjs"));
  expect(parentOf("./slow.mjs")).toBeUndefined();
});
