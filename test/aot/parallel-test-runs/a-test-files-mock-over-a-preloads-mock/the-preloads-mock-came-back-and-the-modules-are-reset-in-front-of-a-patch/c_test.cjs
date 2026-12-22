const { test, vi, mock, jest } = require("bun:test");
const NAME = "./lib.cjs";
const ask = async () => {
  try {
    const it = require(NAME);
    return it.a + " " + it.n;
  } catch (error) {
    return error.name;
  }
};
const say = (at, ...all) => console.log("SAID", at, globalThis.runsOfLib, ...all);
test("c", async () => {
  say("last", await ask(), !!require.cache[require.resolve(NAME)]);
});
