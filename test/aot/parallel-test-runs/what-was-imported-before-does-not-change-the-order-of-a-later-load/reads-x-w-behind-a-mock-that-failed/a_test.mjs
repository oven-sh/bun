import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", () => { throw new Error("failed"); });
  await import("./w.mjs").catch(() => {});
  vi.doMock("./w.mjs", () => (console.log("factory"), { v: "mock" }));
  vi.doMock("./x.mjs", () => (console.log("other factory"), { v: "other mock" }));
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
