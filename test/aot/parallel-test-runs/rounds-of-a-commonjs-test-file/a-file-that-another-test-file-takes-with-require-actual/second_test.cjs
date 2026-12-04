const { expect, test, vi } = require("bun:test");
vi.doMock("./coin.mjs", () => ({ side: () => "tails" }));
const purse = require("./purse.cjs");

test("the file over a mock", () => {
  console.log("second", purse.look());
  expect(purse.look()).toBe("tails");
});
