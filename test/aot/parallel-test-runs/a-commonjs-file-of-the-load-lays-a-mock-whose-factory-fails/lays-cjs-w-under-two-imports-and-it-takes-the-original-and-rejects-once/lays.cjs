console.log("lays");
let calls = 0;
require("bun:test").vi.doMock("./w.mjs", (original) => {
  if (++calls > 20) process.exit(7);
  console.log("factory");
  return Promise.resolve().then(() => (calls == 1 ? Promise.reject(new Error("failed")) : { v: "mock" }));
});
exports.v = 1;
