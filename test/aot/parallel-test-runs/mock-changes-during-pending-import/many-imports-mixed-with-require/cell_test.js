const { test, vi } = require("bun:test");
test("calls of import() under way under a mock, and require()", async () => {
  vi.doMock("./m.mjs", () => ({ word: "mock" }));
  await import("./m.mjs");
  await import("./plain.mjs");
  const mocked = [];
  const plain = [];
  const required = new Set();
  for (let i = 0; i < 48000; i++) {
    mocked.push(import("./m.mjs"));
    plain.push(import("./plain.mjs"));
    required.add(require("./c.cjs"));
  }
  console.log(
    "SAID 1",
    (await Promise.all(mocked)).every(module => module.word === "mock"),
  );
  console.log("SAID 2", new Set(await Promise.all(plain)).size, required.size);
  console.log("SAID zz end");
}, 120000);
