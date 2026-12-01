const { test, vi } = require("bun:test");
const { read } = require("./reader.cjs");
const name = object => (object ? object.id.split("/").pop() : "none");
const key = require.resolve("./shelf.mjs");
test("a", () => {
  vi.doMock("./shelf.mjs", () => ({ label: "in its place" }));
  console.log(read(), name(require.cache[key]?.parent));
  vi.doUnmock("./shelf.mjs");
  console.log(require("./shelf.mjs").label, name(require.cache[key]?.parent));
});
