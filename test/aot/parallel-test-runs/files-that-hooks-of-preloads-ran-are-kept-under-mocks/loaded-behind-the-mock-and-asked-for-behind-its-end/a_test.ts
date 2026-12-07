import { test, vi } from "bun:test";
import * as rate from "./rate.cjs";

test("mocked", async () => {
  vi.doMock("./rate.cjs", () => ({ kind: "mocked rate", run: 0 }));
  const mocked = await import("./rate.cjs");
  console.log("import", mocked.kind, mocked.run);
});

test("the mock ends", () => {
  vi.unmock("./rate.cjs");
  console.log("statement", rate.kind, rate.run);
});

test("behind the mock", async () => {
  console.log("require", require("./rate.cjs").run);
  console.log("import", (await import("./rate.cjs")).run);
  console.log("bill", require("./bill.cjs").text());
});
