const { test, vi } = require("bun:test");
const name = object => (object ? object.id.split("/").pop() : "none");
vi.mock("./library.json", () => ({ word: "mock" }));
console.log("b", name(module), require.main === module);
test("b", () => {
  console.log("b", require("./library.json").word, name(require.cache[require.resolve("./library.json")].parent));
});
