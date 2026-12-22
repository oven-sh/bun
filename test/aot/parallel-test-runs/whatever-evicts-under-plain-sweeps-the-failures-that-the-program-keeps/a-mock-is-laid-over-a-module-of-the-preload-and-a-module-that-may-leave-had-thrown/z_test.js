import { test, vi } from "bun:test";
test("z", () => {
  vi.resetModules();
  console.log("SAID z");
});
