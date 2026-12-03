const { vi } = require("bun:test");
console.log("acts");
{
  vi.doMock("./v.mjs", () => (console.log("later mock of v.mjs"), { v: "later" }));
}
