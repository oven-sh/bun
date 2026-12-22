const { test, vi, mock, jest } = require("bun:test");
const ask = async () => {
  try {
    const it = require(JSON.parse('"./data.json"'));
    return it.word + " " + it.count;
  } catch (error) {
    return error.name;
  }
};
const tell = (at, ...all) => console.log("a", at, ...all);
test("a", async () => {
  tell("first", await ask());
  vi.doMock("./data.json", () => ({ word: "a", count: -1 }));
  tell("under", await ask());
  vi.doUnmock("./data.json");
  tell("after", await ask(), await ask());
});
test("a side", () => {
  vi.doMock("./side.cjs", () => ({ runs: "mocked" }));
  console.log("a side", require("./side.cjs").runs);
  vi.doUnmock("./side.cjs");
});
