const { test, vi, mock } = require("bun:test");
const ask = async () => {
  try {
    const it = require(JSON.parse('"./lib.cjs"'));
    return it.a + " " + it.n;
  } catch (error) {
    return error.name;
  }
};
const say = (at, ...all) => console.log("SAID", at, globalThis.runsOfLib, ...all);
test("b", async () => {
  say("first", typeof require.cache[require.resolve("./lib.cjs")]);
  vi.doMock("./lib.cjs", () => ({ a: "mine", n: -1 }));
  say("mocked", await ask());
  vi.doUnmock("./lib.cjs");
  say("ended", await ask(), await ask());
});
