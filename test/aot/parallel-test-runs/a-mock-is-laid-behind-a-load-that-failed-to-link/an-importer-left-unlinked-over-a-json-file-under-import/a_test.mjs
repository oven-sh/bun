import { test, vi } from "bun:test";
test("t", async () => {
  try { console.log((await import("./early.mjs")).v); } catch (error) { console.log(error.name); }
  vi.doMock("./w.json", () => (console.log("factory"), { one: "1", four: "4" }));
  try { console.log((await import("./middle.mjs")).v); } catch (error) { console.log(error.name); }
});
