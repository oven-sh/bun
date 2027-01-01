globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.value = 1;
queueMicrotask(() => {
  exports.value = "changed";
});
queueMicrotask(() => {
  require("./outer.mjs");
});
