const { jest, test, vi } = require("bun:test");

test("a", () => {
  jest.mock("./lib.cjs", async () => ({ ...(await vi.importActual("./lib.cjs")), word: "mock" }));
  const lib = require("./lib.cjs");
  console.log("a", globalThis.libs, lib.word, lib.run, require("./user.mjs").read());
});
