import { afterEach, beforeEach, test, vi } from "bun:test";
import { createRequire } from "node:module";
test("first", async () => {
  vi.doMock("./depot.cjs", async (original: any) => ({ ...(await original()), stock: () => "mocked" }));
  console.log("first import", ((await import("./depot.cjs")) as any).stock());
  console.log("first require", createRequire(import.meta.url)("./depot.cjs").stock());
  vi.doUnmock("./depot.cjs");
});
test("second", async () => {
  vi.doMock("./depot.cjs", async (original: any) => ({ ...(await original()), stock: () => "mocked" }));
  console.log("second import", ((await import("./depot.cjs")) as any).stock());
  console.log("second require", createRequire(import.meta.url)("./depot.cjs").stock());
  vi.doUnmock("./depot.cjs");
});
