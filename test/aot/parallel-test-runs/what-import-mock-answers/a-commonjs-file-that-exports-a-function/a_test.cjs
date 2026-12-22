const { test, vi, mock } = require("bun:test");
const say = (at, all) =>
  console.log(
    "SAID",
    at,
    Object.prototype.toString.call(all),
    Object.keys(all).sort().join(),
    String(all.a),
    typeof all.f,
    typeof all.f === "function" ? String(all.f()) : "-",
    vi.isMockFunction(all.f),
    typeof all.default,
    Object.getPrototypeOf(all) === Object.prototype,
    "__esModule" in all,
  );
test("t", async () => {
  require("./a-function.cjs");
  say("the mock", await vi.importMock("./a-function.cjs"));
  say("again", await vi.importMock("./a-function.cjs"));
  const real = await import("./a-function.cjs");
  console.log("SAID the real file", Object.prototype.toString.call(real), String(real.a));
});
