const { vi } = require("bun:test");
console.log("acts");
{
  vi.doUnmock("./v.mjs");
}
