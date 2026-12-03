console.log("lays");
let calls = 0;
require("bun:test").vi.doMock("./w.mjs", (original) => {
  if (++calls > 20) process.exit(7);
  console.log("factory");
  return Promise.reject(new Error("failed"));
});
exports.v = 1;
