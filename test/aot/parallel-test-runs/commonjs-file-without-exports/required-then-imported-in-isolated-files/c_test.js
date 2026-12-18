const { expect, test } = require("bun:test");

test("a test file that only imports the file runs it too", async () => {
  expect(globalThis.runs).toBe(undefined);
  await import("./plain.cjs");
  expect(globalThis.runs).toBe(1);
});
