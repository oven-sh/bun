const { test } = require("bun:test");
test("requires in the next test file", () => {
  console.log("next", require("pkg").name);
});
