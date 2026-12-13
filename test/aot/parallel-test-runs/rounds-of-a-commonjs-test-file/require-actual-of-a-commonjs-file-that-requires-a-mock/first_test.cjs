const { expect, jest, test, vi } = require("bun:test");
vi.doMock("./shelf.cjs", () => ({ books: () => ["mocked"] }));

test("every round runs this file", () => {
  const { first } = jest.requireActual("./reader.cjs");
  console.log("first", first());
  expect(first()).toBe("mocked");
});
