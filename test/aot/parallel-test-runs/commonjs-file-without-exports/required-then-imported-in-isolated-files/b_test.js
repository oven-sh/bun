const { expect, test } = require("bun:test");

test("each test file runs the file once", async () => {
  expect(globalThis.runs).toBe(undefined);
  require("./plain.cjs");
  await import("./plain.cjs");
  require("./plain.cjs");
  await import("./plain.cjs");
  expect(globalThis.runs).toBe(1);
});
