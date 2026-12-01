const { test } = require("bun:test");
const { say } = require("./tools.cjs");
test("requires the mock", () => {
  say("required behind", () => require("kit"));
});
