import { test, vi } from "bun:test";

test("a mock stands for the bill", () => {
  vi.doMock("./bill.cjs", () => ({ text: () => "mocked bill" }));
  console.log(require("./bill.cjs").text());
  vi.doUnmock("./bill.cjs");
  (globalThis as any).hookLoads = true;
});

test("mocked", async () => {
  vi.doMock("./rate.cjs", () => ({ kind: "mocked rate", run: 0 }));
  console.log("import", (await import("./rate.cjs")).kind);
});

test("the mock ends", () => {
  vi.doUnmock("./rate.cjs");
  console.log("bill", require("./bill.cjs").text());
});
