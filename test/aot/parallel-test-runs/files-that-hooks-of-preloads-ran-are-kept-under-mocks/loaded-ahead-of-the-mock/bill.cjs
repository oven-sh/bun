const rate = require("./rate.cjs");
globalThis.billRuns = (globalThis.billRuns || 0) + 1;
console.log("bill runs", globalThis.billRuns, "over", rate.kind, rate.run);
exports.text = () => `bill ${globalThis.billRuns} over ${rate.kind} ${rate.run}`;
