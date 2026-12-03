console.log("lays");
let calls = 0;
require("bun:test").vi.doMock("./w.mjs", (original) => {
  if (++calls > 20) process.exit(7);
  console.log("factory");
  if (calls == 1) throw new Error("failed");
  return { v: "mock" };
});
exports.v = 1;
