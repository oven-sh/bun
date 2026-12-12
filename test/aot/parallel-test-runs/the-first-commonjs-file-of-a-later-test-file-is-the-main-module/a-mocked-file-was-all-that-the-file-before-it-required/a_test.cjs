const { test, vi } = require("bun:test");
const name = object => (object ? object.id.split("/").pop() : "none");
vi.mock("./library.cjs", () => ({ word: "mock" }));
console.log("a", name(module), require.main === module);
test("a", () => {
  console.log("a", require("./library.cjs").word, name(require.cache[require.resolve("./library.cjs")].parent));
});
