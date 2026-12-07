globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.value = 1;
queueMicrotask(() => {
  module.exports = { value: "replaced" };
});
queueMicrotask(() => {
  require("./outer.mjs");
});
