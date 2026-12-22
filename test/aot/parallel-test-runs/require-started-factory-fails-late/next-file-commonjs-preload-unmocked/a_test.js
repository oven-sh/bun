import { test, vi } from "bun:test";
const word = load =>
  Promise.resolve(load).then(
    it => String(it.x),
    error => error.name,
  );
const asked = name => {
  try {
    return String(require(name).x);
  } catch (error) {
    return error.name;
  }
};
test("a", async () => {
  const said = asked("./part.cjs");
  vi.doUnmock("./part.cjs");
  console.log("SAID a", said, globalThis.calls, (await import("./other.js")).y);
});
