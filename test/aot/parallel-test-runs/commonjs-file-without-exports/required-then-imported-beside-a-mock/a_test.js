const { expect, mock, test } = require("bun:test");

test("a file that was required before mock.module() answers with the mock, and the other one runs once", async () => {
  require("./mocked.cjs");
  require("./plain.cjs");
  mock.module("./mocked.cjs", () => ({ mocked: true }));
  expect((await import("./mocked.cjs")).mocked).toBe(true);
  expect(require("./mocked.cjs").mocked).toBe(true);
  await import("./plain.cjs");
  expect(globalThis.runs).toEqual(["mocked", "plain"]);
});
