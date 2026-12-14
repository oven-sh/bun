const { expect, test } = require("bun:test");
const { hour } = require("./clock.mjs");

test("the first file", () => {
  console.log("first", hour());
  expect(hour()).toBe(9);
});
