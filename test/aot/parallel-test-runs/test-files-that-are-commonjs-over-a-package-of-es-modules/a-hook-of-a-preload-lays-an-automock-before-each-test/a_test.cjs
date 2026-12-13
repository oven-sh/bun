const { jest, test, vi } = require("bun:test");
const { say } = require("./tools.cjs");
vi.unmock("kit");
test("takes the original", () => {
  say("original", () => jest.requireActual("kit"));
  say("required", () => require("kit"));
});
