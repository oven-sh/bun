globalThis.runs = (globalThis.runs ?? 0) + 1;
exports.number = globalThis.runs;
queueMicrotask(() => {
  require("./user.mjs");
});
