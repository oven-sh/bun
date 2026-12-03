globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.value = 1;
queueMicrotask(() => {
  require("./outer.mjs");
});
queueMicrotask(() => {
  exports.value = "changed";
});
