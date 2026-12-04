const { test, vi, mock, jest } = require("bun:test");
const office = require("./office.cjs");
test("a module that a mock answers", () => {
  vi.doMock("./fare.mjs", () => ({ fare: () => "free" }));
  console.log("first", office.ask(), office.children());
  console.log("second", office.ask(), office.children());
});
test("a module itself", () => {
  console.log("first plain", office.askPlain(), office.children());
  console.log("second plain", office.askPlain(), office.children());
});
