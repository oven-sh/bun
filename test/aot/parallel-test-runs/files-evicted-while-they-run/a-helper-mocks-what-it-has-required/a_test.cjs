const { test } = require("bun:test");
console.log("SAID a loads", require("./h.cjs").run);
test("a", () => {});
