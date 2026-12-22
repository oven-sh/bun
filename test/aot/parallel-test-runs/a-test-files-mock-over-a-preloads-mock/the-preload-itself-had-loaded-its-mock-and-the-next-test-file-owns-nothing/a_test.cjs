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
let handle;
test("a", async () => {
  handle = vi.doMock(NAME, () => ({ a: "mine", n: -1 }));
  say("mocked", await ask());
  vi.doUnmock(NAME);
});
