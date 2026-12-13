const { test, vi } = require("bun:test");
const name = object => (object ? object.id.split("/").pop() : "none");
vi.mock("./library.cjs", () => ({ word: "mock" }));
console.log("b", name(module), require.main === module);
test("b", () => {
  console.log("b", require("./library.cjs").word, name(require.cache[require.resolve("./library.cjs")].parent));
});
