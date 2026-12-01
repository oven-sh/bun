const { afterEach, jest, test, vi } = require("bun:test");
globalThis.requireHere = require;
afterEach(() => {
  vi.doUnmock("pkg");
});
test("takes the original under a mock", () => {
  vi.doUnmock("pkg");
  vi.doMock("pkg", () => ({ name: "first", run: -2 }));
  console.log("original", jest.requireActual("pkg").name, jest.requireActual("pkg").run);
  vi.doMock("pkg", () => ({ name: "second", run: -3 }));
});
test("requires behind a reset", () => {
  vi.resetModules();
  console.log("required", (0, eval)("requireHere('pkg')").name);
  vi.doUnmock("pkg");
});
