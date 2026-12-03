globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.value = 1;
setTimeout(() => {
  exports.value = "changed";
  require("./outer.mjs");
}, 1);
