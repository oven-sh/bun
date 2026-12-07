const { test, vi } = require("bun:test");
test("a", () => {
  vi.doMock("./shelf.mjs", () => ({ label: "one" }));
  require("./shelf.mjs");
  vi.doUnmock("./shelf.mjs");
  vi.doMock("./shelf.mjs", () => ({ label: "two" }));
  require("./shelf.mjs");
  console.log(module.children.map(child => child.id.split("/").pop() + " " + child.exports.label).join(", "));
});
