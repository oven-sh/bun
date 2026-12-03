console.log("lays");
let calls = 0;
require("bun:test").vi.doMock("./w.mjs", () => {
  if (++calls > 20) process.exit(7);
  console.log("factory");
  return Promise.resolve({ v: "mock" });
});
exports.v = 1;
