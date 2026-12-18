const { test } = require("bun:test");
console.log("SAID b loads", require("./a_test.cjs").run, require("./a_test.cjs").run);
console.log("SAID b has", require("./a_test.cjs").name);
test("b", () => {
  globalThis.isInTest = true;
  const first = require("./a_test.cjs");
  console.log("SAID b runs", first.run, first === require("./a_test.cjs"), require("./lib.mjs").name);
  globalThis.isInTest = false;
});
