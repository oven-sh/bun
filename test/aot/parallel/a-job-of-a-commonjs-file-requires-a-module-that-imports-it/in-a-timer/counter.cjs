globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.number = globalThis.runs;
setTimeout(() => {
  require("./user.mjs");
}, 1);
