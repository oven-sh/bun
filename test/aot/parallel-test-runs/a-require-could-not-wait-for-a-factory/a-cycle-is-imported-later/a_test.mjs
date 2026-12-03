import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", async original => (console.log("factory"), await original(), {}));
  try { require("./root.mjs"); } catch (error) { console.log(error.code); }
  await import("./root.mjs");
});
