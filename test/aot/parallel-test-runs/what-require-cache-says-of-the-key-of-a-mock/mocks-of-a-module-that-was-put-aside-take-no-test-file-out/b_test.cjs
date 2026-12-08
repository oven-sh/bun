const { test, vi } = require("bun:test");

const listed = () =>
  [require.cache[require.resolve("./a_test.cjs")] && "a", require.cache[require.resolve("./b_test.cjs")] && "b"]
    .filter(Boolean)
    .join(" ");

console.log("b asks:", require("./library.cjs").value, "|", listed());
vi.doMock("./library.cjs", () => ({ value: "mock 1 of b" }));
vi.mock("./library.cjs", () => ({ value: "mock 2 of b" }));
vi.doMock("./library.cjs", () => ({ value: "mock 3 of b" }));
require("./a_test.cjs");
console.log("b ends its load:", require("./library.cjs").value, "|", listed());

test("the load of b has ended", () => {
  console.log("b, in its test:", listed());
});
