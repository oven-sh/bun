import { test, vi } from "bun:test";
test("t", async () => {
  const called = Promise.withResolvers(), gate = Promise.withResolvers();
  vi.doMock("./w.mjs", async original => (console.log("factory"), { ...(await original()), v: "mock" }));
  vi.doMock("./v.mjs", async () => {
    console.log("other factory");
    called.resolve();
    await gate.promise;
    console.log("opened");
    return {};
  });
  const underWay = import("./root.mjs");
  await called.promise;
  try {
    console.log("got", require("./w.mjs").v);
  } catch (error) {
    console.log(error.code ?? error.message);
  }
  gate.resolve();
  await underWay;
  console.log((await import("./reads.mjs")).v);
  try {
    console.log("got", require("./w.mjs").v);
  } catch (error) {
    console.log(error.code ?? error.message);
  }
});
