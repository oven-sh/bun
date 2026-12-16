const { test, vi } = require("bun:test");
const { say } = require("./tools.cjs");
vi.unmock("kit");
test("requires behind an unmock", () => {
  say("required last", () => require("kit"));
});
