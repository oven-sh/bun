const { test } = require("bun:test");
console.log("SAID b loads", require("./m.cjs").run, require("./m.cjs").run);
console.log("SAID b has", require("./m.cjs").a);
test("b", () => {
  globalThis.isInTest = true;
  const first = require("./m.cjs");
  console.log("SAID b runs", first.run, first.a, require("./lib.cjs").name);
  globalThis.isInTest = false;
});
