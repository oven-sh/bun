import { jest, test } from "bun:test";
test("t", async () => {
  jest.doMock("./w.mjs", () => (console.log("factory"), { ...jest.requireActual("./w.mjs"), v: "mock" }));
  await import("./root.mjs");
});
