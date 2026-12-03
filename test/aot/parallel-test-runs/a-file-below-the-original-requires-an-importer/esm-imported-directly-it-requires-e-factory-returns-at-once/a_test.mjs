import { jest, test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", () => (console.log("factory"), { ...jest.requireActual("./w.mjs"), v: "mock" }));
  await import("./root.mjs").then(
    () => console.log("loaded"),
    error => console.log(error.code ?? error.message),
  );
  console.log((await import("./root.mjs")).v, (await import("./w.mjs")).v, require("./e.mjs").v);
});
