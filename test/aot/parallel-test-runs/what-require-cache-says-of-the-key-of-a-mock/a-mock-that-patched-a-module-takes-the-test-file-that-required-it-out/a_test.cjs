const { test, vi } = require("bun:test");

const listed = () =>
  [require.cache[require.resolve("./a_test.cjs")] && "a", require.cache[require.resolve("./b_test.cjs")] && "b"]
    .filter(Boolean)
    .join(" ");

vi.doMock("./library.cjs", () => ({ value: "mock 1 of a" }));
console.log("a:", require("./library.cjs").value, "|", listed());

test("a runs", () => {
  console.log("a, in its test:", listed());
});
