import { jest, test, vi } from "bun:test";
test("t", async () => {
  let calls = 0;
  vi.doMock("./w.cjs", () => {
    jest.requireActual("./w.cjs");
    if (!calls++) throw new Error("once");
    return { v: () => "mock" };
  });
  try {
    require("./root.mjs");
    console.log("loaded");
  } catch (error) {
    console.log(error.code ?? error.message);
  }
  console.log((await import("./root.mjs")).v());
  console.log((await import("./root.mjs")).v(), require("./e.mjs").v(), require("./requires.cjs").e.v());
});
