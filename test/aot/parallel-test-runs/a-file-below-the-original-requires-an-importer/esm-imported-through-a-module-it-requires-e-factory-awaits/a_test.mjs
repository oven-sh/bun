import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.mjs", async original => (console.log("factory"), { ...(await original()), v: "mock" }));
  await import("./root.mjs").then(
    () => console.log("loaded"),
    error => console.log(error.code ?? error.message),
  );
  console.log((await import("./root.mjs")).v, (await import("./w.mjs")).v, require("./e.mjs").v);
});
