const { test } = require("bun:test");
console.log("SAID c loads", require("./a_test.cjs").run, require("./b_test.cjs").run);
test("c", () => {
  globalThis.isInTest = true;
  console.log("SAID c runs", require("./a_test.cjs").run);
  globalThis.isInTest = false;
});
