const { test, vi, mock } = require("bun:test");
const key = require.resolve("./lib.cjs");
const ask = () => {
  try {
    return require("./lib.cjs");
  } catch (error) {
    return { a: error.name };
  }
};
const fake = () => ({ exports: { a: "fake" } });
const own = m => (m && m.default && m.default.a !== undefined ? m.default : m) ?? {};
const actual = async () => {
  try {
    return own(await vi.importActual("./lib.cjs"));
  } catch (error) {
    return { a: error.name };
  }
};
const say = (at, it, other) => console.log("SAID", globalThis.runsOfLib, at, it.a, it.n, it === other);
test("t", async () => {
  const first = ask();
  const entry = require.cache[key];
  vi.doMock("./lib.cjs", () => ({ a: "mocked", n: -1 }));
  ask();
  require.cache[key] = fake();
  ask();
  delete require.cache[key];
  vi.doUnmock("./lib.cjs");
  say("required", ask(), first);
  console.log(
    "SAID",
    globalThis.runsOfLib,
    "entry",
    require.cache[key] === entry,
    require.cache[key]?.exports === first,
  );
});
