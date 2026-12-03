import { jest, test, vi } from "bun:test";
test("t", async () => {
  let calls = 0;
  vi.doMock("./w.cjs", () => {
    console.log("factory");
    jest.requireActual("./w.cjs");
    if (!calls++) throw new Error("once");
    return { v: "mock" };
  });
  await import("./root.mjs").then(
    () => console.log("loaded"),
    error => console.log(error.code ?? error.message),
  );
  console.log((await import("./root.mjs")).v, (await import("./w.cjs")).v, require("./e.mjs").v);
});
