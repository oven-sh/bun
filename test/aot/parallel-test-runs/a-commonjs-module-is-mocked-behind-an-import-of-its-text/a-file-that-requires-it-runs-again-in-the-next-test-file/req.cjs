const rates = require("rate-kit");
const run = (globalThis.reqRuns = (globalThis.reqRuns ?? 0) + 1);
exports.read = () => `req${run} ${rates.rate()} ${rates.tag}`;
