globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.number = globalThis.runs;
queueMicrotask(() => {
  require("./user.mjs");
});
exports.again = function () {
  return require("./again.cjs");
};
