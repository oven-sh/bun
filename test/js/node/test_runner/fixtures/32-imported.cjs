const { test } = require("node:test");

test("test of an imported CommonJS module", t => {
  console.log(`> ${t.fullName}`);
});
