const rates = require("rate-kit");
const run = (globalThis.readerRuns = (globalThis.readerRuns ?? 0) + 1);
exports.read = () => `reader${run} ${rates.rate()} ${rates.tag} ${rates.deep?.a}`;
