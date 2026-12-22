const { test, vi } = require("bun:test");

const entry = () => require.cache[require.resolve("./library.mjs")];
const ask = () =>
  `${require("./library.mjs").value}, the parent ${entry()?.parent?.filename?.split(/[\\/]/).pop()}, children ${module.children.length}`;

globalThis.runsOfA = (globalThis.runsOfA ?? 0) + 1;
if (globalThis.runsOfA === 1) ask();
vi.mock("./library.mjs", () => ({ value: "mocked" }));
console.log("the mock:", ask(), entry() === entry());
const before = entry();

test("the mock ends", () => {
  console.log("still the mock:", ask(), entry() === before);
  vi.doUnmock("./library.mjs");
  console.log("the module:", ask(), entry() === before);
  console.log("again:", ask(), entry() === before);
});
