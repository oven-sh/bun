const { test, vi, mock, jest } = require("bun:test");
const NAME = "pack/lib.cjs";
const ask = async () => {
  try {
    const it = require(NAME);
    return it.a + " " + it.n + " / " + (await import("./outer.mjs")).read();
  } catch (error) {
    return error.name;
  }
};
const say = (at, ...all) => console.log("SAID", at, globalThis.runsOfLib, ...all);
let handle;
test("c", async () => {
  say("last", await ask());
});
