const { expect, jest, test, vi } = require("bun:test");
vi.doMock("./rates.mjs", () => ({ rate: () => 7 }));
const invoice = jest.requireActual("./invoice.mjs");

test("every round runs this file", () => {
  console.log("total", invoice.total(3));
  expect(invoice.total(3)).toBe(21);
});
