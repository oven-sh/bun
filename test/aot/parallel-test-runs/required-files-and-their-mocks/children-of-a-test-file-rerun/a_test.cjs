const { test, vi, mock, jest } = require("bun:test");
test("a module that a mock answers", () => {
  vi.doMock("./fare.mjs", () => ({ fare: () => "free" }));
  console.log("first", require("./fare.mjs").fare(), module.children.length);
  console.log("second", require("./fare.mjs").fare(), module.children.length);
});
test("a module itself", () => {
  console.log("first plain", require("./plain.mjs").plain(), module.children.length);
  console.log("second plain", require("./plain.mjs").plain(), module.children.length);
});
