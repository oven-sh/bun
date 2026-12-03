console.log("lays");
let calls = 0;
require("bun:test").vi.doMock("./w.mjs", (original) => {
  if (++calls > 20) process.exit(7);
  console.log("factory");
  return new Promise(setImmediate).then(() => Promise.reject(new Error("failed")));
});
exports.v = 1;
