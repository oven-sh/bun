import { expect, test } from "bun:test";

function isBlob(value: unknown): boolean {
  try {
    return value instanceof require("./blob.js").Blob;
  } catch {
    return false;
  }
}

test("that is not called", () => {
  expect(typeof isBlob).toBe("function");
});

test("that is called", () => {
  expect(isBlob(1)).toBe(false);
});

test("with import()", async () => {
  await expect(import("./blob.js")).rejects.toBeDefined();
});
