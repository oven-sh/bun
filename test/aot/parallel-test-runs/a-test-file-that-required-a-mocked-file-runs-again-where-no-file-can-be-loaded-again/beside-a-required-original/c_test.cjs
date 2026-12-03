const { jest, test, vi } = require("bun:test");
vi.mock("./lib.cjs");

test("c", () => {
  console.log("c", jest.requireActual("./lib.cjs").tag);
});
