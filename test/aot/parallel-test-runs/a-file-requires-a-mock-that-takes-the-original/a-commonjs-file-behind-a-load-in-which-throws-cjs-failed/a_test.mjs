import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./w.cjs", async original => (console.log("factory"), { ...(await original()), v: "mock" }));
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
  try {
    console.log("got", require("./w.cjs").v);
  } catch (error) {
    console.log(error.code ?? error.message);
  }
  console.log((await import("./reads.mjs")).v);
  try {
    console.log("got", require("./w.cjs").v);
  } catch (error) {
    console.log(error.code ?? error.message);
  }
});
