const { expect, jest, test } = require("bun:test");
const purse = jest.requireActual("./purse.cjs");

test("the file itself", () => {
  console.log("first", purse.look());
  expect(purse.look()).toBe("heads");
});
