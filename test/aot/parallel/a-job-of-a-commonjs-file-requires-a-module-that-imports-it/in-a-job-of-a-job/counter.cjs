globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.number = globalThis.runs;
queueMicrotask(() => {
  queueMicrotask(() => {
    require("./user.mjs");
  });
});
