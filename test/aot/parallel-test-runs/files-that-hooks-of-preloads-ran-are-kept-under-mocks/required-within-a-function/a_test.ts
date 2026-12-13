import { test, vi } from "bun:test";

test("mocked", async () => {
  vi.doMock("./rate.cjs", () => ({ kind: "mocked rate", run: 0 }));
  const mocked = await import("./rate.cjs");
  console.log("import", mocked.kind, mocked.run);
});

test("the mock ends", () => {
  vi.unmock("./rate.cjs");
});

test("behind the mock", () => {
  console.log("require", require("./rate.cjs").run);
});
