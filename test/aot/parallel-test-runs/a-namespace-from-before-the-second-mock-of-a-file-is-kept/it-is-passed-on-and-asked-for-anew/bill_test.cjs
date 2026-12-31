const { expect, test, vi } = require("bun:test");
vi.doMock("./rate.mjs", () => ({ rate: () => "first" }));
const bill = require("./bill.mjs");
vi.doMock("./rate.mjs", () => ({ rate: () => "second" }));
const show = (name, read) => console.log(name, read());
test("kept and asked for anew", () => {
  show("kept", () => bill.total());
  show("anew", () => require("./bill.mjs").total());
  show("the same", () => require("./bill.mjs") === bill);
  expect(bill.total()).toBe("bill:first");
});
