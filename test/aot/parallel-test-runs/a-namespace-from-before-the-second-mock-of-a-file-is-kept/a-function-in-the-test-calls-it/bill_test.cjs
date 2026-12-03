const { expect, test, vi } = require("bun:test");
vi.doMock("./rate.mjs", () => ({ rate: () => "first" }));
const bill = require("./bill.mjs");
vi.doMock("./rate.mjs", () => ({ rate: () => "second" }));
test("kept", () => {
  (() => expect(bill.total()).toBe("bill:first"))();
});
