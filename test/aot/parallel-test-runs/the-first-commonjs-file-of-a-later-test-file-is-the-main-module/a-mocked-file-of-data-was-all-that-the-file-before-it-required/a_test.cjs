const { test, vi } = require("bun:test");
const name = object => (object ? object.id.split("/").pop() : "none");
vi.mock("./library.json", () => ({ word: "mock" }));
console.log("a", name(module), require.main === module);
test("a", () => {
  console.log("a", require("./library.json").word, name(require.cache[require.resolve("./library.json")].parent));
});
