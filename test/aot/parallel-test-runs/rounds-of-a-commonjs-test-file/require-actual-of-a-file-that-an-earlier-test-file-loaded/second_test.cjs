const { expect, jest, test, vi } = require("bun:test");
const clock = jest.requireActual("./clock.mjs");

test("the second file", () => {
  vi.doMock("./clock.mjs", () => ({ hour: () => 12 }));
  console.log("second", clock.hour(), module.children.length);
  expect(clock.hour()).toBe(9);
});
