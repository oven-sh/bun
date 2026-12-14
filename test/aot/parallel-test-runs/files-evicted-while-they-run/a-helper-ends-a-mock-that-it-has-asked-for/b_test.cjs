const { test } = require("bun:test");
console.log("SAID b loads", require("./h.cjs").run, require("./h.cjs").run);
test("b", () => {
  const first = require("./h.cjs");
  console.log("SAID b runs", first.run, first === require("./h.cjs"), first.name);
});
