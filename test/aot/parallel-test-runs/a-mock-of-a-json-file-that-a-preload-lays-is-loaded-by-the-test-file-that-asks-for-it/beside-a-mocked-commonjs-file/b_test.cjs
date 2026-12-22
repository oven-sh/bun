const { test, vi, mock, jest } = require("bun:test");
const ask = async () => {
  try {
    const got = await import(JSON.parse('"./data.json"'), { with: { type: "json" } });
    const it = got.default ?? got;
    return it.word + " " + it.count;
  } catch (error) {
    return error.name;
  }
};
const tell = (at, ...all) => console.log("b", at, ...all);
test("b", async () => {
  tell("first", await ask());
  vi.doMock("./data.json", () => ({ word: "b", count: -1 }));
  tell("under", await ask());
  vi.doUnmock("./data.json");
  tell("after", await ask(), await ask());
});
test("b side", () => {
  vi.doMock("./side.cjs", () => ({ runs: "mocked" }));
  console.log("b side", require("./side.cjs").runs);
  vi.doUnmock("./side.cjs");
});
