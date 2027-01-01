const { mock, test, vi } = require("bun:test");
const load = { require: () => require("./plain.cjs"), import: () => import("./plain.cjs") };

for (const ways of [["require"], ["import"], ["require", "import"], ["import", "require"]]) {
  test(ways.join(", then "), async () => {
    globalThis.runs = 0;
    for (const way of ways) await load[way]();
    const before = globalThis.runs;
    vi.doMock("./plain.cjs", () => ({ mocked: true }));
    console.log(require("./plain.cjs").mocked, (await import("./plain.cjs")).mocked);
    vi.doUnmock("./plain.cjs");
    for (const way of ways) await load[way]();
    console.log(ways.join(), "runs", before, globalThis.runs);
    vi.resetModules();
  });
}
