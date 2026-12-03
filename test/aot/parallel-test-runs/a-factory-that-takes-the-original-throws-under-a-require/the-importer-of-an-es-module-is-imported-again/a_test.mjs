import { jest, test } from "bun:test";
test("t", async () => {
  let calls = 0;
  jest.doMock("./w.mjs", () => {
    console.log("factory");
    jest.requireActual("./w.mjs");
    if (!calls++) throw new Error("thrown");
    return { v: "mock" };
  });
  try { require("./reads.mjs"); } catch (error) { console.log(error.message); }
  console.log((await import("./reads.mjs")).v);
});
