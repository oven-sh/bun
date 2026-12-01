import { afterEach, beforeEach, test, vi } from "bun:test";
import { createRequire } from "node:module";
beforeEach(() => {
  vi.doMock("./depot.cjs", () => ({ stock: () => "mocked" }));
});
afterEach(() => {
  vi.doUnmock("./depot.cjs");
});
test("first", async () => {
  console.log("first import", ((await import("./depot.cjs")) as any).stock());
  console.log("first require", createRequire(import.meta.url)("./depot.cjs").stock());
});
test("second", async () => {
  console.log("second import", ((await import("./depot.cjs")) as any).stock());
  console.log("second require", createRequire(import.meta.url)("./depot.cjs").stock());
});
