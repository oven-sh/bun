const { test, vi } = require("bun:test");
test("calls of import() under way under a mock", async () => {
  vi.doMock("./m.mjs", () => ({ word: "mock" }));
  await import("./m.mjs");
  const all = [];
  for (let i = 0; i < 48000; i++) all.push(import("./m.mjs"));
  const modules = await Promise.all(all);
  console.log(
    "SAID 1",
    modules.length,
    modules.every(module => module.word === "mock"),
  );
  console.log("SAID zz end");
}, 120000);
