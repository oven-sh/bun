const rates = require("./rate.cjs");
const run = (globalThis.reqRuns = (globalThis.reqRuns ?? 0) + 1);
exports.read = () => `req${run} ${rates.rate()} ${rates.tag}`;
